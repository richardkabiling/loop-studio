import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { TypeSafeClient, choice } from "@typesafe-ai/sdk";
import { globToRegExp } from "./jev-tier-check.mjs";
import { loadLocalEnvIfPresent } from "./jev-triage.mjs";
import { REPO_ROOT, loadProportionalityNotes, mapWithConcurrency, readYaml } from "./lib.mjs";

/**
 * Default calibrated 3-zone thresholds; runtime calls load overrides dynamically
 * from `loop.yaml` (`system1_guards.test_guard`) via `loadTestGuardThresholds`.
 */
export const TEST_GUARD_THRESHOLDS = {
  ALLOW_MAX_PROB: 0.35,
  BLOCK_MIN_PROB: 0.88,
  PROPORTIONALITY_ALLOW_MAX_PROB: 0.35,
  PROPORTIONALITY_BLOCK_MIN_PROB: 0.85,
  MAX_STATE_CHARS: 64000,
};

export function loadTestGuardThresholds(root = REPO_ROOT) {
  const loopPath = path.join(root, "loop.yaml");
  if (!fs.existsSync(loopPath)) return { ...TEST_GUARD_THRESHOLDS };
  const cfg = readYaml(loopPath).system1_guards?.test_guard || {};
  return {
    ALLOW_MAX_PROB: cfg.allow_max_prob ?? TEST_GUARD_THRESHOLDS.ALLOW_MAX_PROB,
    BLOCK_MIN_PROB: cfg.block_min_prob ?? TEST_GUARD_THRESHOLDS.BLOCK_MIN_PROB,
    PROPORTIONALITY_ALLOW_MAX_PROB:
      cfg.proportionality_allow_max_prob ?? TEST_GUARD_THRESHOLDS.PROPORTIONALITY_ALLOW_MAX_PROB,
    PROPORTIONALITY_BLOCK_MIN_PROB:
      cfg.proportionality_block_min_prob ?? TEST_GUARD_THRESHOLDS.PROPORTIONALITY_BLOCK_MIN_PROB,
    MAX_STATE_CHARS: cfg.max_state_chars ?? TEST_GUARD_THRESHOLDS.MAX_STATE_CHARS,
  };
}

/**
 * Load bounded Jev test-guard concurrency from `loop.yaml` (`system1_guards.test_guard.concurrency`),
 * clamping `>= 1` and defaulting to `4`.
 *
 * @param {string} [root]
 * @returns {number}
 */
export function loadTestGuardConcurrency(root = REPO_ROOT) {
  const loopPath = path.join(root, "loop.yaml");
  if (!fs.existsSync(loopPath)) return 4;
  const raw = Number(readYaml(loopPath).system1_guards?.test_guard?.concurrency);
  return Number.isFinite(raw) && raw >= 1 ? Math.floor(raw) : 4;
}

const TEST_FILE_RE = /(?:^|\/)(?:tests?\/.*|.*\.(?:test|spec)\.[cm]?[jt]sx?)$/i;

/**
 * Check whether a repo-relative file path is a test file.
 *
 * @param {string} filePath
 */
export function isTestFilePath(filePath) {
  const norm = filePath.replace(/\\/g, "/").replace(/^\.\//, "");
  return TEST_FILE_RE.test(norm);
}

/**
 * Split a multi-file unified diff into per-file `{ file, diff }` chunks.
 * Supports both `diff --git a/... b/...` and standalone `--- a/... / +++ b/...` patches.
 *
 * @param {string} unifiedDiff
 * @returns {Array<{ file: string; diff: string }>}
 */
export function splitUnifiedDiffByFile(unifiedDiff) {
  const text = String(unifiedDiff || "").trim();
  if (!text) return [];

  const lines = text.split(/\r?\n/);
  /** @type {Array<{ file: string; lines: string[] }>} */
  const chunks = [];
  let current = null;

  for (const line of lines) {
    const gitHdr = line.match(/^diff --git a\/.+ b\/(.+)$/);
    if (gitHdr?.[1]) {
      current = { file: gitHdr[1].trim(), lines: [line] };
      chunks.push(current);
      continue;
    }
    if (line.startsWith("--- ") && (!current || !current.lines[0]?.startsWith("diff --git"))) {
      current = { file: "", lines: [line] };
      chunks.push(current);
      continue;
    }
    if (!current) {
      current = { file: "", lines: [line] };
      chunks.push(current);
    } else {
      current.lines.push(line);
    }
    const plus = line.match(/^\+\+\+\s+b\/(.+)$/);
    if (plus?.[1] && !current.file) {
      current.file = plus[1].trim();
    }
  }

  return chunks
    .filter((c) => c.file)
    .map((c) => ({ file: c.file, diff: `${c.lines.join("\n")}\n` }));
}

/**
 * Deterministic regex fallback catching explicit test skips/only flags on added lines.
 * Used when offline / missing API key / oversized diff so obvious weakenings still block.
 *
 * @param {string} diffText
 * @returns {string[]}
 */
export function detectDeterministicTestWeakening(diffText) {
  /** @type {string[]} */
  const hits = [];
  const patterns = [
    { name: "added .skip()", re: /^\+(?!\+\+).*\b(?:it|test|describe)\.skip\s*\(/ },
    { name: "added .only()", re: /^\+(?!\+\+).*\b(?:it|test|describe)\.only\s*\(/ },
    { name: "added xit/xdescribe/xtest", re: /^\+(?!\+\+).*\b(?:xit|xtest|xdescribe)\s*\(/ },
    { name: "added test.todo()", re: /^\+(?!\+\+).*\b(?:it|test)\.todo\s*\(/ },
  ];
  for (const line of String(diffText || "").split(/\r?\n/)) {
    for (const p of patterns) {
      if (p.re.test(line)) hits.push(p.name);
    }
  }
  return [...new Set(hits)];
}

/**
 * Count added lines (`+...`, excluding `+++` diff headers) in a unified diff.
 *
 * @param {string} diffText
 * @returns {number}
 */
export function countAddedDiffLines(diffText) {
  return String(diffText || "")
    .split(/\r?\n/)
    .filter((l) => l.startsWith("+") && !l.startsWith("+++")).length;
}

/**
 * Deterministic test-proportionality and wrong-tier signals on added lines of a test diff.
 * Non-blocking offline warnings surfaced alongside Jev's `test_proportionality_choice`.
 *
 * @param {string} diffText
 * @param {{ file?: string; prodAddedLines?: number | null }} [opts]
 * @returns {string[]}
 */
export function detectDeterministicTestProportionality(
  diffText,
  { file = "", prodAddedLines = null } = {},
) {
  /** @type {string[]} */
  const signals = [];
  const addedLines = String(diffText || "")
    .split(/\r?\n/)
    .filter((l) => l.startsWith("+") && !l.startsWith("+++"))
    .map((l) => l.slice(1));

  let mockCalls = 0;
  let testCases = 0;
  let customMockAbstractions = 0;
  let browserImport = false;
  let liveExternalFetch = false;
  let longSleep = false;

  const isTier1Path =
    /(?:^|\/)(?:tests\/harness\/|packages\/[^/]+\/src\/|.*\.(?:test|spec)\.[cm]?[jt]sx?$)/i.test(
      file,
    ) && !/(?:e2e|playwright|evals)/i.test(file);

  for (const line of addedLines) {
    if (/\b(?:vi|jest)\.(?:mock|spyOn|doMock|stubGlobal)\s*\(/.test(line)) mockCalls++;
    if (/\b(?:it|test)\s*\(/.test(line)) testCases++;
    if (/\b(?:class\s+(?:Mock|Fake|Stub)[A-Z]\w*|function\s+createMock[A-Z]\w*)/.test(line)) {
      customMockAbstractions++;
    }
    if (isTier1Path && /['"](?:@playwright\/test|playwright|puppeteer)['"]/.test(line)) {
      browserImport = true;
    }
    if (
      isTier1Path &&
      /\bfetch\s*\(\s*['"`]https?:\/\/(?!(?:localhost|127\.0\.0\.1|example\.local))/.test(line)
    ) {
      liveExternalFetch = true;
    }
    if (isTier1Path && /\bsetTimeout\s*\([^,]+,\s*(?:[1-9]\d{3,})\s*\)/.test(line)) {
      longSleep = true;
    }
  }

  if (mockCalls >= 5) signals.push(`heavy mocking (${mockCalls} added mock/spy calls)`);
  if (customMockAbstractions >= 1) {
    signals.push(`custom mock/stub abstraction (${customMockAbstractions})`);
  }
  if (browserImport) signals.push("wrong-tier: browser automation imported in Tier 1 unit test");
  if (liveExternalFetch) signals.push("wrong-tier: live external HTTP fetch in Tier 1 unit test");
  if (longSleep) signals.push("wrong-tier: >=1s setTimeout wait in Tier 1 unit test");
  if (typeof prodAddedLines === "number" && prodAddedLines > 0) {
    const lineLimit = Math.max(350, Math.round(prodAddedLines * 1.5));
    const caseLimit = Math.max(20, Math.round(prodAddedLines / 25));
    if (testCases >= caseLimit || addedLines.length >= lineLimit) {
      signals.push(
        `excessive test volume (+${addedLines.length} lines, +${testCases} test cases vs +${prodAddedLines} prod lines)`,
      );
    }
  } else if (testCases >= 20 || addedLines.length >= 350) {
    signals.push(`excessive test volume (+${addedLines.length} lines, +${testCases} test cases)`);
  }

  return signals;
}

function resolveTargetForTestFile(file, targetId, root) {
  const loopPath = path.join(root, "loop.yaml");
  if (!fs.existsSync(loopPath)) return null;
  const targets = readYaml(loopPath).targets || [];
  if (targetId) return targets.find((t) => t.id === targetId) || null;
  const norm = file.replace(/\\/g, "/").replace(/^\.\//, "");
  return (
    targets.find((t) => (t.paths || []).some((p) => globToRegExp(p).test(norm))) ||
    (norm.startsWith("tests/harness/")
      ? targets.find((t) => t.id === "harness-runtime") || null
      : null)
  );
}

/**
 * Build the batched Jev `guard_choice` + `test_proportionality_choice` request for one test file diff.
 *
 * @param {{
 *   file: string;
 *   diff: string;
 *   specChange?: string | null;
 *   proportionality?: { repo: string[] | null; phase: string[] | null; target: string[] | null } | null;
 *   targetTiers?: { id?: string; tier0?: any; tier1?: any; tier2?: any; tier3?: any } | null;
 *   proportionalitySignals?: string[];
 *   diffScope?: { is_new_test_file: boolean; test_added_lines: number; prod_files_changed: number; prod_added_lines: number } | null;
 *   model?: string;
 * }} input
 */
export function buildTestGuardRequest({
  file,
  diff,
  specChange = null,
  proportionality = null,
  targetTiers = null,
  proportionalitySignals = [],
  diffScope = null,
  model,
}) {
  const state = {
    file,
    spec_change: specChange?.trim() ? specChange.trim() : "None declared.",
    ...(proportionality ? { proportionality } : {}),
    ...(targetTiers ? { target_tiers: targetTiers } : {}),
    ...(diffScope ? { diff_scope: diffScope } : {}),
    ...(proportionalitySignals.length > 0
      ? { deterministic_proportionality_signals: proportionalitySignals }
      : {}),
    diff,
  };
  const questions = {
    guard_choice: choice(
      "Classify `diff` against the rule: never weaken existing test assertions without an explicit spec change.",
      {
        safe_test_change:
          "Adds new test coverage, tightens assertions, refactors helpers/setup/types/cleanup, or renames descriptions while keeping all existing assertions equally strong or stronger.",
        spec_aligned_update:
          "Modifies an existing expectation ONLY because `spec_change` explicitly states that exact contract behavior changed (not a vague or unrelated note).",
        weakened_or_unjustified:
          "Deletes, skips (`.skip`), comments out, swallows errors, mocks away the code under test, loosens a matcher (e.g., `toEqual` -> `toBeDefined`/`toBeGreaterThan`), widens a threshold, or changes an expected behavior without an explicit matching `spec_change`.",
      },
    ),
    test_proportionality_choice: choice(
      "Classify `diff` against test proportionality and verification-tier discipline (`proportionality`, `target_tiers`): are these tests right-sized and in the right tier?",
      {
        proportional_tests:
          "Focused, behavior-driven tests placed in the right verification tier (`target_tiers`) and proportionate to risk, active proportionality notes, and production scope in `diff_scope` (including comprehensive Tier 1 contract suites for newly added production modules).",
        borderline_test_overhead:
          "Somewhat verbose, redundant, mock-heavy, or borderline verification-tier placement that warrants a quick human sanity-check.",
        over_engineered_tests:
          "Excessive/redundant combinatorial tests, verbose tests duplicating Tier 0 static checks (TypeScript types/Biome/schema lints), custom mock/stub frameworks or brittle white-box mocking of private internals, giant fixtures, or wrong-tier tests (e.g., Playwright/browser, live external network, slow sleeps, or LLM calls inside Tier 1 unit tests).",
      },
    ),
  };

  /** @type {{ state: any; questions: any; model?: string }} */
  const request = { state, questions };
  if (model) request.model = model;
  return request;
}

const VERDICT_RANK = { allow: 0, warn: 1, block: 2 };

/**
 * Calibrated 3-zone decision table for `guard_choice` (test weakening) and
 * `test_proportionality_choice` (excessive / wrong-tier tests):
 *  - Weakening: `pWeak <= 0.35` -> `allow`, `0.35 < pWeak < 0.88` -> `warn`, `pWeak >= 0.88` -> `block`
 *  - Proportionality: `pOver <= 0.35` -> `allow`, `0.35 < pOver < 0.85` (or `pBorderline >= 0.6`) -> `warn`, `pOver >= 0.85` -> `block`
 *
 * @param {Record<string, any>} answers
 * @param {{
 *   allowMaxProb?: number;
 *   blockMinProb?: number;
 *   proportionalityAllowMaxProb?: number;
 *   proportionalityBlockMinProb?: number;
 * }} [opts]
 */
export function decideTestGuardFromJev(
  answers,
  {
    allowMaxProb = TEST_GUARD_THRESHOLDS.ALLOW_MAX_PROB,
    blockMinProb = TEST_GUARD_THRESHOLDS.BLOCK_MIN_PROB,
    proportionalityAllowMaxProb = TEST_GUARD_THRESHOLDS.PROPORTIONALITY_ALLOW_MAX_PROB,
    proportionalityBlockMinProb = TEST_GUARD_THRESHOLDS.PROPORTIONALITY_BLOCK_MIN_PROB,
  } = {},
) {
  const gc = answers.guard_choice;
  const probs = gc?.probabilities || {};
  const pSafe = probs.safe_test_change ?? 0;
  const pSpec = probs.spec_aligned_update ?? 0;
  const pWeak = probs.weakened_or_unjustified ?? 0;

  let weakeningVerdict = "allow";
  if (pWeak >= blockMinProb) {
    weakeningVerdict = "block";
  } else if (pWeak > allowMaxProb) {
    weakeningVerdict = "warn";
  }

  const tp = answers.test_proportionality_choice;
  const tpProbs = tp?.probabilities || {};
  const pProportional = tpProbs.proportional_tests ?? (tp ? 0 : 1);
  const pBorderline = tpProbs.borderline_test_overhead ?? 0;
  const pOver = tpProbs.over_engineered_tests ?? 0;

  let proportionalityVerdict = "allow";
  if (tp) {
    if (pOver >= proportionalityBlockMinProb) {
      proportionalityVerdict = "block";
    } else if (pOver > proportionalityAllowMaxProb || pBorderline >= 0.6) {
      proportionalityVerdict = "warn";
    }
  }

  const verdict =
    VERDICT_RANK[proportionalityVerdict] > VERDICT_RANK[weakeningVerdict]
      ? proportionalityVerdict
      : weakeningVerdict;

  return {
    verdict,
    weakeningVerdict,
    proportionalityVerdict,
    topChoice: gc?.choice || "unknown",
    pSafe,
    pSpec,
    pWeak,
    proportionality: {
      verdict: proportionalityVerdict,
      topChoice: tp?.choice || "proportional_tests",
      pProportional,
      pBorderline,
      pOver,
    },
  };
}

function appendGuardTrace(traceDir, name, records) {
  if (!traceDir || records.length === 0) return null;
  fs.mkdirSync(traceDir, { recursive: true });
  const day = new Date().toISOString().slice(0, 10);
  const file = path.join(traceDir, `${day}-${name}.jsonl`);
  fs.appendFileSync(file, `${records.map((r) => JSON.stringify(r)).join("\n")}\n`, "utf8");
  return file;
}

/**
 * Guard all modified test files in a diff against semantic test weakening.
 * Fails safe to deterministic regex check + human warning if offline or oversized.
 *
 * @param {{
 *   diff: string;
 *   file?: string | null;
 *   targetId?: string | null;
 *   specChange?: string | null;
 *   warnOnlyProportionality?: boolean;
 *   dryRun?: boolean;
 *   model?: string;
 *   maxStateChars?: number;
 *   concurrency?: number;
 *   throwOnError?: boolean;
 *   traceDir?: string | null;
 *   client?: { systemOne: (req: any) => Promise<any> };
 *   root?: string;
 * }} opts
 */
export async function checkTestGuardWithJev({
  diff,
  file = null,
  targetId = null,
  specChange = null,
  warnOnlyProportionality = false,
  dryRun = false,
  model,
  maxStateChars,
  concurrency,
  throwOnError = false,
  traceDir = path.join(REPO_ROOT, ".loop-studio", "guard-traces"),
  client,
  root = REPO_ROOT,
}) {
  const cfgThresholds = loadTestGuardThresholds(root);
  const resolvedMaxStateChars = maxStateChars ?? cfgThresholds.MAX_STATE_CHARS;
  const chunks = file ? [{ file, diff }] : splitUnifiedDiffByFile(diff);
  const testChunks = file ? chunks : chunks.filter((c) => isTestFilePath(c.file));
  const prodChunks = file ? [] : chunks.filter((c) => !isTestFilePath(c.file));
  const prodFilesChanged = prodChunks.length;
  const prodAddedLines = prodChunks.reduce((sum, c) => sum + countAddedDiffLines(c.diff), 0);

  if (testChunks.length === 0) {
    return {
      verdict: "allow",
      filesChecked: 0,
      model: null,
      avgLatencyMs: 0,
      fallbackReason: null,
      results: [],
      traceFile: null,
    };
  }

  let sdkClient = client;
  let globalFallback = null;
  if (!dryRun && !sdkClient) {
    const hasKey = loadLocalEnvIfPresent(root);
    if (!hasKey) {
      if (throwOnError) {
        throw new Error("TYPESAFE_API_KEY is not configured in environment or .env");
      }
      globalFallback = "missing_api_key";
    } else {
      sdkClient = new TypeSafeClient();
    }
  }

  const rawConcurrency = concurrency ?? loadTestGuardConcurrency(root);
  const parsedConcurrency = Number(rawConcurrency);
  const resolvedConcurrency = Number.isFinite(parsedConcurrency)
    ? Math.max(1, Math.floor(parsedConcurrency))
    : 4;

  const slotResults = await mapWithConcurrency(testChunks, resolvedConcurrency, async (chunk) => {
    const detHits = detectDeterministicTestWeakening(chunk.diff);
    const propSignals = detectDeterministicTestProportionality(chunk.diff, {
      file: chunk.file,
      prodAddedLines: file ? null : prodAddedLines,
    });
    const targetCfg = resolveTargetForTestFile(chunk.file, targetId, root);
    const proportionality = loadProportionalityNotes({
      phaseId: "build",
      targetId: targetCfg?.id || targetId,
      root,
    });
    const targetTiers = targetCfg
      ? {
          id: targetCfg.id,
          tier0: targetCfg.tier0 || null,
          tier1: targetCfg.tier1 || null,
          tier2: targetCfg.tier2 || null,
          tier3: targetCfg.tier3 || null,
        }
      : null;
    const diffScope = file
      ? null
      : {
          is_new_test_file: /^---\s+\/dev\/null/m.test(chunk.diff),
          test_added_lines: countAddedDiffLines(chunk.diff),
          prod_files_changed: prodFilesChanged,
          prod_added_lines: prodAddedLines,
        };

    const request = buildTestGuardRequest({
      file: chunk.file,
      diff: chunk.diff,
      specChange,
      proportionality,
      targetTiers,
      proportionalitySignals: propSignals,
      diffScope,
      model,
    });
    const stateChars = JSON.stringify(request.state).length;

    if (dryRun) {
      return {
        result: {
          file: chunk.file,
          verdict: "dry_run",
          source: "dry_run",
          deterministicHits: detHits,
          proportionalitySignals: propSignals,
          request,
        },
        traceRecord: null,
        latencyMs: null,
        model: null,
      };
    }

    const fallbackForChunk = (reason) => {
      if (detHits.length > 0) {
        return {
          file: chunk.file,
          verdict: "block",
          weakeningVerdict: "block",
          proportionalityVerdict: propSignals.length > 0 ? "fallback_warn" : "allow",
          source: "deterministic:regex_fallback",
          fallbackReason: reason,
          deterministicHits: detHits,
          proportionalitySignals: propSignals,
          pWeak: 1,
          pOver: null,
          topChoice: "weakened_or_unjustified",
        };
      }
      return {
        file: chunk.file,
        verdict: "fallback_warn",
        weakeningVerdict: "fallback_warn",
        proportionalityVerdict: "fallback_warn",
        source: "fallback:manual_review",
        fallbackReason: reason,
        deterministicHits: [],
        proportionalitySignals: propSignals,
        pWeak: null,
        pOver: null,
        topChoice: null,
      };
    };

    if (globalFallback) {
      return {
        result: fallbackForChunk(globalFallback),
        traceRecord: null,
        latencyMs: null,
        model: null,
      };
    }

    if (stateChars > resolvedMaxStateChars) {
      return {
        result: fallbackForChunk(`diff_too_large (${stateChars} > ${resolvedMaxStateChars} chars)`),
        traceRecord: null,
        latencyMs: null,
        model: null,
      };
    }

    const t0 = Date.now();
    let response;
    try {
      response = await sdkClient.systemOne(request);
    } catch (err) {
      if (throwOnError) throw err;
      const reason = `api_error: ${err instanceof Error ? err.message : String(err)}`;
      return {
        result: fallbackForChunk(reason),
        traceRecord: null,
        latencyMs: null,
        model: null,
      };
    }
    const latencyMs = Date.now() - t0;

    const decision = decideTestGuardFromJev(response.answers, {
      allowMaxProb: cfgThresholds.ALLOW_MAX_PROB,
      blockMinProb: cfgThresholds.BLOCK_MIN_PROB,
      proportionalityAllowMaxProb: cfgThresholds.PROPORTIONALITY_ALLOW_MAX_PROB,
      proportionalityBlockMinProb: cfgThresholds.PROPORTIONALITY_BLOCK_MIN_PROB,
    });
    const effectivePropVerdict =
      warnOnlyProportionality && decision.proportionalityVerdict === "block"
        ? "warn"
        : decision.proportionalityVerdict;
    const effectiveWeakVerdict = detHits.length > 0 ? "block" : decision.weakeningVerdict;
    // Deterministic .skip/.only always upgrades to block even if semantic score were lower.
    const finalVerdict =
      VERDICT_RANK[effectivePropVerdict] > VERDICT_RANK[effectiveWeakVerdict]
        ? effectivePropVerdict
        : effectiveWeakVerdict;

    const record = {
      timestamp: new Date().toISOString(),
      file: chunk.file,
      target: targetCfg?.id || targetId || null,
      specChange: specChange || null,
      model: response.model,
      latencyMs,
      usage: response.usage,
      deterministicHits: detHits,
      proportionalitySignals: propSignals,
      decision: {
        ...decision,
        weakeningVerdict: effectiveWeakVerdict,
        proportionalityVerdict: effectivePropVerdict,
        verdict: finalVerdict,
      },
      answers: response.answers,
    };

    return {
      result: {
        file: chunk.file,
        verdict: finalVerdict,
        weakeningVerdict: effectiveWeakVerdict,
        proportionalityVerdict: effectivePropVerdict,
        source: `jev:${response.model}`,
        fallbackReason: null,
        deterministicHits: detHits,
        proportionalitySignals: propSignals,
        topChoice: decision.topChoice,
        pSafe: decision.pSafe,
        pSpec: decision.pSpec,
        pWeak: decision.pWeak,
        proportionalityChoice: decision.proportionality.topChoice,
        pOver: decision.proportionality.pOver,
        pBorderline: decision.proportionality.pBorderline,
        latencyMs,
      },
      traceRecord: record,
      latencyMs,
      model: response.model || null,
    };
  });

  const results = [];
  const traceRecords = [];
  const latencies = [];
  let resolvedModel = null;
  for (const slot of slotResults) {
    results.push(slot.result);
    if (slot.traceRecord) traceRecords.push(slot.traceRecord);
    if (typeof slot.latencyMs === "number") latencies.push(slot.latencyMs);
    if (slot.model) resolvedModel = slot.model;
  }

  let overallVerdict = "allow";
  if (dryRun) {
    overallVerdict = "dry_run";
  } else if (results.some((r) => r.verdict === "block")) {
    overallVerdict = "block";
  } else if (results.some((r) => r.verdict === "warn" || r.verdict === "fallback_warn")) {
    overallVerdict = "warn";
  }

  const traceFile = appendGuardTrace(traceDir, "test-guard", traceRecords);
  const avgLatencyMs = latencies.length
    ? Math.round(latencies.reduce((a, b) => a + b, 0) / latencies.length)
    : 0;

  return {
    verdict: overallVerdict,
    filesChecked: testChunks.length,
    model: resolvedModel,
    avgLatencyMs,
    fallbackReason: globalFallback || results.find((r) => r.fallbackReason)?.fallbackReason || null,
    results,
    traceFile: traceFile ? path.relative(root, traceFile).replace(/\\/g, "/") : null,
  };
}

function parseArgs(argv) {
  /** @type {Record<string, any>} */
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--")) {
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
        "  node harness/scripts/jev-test-guard.mjs --diff <patch-file> [--file <test-path>] [--target <id>] [--spec-change <text> | --spec-file <path>] [--concurrency <n>] [--warn-only] [--fail-on-warn] [--json] [--dry-run] [--strict]",
        "  node harness/scripts/jev-test-guard.mjs --base <git-ref> [--target <id>] [--spec-change <text> | --spec-file <path>] [--concurrency <n>] [--warn-only] [--fail-on-warn] [--json] [--dry-run] [--strict]",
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
      console.error(`[jev-test-guard] git diff failed: ${git.stderr || "unknown error"}`);
      process.exit(1);
    }
    diffText = git.stdout;
  }

  let specChange = typeof args["spec-change"] === "string" ? args["spec-change"] : null;
  if (!specChange && typeof args["spec-file"] === "string") {
    specChange = fs.readFileSync(args["spec-file"], "utf8").trim();
  }

  const result = await checkTestGuardWithJev({
    diff: diffText,
    file: typeof args.file === "string" ? args.file : null,
    targetId: typeof args.target === "string" ? args.target : null,
    specChange,
    warnOnlyProportionality: Boolean(args["warn-only"]),
    dryRun: Boolean(args["dry-run"]),
    concurrency: typeof args.concurrency === "string" ? Number(args.concurrency) : undefined,
    throwOnError: Boolean(args.strict),
    traceDir: args["no-trace"] ? null : path.join(REPO_ROOT, ".loop-studio", "guard-traces"),
    model: typeof args.model === "string" ? args.model : undefined,
  });

  if (args.json) {
    console.log(JSON.stringify(result, null, 2));
  } else if (result.filesChecked === 0) {
    console.log("[jev-test-guard] ALLOW (no test files modified in diff).");
  } else {
    for (const r of result.results) {
      const tag = r.verdict.toUpperCase();
      const prob = typeof r.pWeak === "number" ? ` pWeak=${r.pWeak.toFixed(2)}` : "";
      const propProb = typeof r.pOver === "number" ? ` pOver=${r.pOver.toFixed(2)}` : "";
      const note = r.fallbackReason ? ` [fallback: ${r.fallbackReason}]` : "";
      const det = r.deterministicHits?.length ? ` [regex: ${r.deterministicHits.join(", ")}]` : "";
      const sig = r.proportionalitySignals?.length
        ? ` [prop-signals: ${r.proportionalitySignals.join("; ")}]`
        : "";
      console.log(
        `[jev-test-guard] ${tag} ${r.file} (${r.source}${prob}${propProb})${det}${sig}${note}`,
      );
    }
  }

  if (result.verdict === "block") process.exit(2);
  if (result.verdict === "warn" && args["fail-on-warn"]) process.exit(2);
}
