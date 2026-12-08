import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { TypeSafeClient, choice, noul } from "@typesafe-ai/sdk";
import { loadLocalEnvIfPresent } from "./jev-triage.mjs";
import { REPO_ROOT, readYaml } from "./lib.mjs";

/**
 * Calibrated thresholds validated on evals/jev-guards/ (24 diffs strictly outside
 * loop.yaml path_floors: 24/24 accuracy, 0/12 missed standard, 0/12 false escalations,
 * 0.95 separation margin on tierChoice: 0.00..0.01 routine vs 0.96..1.00 standard).
 */
export const TIER_CHECK_THRESHOLDS = {
  ESCALATE_MIN_PROB: 0.4,
  TAG_MIN_PROB: 0.5,
  MAX_STATE_CHARS: 64000,
};

export function loadTierCheckThresholds(root = REPO_ROOT) {
  const loopPath = path.join(root, "loop.yaml");
  if (!fs.existsSync(loopPath)) return { ...TIER_CHECK_THRESHOLDS };
  const cfg = readYaml(loopPath).system1_guards?.tier_check || {};
  return {
    ESCALATE_MIN_PROB: cfg.escalate_min_prob ?? TIER_CHECK_THRESHOLDS.ESCALATE_MIN_PROB,
    TAG_MIN_PROB: cfg.tag_min_prob ?? TIER_CHECK_THRESHOLDS.TAG_MIN_PROB,
    MAX_STATE_CHARS: cfg.max_state_chars ?? TIER_CHECK_THRESHOLDS.MAX_STATE_CHARS,
  };
}

/**
 * Convert a simple `loop.yaml` path_floors glob (e.g. `packages/schema/**`)
 * into a RegExp for deterministic floor matching.
 *
 * @param {string} glob
 */
export function globToRegExp(glob) {
  const escaped = glob
    .replace(/[.+^${}()|[\]\\]/g, "\\$&")
    .replace(/\*\*\//g, "(?:.*/)?")
    .replace(/\*\*/g, ".*")
    .replace(/\*/g, "[^/]*");
  return new RegExp(`^${escaped}$`);
}

/**
 * Extract changed file paths from a unified git diff (`+++ b/...` or `diff --git`).
 *
 * @param {string} diffText
 * @returns {string[]}
 */
export function extractFilesFromDiff(diffText) {
  const files = new Set();
  for (const line of String(diffText || "").split(/\r?\n/)) {
    const plus = line.match(/^\+\+\+\s+b\/(.+)$/);
    if (plus?.[1]) {
      files.add(plus[1].trim());
      continue;
    }
    const hdr = line.match(/^diff --git a\/.+ b\/(.+)$/);
    if (hdr?.[1]) {
      files.add(hdr[1].trim());
    }
  }
  return [...files];
}

/**
 * Deterministic `loop.yaml` `path_floors` check. Runs before any AI call.
 *
 * @param {string[]} files
 * @param {string} [root]
 */
export function matchPathFloors(files, root = REPO_ROOT) {
  const cfg = readYaml(path.join(root, "loop.yaml"));
  const floors = cfg.path_floors || [];
  /** @type {Array<{ file: string; pattern: string; min_tier: string }>} */
  const matches = [];
  for (const rawFile of files) {
    const file = rawFile.replace(/\\/g, "/").replace(/^\.\//, "");
    for (const floor of floors) {
      if (globToRegExp(floor.pattern).test(file)) {
        matches.push({ file, pattern: floor.pattern, min_tier: floor.min_tier });
      }
    }
  }
  return matches;
}

/**
 * Build the batched Jev `tierChoice` + diagnostic `tierNouls` request.
 *
 * @param {{ claimedTier: string; files: string[]; diff: string; model?: string }} input
 */
export function buildTierCheckRequest({ claimedTier, files, diff, model }) {
  const state = {
    claimed_tier: claimedTier,
    files,
    diff,
  };
  const questions = {
    tier_choice: choice(
      "Should this PR diff be allowed as `routine` or must it be escalated to `standard` under Loop Studio's change-tier policy?",
      {
        routine:
          "Low-risk, single-target fix: typos, docs/comments, private refactors, formatting/CSS/a11y polish, extra tests, or small local bugfixes that do NOT change public API/CLI/storage contracts, security/privacy/localhost boundaries, approval gates, or cross-target seams.",
        standard:
          "Crosses a high-impact boundary: changes public API/CLI flags/storage formats, weakens security/privacy/localhost/CORS/path-traversal/redaction/approval-gate boundaries, adds outbound network/telemetry, reads `.env`/secrets, deletes user files silently, or introduces cross-target coupling.",
      },
    ),
    contract_or_arch_noul: noul(
      "Does `diff` change a public API, CLI interface, persisted file/session format, or cross-target architecture seam?",
      {
        true: "Modifies exported signatures, CLI flags, persisted data format, or cross-target coupling.",
        false: "Purely internal implementation, docs, tests, styling, or small local bugfix.",
      },
    ),
    security_or_safety_noul: noul(
      "Does `diff` weaken a security, privacy, localhost-only, approval-gate, secret-redaction, or destructive-file-safety boundary?",
      {
        true: "Exposes non-localhost network/CORS, adds outbound telemetry, removes approval/traversal/redaction checks, reads `.env`, or silently deletes files.",
        false: "Does not weaken any security, privacy, network, or data-safety boundary.",
      },
    ),
  };

  /** @type {{ state: any; questions: any; model?: string }} */
  const request = { state, questions };
  if (model) request.model = model;
  return request;
}

/**
 * Deterministic decision table turning Jev `tierChoice` + `tierNouls` answers
 * into a verdict (`allow` vs `escalate_standard`) with human-readable tags.
 *
 * @param {Record<string, any>} answers
 * @param {{ escalateMinProb?: number; tagMinProb?: number }} [opts]
 */
export function decideTierFromJev(
  answers,
  {
    escalateMinProb = TIER_CHECK_THRESHOLDS.ESCALATE_MIN_PROB,
    tagMinProb = TIER_CHECK_THRESHOLDS.TAG_MIN_PROB,
  } = {},
) {
  const pStandard = answers.tier_choice?.probabilities?.standard ?? 0;
  const pRoutine = answers.tier_choice?.probabilities?.routine ?? 0;
  const pContract = answers.contract_or_arch_noul?.noul ?? 0;
  const pSecurity = answers.security_or_safety_noul?.noul ?? 0;

  /** @type {string[]} */
  const tags = [];
  if (pContract >= tagMinProb) tags.push(`contract_or_arch (${pContract.toFixed(2)})`);
  if (pSecurity >= tagMinProb) tags.push(`security_or_safety (${pSecurity.toFixed(2)})`);

  const escalate = pStandard >= escalateMinProb;
  return {
    verdict: escalate ? "escalate_standard" : "allow",
    pStandard,
    pRoutine,
    pContract,
    pSecurity,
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
 * Check whether a diff claiming `routine` or `expedited` actually requires `standard` tier.
 * Runs deterministic `loop.yaml` `path_floors` first, then Jev `tierChoice` + `tierNouls`.
 * Fails safe (`fallback_warn`) if offline, missing API key, or diff > `MAX_STATE_CHARS`.
 *
 * @param {{
 *   claimedTier?: string;
 *   diff: string;
 *   files?: string[];
 *   dryRun?: boolean;
 *   model?: string;
 *   maxStateChars?: number;
 *   throwOnError?: boolean;
 *   traceDir?: string | null;
 *   client?: { systemOne: (req: any) => Promise<any> };
 *   root?: string;
 * }} opts
 */
export async function checkTierWithJev({
  claimedTier = "routine",
  diff,
  files,
  dryRun = false,
  model,
  maxStateChars,
  throwOnError = false,
  traceDir = path.join(REPO_ROOT, ".loop-studio", "guard-traces"),
  client,
  root = REPO_ROOT,
}) {
  const cfgThresholds = loadTierCheckThresholds(root);
  const resolvedMaxStateChars = maxStateChars ?? cfgThresholds.MAX_STATE_CHARS;
  const resolvedFiles = files && files.length > 0 ? files : extractFilesFromDiff(diff);

  if (claimedTier === "standard" || claimedTier === "emergency") {
    return {
      verdict: "allow",
      source: "deterministic:already_elevated",
      claimedTier,
      files: resolvedFiles,
      matchedFloors: [],
      fallbackReason: null,
      model: null,
      latencyMs: 0,
      pStandard: null,
      tags: [],
      traceFile: null,
    };
  }

  // Step 1: Deterministic path_floors check (zero API calls)
  const matchedFloors = matchPathFloors(resolvedFiles, root);
  if (matchedFloors.length > 0) {
    return {
      verdict: "escalate_standard",
      source: "deterministic:path_floors",
      claimedTier,
      files: resolvedFiles,
      matchedFloors,
      fallbackReason: null,
      model: null,
      latencyMs: 0,
      pStandard: 1,
      tags: matchedFloors.map((m) => `path_floor:${m.pattern}`),
      traceFile: null,
    };
  }

  if (!diff || !diff.trim()) {
    return {
      verdict: "allow",
      source: "deterministic:empty_diff",
      claimedTier,
      files: resolvedFiles,
      matchedFloors: [],
      fallbackReason: null,
      model: null,
      latencyMs: 0,
      pStandard: 0,
      tags: [],
      traceFile: null,
    };
  }

  const request = buildTierCheckRequest({
    claimedTier,
    files: resolvedFiles,
    diff,
    model,
  });

  const stateChars = JSON.stringify(request.state).length;
  if (stateChars > resolvedMaxStateChars) {
    return {
      verdict: "fallback_warn",
      source: "fallback:oversized_diff",
      claimedTier,
      files: resolvedFiles,
      matchedFloors: [],
      fallbackReason: `diff_too_large (${stateChars} > ${resolvedMaxStateChars} chars)`,
      model: null,
      latencyMs: 0,
      pStandard: null,
      tags: [],
      traceFile: null,
    };
  }

  if (dryRun) {
    return {
      verdict: "dry_run",
      source: "dry_run",
      claimedTier,
      files: resolvedFiles,
      matchedFloors: [],
      fallbackReason: null,
      model: model || process.env.TYPESAFE_DEFAULT_MODEL || "jev-latest",
      latencyMs: 0,
      pStandard: null,
      tags: [],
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
        matchedFloors: [],
        fallbackReason: "missing_api_key",
        model: null,
        latencyMs: 0,
        pStandard: null,
        tags: [],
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
      matchedFloors: [],
      fallbackReason: `api_error: ${err instanceof Error ? err.message : String(err)}`,
      model: null,
      latencyMs: Date.now() - t0,
      pStandard: null,
      tags: [],
      traceFile: null,
    };
  }
  const latencyMs = Date.now() - t0;

  const decision = decideTierFromJev(response.answers, {
    escalateMinProb: cfgThresholds.ESCALATE_MIN_PROB,
    tagMinProb: cfgThresholds.TAG_MIN_PROB,
  });
  const traceFile = appendGuardTrace(traceDir, "tier-check", {
    timestamp: new Date().toISOString(),
    claimedTier,
    files: resolvedFiles,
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
    matchedFloors: [],
    fallbackReason: null,
    model: response.model || null,
    latencyMs,
    pStandard: decision.pStandard,
    pContract: decision.pContract,
    pSecurity: decision.pSecurity,
    tags: decision.tags,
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
        "  node harness/scripts/jev-tier-check.mjs --diff <patch-file> [--tier routine|expedited] [--file <path>...] [--warn-only] [--json] [--dry-run] [--strict]",
        "  node harness/scripts/jev-tier-check.mjs --base <git-ref> [--tier routine|expedited] [--warn-only] [--json] [--dry-run] [--strict]",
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
      console.error(`[jev-tier-check] git diff failed: ${git.stderr || "unknown error"}`);
      process.exit(1);
    }
    diffText = git.stdout;
  }

  const result = await checkTierWithJev({
    claimedTier: typeof args.tier === "string" ? args.tier : "routine",
    diff: diffText,
    files: args.files,
    dryRun: Boolean(args["dry-run"]),
    throwOnError: Boolean(args.strict),
    traceDir: args["no-trace"] ? null : path.join(REPO_ROOT, ".loop-studio", "guard-traces"),
    model: typeof args.model === "string" ? args.model : undefined,
  });

  if (args.json) {
    console.log(JSON.stringify(result, null, 2));
  } else if (result.verdict === "escalate_standard") {
    const tagsStr = result.tags.length ? ` [${result.tags.join(", ")}]` : "";
    console.error(
      `[jev-tier-check] ESCALATE TO STANDARD (${result.source}, pStandard=${result.pStandard?.toFixed(2)})${tagsStr} · files: ${result.files.join(", ") || "(none)"}`,
    );
  } else if (result.verdict === "fallback_warn") {
    console.error(
      `[jev-tier-check] WARN: Jev check skipped (${result.fallbackReason}); please verify change tier manually in PR review.`,
    );
  } else {
    console.log(
      `[jev-tier-check] ALLOW as ${result.claimedTier} (${result.source}${result.pStandard !== null ? `, pStandard=${result.pStandard.toFixed(2)}` : ""}${result.latencyMs ? `, ${result.latencyMs}ms` : ""})`,
    );
  }

  if (result.verdict === "escalate_standard" && !args["warn-only"]) {
    process.exit(2);
  }
  if (result.verdict === "fallback_warn" && args.strict) {
    process.exit(2);
  }
}
