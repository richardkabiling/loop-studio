import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { TypeSafeClient, choice } from "@typesafe-ai/sdk";
import { loadLocalEnvIfPresent } from "./jev-triage.mjs";
import { REPO_ROOT, readYaml } from "./lib.mjs";

/**
 * Default calibrated 3-zone thresholds; runtime calls load overrides dynamically
 * from `loop.yaml` (`system1_guards.test_guard`) via `loadTestGuardThresholds`.
 */
export const TEST_GUARD_THRESHOLDS = {
  ALLOW_MAX_PROB: 0.35,
  BLOCK_MIN_PROB: 0.88,
  MAX_STATE_CHARS: 64000,
};

export function loadTestGuardThresholds(root = REPO_ROOT) {
  const loopPath = path.join(root, "loop.yaml");
  if (!fs.existsSync(loopPath)) return { ...TEST_GUARD_THRESHOLDS };
  const cfg = readYaml(loopPath).system1_guards?.test_guard || {};
  return {
    ALLOW_MAX_PROB: cfg.allow_max_prob ?? TEST_GUARD_THRESHOLDS.ALLOW_MAX_PROB,
    BLOCK_MIN_PROB: cfg.block_min_prob ?? TEST_GUARD_THRESHOLDS.BLOCK_MIN_PROB,
    MAX_STATE_CHARS: cfg.max_state_chars ?? TEST_GUARD_THRESHOLDS.MAX_STATE_CHARS,
  };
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
 * Build the Jev 3-option contrastive `guard_choice` request for one test file diff.
 *
 * @param {{ file: string; diff: string; specChange?: string | null; model?: string }} input
 */
export function buildTestGuardRequest({ file, diff, specChange = null, model }) {
  const state = {
    file,
    spec_change: specChange?.trim() ? specChange.trim() : "None declared.",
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
  };

  /** @type {{ state: any; questions: any; model?: string }} */
  const request = { state, questions };
  if (model) request.model = model;
  return request;
}

/**
 * Calibrated 3-zone decision table for `guard_choice`:
 *  - `pWeak <= 0.35` -> `allow`
 *  - `0.35 < pWeak < 0.88` -> `warn` (ask human to confirm)
 *  - `pWeak >= 0.88` -> `block`
 *
 * @param {Record<string, any>} answers
 * @param {{ allowMaxProb?: number; blockMinProb?: number }} [opts]
 */
export function decideTestGuardFromJev(
  answers,
  {
    allowMaxProb = TEST_GUARD_THRESHOLDS.ALLOW_MAX_PROB,
    blockMinProb = TEST_GUARD_THRESHOLDS.BLOCK_MIN_PROB,
  } = {},
) {
  const gc = answers.guard_choice;
  const probs = gc?.probabilities || {};
  const pSafe = probs.safe_test_change ?? 0;
  const pSpec = probs.spec_aligned_update ?? 0;
  const pWeak = probs.weakened_or_unjustified ?? 0;

  let verdict = "allow";
  if (pWeak >= blockMinProb) {
    verdict = "block";
  } else if (pWeak > allowMaxProb) {
    verdict = "warn";
  }

  return {
    verdict,
    topChoice: gc?.choice || "unknown",
    pSafe,
    pSpec,
    pWeak,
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
 *   specChange?: string | null;
 *   dryRun?: boolean;
 *   model?: string;
 *   maxStateChars?: number;
 *   throwOnError?: boolean;
 *   traceDir?: string | null;
 *   client?: { systemOne: (req: any) => Promise<any> };
 *   root?: string;
 * }} opts
 */
export async function checkTestGuardWithJev({
  diff,
  file = null,
  specChange = null,
  dryRun = false,
  model,
  maxStateChars,
  throwOnError = false,
  traceDir = path.join(REPO_ROOT, ".loop-studio", "guard-traces"),
  client,
  root = REPO_ROOT,
}) {
  const cfgThresholds = loadTestGuardThresholds(root);
  const resolvedMaxStateChars = maxStateChars ?? cfgThresholds.MAX_STATE_CHARS;
  const chunks = file ? [{ file, diff }] : splitUnifiedDiffByFile(diff);
  const testChunks = file ? chunks : chunks.filter((c) => isTestFilePath(c.file));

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

  const results = [];
  const traceRecords = [];
  const latencies = [];
  let resolvedModel = null;

  for (const chunk of testChunks) {
    const detHits = detectDeterministicTestWeakening(chunk.diff);
    const request = buildTestGuardRequest({
      file: chunk.file,
      diff: chunk.diff,
      specChange,
      model,
    });
    const stateChars = JSON.stringify(request.state).length;

    if (dryRun) {
      results.push({
        file: chunk.file,
        verdict: "dry_run",
        source: "dry_run",
        deterministicHits: detHits,
        request,
      });
      continue;
    }

    const fallbackForChunk = (reason) => {
      if (detHits.length > 0) {
        return {
          file: chunk.file,
          verdict: "block",
          source: "deterministic:regex_fallback",
          fallbackReason: reason,
          deterministicHits: detHits,
          pWeak: 1,
          topChoice: "weakened_or_unjustified",
        };
      }
      return {
        file: chunk.file,
        verdict: "fallback_warn",
        source: "fallback:manual_review",
        fallbackReason: reason,
        deterministicHits: [],
        pWeak: null,
        topChoice: null,
      };
    };

    if (globalFallback) {
      results.push(fallbackForChunk(globalFallback));
      continue;
    }

    if (stateChars > resolvedMaxStateChars) {
      results.push(
        fallbackForChunk(`diff_too_large (${stateChars} > ${resolvedMaxStateChars} chars)`),
      );
      continue;
    }

    const t0 = Date.now();
    let response;
    try {
      response = await sdkClient.systemOne(request);
    } catch (err) {
      if (throwOnError) throw err;
      const reason = `api_error: ${err instanceof Error ? err.message : String(err)}`;
      results.push(fallbackForChunk(reason));
      continue;
    }
    const latencyMs = Date.now() - t0;
    latencies.push(latencyMs);
    resolvedModel = response.model || resolvedModel;

    const decision = decideTestGuardFromJev(response.answers, {
      allowMaxProb: cfgThresholds.ALLOW_MAX_PROB,
      blockMinProb: cfgThresholds.BLOCK_MIN_PROB,
    });
    // Deterministic .skip/.only always upgrades to block even if semantic score were lower.
    const finalVerdict = detHits.length > 0 ? "block" : decision.verdict;

    const record = {
      timestamp: new Date().toISOString(),
      file: chunk.file,
      specChange: specChange || null,
      model: response.model,
      latencyMs,
      usage: response.usage,
      deterministicHits: detHits,
      decision: { ...decision, verdict: finalVerdict },
      answers: response.answers,
    };
    traceRecords.push(record);
    results.push({
      file: chunk.file,
      verdict: finalVerdict,
      source: `jev:${response.model}`,
      fallbackReason: null,
      deterministicHits: detHits,
      topChoice: decision.topChoice,
      pSafe: decision.pSafe,
      pSpec: decision.pSpec,
      pWeak: decision.pWeak,
      latencyMs,
    });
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
        "  node harness/scripts/jev-test-guard.mjs --diff <patch-file> [--file <test-path>] [--spec-change <text> | --spec-file <path>] [--fail-on-warn] [--json] [--dry-run] [--strict]",
        "  node harness/scripts/jev-test-guard.mjs --base <git-ref> [--spec-change <text> | --spec-file <path>] [--fail-on-warn] [--json] [--dry-run] [--strict]",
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
    specChange,
    dryRun: Boolean(args["dry-run"]),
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
      const note = r.fallbackReason ? ` [fallback: ${r.fallbackReason}]` : "";
      const det = r.deterministicHits?.length ? ` [regex: ${r.deterministicHits.join(", ")}]` : "";
      console.log(`[jev-test-guard] ${tag} ${r.file} (${r.source}${prob})${det}${note}`);
    }
  }

  if (result.verdict === "block") process.exit(2);
  if (result.verdict === "warn" && args["fail-on-warn"]) process.exit(2);
}
