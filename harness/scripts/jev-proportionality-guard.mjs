import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { TypeSafeClient, choice, noul } from "@typesafe-ai/sdk";
import ts from "typescript";
import { isTestFilePath, splitUnifiedDiffByFile } from "./jev-test-guard.mjs";
import { extractFilesFromDiff, globToRegExp } from "./jev-tier-check.mjs";
import { loadLocalEnvIfPresent } from "./jev-triage.mjs";
import { REPO_ROOT, loadProportionalityNotes, readYaml, relPath, walkFiles } from "./lib.mjs";

/**
 * Default 3-zone thresholds; runtime calls load overrides dynamically from
 * `loop.yaml` (`system1_guards.proportionality_guard`).
 */
export const PROPORTIONALITY_GUARD_THRESHOLDS = {
  ALLOW_MAX_PROB: 0.35,
  BLOCK_MIN_PROB: 0.85,
  TAG_MIN_PROB: 0.5,
  MAX_STATE_CHARS: 64000,
};

export function loadProportionalityGuardThresholds(root = REPO_ROOT) {
  const loopPath = path.join(root, "loop.yaml");
  if (!fs.existsSync(loopPath)) return { ...PROPORTIONALITY_GUARD_THRESHOLDS };
  const cfg = readYaml(loopPath).system1_guards?.proportionality_guard || {};
  return {
    ALLOW_MAX_PROB: cfg.allow_max_prob ?? PROPORTIONALITY_GUARD_THRESHOLDS.ALLOW_MAX_PROB,
    BLOCK_MIN_PROB: cfg.block_min_prob ?? PROPORTIONALITY_GUARD_THRESHOLDS.BLOCK_MIN_PROB,
    TAG_MIN_PROB: cfg.tag_min_prob ?? PROPORTIONALITY_GUARD_THRESHOLDS.TAG_MIN_PROB,
    MAX_STATE_CHARS: cfg.max_state_chars ?? PROPORTIONALITY_GUARD_THRESHOLDS.MAX_STATE_CHARS,
  };
}

const CODE_FILE_RE = /\.[cm]?[jt]sx?$/i;
const FACTORY_NAME_RE =
  /(?:Factory|Registry|Strategy|Provider|Container|Builder|Adapter|Manager|Service|Broker|Orchestrator|Dispatcher|^Abstract[A-Z]|^Base[A-Z]|^I[A-Z][a-z])/;
const MOCK_LINE_RE = /\b(?:vi|jest)\.(?:mock|spyOn|doMock|stubGlobal)\s*\(/;
const DEP_SECTIONS = new Set(["dependencies", "devDependencies", "peerDependencies"]);

/**
 * Parse unified diff line numbers added in the new version (`+` lines) per file,
 * plus whether the file is newly created (`--- /dev/null`).
 *
 * @param {string} diffText
 */
function parseChunkDiffMeta(diffText) {
  /** @type {Set<number>} */
  const addedLines = new Set();
  /** @type {string[]} */
  const addedTextLines = [];
  let isNewFile = false;
  let newLineNum = 0;

  for (const line of String(diffText || "").split(/\r?\n/)) {
    if (line.startsWith("--- /dev/null")) {
      isNewFile = true;
      continue;
    }
    const hunk = line.match(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
    if (hunk) {
      newLineNum = Number.parseInt(hunk[1], 10);
      continue;
    }
    if (line.startsWith("+++") || line.startsWith("---") || line.startsWith("diff --git")) {
      continue;
    }
    if (line.startsWith("+")) {
      addedLines.add(newLineNum);
      addedTextLines.push(line.slice(1));
      newLineNum++;
    } else if (line.startsWith("-")) {
      // Deleted line does not increment newLineNum
    } else if (newLineNum > 0) {
      newLineNum++;
    }
  }

  return { isNewFile, addedLines, addedTextLines };
}

/**
 * Extract added/removed package dependencies from any `package.json` diffs.
 *
 * @param {Array<{ file: string; diff: string }>} chunks
 * @param {string} [root]
 */
export function extractPackageDepChanges(chunks, root = REPO_ROOT) {
  /** @type {Array<{ file: string; section: string; name: string; version: string }>} */
  const added = [];
  /** @type {Array<{ file: string; section: string; name: string; version: string }>} */
  const removed = [];

  for (const chunk of chunks) {
    if (!/(?:^|\/)package\.json$/.test(chunk.file)) continue;

    // Map package name -> section from the current file on disk when available.
    /** @type {Map<string, string>} */
    const diskSections = new Map();
    const absPkg = path.join(root, chunk.file);
    if (fs.existsSync(absPkg)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(absPkg, "utf8"));
        for (const sec of DEP_SECTIONS) {
          for (const pkgName of Object.keys(parsed?.[sec] || {})) {
            diskSections.set(pkgName, sec);
          }
        }
      } catch {
        // Fall back to diff context parsing below.
      }
    }

    let currentSection = null;
    for (const line of chunk.diff.split(/\r?\n/)) {
      const secMatch = line.match(/^[ +-]\s*"(dependencies|devDependencies|peerDependencies)"\s*:/);
      if (secMatch) {
        currentSection = secMatch[1];
        continue;
      }
      if (/^[ +-]\s*\}/.test(line)) {
        currentSection = null;
        continue;
      }
      if (line.startsWith("+++") || line.startsWith("---")) continue;

      const depMatch = line.match(/^([+-])\s*"(@?[^"]+?)"\s*:\s*"([^"]+)"/);
      if (!depMatch) continue;
      const [, sign, pkgName, version] = depMatch;
      const section = currentSection || diskSections.get(pkgName) || null;
      if (!section || !DEP_SECTIONS.has(section)) continue;

      if (sign === "+") {
        added.push({ file: chunk.file, section, name: pkgName, version });
      } else {
        removed.push({ file: chunk.file, section, name: pkgName, version });
      }
    }
  }

  // Filter out pure version bumps (same file + section + name in both added & removed).
  const removedKeys = new Set(removed.map((r) => `${r.file}:${r.section}:${r.name}`));
  const addedKeys = new Set(added.map((a) => `${a.file}:${a.section}:${a.name}`));

  return {
    added: added.filter((a) => !removedKeys.has(`${a.file}:${a.section}:${a.name}`)),
    removed: removed.filter((r) => !addedKeys.has(`${r.file}:${r.section}:${r.name}`)),
  };
}

function hasExportModifier(node) {
  const mods = ts.canHaveModifiers(node) ? ts.getModifiers(node) : undefined;
  return Boolean(mods?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword));
}

function getLineSpan(sf, node) {
  const start = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
  const end = sf.getLineAndCharacterOfPosition(node.getEnd()).line + 1;
  return { start, end };
}

function overlapsAddedLines(span, addedLines, isNewFile) {
  if (isNewFile || addedLines.size === 0) return true;
  for (let l = span.start; l <= span.end; l++) {
    if (addedLines.has(l)) return true;
  }
  return false;
}

function collectCalleeNames(node) {
  /** @type {Set<string>} */
  const callees = new Set();
  function visit(child) {
    if (ts.isCallExpression(child)) {
      const expr = child.expression;
      if (ts.isIdentifier(expr)) {
        callees.add(expr.text);
      } else if (ts.isPropertyAccessExpression(expr)) {
        callees.add(expr.name.text);
      }
    }
    ts.forEachChild(child, visit);
  }
  if (node) visit(node);
  return [...callees];
}

const BUILTIN_GLOBALS = new Set([
  "String",
  "Number",
  "Boolean",
  "Array",
  "Object",
  "Set",
  "Map",
  "RegExp",
  "Date",
  "Error",
  "JSON",
  "Math",
  "Promise",
]);

function getSinglePassThroughCallee(body, importedIds) {
  if (!body) return null;
  let callExpr = null;
  if (ts.isCallExpression(body)) {
    callExpr = body;
  } else if (ts.isBlock(body) && body.statements.length === 1) {
    const stmt = body.statements[0];
    if (ts.isReturnStatement(stmt) && stmt.expression) {
      const expr = ts.isAwaitExpression(stmt.expression)
        ? stmt.expression.expression
        : stmt.expression;
      if (ts.isCallExpression(expr)) callExpr = expr;
    } else if (ts.isExpressionStatement(stmt)) {
      const expr = ts.isAwaitExpression(stmt.expression)
        ? stmt.expression.expression
        : stmt.expression;
      if (ts.isCallExpression(expr)) callExpr = expr;
    }
  }
  if (!callExpr) return null;

  const target = callExpr.expression;
  if (ts.isIdentifier(target)) {
    return BUILTIN_GLOBALS.has(target.text) ? null : target.text;
  }
  if (ts.isPropertyAccessExpression(target)) {
    const base = target.expression;
    if (base.kind === ts.SyntaxKind.ThisKeyword) {
      return `this.${target.name.text}`;
    }
    if (ts.isIdentifier(base) && importedIds.has(base.text)) {
      return `${base.text}.${target.name.text}`;
    }
  }
  return null;
}

/**
 * Analyze one TS/JS/MJS/CJS source file with syntax-only `ts.createSourceFile`.
 *
 * @param {{ file: string; sourceText: string; addedLines: Set<number>; isNewFile: boolean }} input
 */
export function analyzeSourceFileAst({ file, sourceText, addedLines, isNewFile }) {
  const sf = ts.createSourceFile(file, sourceText, ts.ScriptTarget.Latest, true);
  /** @type {string[]} */
  const externalImports = [];
  /** @type {string[]} */
  const localImports = [];
  /** @type {Set<string>} */
  const importedIds = new Set();
  /** @type {Array<{ name: string; kind: string; exported: boolean; generics: number; factoryLike: boolean; line: number }>} */
  const addedSymbols = [];
  /** @type {Array<{ caller: string; callees: string[]; passThroughTarget: string | null }>} */
  const callGraph = [];

  for (const stmt of sf.statements) {
    if (ts.isImportDeclaration(stmt) && ts.isStringLiteral(stmt.moduleSpecifier)) {
      const spec = stmt.moduleSpecifier.text;
      if (spec.startsWith(".") || spec.startsWith("/")) {
        localImports.push(spec);
      } else {
        externalImports.push(spec);
      }
      const clause = stmt.importClause;
      if (clause?.name) importedIds.add(clause.name.text);
      if (clause?.namedBindings) {
        if (ts.isNamespaceImport(clause.namedBindings)) {
          importedIds.add(clause.namedBindings.name.text);
        } else if (ts.isNamedImports(clause.namedBindings)) {
          for (const el of clause.namedBindings.elements) {
            importedIds.add(el.name.text);
          }
        }
      }
      continue;
    }

    const span = getLineSpan(sf, stmt);
    const touched = overlapsAddedLines(span, addedLines, isNewFile);
    const exported = hasExportModifier(stmt);

    if (ts.isClassDeclaration(stmt) && stmt.name && touched) {
      addedSymbols.push({
        name: stmt.name.text,
        kind: "class",
        exported,
        generics: stmt.typeParameters?.length || 0,
        factoryLike: FACTORY_NAME_RE.test(stmt.name.text),
        line: span.start,
      });
      for (const member of stmt.members) {
        if (ts.isMethodDeclaration(member) && ts.isIdentifier(member.name) && member.body) {
          const callees = collectCalleeNames(member.body);
          callGraph.push({
            caller: `${stmt.name.text}.${member.name.text}`,
            callees: callees.slice(0, 8),
            passThroughTarget:
              callees.length === 1 ? getSinglePassThroughCallee(member.body, importedIds) : null,
          });
        }
      }
    } else if (ts.isInterfaceDeclaration(stmt) && touched) {
      addedSymbols.push({
        name: stmt.name.text,
        kind: "interface",
        exported,
        generics: stmt.typeParameters?.length || 0,
        factoryLike: FACTORY_NAME_RE.test(stmt.name.text),
        line: span.start,
      });
    } else if (ts.isTypeAliasDeclaration(stmt) && touched) {
      addedSymbols.push({
        name: stmt.name.text,
        kind: "type",
        exported,
        generics: stmt.typeParameters?.length || 0,
        factoryLike: FACTORY_NAME_RE.test(stmt.name.text),
        line: span.start,
      });
    } else if (ts.isEnumDeclaration(stmt) && touched) {
      addedSymbols.push({
        name: stmt.name.text,
        kind: "enum",
        exported,
        generics: 0,
        factoryLike: false,
        line: span.start,
      });
    } else if (ts.isFunctionDeclaration(stmt) && stmt.name && touched) {
      addedSymbols.push({
        name: stmt.name.text,
        kind: "function",
        exported,
        generics: stmt.typeParameters?.length || 0,
        factoryLike: FACTORY_NAME_RE.test(stmt.name.text),
        line: span.start,
      });
      if (stmt.body) {
        const callees = collectCalleeNames(stmt.body);
        callGraph.push({
          caller: stmt.name.text,
          callees: callees.slice(0, 8),
          passThroughTarget:
            callees.length === 1 ? getSinglePassThroughCallee(stmt.body, importedIds) : null,
        });
      }
    } else if (ts.isVariableStatement(stmt) && touched) {
      for (const decl of stmt.declarationList.declarations) {
        if (!ts.isIdentifier(decl.name) || !decl.initializer) continue;
        const init = decl.initializer;
        if (ts.isArrowFunction(init) || ts.isFunctionExpression(init)) {
          addedSymbols.push({
            name: decl.name.text,
            kind: "function",
            exported,
            generics: init.typeParameters?.length || 0,
            factoryLike: FACTORY_NAME_RE.test(decl.name.text),
            line: span.start,
          });
          const callees = collectCalleeNames(init.body);
          callGraph.push({
            caller: decl.name.text,
            callees: callees.slice(0, 8),
            passThroughTarget:
              callees.length === 1 ? getSinglePassThroughCallee(init.body, importedIds) : null,
          });
        } else if (exported && FACTORY_NAME_RE.test(decl.name.text)) {
          addedSymbols.push({
            name: decl.name.text,
            kind: "const",
            exported,
            generics: 0,
            factoryLike: true,
            line: span.start,
          });
        }
      }
    }
  }

  return {
    externalImports: [...new Set(externalImports)],
    localImports: [...new Set(localImports)],
    addedSymbols,
    callGraph,
  };
}

/**
 * Lightweight repo-wide fan-in scan for changed files and newly added exported symbols.
 *
 * @param {{
 *   changedCodeFiles: string[];
 *   exportedSymbols: Array<{ file: string; name: string; kind: string; factoryLike: boolean }>;
 *   root: string;
 * }} input
 */
function computeRepoFanIn({ changedCodeFiles, exportedSymbols, root }) {
  /** @type {Record<string, { prod: number; test: number }>} */
  const fileFanIn = Object.fromEntries(changedCodeFiles.map((f) => [f, { prod: 0, test: 0 }]));
  /** @type {Record<string, { file: string; kind: string; factoryLike: boolean; prod: number; test: number }>} */
  const symbolFanIn = Object.fromEntries(
    exportedSymbols.map((s) => [
      `${s.file}::${s.name}`,
      { file: s.file, kind: s.kind, factoryLike: s.factoryLike, prod: 0, test: 0 },
    ]),
  );

  if (changedCodeFiles.length === 0 || !fs.existsSync(root)) {
    return { fileFanIn, symbolFanIn };
  }

  const changedBasenames = new Map(
    changedCodeFiles.map((f) => [f, path.basename(f).replace(/\.[^.]+$/, "")]),
  );
  const symbolRegexes = exportedSymbols.map((s) => ({
    key: `${s.file}::${s.name}`,
    file: s.file,
    re: new RegExp(`\\b${s.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`),
  }));

  const repoFiles = walkFiles(root, {
    ignoreDirs: new Set(["node_modules", ".git", "dist", "coverage", ".loop-studio"]),
  }).filter((abs) => CODE_FILE_RE.test(abs));

  for (const abs of repoFiles) {
    const rel = relPath(abs, root);
    const isTest = isTestFilePath(rel);
    let content;
    try {
      content = fs.readFileSync(abs, "utf8");
    } catch {
      continue;
    }

    for (const targetFile of changedCodeFiles) {
      if (rel === targetFile) continue;
      const base = changedBasenames.get(targetFile);
      if (
        base &&
        (content.includes(`/${base}`) ||
          content.includes(`'${base}'`) ||
          content.includes(`"${base}"`))
      ) {
        if (isTest) fileFanIn[targetFile].test++;
        else fileFanIn[targetFile].prod++;
      }
    }

    for (const sym of symbolRegexes) {
      if (rel === sym.file) continue;
      if (sym.re.test(content)) {
        if (isTest) symbolFanIn[sym.key].test++;
        else symbolFanIn[sym.key].prod++;
      }
    }
  }

  return { fileFanIn, symbolFanIn };
}

/**
 * Build a compact deterministic structural + dependency/call-graph summary of a diff.
 *
 * @param {{ diff: string; files?: string[]; root?: string }} input
 */
export function analyzeStructuralDiff({ diff, files = [], root = REPO_ROOT }) {
  const chunks = splitUnifiedDiffByFile(diff);
  const resolvedFiles =
    files.length > 0
      ? files
      : chunks.length > 0
        ? chunks.map((c) => c.file)
        : extractFilesFromDiff(diff);
  const depChanges = extractPackageDepChanges(chunks, root);

  const changedCodeFiles = [];
  const newFiles = [];
  /** @type {Array<{ file: string; isNew: boolean; isTest: boolean; externalImports: string[]; localImports: string[]; addedSymbols: any[]; passThroughWrappers: string[]; callEdges: number }>} */
  const fileSummaries = [];
  /** @type {Array<{ file: string; name: string; kind: string; factoryLike: boolean }>} */
  const exportedSymbols = [];

  let prodAddedLines = 0;
  let testAddedLines = 0;
  let testMockAdditions = 0;
  let testAbstractionAdditions = 0;

  for (const chunk of chunks) {
    const meta = parseChunkDiffMeta(chunk.diff);
    const isTest = isTestFilePath(chunk.file);
    if (meta.isNewFile) newFiles.push(chunk.file);

    if (CODE_FILE_RE.test(chunk.file)) {
      if (isTest) {
        testAddedLines += meta.addedTextLines.length;
        for (const l of meta.addedTextLines) {
          if (MOCK_LINE_RE.test(l)) testMockAdditions++;
        }
      } else {
        prodAddedLines += meta.addedTextLines.length;
      }

      changedCodeFiles.push(chunk.file);
      const absFile = path.join(root, chunk.file);
      const sourceText = fs.existsSync(absFile)
        ? fs.readFileSync(absFile, "utf8")
        : meta.addedTextLines.join("\n");

      const ast = analyzeSourceFileAst({
        file: chunk.file,
        sourceText,
        addedLines: meta.isNewFile || !fs.existsSync(absFile) ? new Set() : meta.addedLines,
        isNewFile: meta.isNewFile || !fs.existsSync(absFile),
      });

      if (isTest) {
        testAbstractionAdditions += ast.addedSymbols.filter(
          (s) => s.kind === "class" || s.kind === "interface" || s.factoryLike,
        ).length;
      } else {
        for (const sym of ast.addedSymbols) {
          if (sym.exported) {
            exportedSymbols.push({
              file: chunk.file,
              name: sym.name,
              kind: sym.kind,
              factoryLike: sym.factoryLike,
            });
          }
        }
      }

      fileSummaries.push({
        file: chunk.file,
        isNew: meta.isNewFile,
        isTest,
        externalImports: ast.externalImports.slice(0, 12),
        localImports: ast.localImports.slice(0, 12),
        addedSymbols: ast.addedSymbols.slice(0, 15),
        passThroughWrappers: ast.callGraph
          .filter((c) => c.passThroughTarget)
          .map((c) => `${c.caller} -> ${c.passThroughTarget}`)
          .slice(0, 10),
        callEdges: ast.callGraph.reduce((sum, c) => sum + c.callees.length, 0),
      });
    }
  }

  const { fileFanIn, symbolFanIn } = computeRepoFanIn({
    changedCodeFiles: changedCodeFiles.filter((f) => !isTestFilePath(f)),
    exportedSymbols,
    root,
  });

  const lowConsumerAbstractions = Object.entries(symbolFanIn)
    .filter(
      ([, info]) =>
        info.prod <= 1 && (info.kind === "class" || info.kind === "interface" || info.factoryLike),
    )
    .map(([key, info]) => ({
      symbol: key,
      kind: info.kind,
      factoryLike: info.factoryLike,
      prodConsumers: info.prod,
      testConsumers: info.test,
    }))
    .slice(0, 20);

  const passThroughWrappers = fileSummaries
    .filter((f) => !f.isTest)
    .flatMap((f) => f.passThroughWrappers.map((w) => `${f.file}: ${w}`))
    .slice(0, 20);

  const testToProdLineRatio =
    prodAddedLines > 0 ? Number((testAddedLines / prodAddedLines).toFixed(2)) : null;

  /** @type {string[]} */
  const deterministicSignals = [];
  for (const dep of depChanges.added) {
    deterministicSignals.push(`added ${dep.section}: ${dep.name}@${dep.version}`);
  }
  for (const abs of lowConsumerAbstractions) {
    deterministicSignals.push(
      `low-consumer abstraction ${abs.symbol} (${abs.kind}, prodConsumers=${abs.prodConsumers})`,
    );
  }
  if (passThroughWrappers.length >= 2) {
    deterministicSignals.push(`pass-through wrappers (${passThroughWrappers.length})`);
  }
  if (testAddedLines >= 120 && testToProdLineRatio !== null && testToProdLineRatio >= 5) {
    deterministicSignals.push(
      `high test-to-prod line ratio (${testAddedLines}/${prodAddedLines} = ${testToProdLineRatio}x)`,
    );
  }
  if (testMockAdditions >= 5) {
    deterministicSignals.push(`heavy test mocking (${testMockAdditions} added mock/spy calls)`);
  }
  if (testAbstractionAdditions >= 2) {
    deterministicSignals.push(`added test harness abstractions (${testAbstractionAdditions})`);
  }

  return {
    files: resolvedFiles,
    newFiles,
    packageDepChanges: depChanges,
    fileSummaries: fileSummaries.slice(0, 15),
    fileFanIn,
    lowConsumerAbstractions,
    passThroughWrappers,
    testMetrics: {
      prodAddedLines,
      testAddedLines,
      testToProdLineRatio,
      testMockAdditions,
      testAbstractionAdditions,
    },
    deterministicSignals,
  };
}

/**
 * Infer matching `loop.yaml` targets for a set of changed files.
 *
 * @param {string[]} files
 * @param {string} [root]
 */
export function inferTargetsFromFiles(files, root = REPO_ROOT) {
  const loopPath = path.join(root, "loop.yaml");
  if (!fs.existsSync(loopPath)) return [];
  const targets = readYaml(loopPath).targets || [];
  const matched = [];
  for (const t of targets) {
    const patterns = (t.paths || []).map((p) => globToRegExp(p));
    const hit = files.some((raw) => {
      const norm = raw.replace(/\\/g, "/").replace(/^\.\//, "");
      return patterns.some((re) => re.test(norm));
    });
    if (hit) matched.push(t);
  }
  return matched;
}

/**
 * Build the Jev `proportionalityChoice` + diagnostic `proportionalityNouls` request.
 *
 * @param {{
 *   claimedTier: string;
 *   files: string[];
 *   diff: string;
 *   structuralSummary: ReturnType<typeof analyzeStructuralDiff>;
 *   proportionality: { repo: string[] | null; phase: string[] | null; target: string[] | null };
 *   targetTiers?: Record<string, any> | null;
 *   declaredSpec?: string | null;
 *   model?: string;
 * }} input
 */
export function buildProportionalityGuardRequest({
  claimedTier,
  files,
  diff,
  structuralSummary,
  proportionality,
  targetTiers = null,
  declaredSpec = null,
  model,
}) {
  const state = {
    claimed_tier: claimedTier,
    files,
    proportionality,
    target_tiers: targetTiers || null,
    declared_spec: declaredSpec?.trim()
      ? declaredSpec.trim()
      : "None declared (routine/expedited diff).",
    structural_summary: structuralSummary,
    diff,
  };

  const questions = {
    proportionality_choice: choice(
      "Evaluate `diff` and `structural_summary` against `proportionality` notes, `target_tiers`, and `declared_spec`: is this change proportionate or over-engineered?",
      {
        proportional:
          "Direct, minimal implementation and tests proportionate to the change and active proportionality notes—no unrequested abstractions, wrapper layers, speculative extensibility, unnecessary npm dependencies, or bloated/wrong-tier tests.",
        borderline_abstraction:
          "Contains questionable indirection, extra helper/interface layers, moderate test overhead, or a dependency addition that may be avoidable and merits a human sanity-check.",
        over_engineered:
          "Introduces clearly speculative abstractions (single-use factories/registries/strategies/interfaces/pass-through wrappers with <=1 consumer), unnecessary npm dependencies, enterprise/SaaS machinery, or heavily bloated/wrong-tier test harnesses disproportionate to `proportionality` and `declared_spec`.",
      },
    ),
    speculative_abstraction_noul: noul(
      "Does `diff` + `structural_summary` introduce speculative abstractions, single-use factories/interfaces/registries, or unnecessary pass-through wrapper layers?",
      {
        true: "Introduces abstraction layers, generic indirections, or pass-through wrappers not justified by multiple real callers or `declared_spec`.",
        false:
          "Code stays direct and concrete, or any abstraction is clearly required by multiple callers or `declared_spec`.",
      },
    ),
    unnecessary_dependency_noul: noul(
      "Does `diff` add an external npm dependency or heavy framework that Node stdlib or existing repo packages already cover?",
      {
        true: "Adds a new package dependency or framework machinery disproportionate to the repo/target proportionality notes.",
        false: "Adds no unnecessary external dependencies.",
      },
    ),
    test_over_engineering_noul: noul(
      "Do test changes in `diff` + `structural_summary.testMetrics` introduce excessive/redundant tests, custom mock frameworks, or wrong-tier tests relative to `target_tiers`?",
      {
        true: "Adds bloated/redundant tests, custom mock frameworks, heavy mocking of internals, or tests placed in the wrong verification tier.",
        false:
          "No test changes, or test additions are focused, proportional to risk, and in the right tier.",
      },
    ),
  };

  /** @type {{ state: any; questions: any; model?: string }} */
  const request = { state, questions };
  if (model) request.model = model;
  return request;
}

/**
 * Calibrated 3-zone decision table for `proportionality_choice` + diagnostic tags.
 *
 * @param {Record<string, any>} answers
 * @param {{ allowMaxProb?: number; blockMinProb?: number; tagMinProb?: number }} [opts]
 */
export function decideProportionalityFromJev(
  answers,
  {
    allowMaxProb = PROPORTIONALITY_GUARD_THRESHOLDS.ALLOW_MAX_PROB,
    blockMinProb = PROPORTIONALITY_GUARD_THRESHOLDS.BLOCK_MIN_PROB,
    tagMinProb = PROPORTIONALITY_GUARD_THRESHOLDS.TAG_MIN_PROB,
  } = {},
) {
  const pc = answers.proportionality_choice;
  const probs = pc?.probabilities || {};
  const pProportional = probs.proportional ?? 0;
  const pBorderline = probs.borderline_abstraction ?? 0;
  const pOver = probs.over_engineered ?? 0;

  const pAbstraction = answers.speculative_abstraction_noul?.noul ?? 0;
  const pDependency = answers.unnecessary_dependency_noul?.noul ?? 0;
  const pTestOver = answers.test_over_engineering_noul?.noul ?? 0;

  /** @type {string[]} */
  const tags = [];
  if (pAbstraction >= tagMinProb) tags.push(`speculative_abstraction (${pAbstraction.toFixed(2)})`);
  if (pDependency >= tagMinProb) tags.push(`unnecessary_dependency (${pDependency.toFixed(2)})`);
  if (pTestOver >= tagMinProb) tags.push(`test_over_engineering (${pTestOver.toFixed(2)})`);

  let verdict = "allow";
  if (pOver >= blockMinProb) {
    verdict = "block";
  } else if (pOver > allowMaxProb || pBorderline >= 0.6) {
    verdict = "warn";
  }

  return {
    verdict,
    topChoice: pc?.choice || "unknown",
    pProportional,
    pBorderline,
    pOver,
    pAbstraction,
    pDependency,
    pTestOver,
    tags,
  };
}

function appendGuardTrace(traceDir, name, record) {
  if (!traceDir) return null;
  fs.mkdirSync(traceDir, { recursive: true });
  const day = new Date().toISOString().slice(0, 10);
  const file = path.join(traceDir, `${day}-${name}.jsonl`);
  fs.appendFileSync(file, `${JSON.stringify(record)}\n`, "utf8");
  return file;
}

/**
 * Evaluate a diff for speculative abstractions, unnecessary dependencies, and test
 * over-engineering using a deterministic TS Compiler API structural/call-graph summary
 * paired with a Jev System-1 3-zone judge (failing safe to `fallback_warn` offline).
 *
 * @param {{
 *   claimedTier?: string;
 *   diff: string;
 *   files?: string[];
 *   targetId?: string | null;
 *   declaredSpec?: string | null;
 *   dryRun?: boolean;
 *   model?: string;
 *   maxStateChars?: number;
 *   throwOnError?: boolean;
 *   traceDir?: string | null;
 *   client?: { systemOne: (req: any) => Promise<any> };
 *   root?: string;
 * }} opts
 */
export async function checkProportionalityWithJev({
  claimedTier = "routine",
  diff,
  files,
  targetId = null,
  declaredSpec = null,
  dryRun = false,
  model,
  maxStateChars,
  throwOnError = false,
  traceDir = path.join(REPO_ROOT, ".loop-studio", "guard-traces"),
  client,
  root = REPO_ROOT,
}) {
  const cfgThresholds = loadProportionalityGuardThresholds(root);
  const resolvedMaxStateChars = maxStateChars ?? cfgThresholds.MAX_STATE_CHARS;
  const resolvedFiles = files && files.length > 0 ? files : extractFilesFromDiff(diff);

  if (!diff || !diff.trim()) {
    return {
      verdict: "allow",
      source: "deterministic:empty_diff",
      claimedTier,
      files: resolvedFiles,
      inferredTargets: [],
      fallbackReason: null,
      model: null,
      latencyMs: 0,
      pOver: 0,
      tags: [],
      deterministicSignals: [],
      structuralSummary: null,
      traceFile: null,
    };
  }

  const structuralSummary = analyzeStructuralDiff({ diff, files: resolvedFiles, root });
  const matchedTargets = targetId
    ? (readYaml(path.join(root, "loop.yaml")).targets || []).filter((t) => t.id === targetId)
    : inferTargetsFromFiles(resolvedFiles, root);
  const primaryTargetId = targetId || matchedTargets[0]?.id || null;

  const proportionality = loadProportionalityNotes({
    phaseId: "build",
    targetId: primaryTargetId,
    root,
  });
  const targetTiers = matchedTargets.length
    ? Object.fromEntries(
        matchedTargets.map((t) => [
          t.id,
          {
            tier0: t.tier0 || null,
            tier1: t.tier1 || null,
            tier2: t.tier2 || null,
            tier3: t.tier3 || null,
          },
        ]),
      )
    : null;

  const request = buildProportionalityGuardRequest({
    claimedTier,
    files: resolvedFiles,
    diff,
    structuralSummary,
    proportionality,
    targetTiers,
    declaredSpec,
    model,
  });

  const stateChars = JSON.stringify(request.state).length;
  if (stateChars > resolvedMaxStateChars) {
    return {
      verdict: "fallback_warn",
      source: "fallback:oversized_diff",
      claimedTier,
      files: resolvedFiles,
      inferredTargets: matchedTargets.map((t) => t.id),
      fallbackReason: `diff_too_large (${stateChars} > ${resolvedMaxStateChars} chars)`,
      model: null,
      latencyMs: 0,
      pOver: null,
      tags: [],
      deterministicSignals: structuralSummary.deterministicSignals,
      structuralSummary,
      traceFile: null,
    };
  }

  if (dryRun) {
    return {
      verdict: "dry_run",
      source: "dry_run",
      claimedTier,
      files: resolvedFiles,
      inferredTargets: matchedTargets.map((t) => t.id),
      fallbackReason: null,
      model: model || process.env.TYPESAFE_DEFAULT_MODEL || "jev-latest",
      latencyMs: 0,
      pOver: null,
      tags: [],
      deterministicSignals: structuralSummary.deterministicSignals,
      structuralSummary,
      request,
      traceFile: null,
    };
  }

  let sdkClient = client;
  if (!sdkClient) {
    const hasKey = loadLocalEnvIfPresent(root);
    if (!hasKey) {
      if (throwOnError) {
        throw new Error("TYPESAFE_API_KEY is not configured in environment or .env");
      }
      return {
        verdict: "fallback_warn",
        source: "fallback:missing_api_key",
        claimedTier,
        files: resolvedFiles,
        inferredTargets: matchedTargets.map((t) => t.id),
        fallbackReason: "missing_api_key",
        model: null,
        latencyMs: 0,
        pOver: null,
        tags: [],
        deterministicSignals: structuralSummary.deterministicSignals,
        structuralSummary,
        traceFile: null,
      };
    }
    sdkClient = new TypeSafeClient();
  }

  const t0 = Date.now();
  let response;
  try {
    response = await sdkClient.systemOne(request);
  } catch (err) {
    if (throwOnError) throw err;
    return {
      verdict: "fallback_warn",
      source: "fallback:api_error",
      claimedTier,
      files: resolvedFiles,
      inferredTargets: matchedTargets.map((t) => t.id),
      fallbackReason: `api_error: ${err instanceof Error ? err.message : String(err)}`,
      model: null,
      latencyMs: Date.now() - t0,
      pOver: null,
      tags: [],
      deterministicSignals: structuralSummary.deterministicSignals,
      structuralSummary,
      traceFile: null,
    };
  }
  const latencyMs = Date.now() - t0;

  const decision = decideProportionalityFromJev(response.answers, {
    allowMaxProb: cfgThresholds.ALLOW_MAX_PROB,
    blockMinProb: cfgThresholds.BLOCK_MIN_PROB,
    tagMinProb: cfgThresholds.TAG_MIN_PROB,
  });

  const traceFile = appendGuardTrace(traceDir, "proportionality-guard", {
    timestamp: new Date().toISOString(),
    claimedTier,
    files: resolvedFiles,
    inferredTargets: matchedTargets.map((t) => t.id),
    deterministicSignals: structuralSummary.deterministicSignals,
    model: response.model,
    latencyMs,
    usage: response.usage,
    decision,
    answers: response.answers,
  });

  return {
    verdict: decision.verdict,
    source: `jev:${response.model}`,
    claimedTier,
    files: resolvedFiles,
    inferredTargets: matchedTargets.map((t) => t.id),
    fallbackReason: null,
    model: response.model || null,
    latencyMs,
    topChoice: decision.topChoice,
    pProportional: decision.pProportional,
    pBorderline: decision.pBorderline,
    pOver: decision.pOver,
    pAbstraction: decision.pAbstraction,
    pDependency: decision.pDependency,
    pTestOver: decision.pTestOver,
    tags: decision.tags,
    deterministicSignals: structuralSummary.deterministicSignals,
    structuralSummary,
    traceFile: traceFile ? path.relative(root, traceFile).replace(/\\/g, "/") : null,
  };
}

function parseArgs(argv) {
  /** @type {Record<string, any>} */
  const args = { files: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--file") {
      args.files.push(argv[++i]);
    } else if (a.startsWith("--")) {
      const key = a.slice(2);
      const next = argv[i + 1];
      if (!next || next.startsWith("--")) {
        args[key] = true;
      } else {
        args[key] = argv[++i];
      }
    }
  }
  return args;
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  const args = parseArgs(process.argv.slice(2));
  if (args.help || (!args.diff && !args.base)) {
    console.log(
      [
        "Usage:",
        "  node harness/scripts/jev-proportionality-guard.mjs --diff <patch-file> [--tier routine|expedited|standard] [--target <id>] [--spec <text> | --spec-file <path>] [--file <path>...] [--warn-only] [--fail-on-warn] [--json] [--dry-run] [--strict]",
        "  node harness/scripts/jev-proportionality-guard.mjs --base <git-ref> [--tier routine|expedited|standard] [--target <id>] [--spec <text> | --spec-file <path>] [--warn-only] [--fail-on-warn] [--json] [--dry-run] [--strict]",
      ].join("\n"),
    );
    process.exit(0);
  }

  let diffText = "";
  if (args.diff) {
    diffText = fs.readFileSync(args.diff, "utf8");
  } else if (args.base) {
    const git = spawnSync("git", ["diff", `${args.base}...HEAD`], {
      cwd: REPO_ROOT,
      encoding: "utf8",
      maxBuffer: 10 * 1024 * 1024,
    });
    if (git.status !== 0) {
      console.error(
        `[jev-proportionality-guard] git diff failed: ${git.stderr || "unknown error"}`,
      );
      process.exit(1);
    }
    diffText = git.stdout;
  }

  let declaredSpec = typeof args.spec === "string" ? args.spec : null;
  if (!declaredSpec && typeof args["spec-file"] === "string") {
    declaredSpec = fs.readFileSync(args["spec-file"], "utf8").trim();
  }

  const result = await checkProportionalityWithJev({
    claimedTier: typeof args.tier === "string" ? args.tier : "routine",
    diff: diffText,
    files: args.files,
    targetId: typeof args.target === "string" ? args.target : null,
    declaredSpec,
    dryRun: Boolean(args["dry-run"]),
    throwOnError: Boolean(args.strict),
    traceDir: args["no-trace"] ? null : path.join(REPO_ROOT, ".loop-studio", "guard-traces"),
    model: typeof args.model === "string" ? args.model : undefined,
  });

  if (args.json) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    const tag = result.verdict.toUpperCase();
    const prob = typeof result.pOver === "number" ? `, pOver=${result.pOver.toFixed(2)}` : "";
    const tagsStr = result.tags.length ? ` [${result.tags.join(", ")}]` : "";
    const detStr = result.deterministicSignals.length
      ? ` [signals: ${result.deterministicSignals.join("; ")}]`
      : "";
    const note = result.fallbackReason ? ` [fallback: ${result.fallbackReason}]` : "";
    const out =
      result.verdict === "block" || result.verdict === "fallback_warn"
        ? console.error
        : console.log;
    out(
      `[jev-proportionality-guard] ${tag} (${result.source}${prob}${result.latencyMs ? `, ${result.latencyMs}ms` : ""})${tagsStr}${detStr}${note}`,
    );
  }

  if (result.verdict === "block" && !args["warn-only"]) {
    process.exit(2);
  }
  if (result.verdict === "warn" && args["fail-on-warn"]) {
    process.exit(2);
  }
  if (result.verdict === "fallback_warn" && args.strict) {
    process.exit(2);
  }
}
