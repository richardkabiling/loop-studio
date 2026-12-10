import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { buildEpicReceipt, reconcileEpicPrEvent, resolveEpicStatePaths } from "./epic-build.mjs";
import { REPO_ROOT, parseFrontmatter, readYaml, relPath } from "./lib.mjs";
import {
  DEFAULT_TELEMETRY_CONFIG,
  HYGIENE_EXIT_CODE,
  scanPayloadForHygiene,
  validateTelemetryRecord,
} from "./telemetry-hygiene.mjs";

export const PR_EVIDENCE_MARKER = "<!-- loop-studio:pr-evidence v1 -->";
export const PRE_APPROVAL_EXIT_CODE = 2;
export const DEFAULT_FLUSH_LOCK_TTL_MS = 5 * 60 * 1000;

export function issueKeyMarkerFor(symbolicKey) {
  return `<!-- loop-studio:issue-key ${symbolicKey} -->`;
}

const VALID_PHASES = new Set(["intent", "design", "plan", "build", "improve"]);
const VALID_GATES = new Set(["local", "distributed"]);
const VALID_TIERS = new Set(["routine", "expedited", "standard", "emergency"]);
const ARTIFACT_APPROVAL_PHASES = new Set(["intent", "design", "plan"]);
const VALID_STATUS_STATES = new Set(["in_progress", "awaiting_epic_pr", "clear"]);
const VALID_PR_SCOPES = new Set(["wi-to-epic", "epic-to-main", "wi-to-main", "spec-to-main"]);
const STATUS_LABELS = {
  in_progress: "status:in-progress",
  awaiting_epic_pr: "status:awaiting-epic-pr",
};
const STATUS_LABEL_META = {
  "status:in-progress": {
    color: "fbca04",
    description: "Work Item actively in progress",
  },
  "status:awaiting-epic-pr": {
    color: "0e8a16",
    description: "Work Item built locally, awaiting consolidated Epic PR",
  },
};

export class PreApprovalError extends Error {
  constructor(message) {
    super(message);
    this.name = "PreApprovalError";
    this.exitCode = PRE_APPROVAL_EXIT_CODE;
  }
}

/**
 * Build the deterministic hidden HTML identity marker for a milestone comment.
 *
 * @param {string} milestoneId
 */
export function telemetryMarkerFor(milestoneId) {
  return `<!-- loop-studio:telemetry v1 milestone:${milestoneId} -->`;
}

/**
 * Load `telemetry:` configuration from `loop.yaml` with built-in defaults.
 *
 * @param {string} [root]
 */
export function loadTelemetryConfig(root = REPO_ROOT) {
  const loopPath = path.join(root, "loop.yaml");
  const cfg = fs.existsSync(loopPath) ? readYaml(loopPath) || {} : {};
  const t = cfg.telemetry || {};
  const policy = t.ticket_filing_policy || {};

  return {
    schema_version: t.schema_version ?? DEFAULT_TELEMETRY_CONFIG.schema_version,
    canonical_precedence: t.canonical_precedence ?? DEFAULT_TELEMETRY_CONFIG.canonical_precedence,
    queue_dir: t.queue_dir ?? DEFAULT_TELEMETRY_CONFIG.queue_dir,
    pending_prs_dir: t.pending_prs_dir ?? DEFAULT_TELEMETRY_CONFIG.pending_prs_dir,
    max_telemetry_comment_bytes:
      t.max_telemetry_comment_bytes ?? DEFAULT_TELEMETRY_CONFIG.max_telemetry_comment_bytes,
    max_evidence_comment_bytes:
      t.max_evidence_comment_bytes ?? DEFAULT_TELEMETRY_CONFIG.max_evidence_comment_bytes,
    ticket_filing_policy: {
      epic_after_intent_approval:
        policy.epic_after_intent_approval ??
        DEFAULT_TELEMETRY_CONFIG.ticket_filing_policy.epic_after_intent_approval,
      work_items_after_plan_approval:
        policy.work_items_after_plan_approval ??
        DEFAULT_TELEMETRY_CONFIG.ticket_filing_policy.work_items_after_plan_approval,
    },
  };
}

/**
 * Resolve GitHub `owner/repo` slug from explicit override or `loop.yaml`.
 *
 * @param {string} [root]
 * @param {string | null} [override]
 */
export function resolveRepoSlug(root = REPO_ROOT, override = null) {
  if (override && /^[^/\s]+\/[^/\s]+$/.test(override.trim())) {
    return override.trim();
  }
  const loopPath = path.join(root, "loop.yaml");
  if (fs.existsSync(loopPath)) {
    const repo = readYaml(loopPath)?.harness?.repo;
    if (typeof repo === "string" && /^[^/\s]+\/[^/\s]+$/.test(repo.trim())) {
      return repo.trim();
    }
  }
  throw new Error("Could not resolve GitHub repository slug from --repo or loop.yaml harness.repo");
}

function parseIssueRef(raw) {
  if (raw === null || raw === undefined || raw === "") return null;
  if (typeof raw === "number") {
    return Number.isInteger(raw) && raw > 0 ? raw : null;
  }
  const str = String(raw).trim();
  if (!str || /^#?TBD$/i.test(str)) return null;
  const m = str.match(/^#?(\d+)$/);
  if (!m) return null;
  const num = Number(m[1]);
  return Number.isInteger(num) && num > 0 ? num : null;
}

function sanitizeSegment(raw) {
  return String(raw)
    .trim()
    .replace(/[^A-Za-z0-9._-]+/g, "-")
    .replace(/-{2,}/g, "-")
    .replace(/^-+|-+$/g, "");
}

/**
 * Build deterministic milestone ID (`<scope>:<phase>[:<target_or_wi>]:<gate>:<rev>`).
 *
 * @param {{
 *   epicId?: string | null;
 *   workItemId?: string | null;
 *   prNumber?: number | null;
 *   branch?: string | null;
 *   phase: string;
 *   target?: string | null;
 *   gate: string;
 *   rev?: string | null;
 *   artifactContent?: string | null;
 *   commitSha?: string | null;
 * }} opts
 */
export function buildMilestoneId({
  epicId = null,
  workItemId = null,
  prNumber = null,
  branch = null,
  phase,
  target = null,
  gate,
  rev = null,
  artifactContent = null,
  commitSha = null,
}) {
  let scope = "standalone";
  if (epicId) scope = `epic-${sanitizeSegment(epicId)}`;
  else if (workItemId) scope = `wi-${sanitizeSegment(workItemId)}`;
  else if (prNumber) scope = `pr-${prNumber}`;
  else if (branch) scope = `branch-${sanitizeSegment(branch)}`;

  let qualifier = null;
  if (phase === "build") {
    qualifier = workItemId ? sanitizeSegment(workItemId) : target ? sanitizeSegment(target) : null;
  } else if (phase === "design") {
    qualifier = target ? sanitizeSegment(target) : null;
  } else if (workItemId || target) {
    qualifier = sanitizeSegment(workItemId || target);
  }

  let resolvedRev;
  if (rev) {
    resolvedRev = sanitizeSegment(rev);
  } else if (gate === "distributed" && prNumber) {
    resolvedRev = `pr-${prNumber}`;
  } else {
    const hashInput =
      artifactContent !== null && artifactContent !== undefined
        ? artifactContent
        : commitSha
          ? `commit:${commitSha}`
          : `${scope}:${phase}:${qualifier || ""}:${gate}`;
    resolvedRev = crypto.createHash("sha256").update(hashInput).digest("hex").slice(0, 8);
  }

  const parts = [scope, sanitizeSegment(phase)];
  if (qualifier) parts.push(qualifier);
  parts.push(sanitizeSegment(gate), resolvedRev);
  return parts.join(":");
}

/**
 * Enforce Issue-first canonical routing (`AC-003`, `AC-005`).
 *
 * @param {{
 *   phase: string;
 *   issueNumber?: number | string | null;
 *   prNumber?: number | string | null;
 *   targetKey?: string | null;
 *   branch?: string | null;
 * }} opts
 */
export function resolveCanonicalTarget({
  phase,
  issueNumber = null,
  prNumber = null,
  targetKey = null,
  branch = null,
}) {
  const issue = parseIssueRef(issueNumber);
  const pr = parseIssueRef(prNumber);

  if (issue !== null) {
    return { status: "resolved", target: { kind: "issue", number: issue } };
  }
  if (pr !== null) {
    return { status: "resolved", target: { kind: "pr", number: pr } };
  }
  if (phase === "improve") {
    return { status: "skipped", reason: "standalone_improve", target: null };
  }
  return {
    status: "deferred",
    reason: "missing_concrete_target",
    targetKey: targetKey || (branch ? `branch:${branch}` : null),
    target: null,
  };
}

/**
 * @typedef {(args: string[], opts?: { cwd?: string; input?: string }) => { status: number; stdout: string; stderr: string; error?: Error }} GhRunner
 */

/**
 * Default `gh` CLI runner using `spawnSync` (injectable for deterministic unit tests).
 *
 * @param {string[]} args
 * @param {{ cwd?: string; input?: string }} [opts]
 * @returns {{ status: number; stdout: string; stderr: string; error?: Error }}
 */
export function defaultGhRunner(args, { cwd = REPO_ROOT, input } = {}) {
  const res = spawnSync("gh", args, {
    cwd,
    encoding: "utf8",
    input,
    maxBuffer: 10 * 1024 * 1024,
  });
  return {
    status: res.status ?? 1,
    stdout: res.stdout || "",
    stderr: res.stderr || (res.error ? res.error.message : ""),
    ...(res.error ? { error: res.error } : {}),
  };
}

function loadJsonFileStrict(filePath, label) {
  let raw;
  try {
    raw = fs.readFileSync(filePath, "utf8");
  } catch (err) {
    throw new Error(
      `Failed to read ${label} file '${filePath}': ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    throw new Error(
      `Invalid JSON in ${label} file '${filePath}': ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error(`Invalid ${label} JSON in '${filePath}': expected a JSON object`);
  }
  return parsed;
}

/**
 * Enforce strict repo-root + symlink containment and fail-closed pre-approval
 * verification (`status: approved` for `intent`/`design`/`plan`; reject `status: draft`
 * on `improve`) before reading artifact contents or publishing telemetry.
 */
function inspectArtifact({ root, phase, gate = "local", prNumber = null, artifactPath }) {
  const requiresApprovedArtifact =
    ARTIFACT_APPROVAL_PHASES.has(phase) && !(gate === "distributed" && prNumber);

  if (!artifactPath) {
    if (requiresApprovedArtifact) {
      throw new PreApprovalError(
        `Cannot publish telemetry for ${phase} without an approved --artifact`,
      );
    }
    return { normalizedPath: null, content: null, frontmatter: null };
  }

  const resolvedRoot = fs.existsSync(root) ? fs.realpathSync(root) : path.resolve(root);
  const abs = path.isAbsolute(artifactPath)
    ? path.resolve(artifactPath)
    : path.resolve(resolvedRoot, artifactPath);

  if (abs !== resolvedRoot && !abs.startsWith(`${resolvedRoot}${path.sep}`)) {
    throw new Error("Artifact path escapes repository root");
  }

  if (!fs.existsSync(abs)) {
    if (requiresApprovedArtifact) {
      throw new PreApprovalError(
        `Cannot publish telemetry for ${phase}: artifact '${relPath(abs, resolvedRoot)}' does not exist`,
      );
    }
    return { normalizedPath: relPath(abs, resolvedRoot), content: null, frontmatter: null };
  }

  const realAbs = fs.realpathSync(abs);
  if (realAbs !== resolvedRoot && !realAbs.startsWith(`${resolvedRoot}${path.sep}`)) {
    throw new Error("Artifact symlink escapes repository root");
  }
  if (!fs.statSync(realAbs).isFile()) {
    throw new Error(`Artifact path '${relPath(realAbs, resolvedRoot)}' is not a regular file`);
  }

  const normalizedPath = relPath(realAbs, resolvedRoot);
  const content = fs.readFileSync(realAbs, "utf8");
  const { data } = parseFrontmatter(content);
  const hasFrontmatterObj = Boolean(data && typeof data === "object" && !Array.isArray(data));

  if (requiresApprovedArtifact) {
    if (!hasFrontmatterObj) {
      throw new PreApprovalError(
        `Cannot publish telemetry for ${phase} artifact '${normalizedPath}': missing YAML frontmatter with status: approved`,
      );
    }
    const status = typeof data.status === "string" ? data.status.trim().toLowerCase() : null;
    if (status !== "approved") {
      throw new PreApprovalError(
        `Cannot publish telemetry for unapproved ${phase} artifact '${normalizedPath}' (status: ${status || "missing"}; requires approved)`,
      );
    }
  } else if (phase === "improve" && hasFrontmatterObj) {
    const status = typeof data.status === "string" ? data.status.trim().toLowerCase() : null;
    if (status === "draft") {
      throw new PreApprovalError(
        `Cannot publish telemetry for draft improve artifact '${normalizedPath}' (status: draft)`,
      );
    }
  }

  return { normalizedPath, content, frontmatter: hasFrontmatterObj ? data : null };
}

/**
 * Fail-closed validation for `plan_authorized` local-gate telemetry and status markers:
 * requires `phase === "build"`, `tier === "standard"`, and sibling `plan.md` with `status: approved`.
 */
function assertPlanAuthorized({ root, phase, tier, planPath = null, epicId = null, slug = null }) {
  if (phase !== "build") {
    throw new PreApprovalError(
      `Cannot use approval-status 'plan_authorized' for phase '${phase}' (requires phase === 'build')`,
    );
  }
  if (tier !== "standard") {
    throw new PreApprovalError(
      `Cannot use approval-status 'plan_authorized' for tier '${tier}' (requires tier === 'standard')`,
    );
  }

  const resolvedRoot = fs.existsSync(root) ? fs.realpathSync(root) : path.resolve(root);
  let candidatePlanAbs = null;
  if (planPath) {
    const abs = path.isAbsolute(planPath)
      ? path.resolve(planPath)
      : path.resolve(resolvedRoot, planPath);
    if (abs !== resolvedRoot && !abs.startsWith(`${resolvedRoot}${path.sep}`)) {
      throw new Error("Plan path escapes repository root");
    }
    candidatePlanAbs =
      path.basename(abs) === "plan.md" ? abs : path.join(path.dirname(abs), "plan.md");
  } else if (epicId && slug) {
    candidatePlanAbs = path.join(resolvedRoot, "docs", "sdlc", `${epicId}-${slug}`, "plan.md");
  } else {
    throw new PreApprovalError(
      "Cannot use approval-status 'plan_authorized' without an approved sibling plan.md (--plan or --artifact)",
    );
  }

  if (!fs.existsSync(candidatePlanAbs)) {
    throw new PreApprovalError(
      `Cannot use approval-status 'plan_authorized': plan.md '${relPath(candidatePlanAbs, resolvedRoot)}' does not exist`,
    );
  }

  const realPlan = fs.realpathSync(candidatePlanAbs);
  if (realPlan !== resolvedRoot && !realPlan.startsWith(`${resolvedRoot}${path.sep}`)) {
    throw new Error("Plan symlink escapes repository root");
  }
  if (!fs.statSync(realPlan).isFile()) {
    throw new PreApprovalError(
      `Cannot use approval-status 'plan_authorized': '${relPath(realPlan, resolvedRoot)}' is not a file`,
    );
  }

  const { data } = parseFrontmatter(fs.readFileSync(realPlan, "utf8"));
  const status = typeof data?.status === "string" ? data.status.trim().toLowerCase() : null;
  if (status !== "approved") {
    throw new PreApprovalError(
      `Cannot use approval-status 'plan_authorized': '${relPath(realPlan, resolvedRoot)}' has status '${status || "missing"}' (requires approved)`,
    );
  }
  return relPath(realPlan, resolvedRoot);
}

function ingestChecks(checksJsonPath, explicitChecks) {
  if (explicitChecks && typeof explicitChecks === "object") {
    return {
      status: explicitChecks.status ?? null,
      commands: Array.isArray(explicitChecks.commands)
        ? explicitChecks.commands.map(String)
        : explicitChecks.commands === "n/a"
          ? "n/a"
          : null,
      retries:
        typeof explicitChecks.retries === "number"
          ? explicitChecks.retries
          : explicitChecks.retries === "n/a"
            ? "n/a"
            : null,
    };
  }
  if (checksJsonPath) {
    const parsed = loadJsonFileStrict(checksJsonPath, "checks-json");
    return {
      status:
        parsed.status === "pass" || parsed.status === "fail" || parsed.status === "n/a"
          ? parsed.status
          : null,
      commands: Array.isArray(parsed.commands)
        ? parsed.commands.map(String)
        : parsed.commands === "n/a"
          ? "n/a"
          : null,
      retries:
        typeof parsed.retries === "number"
          ? parsed.retries
          : parsed.retries === "n/a"
            ? "n/a"
            : null,
    };
  }
  return {
    status: null,
    commands: null,
    retries: null,
    unavailable_reason: "not_provided",
  };
}

function buildEmptyDispositions() {
  return { fix: 0, verify: 0, escalate: 0, defer: 0, drop: 0 };
}

function normalizeDispositions(raw) {
  const out = buildEmptyDispositions();
  if (!raw || typeof raw !== "object") return out;
  for (const key of Object.keys(out)) {
    if (typeof raw[key] === "number" && Number.isInteger(raw[key]) && raw[key] >= 0) {
      out[key] = raw[key];
    }
  }
  return out;
}

function ingestLensAndTriage({
  gate,
  jevResultPath,
  routeResultPath,
  roundsUsed,
  lenses,
  reviewerModels,
}) {
  if (gate === "distributed" && !jevResultPath && !routeResultPath && roundsUsed === undefined) {
    return { lensReview: "n/a", triage: "n/a", triageModel: null };
  }

  const jev = jevResultPath ? loadJsonFileStrict(jevResultPath, "jev-result") : null;
  const route = routeResultPath ? loadJsonFileStrict(routeResultPath, "route-result") : null;
  const routeSummary = route?.summary && typeof route.summary === "object" ? route.summary : null;

  let dispositions = null;
  if (routeSummary?.byDisposition) {
    dispositions = normalizeDispositions(routeSummary.byDisposition);
  } else if (jev && Array.isArray(jev.settled)) {
    const counts = buildEmptyDispositions();
    for (const item of jev.settled) {
      if (item?.disposition && Object.hasOwn(counts, item.disposition)) {
        counts[item.disposition] += 1;
      }
    }
    dispositions = counts;
  }

  const findingsTotal =
    typeof routeSummary?.total === "number"
      ? routeSummary.total
      : jev && Array.isArray(jev.settled)
        ? jev.settled.length + (Array.isArray(jev.escalated) ? jev.escalated.length : 0)
        : null;

  const hasLensSignal =
    roundsUsed !== undefined ||
    (Array.isArray(lenses) && lenses.length > 0) ||
    (Array.isArray(reviewerModels) && reviewerModels.length > 0) ||
    findingsTotal !== null;

  const lensReview = {
    rounds_used: typeof roundsUsed === "number" ? roundsUsed : null,
    lenses: Array.isArray(lenses) && lenses.length > 0 ? lenses.map(String) : null,
    reviewer_models:
      Array.isArray(reviewerModels) && reviewerModels.length > 0
        ? reviewerModels.map(String)
        : null,
    findings_total: findingsTotal,
    ...(!hasLensSignal ? { unavailable_reason: "not_provided" } : {}),
  };

  const hasTriageSignal = Boolean(jev || routeSummary);
  const jevModel = routeSummary?.jevModel ?? jev?.model ?? null;
  const triage = {
    mode: typeof jev?.mode === "string" ? jev.mode : routeSummary ? "primary" : null,
    jev_model: typeof jevModel === "string" ? jevModel : null,
    jev_settled:
      typeof routeSummary?.jevSettled === "number"
        ? routeSummary.jevSettled
        : jev && Array.isArray(jev.settled)
          ? jev.settled.length
          : null,
    sys2_judged:
      typeof routeSummary?.sys2Judged === "number" ? routeSummary.sys2Judged : jev ? 0 : null,
    avg_latency_ms:
      typeof routeSummary?.jevAvgLatencyMs === "number"
        ? routeSummary.jevAvgLatencyMs
        : typeof jev?.avgLatencyMs === "number"
          ? jev.avgLatencyMs
          : null,
    warnings: typeof jev?.warningCount === "number" ? jev.warningCount : null,
    fallback_reason:
      typeof routeSummary?.fallbackReason === "string"
        ? routeSummary.fallbackReason
        : typeof jev?.fallbackReason === "string"
          ? jev.fallbackReason
          : null,
    dispositions,
    ...(!hasTriageSignal ? { unavailable_reason: "not_provided" } : {}),
  };

  return { lensReview, triage, triageModel: triage.jev_model };
}

function classifyGuardResult(parsed) {
  if (Object.hasOwn(parsed, "matchedFloors") || Object.hasOwn(parsed, "pStandard")) {
    return "tier_check";
  }
  if (
    Object.hasOwn(parsed, "structuralSummary") ||
    Object.hasOwn(parsed, "deterministicSignals") ||
    Object.hasOwn(parsed, "inferredTargets")
  ) {
    return "proportionality_guard";
  }
  if (Object.hasOwn(parsed, "filesChecked") || Array.isArray(parsed.results)) {
    return "test_guard";
  }
  return null;
}

function normalizeGuardSummary(parsed) {
  if (typeof parsed.verdict !== "string" || !parsed.verdict) {
    throw new Error("Invalid guard result JSON: missing non-empty 'verdict' string");
  }
  const latency =
    typeof parsed.latencyMs === "number"
      ? parsed.latencyMs
      : typeof parsed.avgLatencyMs === "number"
        ? parsed.avgLatencyMs
        : null;
  return {
    verdict: parsed.verdict,
    model: typeof parsed.model === "string" ? parsed.model : null,
    latency_ms: latency,
    fallback_reason: typeof parsed.fallbackReason === "string" ? parsed.fallbackReason : null,
  };
}

function ingestGuardResults(guardResultPaths, { phase, tier, gate }) {
  const fastTierBuild = phase === "build" && (tier === "routine" || tier === "expedited");
  const isBuildLocal = phase === "build" && gate === "local";

  /** @type {Record<string, any>} */
  const guards = {
    tier_check: fastTierBuild && gate === "local" ? null : "n/a",
    proportionality_guard: fastTierBuild && gate === "local" ? null : "n/a",
    test_guard: isBuildLocal ? null : "n/a",
  };

  for (const fp of guardResultPaths || []) {
    const parsed = loadJsonFileStrict(fp, "guard-result");
    const kind = classifyGuardResult(parsed);
    if (!kind) {
      throw new Error(
        `Unrecognized guard result JSON shape in '${fp}': expected tier-check, proportionality-guard, or test-guard output`,
      );
    }
    guards[kind] = normalizeGuardSummary(parsed);
  }

  return guards;
}

/**
 * Render Loop Receipt Markdown + collapsed JSON v1 block (`ADR-001`).
 *
 * @param {Record<string, any>} record
 */
export function renderTelemetryComment(record) {
  const marker = telemetryMarkerFor(record.milestone_id);
  const targetLabel =
    record.work_item_id && record.target
      ? `${record.target} / ${record.work_item_id}`
      : record.work_item_id || record.target || "n/a";
  const prLink = record.links.pr_number ? `#${record.links.pr_number}` : "none";
  const commitLink = record.links.commit_sha ? `\`${record.links.commit_sha}\`` : "n/a";
  const artifactLink = record.links.artifact_path ? `\`${record.links.artifact_path}\`` : "n/a";

  let checksSummary = "n/a";
  if (record.deterministic_checks && record.deterministic_checks !== "n/a") {
    const c = record.deterministic_checks;
    const cmdText =
      Array.isArray(c.commands) && c.commands.length ? ` (${c.commands.join(", ")})` : "";
    checksSummary = `${c.status ?? "unavailable"}${cmdText}`;
  }

  let lensSummary = "n/a";
  if (record.lens_review && record.lens_review !== "n/a") {
    const lr = record.lens_review;
    const rounds = lr.rounds_used !== null ? `${lr.rounds_used} round(s)` : "rounds unavailable";
    const models =
      Array.isArray(lr.reviewer_models) && lr.reviewer_models.length
        ? lr.reviewer_models.join(", ")
        : "unavailable";
    lensSummary = `${rounds}; models: ${models}`;
  }

  let triageSummary = "n/a";
  let dispositionLine = null;
  if (record.triage && record.triage !== "n/a") {
    const t = record.triage;
    if (t.jev_settled !== null) {
      const total = t.jev_settled + (t.sys2_judged || 0);
      const latency = t.avg_latency_ms !== null ? `, avg ${t.avg_latency_ms} ms` : "";
      const warns = t.warnings !== null ? `, warnings: ${t.warnings}` : "";
      const fb = t.fallback_reason ? ` | fallback: ${t.fallback_reason}` : "";
      triageSummary = `jev settled ${t.jev_settled}/${total} (${t.jev_model || "unknown"}${latency}${warns})${fb}`;
    } else {
      triageSummary = t.fallback_reason ? `fallback: ${t.fallback_reason}` : "unavailable";
    }
    if (t.dispositions && typeof t.dispositions === "object") {
      const d = t.dispositions;
      dispositionLine = `  - \`fix\`: ${d.fix} | \`verify\`: ${d.verify} | \`escalate\`: ${d.escalate} | \`defer\`: ${d.defer} | \`drop\`: ${d.drop}`;
    }
  }

  let guardsSummary = "n/a";
  if (record.system1_guards && record.system1_guards !== "n/a") {
    const g = record.system1_guards;
    const fmt = (val) => (val === "n/a" ? "n/a" : val === null ? "unavailable" : val.verdict);
    guardsSummary = `tier_check: ${fmt(g.tier_check)} | proportionality: ${fmt(g.proportionality_guard)} | test_guard: ${fmt(g.test_guard)}`;
  }

  const lines = [
    marker,
    "## Loop Receipt",
    "",
    `- **Phase:** \`${record.phase}\``,
    `- **Gate:** \`${record.gate}\``,
    `- **Tier:** \`${record.tier}\``,
    `- **Target / Work Item:** \`${targetLabel}\``,
    `- **Primary Artifact:** ${artifactLink}`,
    `- **Links:** PR ${prLink} | Commit ${commitLink}`,
    `- **Deterministic Checks:** ${checksSummary}`,
    `- **Lens Review:** ${lensSummary}`,
    `- **Triage:** ${triageSummary}`,
  ];
  if (dispositionLine) lines.push(dispositionLine);
  lines.push(`- **System-1 Guards:** ${guardsSummary}`);
  if (record.deferred_items.length === 0) {
    lines.push("- **Deferred Items:** None");
  } else {
    lines.push("- **Deferred Items:**");
    for (const item of record.deferred_items) {
      lines.push(`  - ${item}`);
    }
  }
  if (record.distributed_gate && typeof record.distributed_gate === "object") {
    const dg = record.distributed_gate;
    lines.push(
      `- **Distributed Gate:** findings: ${dg.findings_collected ?? 0} | pushes: ${dg.cycles_used?.total_pushes ?? 0} | exit: ${dg.exit_reason ?? "n/a"}`,
    );
  }
  lines.push(`- **Approval:** \`${record.approval.status}\``);
  lines.push("");
  lines.push("<details>");
  lines.push("<summary>Structured Telemetry (JSON v1)</summary>");
  lines.push("");
  lines.push("```json");
  lines.push(JSON.stringify(record, null, 2));
  lines.push("```");
  lines.push("");
  lines.push("</details>");

  return lines.join("\n");
}

/**
 * Render managed PR review evidence comment (`AC-002`, `AC-003`).
 * Strictly omits telemetry HTML markers and JSON telemetry blocks.
 *
 * @param {{
 *   canonicalIssue?: number | null;
 *   acVerifications?: Array<{ acId: string; verification: string }>;
 *   deterministicChecks?: string[];
 *   guardOutcomes?: string[];
 *   lensSummary?: string | null;
 *   deferredItems?: string[];
 *   proofRefs?: string[];
 *   distributedSummary?: Record<string, any> | null;
 * }} opts
 */
function escapeTableCell(raw) {
  return String(raw).replace(/\|/g, "\\|").replace(/\r?\n/g, " ").trim();
}

export function renderEvidenceComment({
  canonicalIssue = null,
  acVerifications = [],
  deterministicChecks = [],
  guardOutcomes = [],
  lensSummary = null,
  deferredItems = [],
  proofRefs = [],
  distributedSummary = null,
  epicReceipt = null,
}) {
  const lines = [PR_EVIDENCE_MARKER, "## PR Review Evidence", ""];

  if (canonicalIssue) {
    lines.push(`- **Canonical Telemetry Issue:** #${canonicalIssue}`);
    lines.push("");
  }

  lines.push("### Acceptance Criteria & Verification");
  if (acVerifications.length === 0) {
    lines.push("- None supplied");
  } else {
    lines.push("| AC ID | Verification |");
    lines.push("| :--- | :--- |");
    for (const row of acVerifications) {
      lines.push(`| \`${escapeTableCell(row.acId)}\` | ${escapeTableCell(row.verification)} |`);
    }
  }
  lines.push("");

  lines.push("### Deterministic Checks & System-1 Guards");
  if (deterministicChecks.length === 0 && guardOutcomes.length === 0) {
    lines.push("- None supplied");
  } else {
    for (const c of deterministicChecks) lines.push(`- **Check:** ${c}`);
    for (const g of guardOutcomes) lines.push(`- **Guard:** ${g}`);
  }
  lines.push("");

  lines.push("### Lens Review & Deferred Items");
  lines.push(`- **Lens Review:** ${lensSummary || "No findings summary supplied"}`);
  if (deferredItems.length === 0) {
    lines.push("- **Deferred Items:** None");
  } else {
    lines.push("- **Deferred Items:**");
    for (const item of deferredItems) lines.push(`  - ${item}`);
  }
  lines.push("");

  lines.push("### Runtime / Visual Proof");
  if (proofRefs.length === 0) {
    lines.push("- Not applicable");
  } else {
    for (const ref of proofRefs) lines.push(`- ${ref}`);
  }

  if (epicReceipt && typeof epicReceipt === "object" && Array.isArray(epicReceipt.work_items)) {
    lines.push("");
    lines.push("### Epic Work Item Roll-Up");
    lines.push("| WI | Issue | Target | Status | Integrated SHA | Local Gate |");
    lines.push("| :--- | :--- | :--- | :--- | :--- | :--- |");
    for (const wi of epicReceipt.work_items) {
      lines.push(
        `| ${escapeTableCell(wi.id)} | ${escapeTableCell(wi.github_issue || "-")} | ${escapeTableCell(wi.target || "-")} | ${escapeTableCell(wi.status || "-")} | ${escapeTableCell(wi.integrated_sha ? String(wi.integrated_sha).slice(0, 8) : "-")} | ${wi.gate_passed ? "pass" : "pending"} |`,
      );
    }
    if (Array.isArray(epicReceipt.guard_warnings) && epicReceipt.guard_warnings.length > 0) {
      lines.push("");
      lines.push("- **Epic Guard Warnings:**");
      for (const w of epicReceipt.guard_warnings) lines.push(`  - ${w}`);
    }
  }

  if (distributedSummary && typeof distributedSummary === "object") {
    const d = distributedSummary.dispositions || {};
    const c = distributedSummary.cycles_used || {};
    const openVal = Array.isArray(distributedSummary.open_items)
      ? distributedSummary.open_items.length
      : (distributedSummary.open_items ?? 0);
    const defVal = Array.isArray(distributedSummary.deferred_items)
      ? `${distributedSummary.deferred_items.length}${distributedSummary.deferred_items.length > 0 ? ` (${distributedSummary.deferred_items.join(", ")})` : ""}`
      : (distributedSummary.deferred_items ?? 0);
    lines.push("");
    lines.push("### Distributed Gate Listening");
    lines.push(`- **Exit Reason:** ${distributedSummary.exit_reason ?? "n/a"}`);
    lines.push(`- **Findings Collected:** ${distributedSummary.findings_collected ?? 0}`);
    lines.push(
      `- **Dispositions:** fix: ${d.fix ?? 0} | verify: ${d.verify ?? 0} | escalate: ${d.escalate ?? 0} | defer: ${d.defer ?? 0} | drop: ${d.drop ?? 0}`,
    );
    lines.push(
      `- **Cycles Used:** ci_retries: ${c.ci_retries ?? 0} | review_cycles: ${c.review_cycles ?? 0} | total_pushes: ${c.total_pushes ?? 0}`,
    );
    lines.push(`- **Open Items:** ${openVal} | **Deferred Items:** ${defVal}`);
  }

  return lines.join("\n");
}

function flattenPaginatedComments(stdout) {
  if (!stdout || !stdout.trim()) return [];
  let parsed;
  try {
    parsed = JSON.parse(stdout);
  } catch (err) {
    throw new Error(
      `Failed to parse GitHub comments response: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  if (!Array.isArray(parsed)) return [];
  const flat = [];
  for (const entry of parsed) {
    if (Array.isArray(entry)) flat.push(...entry);
    else if (entry && typeof entry === "object") flat.push(entry);
  }
  return flat;
}

/**
 * Idempotently upsert an Issue/PR comment by exact hidden HTML marker using paginated `gh api`.
 *
 * @param {{
 *   repo: string;
 *   issueNumber: number;
 *   marker: string;
 *   body: string;
 *   ghRunner?: GhRunner;
 *   dryRun?: boolean;
 *   cwd?: string;
 * }} opts
 */
export function upsertCommentByMarker({
  repo,
  issueNumber,
  marker,
  body,
  ghRunner = defaultGhRunner,
  dryRun = false,
  cwd = REPO_ROOT,
}) {
  if (dryRun) {
    return {
      action: "dry_run",
      commentId: null,
      url: null,
    };
  }

  const listRes = ghRunner(
    ["api", "--paginate", "--slurp", `repos/${repo}/issues/${issueNumber}/comments`],
    { cwd },
  );
  if (listRes.status !== 0) {
    throw new Error(
      `gh api list comments failed for ${repo}#${issueNumber}: ${(listRes.stderr || "").trim() || "unknown error"}`,
    );
  }

  const comments = flattenPaginatedComments(listRes.stdout);
  const existing = comments.find((c) => typeof c.body === "string" && c.body.includes(marker));
  const payload = JSON.stringify({ body });

  if (existing?.id) {
    const patchRes = ghRunner(
      ["api", "--method", "PATCH", `repos/${repo}/issues/comments/${existing.id}`, "--input", "-"],
      { cwd, input: payload },
    );
    if (patchRes.status !== 0) {
      throw new Error(
        `gh api PATCH comment ${existing.id} failed: ${(patchRes.stderr || "").trim() || "unknown error"}`,
      );
    }
    let updated = {};
    if (patchRes.stdout.trim()) {
      try {
        updated = JSON.parse(patchRes.stdout);
      } catch (err) {
        throw new Error(
          `Failed to parse gh api PATCH response: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }
    return {
      action: "updated",
      commentId: updated.id ?? existing.id,
      url: updated.html_url ?? existing.html_url ?? null,
    };
  }

  const postRes = ghRunner(
    ["api", "--method", "POST", `repos/${repo}/issues/${issueNumber}/comments`, "--input", "-"],
    { cwd, input: payload },
  );
  if (postRes.status !== 0) {
    throw new Error(
      `gh api POST comment failed for ${repo}#${issueNumber}: ${(postRes.stderr || "").trim() || "unknown error"}`,
    );
  }
  let created = {};
  if (postRes.stdout.trim()) {
    try {
      created = JSON.parse(postRes.stdout);
    } catch (err) {
      throw new Error(
        `Failed to parse gh api POST response: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }
  return {
    action: "created",
    commentId: created.id ?? null,
    url: created.html_url ?? null,
  };
}

/**
 * Resolve shared git-common-dir roots for `.loop-studio/publish-queue/` and
 * `.loop-studio/pending-prs/` so parallel git worktrees share one durable state dir.
 *
 * @param {string} [root]
 */
export function resolveSharedStateDirs(root = REPO_ROOT) {
  const cfg = loadTelemetryConfig(root);
  const resolvedRoot = fs.existsSync(root) ? fs.realpathSync(root) : path.resolve(root);
  let stateBase = resolvedRoot;

  const probe = spawnSync("git", ["rev-parse", "--git-common-dir"], {
    cwd: resolvedRoot,
    encoding: "utf8",
  });
  if (probe.status === 0 && probe.stdout.trim()) {
    const rawCommon = probe.stdout.trim();
    const absCommon = path.isAbsolute(rawCommon)
      ? rawCommon
      : path.resolve(resolvedRoot, rawCommon);
    const realCommon = fs.existsSync(absCommon) ? fs.realpathSync(absCommon) : absCommon;
    stateBase = path.basename(realCommon) === ".git" ? path.dirname(realCommon) : realCommon;
  }

  return {
    stateBase,
    queueDir: path.resolve(stateBase, cfg.queue_dir),
    pendingPrsDir: path.resolve(stateBase, cfg.pending_prs_dir),
    resolvedRefsPath: path.resolve(stateBase, cfg.queue_dir, ".resolved-refs.json"),
    flushLockPath: path.resolve(stateBase, cfg.queue_dir, ".flush.lock"),
  };
}

/**
 * Resolve active git worktree root and branch name (for `#TBD` patch scoping).
 *
 * @param {string} [root]
 */
export function getGitWorktreeContext(root = REPO_ROOT) {
  const resolvedRoot = fs.existsSync(root) ? fs.realpathSync(root) : path.resolve(root);
  const top = spawnSync("git", ["rev-parse", "--show-toplevel"], {
    cwd: resolvedRoot,
    encoding: "utf8",
  });
  const worktreeRoot =
    top.status === 0 && top.stdout.trim() && fs.existsSync(top.stdout.trim())
      ? fs.realpathSync(top.stdout.trim())
      : resolvedRoot;
  const br = spawnSync("git", ["rev-parse", "--abbrev-ref", "HEAD"], {
    cwd: resolvedRoot,
    encoding: "utf8",
  });
  const branch = br.status === 0 && br.stdout.trim() ? br.stdout.trim() : null;
  return { worktreeRoot, branch };
}

function writeTextAtomic(filePath, text) {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmpPath = path.join(
    dir,
    `.${path.basename(filePath)}.tmp.${process.pid}.${crypto.randomBytes(4).toString("hex")}`,
  );
  try {
    fs.writeFileSync(tmpPath, text, "utf8");
    fs.renameSync(tmpPath, filePath);
  } catch (err) {
    if (fs.existsSync(tmpPath)) {
      try {
        fs.unlinkSync(tmpPath);
      } catch {
        // ignore cleanup error
      }
    }
    throw err;
  }
}

function writeJsonAtomic(filePath, data) {
  writeTextAtomic(filePath, `${JSON.stringify(data, null, 2)}\n`);
}

function readResolvedRefs(resolvedRefsPath) {
  if (!fs.existsSync(resolvedRefsPath)) return {};
  try {
    const parsed = JSON.parse(fs.readFileSync(resolvedRefsPath, "utf8"));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function upsertResolvedRef(resolvedRefsPath, key, entry) {
  const refsLockPath = `${resolvedRefsPath}.lock`;
  let lock = { acquired: false, release: () => {} };
  for (let i = 0; i < 10; i++) {
    lock = acquireFlushLock(refsLockPath, 10_000);
    if (lock.acquired) break;
  }
  if (!lock.acquired) {
    throw new Error("Could not acquire .resolved-refs.json lock");
  }
  try {
    const refs = readResolvedRefs(resolvedRefsPath);
    refs[key] = { ...entry, resolved_at: new Date().toISOString() };
    writeJsonAtomic(resolvedRefsPath, refs);
    return refs[key];
  } finally {
    lock.release();
  }
}

function isPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err?.code === "EPERM";
  }
}

function acquireFlushLock(flushLockPath, ttlMs = DEFAULT_FLUSH_LOCK_TTL_MS) {
  const dir = path.dirname(flushLockPath);
  fs.mkdirSync(dir, { recursive: true });
  const token = crypto.randomBytes(8).toString("hex");
  const payload = `${JSON.stringify(
    { pid: process.pid, token, acquired_at: new Date().toISOString(), ttl_ms: ttlMs },
    null,
    2,
  )}\n`;
  const tmpLock = path.join(dir, `.${path.basename(flushLockPath)}.tmp.${process.pid}.${token}`);

  for (let attempt = 0; attempt < 2; attempt++) {
    fs.writeFileSync(tmpLock, payload, "utf8");
    try {
      fs.linkSync(tmpLock, flushLockPath);
      return {
        acquired: true,
        release: () => {
          try {
            if (!fs.existsSync(flushLockPath)) return;
            const current = JSON.parse(fs.readFileSync(flushLockPath, "utf8"));
            if (current?.token === token) fs.unlinkSync(flushLockPath);
          } catch {
            // ignore release error
          }
        },
      };
    } catch (err) {
      if (err?.code !== "EEXIST") throw err;
      let existing = null;
      let isFreshUnparseable = false;
      try {
        existing = JSON.parse(fs.readFileSync(flushLockPath, "utf8"));
      } catch {
        try {
          const stat = fs.statSync(flushLockPath);
          isFreshUnparseable = Date.now() - stat.mtimeMs < 2000;
        } catch {
          isFreshUnparseable = false;
        }
      }
      if (isFreshUnparseable) {
        return { acquired: false, lockHolder: null };
      }
      const acquiredAt = existing?.acquired_at ? Date.parse(existing.acquired_at) : 0;
      const existingTtl =
        typeof existing?.ttl_ms === "number" && existing.ttl_ms > 0 ? existing.ttl_ms : ttlMs;
      const isExpired = !acquiredAt || Date.now() - acquiredAt > existingTtl;
      const pidAlive = existing?.pid ? isPidAlive(existing.pid) : false;

      if ((isExpired || !pidAlive) && attempt === 0) {
        try {
          fs.unlinkSync(flushLockPath);
        } catch {
          // raced with another clearer; retry linkSync once
        }
        continue;
      }
      return { acquired: false, lockHolder: existing };
    } finally {
      if (fs.existsSync(tmpLock)) {
        try {
          fs.unlinkSync(tmpLock);
        } catch {
          // ignore cleanup error
        }
      }
    }
  }
  return { acquired: false, lockHolder: null };
}

function listQueueFiles(queueDir) {
  if (!fs.existsSync(queueDir)) return [];
  return fs
    .readdirSync(queueDir)
    .filter((f) => f.endsWith(".json") && !f.startsWith("."))
    .sort()
    .map((f) => path.join(queueDir, f));
}

function listPendingPrFiles(pendingPrsDir) {
  if (!fs.existsSync(pendingPrsDir)) return [];
  return fs
    .readdirSync(pendingPrsDir)
    .filter((f) => f.endsWith(".json") && !f.startsWith("."))
    .sort()
    .map((f) => path.join(pendingPrsDir, f));
}

function enqueueOperation(queueDir, item) {
  const stamp = new Date().toISOString().replace(/[-:.]/g, "");
  const rand = crypto.randomBytes(4).toString("hex");
  const queueId = `${stamp}-${rand}`;
  const filePath = path.join(queueDir, `${queueId}.json`);
  const record = {
    id: queueId,
    created_at: new Date().toISOString(),
    attempts: 0,
    last_error: null,
    last_attempt_at: null,
    ...item,
  };
  writeJsonAtomic(filePath, record);
  return { queueId, queueFile: filePath, item: record };
}

/**
 * Enforce strict `<repo-root>/docs/sdlc/` lexical and symlink containment for `file-issue`
 * and `#TBD` local artifact patching (`AC-004`).
 */
export function assertSdlcArtifactPath(root, artifactPath) {
  if (!artifactPath || typeof artifactPath !== "string") {
    throw new Error("file-issue requires --artifact pointing inside docs/sdlc/");
  }
  const resolvedRoot = fs.existsSync(root) ? fs.realpathSync(root) : path.resolve(root);
  const sdlcRoot = path.join(resolvedRoot, "docs", "sdlc");
  const abs = path.isAbsolute(artifactPath)
    ? path.resolve(artifactPath)
    : path.resolve(resolvedRoot, artifactPath);

  if (!abs.startsWith(`${sdlcRoot}${path.sep}`)) {
    throw new Error("Artifact path must reside strictly inside <repo-root>/docs/sdlc/");
  }
  if (!fs.existsSync(abs)) {
    throw new Error(`Artifact '${relPath(abs, resolvedRoot)}' does not exist`);
  }
  const realAbs = fs.realpathSync(abs);
  const realSdlcRoot = fs.existsSync(sdlcRoot) ? fs.realpathSync(sdlcRoot) : sdlcRoot;
  if (!realAbs.startsWith(`${realSdlcRoot}${path.sep}`)) {
    throw new Error("Artifact symlink escapes <repo-root>/docs/sdlc/");
  }
  if (!fs.statSync(realAbs).isFile()) {
    throw new Error(`Artifact '${relPath(realAbs, resolvedRoot)}' is not a regular file`);
  }
  return {
    resolvedRoot,
    realAbs,
    artifactRelPath: relPath(realAbs, resolvedRoot),
  };
}

function assertGoverningApprovalForFiling({ kind, realAbs, workItemId }) {
  if (kind === "epic") {
    const content = fs.readFileSync(realAbs, "utf8");
    const { data } = parseFrontmatter(content);
    const status = typeof data?.status === "string" ? data.status.trim().toLowerCase() : null;
    if (status !== "approved") {
      throw new PreApprovalError(
        `Cannot file Epic issue before approval (status: ${status || "missing"}; requires approved)`,
      );
    }
    return { frontmatter: data };
  }

  if (kind === "work-item") {
    const planPath = path.join(path.dirname(realAbs), "plan.md");
    if (!fs.existsSync(planPath)) {
      throw new PreApprovalError("Cannot file Work Item issue: sibling plan.md does not exist");
    }
    const { data: planFm } = parseFrontmatter(fs.readFileSync(planPath, "utf8"));
    const status = typeof planFm?.status === "string" ? planFm.status.trim().toLowerCase() : null;
    if (status !== "approved") {
      throw new PreApprovalError(
        `Cannot file Work Item issue before plan approval (plan.md status: ${status || "missing"}; requires approved)`,
      );
    }
    const manifest = loadJsonFileStrict(realAbs, "work-items.json");
    const items = Array.isArray(manifest.work_items) ? manifest.work_items : [];
    const wi = items.find((item) => item?.id === workItemId);
    if (!wi) {
      throw new Error(`Work item '${workItemId}' not found in work-items.json`);
    }
    return { manifest, workItem: wi };
  }

  throw new Error(`Invalid --kind '${kind}': expected 'epic' or 'work-item'`);
}

function patchTbdPlaceholder({ kind, realAbs, issueNumber, workItemId = null, force = false }) {
  const ref = `#${issueNumber}`;
  if (kind === "epic") {
    const raw = fs.readFileSync(realAbs, "utf8");
    const fmMatch = raw.match(/^(---\r?\n)([\s\S]*?)(\r?\n---\r?\n?[\s\S]*)$/);
    if (!fmMatch) {
      throw new Error("Cannot patch github_epic: artifact is missing YAML frontmatter");
    }
    const fmBlock = fmMatch[2];
    const lineRe = /^(\s*github_epic\s*:\s*)(["']?)(#?(?:TBD|\d+))\2(\s*(?:#.*)?)$/m;
    const hit = fmBlock.match(lineRe);
    if (!hit) {
      throw new Error("Cannot patch github_epic: field not found in frontmatter");
    }
    const current = hit[3];
    if (current === ref) return { patched: false, reason: "already_matches" };
    if (!/^#?TBD$/i.test(current) && !force) {
      throw new Error(
        `Refusing to overwrite existing github_epic '${current}' with '${ref}' without --force`,
      );
    }
    const updatedFm = fmBlock.replace(lineRe, `$1"${ref}"$4`);
    writeTextAtomic(realAbs, `${fmMatch[1]}${updatedFm}${fmMatch[3]}`);
    return { patched: true };
  }

  const manifest = loadJsonFileStrict(realAbs, "work-items.json");
  const items = Array.isArray(manifest.work_items) ? manifest.work_items : [];
  const wi = items.find((item) => item?.id === workItemId);
  if (!wi) {
    throw new Error(`Cannot patch github_issue: work item '${workItemId}' not found`);
  }
  const current = String(wi.github_issue || "").trim();
  if (current === ref) return { patched: false, reason: "already_matches" };
  if (current && !/^#?TBD$/i.test(current) && !force) {
    throw new Error(
      `Refusing to overwrite existing github_issue '${current}' for ${workItemId} with '${ref}' without --force`,
    );
  }
  wi.github_issue = ref;
  writeJsonAtomic(realAbs, manifest);
  return { patched: true };
}

function findOrCreateIssueRemote({ repo, marker, title, body, labels = [], ghRunner, cwd }) {
  const listRes = ghRunner(
    [
      "issue",
      "list",
      "--repo",
      repo,
      "--state",
      "all",
      "--search",
      marker,
      "--json",
      "number,url,body",
      "--limit",
      "20",
    ],
    { cwd },
  );
  if (listRes.status !== 0) {
    throw new Error(
      `gh issue list failed for ${repo}: ${(listRes.stderr || "").trim() || "unknown error"}`,
    );
  }
  let existingList = [];
  if (listRes.stdout.trim()) {
    try {
      existingList = JSON.parse(listRes.stdout);
    } catch (err) {
      throw new Error(
        `Failed to parse gh issue list output: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }
  const matched = Array.isArray(existingList)
    ? existingList.find((it) => typeof it?.body === "string" && it.body.includes(marker))
    : null;
  if (matched?.number) {
    return {
      status: "reused",
      issueNumber: Number(matched.number),
      url: matched.url || null,
    };
  }

  const createArgs = ["issue", "create", "--repo", repo, "--title", title, "--body-file", "-"];
  for (const label of labels) {
    createArgs.push("--label", String(label));
  }
  const createRes = ghRunner(createArgs, { cwd, input: body });
  if (createRes.status !== 0) {
    throw new Error(
      `gh issue create failed for ${repo}: ${(createRes.stderr || "").trim() || "unknown error"}`,
    );
  }
  const out = createRes.stdout.trim();
  const urlMatch = out.match(/https?:\/\/[^\s]+\/issues\/(\d+)/);
  const numMatch = urlMatch || out.match(/#?(\d+)/);
  if (!numMatch) {
    throw new Error(`Could not parse issue number from gh issue create output: '${out}'`);
  }
  return {
    status: "created",
    issueNumber: Number(numMatch[1]),
    url: urlMatch ? urlMatch[0] : null,
  };
}

/**
 * Post-approval GitHub Epic / Work Item issue filing (`AC-004`, `AC-007`, `AC-010`).
 *
 * @param {Record<string, any>} options
 * @param {{ ghRunner?: GhRunner }} [deps]
 */
export function fileIssue(options, { ghRunner = defaultGhRunner } = {}) {
  const root = options.root || REPO_ROOT;
  const kind = options.kind;
  const symbolicKey = options.symbolicKey || options.key;
  const workItemId = options.workItemId || null;

  if (!symbolicKey || typeof symbolicKey !== "string") {
    throw new Error("file-issue requires a symbolic --key (e.g., epic:001 or wi:001-WI-1)");
  }
  if (kind === "work-item" && !workItemId) {
    throw new Error("file-issue --kind work-item requires --wi <work-item-id>");
  }

  const { realAbs, artifactRelPath } = assertSdlcArtifactPath(root, options.artifactPath);
  assertGoverningApprovalForFiling({ kind, realAbs, workItemId });

  const title = String(options.title || "").trim();
  if (!title) {
    throw new Error("file-issue requires a non-empty --title");
  }
  let rawBody = String(options.body || "");
  if (options.bodyFile) {
    if (!fs.existsSync(options.bodyFile) || !fs.statSync(options.bodyFile).isFile()) {
      throw new Error(`Failed to read --body-file '${options.bodyFile}': file does not exist`);
    }
    rawBody = fs.readFileSync(options.bodyFile, "utf8");
  }
  const marker = issueKeyMarkerFor(symbolicKey);
  const body = rawBody.includes(marker) ? rawBody : `${marker}\n${rawBody}`.trim();
  const labels = Array.isArray(options.labels) ? options.labels.map(String).filter(Boolean) : [];

  const config = loadTelemetryConfig(root);
  const hygiene = scanPayloadForHygiene(
    { kind, symbolicKey, title, labels, body, artifactRelPath },
    { renderedMarkdown: body, kind: "telemetry", maxBytes: config.max_telemetry_comment_bytes },
  );
  if (!hygiene.ok) {
    return {
      status: "hygiene_blocked",
      exitCode: HYGIENE_EXIT_CODE,
      violations: hygiene.violations,
    };
  }

  if (options.dryRun) {
    return {
      status: "dry_run",
      kind,
      symbolicKey,
      title,
      labels,
      artifactRelPath,
      body,
    };
  }

  const repo = resolveRepoSlug(root, options.repo || null);
  const stateDirs = resolveSharedStateDirs(root);
  const wt = getGitWorktreeContext(root);

  if (options.queueOnly) {
    const q = enqueueOperation(stateDirs.queueDir, {
      type: "create-issue",
      stage: "create_pending",
      kind,
      symbolic_key: symbolicKey,
      issue_key_marker: marker,
      work_item_id: workItemId,
      title,
      body,
      labels,
      repo,
      artifact_rel_path: artifactRelPath,
      origin_branch: wt.branch,
      origin_worktree_root: wt.worktreeRoot,
      force: Boolean(options.force),
      resolved_issue_number: null,
      resolved_url: null,
    });
    return {
      status: "queued",
      queueId: q.queueId,
      queueFile: q.queueFile,
      symbolicKey,
      reason: "queue_only",
    };
  }

  try {
    const remote = findOrCreateIssueRemote({
      repo,
      marker,
      title,
      body,
      labels,
      ghRunner,
      cwd: root,
    });
    upsertResolvedRef(stateDirs.resolvedRefsPath, symbolicKey, {
      kind: "issue",
      number: remote.issueNumber,
      url: remote.url,
    });
    const patchRes = patchTbdPlaceholder({
      kind,
      realAbs,
      issueNumber: remote.issueNumber,
      workItemId,
      force: Boolean(options.force),
    });
    if (!options.noFlush) {
      flushQueue({ root, opportunistic: true, repo }, { ghRunner });
    }
    return {
      status: remote.status,
      issueNumber: remote.issueNumber,
      url: remote.url,
      symbolicKey,
      patched: patchRes.patched,
    };
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    const q = enqueueOperation(stateDirs.queueDir, {
      type: "create-issue",
      stage: "create_pending",
      kind,
      symbolic_key: symbolicKey,
      issue_key_marker: marker,
      work_item_id: workItemId,
      title,
      body,
      labels,
      repo,
      artifact_rel_path: artifactRelPath,
      origin_branch: wt.branch,
      origin_worktree_root: wt.worktreeRoot,
      force: Boolean(options.force),
      resolved_issue_number: null,
      resolved_url: null,
    });
    return {
      status: "queued",
      queueId: q.queueId,
      queueFile: q.queueFile,
      symbolicKey,
      reason,
    };
  }
}

function resolveTargetFromLocalState({ targetKey, stateDirs }) {
  if (!targetKey) return null;
  const refs = readResolvedRefs(stateDirs.resolvedRefsPath);
  const hit = refs[targetKey];
  if (
    hit &&
    (hit.kind === "issue" || hit.kind === "pr") &&
    Number.isInteger(hit.number) &&
    hit.number > 0
  ) {
    return { kind: hit.kind, number: hit.number };
  }
  if (targetKey.startsWith("branch:")) {
    const branchName = targetKey.slice("branch:".length);
    for (const prFile of listPendingPrFiles(stateDirs.pendingPrsDir)) {
      try {
        const entry = JSON.parse(fs.readFileSync(prFile, "utf8"));
        if (entry?.head_branch === branchName && entry?.pr_number) {
          return { kind: "pr", number: Number(entry.pr_number) };
        }
      } catch {
        // ignore corrupt tracker file
      }
    }
  }
  return null;
}

/**
 * Chronologically process `.loop-studio/publish-queue/` and reconcile `.loop-studio/pending-prs/`
 * under an exclusive `.flush.lock` with PID + TTL stale-lock recovery (`AC-007`, `AC-008`).
 *
 * @param {Record<string, any>} [options]
 * @param {{ ghRunner?: GhRunner }} [deps]
 */
function ensureStatusLabelsExist({ repo, labels, ghRunner, cwd }) {
  for (const label of labels) {
    const meta = STATUS_LABEL_META[label];
    if (!meta) continue;
    const res = ghRunner(
      [
        "label",
        "create",
        label,
        "--repo",
        repo,
        "--color",
        meta.color,
        "--description",
        meta.description,
        "--force",
      ],
      { cwd },
    );
    if (res.status !== 0) {
      throw new Error(
        `gh label create '${label}' failed: ${(res.stderr || "").trim() || "unknown error"}`,
      );
    }
  }
}

function getStatusLabelDiff(state) {
  if (state === "in_progress") {
    return { add: ["status:in-progress"], remove: ["status:awaiting-epic-pr"] };
  }
  if (state === "awaiting_epic_pr") {
    return { add: ["status:awaiting-epic-pr"], remove: ["status:in-progress"] };
  }
  if (state === "clear") {
    return { add: [], remove: ["status:in-progress", "status:awaiting-epic-pr"] };
  }
  throw new Error(
    `Invalid --state '${state}': expected one of in_progress, awaiting_epic_pr, clear`,
  );
}

function applyIssueStatusLabels({ repo, issueNumber, state, ghRunner, cwd }) {
  const { add, remove } = getStatusLabelDiff(state);
  if (add.length > 0) {
    ensureStatusLabelsExist({ repo, labels: add, ghRunner, cwd });
  }
  const args = ["issue", "edit", String(issueNumber), "--repo", repo];
  for (const label of add) args.push("--add-label", label);
  for (const label of remove) args.push("--remove-label", label);
  const res = ghRunner(args, { cwd });
  if (res.status !== 0) {
    throw new Error(
      `gh issue edit #${issueNumber} status labels failed: ${(res.stderr || "").trim() || "unknown error"}`,
    );
  }
  return { addedLabels: add, removedLabels: remove };
}

function enqueueCoalescedIssueStatus({
  queueDir,
  flushLockPath = null,
  repo,
  issueNumber = null,
  targetKey = null,
  state,
  approvalStatus = null,
  planPath = null,
  epicId = null,
  slug = null,
}) {
  const nowIso = new Date().toISOString();
  const lock = flushLockPath
    ? acquireFlushLock(flushLockPath)
    : { acquired: true, release: () => {} };
  if (!lock.acquired) {
    // Another flush holds .flush.lock: append a fresh operation rather than overwriting in-place
    const enqueued = enqueueOperation(queueDir, {
      type: "issue-status",
      repo,
      issue_number: issueNumber,
      target_key: targetKey,
      state,
      approval_status: approvalStatus,
      plan_path: planPath,
      epic_id: epicId,
      slug,
      updated_at: nowIso,
    });
    return { ...enqueued, coalesced: false };
  }

  try {
    const existingFiles = listQueueFiles(queueDir);
    let matchedFile = null;
    let matchedItem = null;
    const duplicates = [];

    for (const fp of existingFiles) {
      try {
        const parsed = JSON.parse(fs.readFileSync(fp, "utf8"));
        if (parsed?.type !== "issue-status") continue;
        const sameIssue = issueNumber !== null && parsed.issue_number === issueNumber;
        const sameKey = targetKey !== null && parsed.target_key === targetKey;
        if (sameIssue || sameKey) {
          if (!matchedFile) {
            matchedFile = fp;
            matchedItem = parsed;
          } else {
            duplicates.push(fp);
          }
        }
      } catch {
        // ignore corrupt files here
      }
    }

    for (const dup of duplicates) {
      try {
        fs.unlinkSync(dup);
      } catch {
        // ignore
      }
    }

    if (matchedFile && matchedItem) {
      const updated = {
        ...matchedItem,
        repo,
        issue_number: issueNumber ?? matchedItem.issue_number ?? null,
        target_key: targetKey ?? matchedItem.target_key ?? null,
        state,
        approval_status: approvalStatus,
        plan_path: planPath,
        epic_id: epicId,
        slug,
        updated_at: nowIso,
        last_error: null,
      };
      writeJsonAtomic(matchedFile, updated);
      return {
        queueId: updated.id,
        queueFile: matchedFile,
        coalesced: true,
        item: updated,
      };
    }

    const enqueued = enqueueOperation(queueDir, {
      type: "issue-status",
      repo,
      issue_number: issueNumber,
      target_key: targetKey,
      state,
      approval_status: approvalStatus,
      plan_path: planPath,
      epic_id: epicId,
      slug,
      updated_at: nowIso,
    });
    return { ...enqueued, coalesced: false };
  } finally {
    lock.release();
  }
}

/**
 * Manage mutually exclusive Work Item GitHub status labels (`status:in-progress`,
 * `status:awaiting-epic-pr`) with idempotent label creation, fail-closed `plan_authorized`
 * and exit-3 hygiene validation, and coalesced offline `issue-status` queueing (`AC-007`).
 */
export function updateIssueStatus(options, { ghRunner = defaultGhRunner } = {}) {
  const root = options.root || REPO_ROOT;
  const state = options.state;
  if (!VALID_STATUS_STATES.has(state)) {
    throw new Error(
      `Invalid --state '${state}': expected one of in_progress, awaiting_epic_pr, clear`,
    );
  }

  const phase = options.phase || "build";
  const tier = options.tier || "standard";
  const approvalStatus = options.approvalStatus || null;
  const planPath = options.planPath || options.artifactPath || null;
  const epicId = options.epicId ?? null;
  const slug = options.slug ?? null;

  if (approvalStatus === "plan_authorized") {
    assertPlanAuthorized({ root, phase, tier, planPath, epicId, slug });
  }

  const config = loadTelemetryConfig(root);
  const { addedLabels, removedLabels } = (() => {
    const d = getStatusLabelDiff(state);
    return { addedLabels: d.add, removedLabels: d.remove };
  })();

  const hygienePayload = {
    issueNumber: options.issueNumber ?? null,
    targetKey: options.targetKey ?? null,
    state,
    addedLabels,
    removedLabels,
    approvalStatus,
    planPath,
    note: options.note ?? null,
  };
  const hygiene = scanPayloadForHygiene(hygienePayload, {
    kind: "telemetry",
    maxBytes: config.max_telemetry_comment_bytes,
  });
  if (!hygiene.ok) {
    return {
      status: "hygiene_blocked",
      exitCode: HYGIENE_EXIT_CODE,
      violations: hygiene.violations,
    };
  }

  const stateDirs = resolveSharedStateDirs(root);
  let issueNumber = parseIssueRef(options.issueNumber);
  const targetKey = options.targetKey || null;
  if (issueNumber === null && targetKey) {
    const resolved = resolveTargetFromLocalState({ targetKey, stateDirs });
    if (resolved?.kind === "issue") issueNumber = resolved.number;
  }
  if (issueNumber === null && !targetKey) {
    throw new Error("status requires --issue <number> or --target-key <key>");
  }

  const repo = resolveRepoSlug(root, options.repo || null);

  if (options.dryRun) {
    return {
      status: "dry_run",
      state,
      issueNumber,
      targetKey,
      addedLabels,
      removedLabels,
      repo,
    };
  }

  if (issueNumber === null) {
    const q = enqueueCoalescedIssueStatus({
      queueDir: stateDirs.queueDir,
      flushLockPath: stateDirs.flushLockPath,
      repo,
      issueNumber: null,
      targetKey,
      state,
      approvalStatus,
      planPath,
      epicId,
      slug,
    });
    if (!options.noFlush) {
      const flushRes = flushQueue({ root, opportunistic: true, repo }, { ghRunner });
      const delivered = flushRes.statusUpdated?.find((u) => u.id === q.queueId);
      if (delivered) {
        return {
          status: "updated",
          state,
          issueNumber: delivered.issueNumber,
          addedLabels: delivered.addedLabels,
          removedLabels: delivered.removedLabels,
          flushedImmediately: true,
        };
      }
    }
    return {
      status: "queued",
      queueId: q.queueId,
      queueFile: q.queueFile,
      coalesced: q.coalesced,
      state,
      targetKey,
    };
  }

  try {
    const applied = applyIssueStatusLabels({
      repo,
      issueNumber,
      state,
      ghRunner,
      cwd: root,
    });
    if (!options.noFlush) {
      flushQueue({ root, opportunistic: true, repo }, { ghRunner });
    }
    return {
      status: "updated",
      state,
      issueNumber,
      addedLabels: applied.addedLabels,
      removedLabels: applied.removedLabels,
    };
  } catch (err) {
    if (options.queueOnError === false) throw err;
    const reason = err instanceof Error ? err.message : String(err);
    const q = enqueueCoalescedIssueStatus({
      queueDir: stateDirs.queueDir,
      flushLockPath: stateDirs.flushLockPath,
      repo,
      issueNumber,
      targetKey,
      state,
      approvalStatus,
      planPath,
      epicId,
      slug,
    });
    return {
      status: "queued",
      queueId: q.queueId,
      queueFile: q.queueFile,
      coalesced: q.coalesced,
      state,
      issueNumber,
      reason,
    };
  }
}

function isEpicTargetPr(entry, prInfo) {
  if (entry?.pr_scope === "wi-to-epic") return true;
  const baseRef = typeof prInfo?.baseRefName === "string" ? prInfo.baseRefName : "";
  return baseRef.startsWith("epic/");
}

function fetchPrView({ repo, prNumber, root, ghRunner }) {
  const viewRes = ghRunner(
    [
      "pr",
      "view",
      String(prNumber),
      "--repo",
      repo,
      "--json",
      "state,baseRefName,mergedAt,mergeCommit,headRefOid,url",
    ],
    { cwd: root },
  );
  if (viewRes.status !== 0) {
    throw new Error(
      `gh pr view #${prNumber} failed: ${(viewRes.stderr || "").trim() || "unknown error"}`,
    );
  }
  return JSON.parse(viewRes.stdout || "{}");
}

function resolveEpicRefForEntry({ root, entry, fallbackMeta = {} }) {
  const manifestPath = entry?.manifest_path || fallbackMeta.manifestPath || null;
  if (manifestPath) return manifestPath;
  const epicId = entry?.epic_id ?? fallbackMeta.epicId ?? null;
  const slug = entry?.slug ?? fallbackMeta.slug ?? null;
  if (epicId && slug) return `${epicId}-${slug}`;
  return epicId ? String(epicId) : null;
}

function tryReconcileEpicState({ root, epicRef, workItemId = null, prScope, outcome, prNumber }) {
  if (!epicRef) return null;
  const manifestCandidate = path.isAbsolute(epicRef)
    ? epicRef
    : epicRef.endsWith(".json")
      ? path.join(root, epicRef)
      : path.join(root, "docs", "sdlc", epicRef, "work-items.json");
  if (!fs.existsSync(manifestCandidate)) {
    // Also check epic_id-only if epicRef is an id
    const sdlcDir = path.join(root, "docs", "sdlc");
    if (!fs.existsSync(sdlcDir)) return null;
    const match = fs
      .readdirSync(sdlcDir, { withFileTypes: true })
      .find(
        (d) => d.isDirectory() && (d.name === String(epicRef) || d.name.startsWith(`${epicRef}-`)),
      );
    if (!match) return null;
  }
  return reconcileEpicPrEvent({
    root,
    epic: epicRef,
    workItemId,
    prScope,
    outcome,
    prNumber,
  });
}

function readManifestMeta(root, epicRef) {
  if (!epicRef) return null;
  const candidates = [
    path.isAbsolute(epicRef) ? epicRef : path.join(root, epicRef),
    path.join(root, "docs", "sdlc", epicRef, "work-items.json"),
  ];
  for (const cand of candidates) {
    if (fs.existsSync(cand) && fs.statSync(cand).isFile()) {
      try {
        return JSON.parse(fs.readFileSync(cand, "utf8"));
      } catch {
        return null;
      }
    }
  }
  return null;
}

function reconcileClosedPrLocked({
  root = REPO_ROOT,
  stateDirs,
  prNumber,
  prFile = null,
  repo = null,
  ghRunner = null,
}) {
  const targetPrFile = prFile || path.join(stateDirs.pendingPrsDir, `pr-${prNumber}.json`);
  let entry = null;
  if (fs.existsSync(targetPrFile)) {
    try {
      entry = JSON.parse(fs.readFileSync(targetPrFile, "utf8"));
    } catch {
      entry = null;
    }
  }

  let epicReconciled = null;
  let statusReverted = false;
  if (entry) {
    const epicRef = resolveEpicRefForEntry({ root, entry });
    const prScope =
      entry.pr_scope ||
      (entry.base_branch && String(entry.base_branch).startsWith("epic/")
        ? "wi-to-epic"
        : "wi-to-main");
    epicReconciled = tryReconcileEpicState({
      root,
      epicRef,
      workItemId: entry.work_item_id || null,
      prScope,
      outcome: "CLOSED",
      prNumber,
    });

    const isWiToEpic =
      prScope === "wi-to-epic" ||
      (typeof entry.base_branch === "string" && entry.base_branch.startsWith("epic/"));
    if (isWiToEpic && ghRunner && entry.canonical_target?.kind === "issue") {
      const effectiveRepo = repo || entry.repo || null;
      if (effectiveRepo) {
        try {
          applyIssueStatusLabels({
            repo: effectiveRepo,
            issueNumber: entry.canonical_target.number,
            state: "in_progress",
            ghRunner,
            cwd: root,
          });
          statusReverted = true;
        } catch {
          // Best-effort label revert on close
        }
      }
    }
  }

  let removedQueueItems = 0;
  for (const fp of listQueueFiles(stateDirs.queueDir)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(fp, "utf8"));
      if (
        parsed?.type === "publish-telemetry" &&
        parsed.record?.gate === "distributed" &&
        Number(parsed.record?.links?.pr_number) === Number(prNumber)
      ) {
        fs.unlinkSync(fp);
        removedQueueItems += 1;
      }
    } catch {
      // Leave corrupt queue entries for flushQueue error reporting
    }
  }

  // Remove pending-prs/pr-<N>.json LAST so interrupted runs can recover cleanly
  let removedPendingPr = false;
  if (fs.existsSync(targetPrFile)) {
    fs.unlinkSync(targetPrFile);
    removedPendingPr = true;
  }

  return {
    status: "reconciled",
    prNumber,
    removedPendingPr,
    removedQueueItems,
    epicReconciled,
    statusReverted,
  };
}

/**
 * Best-effort check off `- [ ] ` checkboxes (under `### Tasks` when present)
 * on Work Item GitHub issues after a `main`-target `build` PR merges.
 *
 * @param {{
 *   root?: string;
 *   repo: string;
 *   targetIssue?: number | null;
 *   epicId?: string | null;
 *   slug?: string | null;
 *   workItemId?: string | null;
 *   linkedWorkItemIssues?: Array<number | string>;
 *   manifestPath?: string | null;
 * }} opts
 * @param {{ ghRunner?: Function }} [deps]
 * @returns {number[]} Issue numbers successfully updated.
 */
export function checkOffWorkItemChecklists(
  {
    root = REPO_ROOT,
    repo,
    targetIssue = null,
    epicId = null,
    slug = null,
    workItemId = null,
    linkedWorkItemIssues = [],
    manifestPath = null,
  },
  { ghRunner = defaultGhRunner } = {},
) {
  const candidates = new Set();
  const parsedTarget = parseIssueRef(targetIssue);
  if (workItemId && parsedTarget) {
    candidates.add(parsedTarget);
  } else {
    for (const raw of linkedWorkItemIssues || []) {
      const num = parseIssueRef(raw);
      if (num) candidates.add(num);
    }
    const resolvedManifest = manifestPath
      ? path.isAbsolute(manifestPath)
        ? manifestPath
        : path.join(root, manifestPath)
      : epicId && slug
        ? path.join(root, "docs", "sdlc", `${epicId}-${slug}`, "work-items.json")
        : null;
    if (resolvedManifest && fs.existsSync(resolvedManifest)) {
      try {
        const manifest = JSON.parse(fs.readFileSync(resolvedManifest, "utf8"));
        for (const wi of manifest?.work_items || []) {
          const num = parseIssueRef(wi?.github_issue);
          if (num) candidates.add(num);
        }
      } catch {
        // Best-effort only; ignore malformed manifests
      }
    }
  }

  const checkedOffIssues = [];
  for (const num of candidates) {
    try {
      const view = ghRunner(["issue", "view", String(num), "--repo", repo, "--json", "body"], {
        cwd: root,
      });
      if (view?.status !== 0) continue;
      const parsed = JSON.parse(String(view.stdout || "{}"));
      const body = parsed?.body;
      if (typeof body !== "string" || !body.includes("- [ ] ")) continue;

      const tasksHeadingRe = /^###\s+Tasks\b[^\r\n]*\r?\n/m;
      const match = tasksHeadingRe.exec(body);
      let updatedBody;
      if (match) {
        const sectionStart = match.index + match[0].length;
        const rest = body.slice(sectionStart);
        const nextHeading = /^###\s+/m.exec(rest);
        const sectionEnd = nextHeading ? sectionStart + nextHeading.index : body.length;
        updatedBody =
          body.slice(0, sectionStart) +
          body.slice(sectionStart, sectionEnd).replace(/^- \[ \] /gm, "- [x] ") +
          body.slice(sectionEnd);
      } else {
        updatedBody = body.replace(/^- \[ \] /gm, "- [x] ");
      }

      if (updatedBody === body) continue;
      const edit = ghRunner(["issue", "edit", String(num), "--repo", repo, "--body", updatedBody], {
        cwd: root,
      });
      if (edit?.status === 0) {
        checkedOffIssues.push(num);
      }
    } catch {
      // Best-effort post-merge hygiene: never fail merge reconciliation
    }
  }
  return checkedOffIssues;
}

function clearStatusLabelsBestEffort({ repo, issueNumbers, ghRunner, root }) {
  for (const raw of issueNumbers) {
    const num = parseIssueRef(raw);
    if (!num) continue;
    try {
      applyIssueStatusLabels({
        repo,
        issueNumber: num,
        state: "clear",
        ghRunner,
        cwd: root,
      });
    } catch {
      // Best-effort cleanup
    }
  }
}

function reconcileMergedPrLocked(
  {
    root,
    repo,
    prNumber,
    prInfo,
    entry = null,
    prFile = null,
    distributedSummary = null,
    fallbackMeta = {},
  },
  { ghRunner },
) {
  const targetIssue =
    entry?.canonical_target?.kind === "issue"
      ? entry.canonical_target.number
      : parseIssueRef(fallbackMeta.canonicalIssue ?? null);
  const effectiveEntry = {
    ...(entry || {}),
    ...(fallbackMeta.prScope ? { pr_scope: fallbackMeta.prScope } : {}),
  };
  const summary = distributedSummary ?? entry?.distributed_summary ?? null;
  const baseRefName = typeof prInfo?.baseRefName === "string" ? prInfo.baseRefName : null;

  const phase = entry?.phase || fallbackMeta.phase || "build";
  const epicId = entry?.epic_id ?? fallbackMeta.epicId ?? null;
  const slug = entry?.slug ?? fallbackMeta.slug ?? null;
  const workItemId = entry?.work_item_id ?? fallbackMeta.workItemId ?? null;
  const epicRef = resolveEpicRefForEntry({ root, entry, fallbackMeta });
  const manifest = readManifestMeta(root, epicRef);

  const linkedWorkItemIssues = Array.isArray(entry?.linked_work_item_issues)
    ? entry.linked_work_item_issues
    : Array.isArray(fallbackMeta.linkedWorkItemIssues)
      ? fallbackMeta.linkedWorkItemIssues
      : [];
  const parentEpicIssue = parseIssueRef(
    entry?.parent_epic_issue ?? fallbackMeta.parentEpicIssue ?? manifest?.github_epic ?? null,
  );

  const prScope =
    effectiveEntry.pr_scope ||
    (isEpicTargetPr(effectiveEntry, prInfo)
      ? "wi-to-epic"
      : linkedWorkItemIssues.length > 0 || (!workItemId && epicId && phase === "build")
        ? "epic-to-main"
        : phase === "build" || workItemId
          ? "wi-to-main"
          : "spec-to-main");

  if (prScope === "wi-to-epic" || isEpicTargetPr(effectiveEntry, prInfo)) {
    let evidenceAction = null;
    if (summary && typeof summary === "object") {
      const evRes = publishEvidence(
        {
          root,
          repo,
          prNumber,
          canonicalIssue: targetIssue,
          epicId,
          slug,
          phase,
          target: entry?.target ?? fallbackMeta.target ?? null,
          workItemId,
          tier: entry?.tier || fallbackMeta.tier || "standard",
          branch: entry?.head_branch ?? fallbackMeta.branch ?? null,
          artifactPath: entry?.artifact_path ?? fallbackMeta.artifactPath ?? null,
          distributedSummary: summary,
          noFlush: true,
          skipPendingPrWrite: true,
        },
        { ghRunner },
      );
      if (evRes.status !== "published") {
        throw new Error(
          `Distributed evidence publish returned status '${evRes.status}'${evRes.error ? `: ${evRes.error}` : ""}`,
        );
      }
      evidenceAction = evRes.action || evRes.status;
    }

    const epicReconciled = tryReconcileEpicState({
      root,
      epicRef,
      workItemId,
      prScope: "wi-to-epic",
      outcome: "MERGED",
      prNumber,
    });

    const wiIssue = targetIssue ?? parseIssueRef(linkedWorkItemIssues[0]);
    if (wiIssue) {
      try {
        applyIssueStatusLabels({
          repo,
          issueNumber: wiIssue,
          state: "awaiting_epic_pr",
          ghRunner,
          cwd: root,
        });
      } catch {
        // Best-effort status label update
      }
    }

    if (prFile && fs.existsSync(prFile)) {
      fs.unlinkSync(prFile);
    }
    return {
      status: "reconciled",
      prNumber,
      scope: "epic",
      baseRefName,
      prScope: "wi-to-epic",
      target: null,
      milestoneId: null,
      evidenceAction,
      epicReconciled,
    };
  }

  if (prScope === "epic-to-main") {
    const epicTargetIssue = parentEpicIssue ?? targetIssue;
    const distRes = publishTelemetry(
      {
        root,
        repo,
        epicId,
        slug,
        phase,
        gate: "distributed",
        tier: entry?.tier || fallbackMeta.tier || "standard",
        target: entry?.target ?? fallbackMeta.target ?? null,
        workItemId: null,
        issueNumber: epicTargetIssue,
        prNumber,
        branch: entry?.head_branch ?? fallbackMeta.branch ?? null,
        artifactPath: entry?.artifact_path ?? fallbackMeta.artifactPath ?? null,
        commitSha: prInfo.mergeCommit?.oid || prInfo.headRefOid || null,
        approvalStatus: "merged",
        timestamp: prInfo.mergedAt || new Date().toISOString(),
        ...(summary !== null && summary !== undefined ? { distributedGate: summary } : {}),
        noFlush: true,
        queueOnError: false,
      },
      { ghRunner },
    );
    if (distRes.status !== "published") {
      throw new Error(`Distributed telemetry publish returned status '${distRes.status}'`);
    }

    const epicReconciled = tryReconcileEpicState({
      root,
      epicRef,
      workItemId: null,
      prScope: "epic-to-main",
      outcome: "MERGED",
      prNumber,
    });

    const manifestWiIssues = (manifest?.work_items || [])
      .map((w) => parseIssueRef(w?.github_issue))
      .filter(Boolean);
    const allWiIssues = [...new Set([...linkedWorkItemIssues, ...manifestWiIssues])];
    clearStatusLabelsBestEffort({ repo, issueNumbers: allWiIssues, ghRunner, root });

    const checkedOffIssues =
      phase === "build"
        ? checkOffWorkItemChecklists(
            {
              root,
              repo,
              targetIssue: epicTargetIssue,
              epicId,
              slug,
              workItemId: null,
              linkedWorkItemIssues: allWiIssues,
              manifestPath: entry?.manifest_path ?? fallbackMeta.manifestPath ?? null,
            },
            { ghRunner },
          )
        : [];

    if (prFile && fs.existsSync(prFile)) {
      fs.unlinkSync(prFile);
    }
    return {
      status: "reconciled",
      prNumber,
      scope: "main",
      baseRefName,
      prScope: "epic-to-main",
      target: distRes.target,
      milestoneId: distRes.record?.milestone_id || null,
      evidenceAction: null,
      checkedOffIssues,
      epicReconciled,
    };
  }

  const distRes = publishTelemetry(
    {
      root,
      repo,
      epicId,
      slug,
      phase,
      gate: "distributed",
      tier: entry?.tier || fallbackMeta.tier || "standard",
      target: entry?.target ?? fallbackMeta.target ?? null,
      workItemId,
      issueNumber: targetIssue,
      prNumber,
      branch: entry?.head_branch ?? fallbackMeta.branch ?? null,
      artifactPath: entry?.artifact_path ?? fallbackMeta.artifactPath ?? null,
      commitSha: prInfo.mergeCommit?.oid || prInfo.headRefOid || null,
      approvalStatus: "merged",
      timestamp: prInfo.mergedAt || new Date().toISOString(),
      ...(summary !== null && summary !== undefined ? { distributedGate: summary } : {}),
      noFlush: true,
      queueOnError: false,
    },
    { ghRunner },
  );
  if (distRes.status !== "published") {
    throw new Error(`Distributed telemetry publish returned status '${distRes.status}'`);
  }

  if (targetIssue) {
    clearStatusLabelsBestEffort({ repo, issueNumbers: [targetIssue], ghRunner, root });
  }

  const checkedOffIssues =
    phase === "build"
      ? checkOffWorkItemChecklists(
          {
            root,
            repo,
            targetIssue,
            epicId,
            slug,
            workItemId,
            manifestPath: entry?.manifest_path ?? fallbackMeta.manifestPath ?? null,
          },
          { ghRunner },
        )
      : [];

  let epicReconciled = null;
  let parentEpicClosed = false;
  let parentEpicMilestoneId = null;

  if (prScope === "wi-to-main" && epicRef) {
    epicReconciled = tryReconcileEpicState({
      root,
      epicRef,
      workItemId,
      prScope: "wi-to-main",
      outcome: "MERGED",
      prNumber,
    });

    if (epicReconciled?.updated && epicReconciled?.all_merged && parentEpicIssue) {
      const closeRes = ghRunner(
        [
          "issue",
          "close",
          String(parentEpicIssue),
          "--repo",
          repo,
          "--comment",
          `All manifest Work Items merged to main (completed via PR #${prNumber}).`,
        ],
        { cwd: root },
      );
      if (closeRes?.status !== 0) {
        throw new Error(
          `gh issue close #${parentEpicIssue} failed: ${(closeRes?.stderr || "").trim() || "unknown error"}`,
        );
      }
      parentEpicClosed = true;

      const epicDistRes = publishTelemetry(
        {
          root,
          repo,
          epicId,
          slug,
          phase: "build",
          gate: "distributed",
          tier: entry?.tier || fallbackMeta.tier || "standard",
          target: null,
          workItemId: null,
          issueNumber: parentEpicIssue,
          prNumber,
          branch: entry?.head_branch ?? fallbackMeta.branch ?? null,
          artifactPath: entry?.artifact_path ?? fallbackMeta.artifactPath ?? null,
          commitSha: prInfo.mergeCommit?.oid || prInfo.headRefOid || null,
          approvalStatus: "merged",
          timestamp: prInfo.mergedAt || new Date().toISOString(),
          noFlush: true,
          queueOnError: false,
        },
        { ghRunner },
      );
      if (epicDistRes.status === "published") {
        parentEpicMilestoneId = epicDistRes.record?.milestone_id || null;
      }
    }
  }

  if (prFile && fs.existsSync(prFile)) {
    fs.unlinkSync(prFile);
  }
  return {
    status: "reconciled",
    prNumber,
    scope: "main",
    baseRefName,
    prScope,
    target: distRes.target,
    milestoneId: distRes.record?.milestone_id || null,
    evidenceAction: null,
    checkedOffIssues,
    epicReconciled,
    parentEpicClosed,
    parentEpicMilestoneId,
  };
}

/**
 * Reconcile a `MERGED` PR under `.flush.lock` (`baseRefName` / `pr_scope`-aware) for `pr-listen.mjs`.
 *
 * @param {{
 *   root?: string;
 *   prNumber: number | string;
 *   prInfo?: Record<string, any> | null;
 *   repo?: string | null;
 *   distributedSummary?: Record<string, any> | null;
 *   canonicalIssue?: number | string | null;
 *   epicId?: string | null;
 *   slug?: string | null;
 *   phase?: string | null;
 *   target?: string | null;
 *   workItemId?: string | null;
 *   tier?: string | null;
 *   branch?: string | null;
 *   artifactPath?: string | null;
 *   prScope?: string | null;
 *   parentEpicIssue?: number | string | null;
 *   linkedWorkItemIssues?: Array<number | string> | null;
 *   manifestPath?: string | null;
 *   lockTtlMs?: number;
 * }} options
 * @param {{ ghRunner?: GhRunner }} [deps]
 */
export function reconcileMergedPr(options, { ghRunner = defaultGhRunner } = {}) {
  const root = options.root || REPO_ROOT;
  const prNumber = parseIssueRef(options.prNumber);
  if (prNumber === null) {
    throw new Error("reconcileMergedPr requires a valid positive integer prNumber");
  }
  const stateDirs = resolveSharedStateDirs(root);
  const lock = acquireFlushLock(
    stateDirs.flushLockPath,
    options.lockTtlMs ?? DEFAULT_FLUSH_LOCK_TTL_MS,
  );
  if (!lock.acquired) {
    return {
      status: "locked",
      reason: "flush_lock_active",
      prNumber,
      lockHolder: lock.lockHolder || null,
    };
  }
  try {
    const prFile = path.join(stateDirs.pendingPrsDir, `pr-${prNumber}.json`);
    const entry = fs.existsSync(prFile) ? JSON.parse(fs.readFileSync(prFile, "utf8")) : null;
    const repo = options.repo || entry?.repo || resolveRepoSlug(root, null);
    const prInfo = options.prInfo || fetchPrView({ repo, prNumber, root, ghRunner });
    return reconcileMergedPrLocked(
      {
        root,
        repo,
        prNumber,
        prInfo,
        entry,
        prFile,
        distributedSummary: options.distributedSummary ?? null,
        fallbackMeta: {
          canonicalIssue: options.canonicalIssue ?? null,
          epicId: options.epicId ?? null,
          slug: options.slug ?? null,
          phase: options.phase ?? null,
          target: options.target ?? null,
          workItemId: options.workItemId ?? null,
          tier: options.tier ?? null,
          branch: options.branch ?? null,
          artifactPath: options.artifactPath ?? null,
          prScope: options.prScope ?? null,
          parentEpicIssue: options.parentEpicIssue ?? null,
          linkedWorkItemIssues: options.linkedWorkItemIssues ?? null,
          manifestPath: options.manifestPath ?? null,
        },
      },
      { ghRunner },
    );
  } finally {
    lock.release();
  }
}

/**
 * Reconcile an unmerged `CLOSED` PR under `.flush.lock`, reverting epic state if tracked,
 * removing unsent distributed queue items while preserving `local` telemetry, and removing
 * `pending-prs/pr-<N>.json` last (`pr-listen.mjs`).
 */
export function reconcileClosedPr(options, { ghRunner = defaultGhRunner } = {}) {
  const root = options.root || REPO_ROOT;
  const prNumber = parseIssueRef(options.prNumber);
  if (prNumber === null) {
    throw new Error("reconcileClosedPr requires a valid positive integer prNumber");
  }
  const stateDirs = resolveSharedStateDirs(root);
  const lock = acquireFlushLock(
    stateDirs.flushLockPath,
    options.lockTtlMs ?? DEFAULT_FLUSH_LOCK_TTL_MS,
  );
  if (!lock.acquired) {
    return {
      status: "locked",
      reason: "flush_lock_active",
      prNumber,
      lockHolder: lock.lockHolder || null,
    };
  }
  try {
    return reconcileClosedPrLocked({
      root,
      stateDirs,
      prNumber,
      repo: options.repo || null,
      ghRunner,
    });
  } finally {
    lock.release();
  }
}

export function flushQueue(options = {}, { ghRunner = defaultGhRunner } = {}) {
  const root = options.root || REPO_ROOT;
  const opportunistic = Boolean(options.opportunistic);
  const skipPrNumbers = new Set((options.skipPrNumbers || []).map(Number));
  const stateDirs = resolveSharedStateDirs(root);

  const initialQueue = listQueueFiles(stateDirs.queueDir);
  const initialPrs = listPendingPrFiles(stateDirs.pendingPrsDir).filter((fp) => {
    const m = path.basename(fp).match(/^pr-(\d+)\.json$/);
    return !m || !skipPrNumbers.has(Number(m[1]));
  });

  if (opportunistic && initialQueue.length === 0 && initialPrs.length === 0) {
    return {
      status: "noop",
      created: [],
      patched: [],
      statusUpdated: [],
      flushed: [],
      reconciledMerged: [],
      reconciledClosed: [],
      pendingPlaceholderPatches: [],
      failed: [],
    };
  }

  const lock = acquireFlushLock(
    stateDirs.flushLockPath,
    options.lockTtlMs ?? DEFAULT_FLUSH_LOCK_TTL_MS,
  );
  if (!lock.acquired) {
    return {
      status: opportunistic ? "skipped_locked" : "locked",
      reason: "flush_lock_active",
      lockHolder: lock.lockHolder || null,
      created: [],
      patched: [],
      statusUpdated: [],
      flushed: [],
      reconciledMerged: [],
      reconciledClosed: [],
      pendingPlaceholderPatches: [],
      failed: [],
    };
  }

  const created = [];
  const patched = [];
  const statusUpdated = [];
  const flushed = [];
  const reconciledMerged = [];
  const reconciledClosed = [];
  const pendingPlaceholderPatches = [];
  const failed = [];

  try {
    const wt = getGitWorktreeContext(root);
    const queueFiles = listQueueFiles(stateDirs.queueDir);
    const createItems = [];
    const statusItems = [];
    const publishItems = [];

    for (const fp of queueFiles) {
      try {
        const parsed = JSON.parse(fs.readFileSync(fp, "utf8"));
        if (parsed?.type === "create-issue") createItems.push({ fp, item: parsed });
        else if (parsed?.type === "issue-status") statusItems.push({ fp, item: parsed });
        else if (parsed?.type === "publish-telemetry") publishItems.push({ fp, item: parsed });
      } catch (err) {
        failed.push({
          file: path.basename(fp),
          error: `Corrupt queue JSON: ${err instanceof Error ? err.message : String(err)}`,
        });
      }
    }

    // 1. Process create-issue items first (including cross-worktree patch_pending lifecycle)
    for (const { fp, item } of createItems) {
      try {
        const repo = item.repo || resolveRepoSlug(root, options.repo || null);
        let issueNumber = item.resolved_issue_number ?? null;
        let url = item.resolved_url ?? null;
        let remoteAction = null;

        if (item.stage !== "patch_pending") {
          const remote = findOrCreateIssueRemote({
            repo,
            marker: item.issue_key_marker || issueKeyMarkerFor(item.symbolic_key),
            title: item.title,
            body: item.body,
            labels: item.labels || [],
            ghRunner,
            cwd: root,
          });
          issueNumber = remote.issueNumber;
          url = remote.url;
          remoteAction = remote.status;
          upsertResolvedRef(stateDirs.resolvedRefsPath, item.symbolic_key, {
            kind: "issue",
            number: issueNumber,
            url,
          });
          created.push({
            id: item.id,
            symbolicKey: item.symbolic_key,
            issueNumber,
            url,
            action: remoteAction,
          });
        }

        const sameWorktree =
          (!item.origin_worktree_root || item.origin_worktree_root === wt.worktreeRoot) &&
          (!item.origin_branch || item.origin_branch === wt.branch);

        if (sameWorktree) {
          const { realAbs } = assertSdlcArtifactPath(root, item.artifact_rel_path);
          const patchRes = patchTbdPlaceholder({
            kind: item.kind,
            realAbs,
            issueNumber,
            workItemId: item.work_item_id || null,
            force: Boolean(item.force),
          });
          patched.push({
            id: item.id,
            symbolicKey: item.symbolic_key,
            issueNumber,
            artifactRelPath: item.artifact_rel_path,
            patched: patchRes.patched,
          });
          fs.unlinkSync(fp);
        } else {
          const updatedItem = {
            ...item,
            stage: "patch_pending",
            resolved_issue_number: issueNumber,
            resolved_url: url,
            last_error: null,
          };
          writeJsonAtomic(fp, updatedItem);
          pendingPlaceholderPatches.push({
            id: item.id,
            symbolicKey: item.symbolic_key,
            issueNumber,
            artifactRelPath: item.artifact_rel_path,
            originBranch: item.origin_branch,
            originWorktreeRoot: item.origin_worktree_root,
          });
        }
      } catch (err) {
        const errMsg = err instanceof Error ? err.message : String(err);
        writeJsonAtomic(fp, {
          ...item,
          attempts: (item.attempts || 0) + 1,
          last_error: errMsg,
          last_attempt_at: new Date().toISOString(),
        });
        failed.push({
          id: item.id,
          type: "create-issue",
          symbolicKey: item.symbolic_key,
          error: errMsg,
        });
      }
    }

    // 2. Process coalesced issue-status items (latest desired state per issue/target_key)
    statusItems.sort((a, b) => {
      const tsA = String(a.item.updated_at || a.item.created_at || "");
      const tsB = String(b.item.updated_at || b.item.created_at || "");
      return tsA.localeCompare(tsB);
    });
    const coalescedStatusMap = new Map();
    for (const entry of statusItems) {
      let issueNum = parseIssueRef(entry.item.issue_number);
      if (issueNum === null && entry.item.target_key) {
        const resolved = resolveTargetFromLocalState({
          targetKey: entry.item.target_key,
          stateDirs,
        });
        if (resolved?.kind === "issue") issueNum = resolved.number;
      }
      const coalesceKey =
        issueNum !== null
          ? `issue:${issueNum}`
          : entry.item.target_key
            ? `key:${entry.item.target_key}`
            : `id:${entry.item.id}`;
      const prev = coalescedStatusMap.get(coalesceKey);
      if (prev && fs.existsSync(prev.fp)) {
        try {
          fs.unlinkSync(prev.fp);
        } catch {
          // ignore
        }
      }
      coalescedStatusMap.set(coalesceKey, { ...entry, resolvedIssueNumber: issueNum });
    }

    for (const { fp, item, resolvedIssueNumber } of coalescedStatusMap.values()) {
      if (resolvedIssueNumber === null) continue; // Wait for create-issue resolution
      try {
        const repo = item.repo || resolveRepoSlug(root, options.repo || null);
        const applied = applyIssueStatusLabels({
          repo,
          issueNumber: resolvedIssueNumber,
          state: item.state,
          ghRunner,
          cwd: root,
        });
        fs.unlinkSync(fp);
        statusUpdated.push({
          id: item.id,
          issueNumber: resolvedIssueNumber,
          state: item.state,
          addedLabels: applied.addedLabels,
          removedLabels: applied.removedLabels,
        });
      } catch (err) {
        const errMsg = err instanceof Error ? err.message : String(err);
        writeJsonAtomic(fp, {
          ...item,
          attempts: (item.attempts || 0) + 1,
          last_error: errMsg,
          last_attempt_at: new Date().toISOString(),
        });
        failed.push({
          id: item.id,
          type: "issue-status",
          issueNumber: resolvedIssueNumber,
          error: errMsg,
        });
      }
    }

    // 3. Reconcile tracked pending PRs (MERGED -> pr_scope-aware; CLOSED -> revert + discard distributed; OPEN -> keep)
    const closedPrNumbers = new Set();
    for (const prFile of listPendingPrFiles(stateDirs.pendingPrsDir)) {
      let entry;
      try {
        entry = JSON.parse(fs.readFileSync(prFile, "utf8"));
      } catch (err) {
        failed.push({
          file: path.basename(prFile),
          error: `Corrupt pending-prs JSON: ${err instanceof Error ? err.message : String(err)}`,
        });
        continue;
      }
      const prNum = Number(entry?.pr_number);
      if (!prNum || skipPrNumbers.has(prNum)) continue;

      try {
        const repo = entry.repo || resolveRepoSlug(root, options.repo || null);
        const prInfo = fetchPrView({ repo, prNumber: prNum, root, ghRunner });
        const state = String(prInfo.state || "").toUpperCase();

        if (state === "MERGED") {
          const rec = reconcileMergedPrLocked(
            { root, repo, prNumber: prNum, prInfo, entry, prFile },
            { ghRunner },
          );
          reconciledMerged.push({
            prNumber: prNum,
            target: rec.target,
            milestoneId: rec.milestoneId,
            scope: rec.scope,
            prScope: rec.prScope,
            baseRefName: rec.baseRefName,
          });
        } else if (state === "CLOSED") {
          closedPrNumbers.add(prNum);
          reconcileClosedPrLocked({ root, stateDirs, prNumber: prNum, prFile, repo, ghRunner });
          reconciledClosed.push({ prNumber: prNum });
        }
      } catch (err) {
        const errMsg = err instanceof Error ? err.message : String(err);
        failed.push({ type: "pending-pr", prNumber: prNum, error: errMsg });
      }
    }

    // 4. Process publish-telemetry items in chronological order
    const config = loadTelemetryConfig(root);
    for (const { fp, item } of publishItems) {
      // Discard unsent queued distributed-gate records for PRs closed without merging (AC-001)
      const itemPrNum = item.record?.links?.pr_number ?? null;
      if (
        item.record?.gate === "distributed" &&
        itemPrNum &&
        closedPrNumbers.has(Number(itemPrNum))
      ) {
        if (fs.existsSync(fp)) fs.unlinkSync(fp);
        continue;
      }

      try {
        let target = item.concrete_target || null;
        if (!target && item.target_key) {
          target = resolveTargetFromLocalState({ targetKey: item.target_key, stateDirs });
        }
        if (!target) continue; // Dependency not yet resolved; keep queued cleanly

        const record = {
          ...item.record,
          canonical_target: target,
          links: {
            ...item.record.links,
            pr_number:
              item.record.links?.pr_number ?? (target.kind === "pr" ? target.number : null),
          },
        };
        const schemaCheck = validateTelemetryRecord(record);
        if (!schemaCheck.ok) {
          throw new Error(
            `Queued record failed schema v1 validation: ${schemaCheck.errors.join("; ")}`,
          );
        }
        const body = renderTelemetryComment(record);
        const hygiene = scanPayloadForHygiene(record, {
          renderedMarkdown: body,
          kind: "telemetry",
          maxBytes: config.max_telemetry_comment_bytes,
        });
        if (!hygiene.ok) {
          throw new Error(
            `Queued record failed hygiene check: ${hygiene.violations.map((v) => v.rule).join(", ")}`,
          );
        }

        const repo = item.repo || resolveRepoSlug(root, options.repo || null);
        const upsert = upsertCommentByMarker({
          repo,
          issueNumber: target.number,
          marker: telemetryMarkerFor(record.milestone_id),
          body,
          ghRunner,
          dryRun: false,
          cwd: root,
        });
        fs.unlinkSync(fp);
        flushed.push({
          id: item.id,
          milestoneId: record.milestone_id,
          target,
          action: upsert.action,
          commentId: upsert.commentId,
        });
      } catch (err) {
        const errMsg = err instanceof Error ? err.message : String(err);
        writeJsonAtomic(fp, {
          ...item,
          attempts: (item.attempts || 0) + 1,
          last_error: errMsg,
          last_attempt_at: new Date().toISOString(),
        });
        failed.push({
          id: item.id,
          type: "publish-telemetry",
          milestoneId: item.milestone_id,
          error: errMsg,
        });
      }
    }

    return {
      status: "ok",
      created,
      patched,
      statusUpdated,
      flushed,
      reconciledMerged,
      reconciledClosed,
      pendingPlaceholderPatches,
      failed,
    };
  } finally {
    lock.release();
  }
}

export function getTelemetryQueueStatus(root = REPO_ROOT) {
  const stateDirs = resolveSharedStateDirs(root);
  const queueFiles = listQueueFiles(stateDirs.queueDir);
  const pendingPrFiles = listPendingPrFiles(stateDirs.pendingPrsDir);

  let pendingCount = 0;
  let failedCount = 0;
  let patchPendingCount = 0;
  const failedItems = [];

  for (const fp of queueFiles) {
    pendingCount += 1;
    try {
      const parsed = JSON.parse(fs.readFileSync(fp, "utf8"));
      if (parsed?.stage === "patch_pending") patchPendingCount += 1;
      if (parsed?.last_error) {
        failedCount += 1;
        failedItems.push({
          id: parsed.id || path.basename(fp),
          type: parsed.type || "unknown",
          error: parsed.last_error,
        });
      }
    } catch {
      failedCount += 1;
      failedItems.push({ id: path.basename(fp), type: "corrupt", error: "unreadable JSON" });
    }
  }

  return {
    queueDir: stateDirs.queueDir,
    pendingPrsDir: stateDirs.pendingPrsDir,
    pendingCount,
    failedCount,
    patchPendingCount,
    pendingPrCount: pendingPrFiles.length,
    failedItems,
  };
}

/**
 * Assemble, validate, hygiene-check, and publish a single milestone telemetry comment.
 *
 * @param {Record<string, any>} options
 * @param {{ ghRunner?: GhRunner }} [deps]
 */
function resolveDistributedSummary(options, fallback = undefined) {
  if (options.distributedGate !== undefined) return options.distributedGate;
  if (options.distributedSummary !== undefined) return options.distributedSummary;
  if (options.distributedSummaryPath) {
    return loadJsonFileStrict(options.distributedSummaryPath, "distributed-summary");
  }
  return fallback;
}

export function publishTelemetry(options, { ghRunner = defaultGhRunner } = {}) {
  const root = options.root || REPO_ROOT;
  const phase = options.phase;
  const gate = options.gate || "local";
  const tier = options.tier || "standard";

  if (!VALID_PHASES.has(phase)) {
    throw new Error(`Invalid --phase '${phase}': expected one of ${[...VALID_PHASES].join(", ")}`);
  }
  if (!VALID_GATES.has(gate)) {
    throw new Error(`Invalid --gate '${gate}': expected 'local' or 'distributed'`);
  }
  if (!VALID_TIERS.has(tier)) {
    throw new Error(`Invalid --tier '${tier}': expected one of ${[...VALID_TIERS].join(", ")}`);
  }

  const config = loadTelemetryConfig(root);
  const prNumber = parseIssueRef(options.prNumber);
  const artifactInfo = inspectArtifact({
    root,
    phase,
    gate,
    prNumber,
    artifactPath: options.artifactPath || null,
  });

  const fm = artifactInfo.frontmatter;
  const epicId = options.epicId ?? (fm?.epic_id ? String(fm.epic_id) : null);
  const slug = options.slug ?? (fm?.slug ? String(fm.slug) : null);
  const target = options.target ?? (fm?.target ? String(fm.target) : null);
  const workItemId = options.workItemId ?? null;

  // Inherit concrete github_epic from artifact frontmatter only for Epic-scoped phases
  const frontmatterIssue =
    ARTIFACT_APPROVAL_PHASES.has(phase) && fm?.github_epic ? parseIssueRef(fm.github_epic) : null;
  const explicitIssue = parseIssueRef(options.issueNumber);

  const stateDirs = resolveSharedStateDirs(root);
  const routing = resolveCanonicalTarget({
    phase,
    issueNumber: explicitIssue ?? frontmatterIssue,
    prNumber,
    targetKey: options.targetKey || null,
    branch: options.branch || null,
  });

  if (routing.status === "skipped") {
    return { status: "skipped", reason: routing.reason };
  }

  let resolvedTarget = routing.target;
  if (routing.status === "deferred" && routing.targetKey) {
    resolvedTarget = resolveTargetFromLocalState({ targetKey: routing.targetKey, stateDirs });
  }
  const isDeferred = !resolvedTarget;

  const deterministicChecks = ingestChecks(options.checksJsonPath || null, options.checks || null);
  const { lensReview, triage, triageModel } = ingestLensAndTriage({
    gate,
    jevResultPath: options.jevResultPath || null,
    routeResultPath: options.routeResultPath || null,
    roundsUsed: options.roundsUsed,
    lenses: options.lenses,
    reviewerModels: options.reviewerModels,
  });
  const system1Guards = ingestGuardResults(options.guardResultPaths || [], { phase, tier, gate });

  const nowIso = options.timestamp || new Date().toISOString();
  const milestoneId = buildMilestoneId({
    epicId,
    workItemId,
    prNumber,
    branch: options.branch || null,
    phase,
    target,
    gate,
    rev: options.rev || null,
    artifactContent: artifactInfo.content,
    commitSha: options.commitSha || null,
  });

  const hasTiming =
    typeof options.durationMs === "number" ||
    typeof options.inputTokens === "number" ||
    typeof options.outputTokens === "number";

  const approvalStatus =
    options.approvalStatus ||
    (gate === "distributed" ? "merged" : prNumber ? "approved_with_pr" : "approved");

  if (approvalStatus === "plan_authorized") {
    assertPlanAuthorized({
      root,
      phase,
      tier,
      planPath: options.planPath || options.artifactPath || null,
      epicId,
      slug,
    });
  }

  const canonicalTargetForValidation = resolvedTarget || {
    kind: routing.targetKey?.startsWith("branch:") ? "pr" : "issue",
    number: 1,
  };

  const distributedGateSummary = resolveDistributedSummary(options);
  const record = {
    schema_version: config.schema_version,
    milestone_id: milestoneId,
    timestamp: nowIso,
    epic_id: epicId,
    slug,
    phase,
    gate,
    tier,
    target,
    work_item_id: workItemId,
    canonical_target: canonicalTargetForValidation,
    links: {
      artifact_path: artifactInfo.normalizedPath,
      pr_number: prNumber,
      commit_sha: options.commitSha || null,
    },
    environment: {
      tool: options.tool || null,
      models: {
        session: options.sessionModel || null,
        reviewers:
          Array.isArray(options.reviewerModels) && options.reviewerModels.length > 0
            ? options.reviewerModels.map(String)
            : gate === "distributed"
              ? "n/a"
              : null,
        triage: triageModel,
      },
    },
    deterministic_checks: deterministicChecks,
    lens_review: lensReview,
    triage,
    system1_guards: system1Guards,
    timing_and_usage: {
      duration_ms: typeof options.durationMs === "number" ? options.durationMs : null,
      input_tokens: typeof options.inputTokens === "number" ? options.inputTokens : null,
      output_tokens: typeof options.outputTokens === "number" ? options.outputTokens : null,
      ...(!hasTiming ? { unavailable_reason: "not_exposed_by_host_tool" } : {}),
    },
    deferred_items: Array.isArray(options.deferredItems)
      ? options.deferredItems.map(String).filter(Boolean)
      : [],
    approval: {
      status: approvalStatus,
      gate,
      timestamp: nowIso,
    },
    ...(distributedGateSummary !== undefined &&
    (gate === "distributed" || distributedGateSummary === null)
      ? { distributed_gate: distributedGateSummary }
      : {}),
  };

  const schemaCheck = validateTelemetryRecord(record);
  if (!schemaCheck.ok) {
    throw new Error(`Telemetry JSON v1 schema validation failed: ${schemaCheck.errors.join("; ")}`);
  }

  const body = renderTelemetryComment(record);
  const hygiene = scanPayloadForHygiene(record, {
    renderedMarkdown: body,
    kind: "telemetry",
    maxBytes: config.max_telemetry_comment_bytes,
  });
  if (!hygiene.ok) {
    return {
      status: "hygiene_blocked",
      exitCode: HYGIENE_EXIT_CODE,
      violations: hygiene.violations,
    };
  }

  const repo = resolveRepoSlug(root, options.repo || null);

  if (isDeferred) {
    if (options.dryRun) {
      return {
        status: "dry_run",
        deferred: true,
        targetKey: routing.targetKey,
        record,
        body,
      };
    }
    const q = enqueueOperation(stateDirs.queueDir, {
      type: "publish-telemetry",
      repo,
      milestone_id: milestoneId,
      target_key: routing.targetKey,
      concrete_target: null,
      record,
      body,
    });
    if (!options.noFlush) {
      const flushRes = flushQueue({ root, opportunistic: true, repo }, { ghRunner });
      const delivered = flushRes.flushed?.find((f) => f.id === q.queueId);
      if (delivered) {
        return {
          status: "published",
          action: delivered.action,
          commentId: delivered.commentId,
          target: delivered.target,
          record: { ...record, canonical_target: delivered.target },
          flushedImmediately: true,
        };
      }
    }
    return {
      status: "queued",
      queueId: q.queueId,
      queueFile: q.queueFile,
      milestoneId,
      targetKey: routing.targetKey,
      reason: routing.reason,
      record,
    };
  }

  if (options.dryRun) {
    return {
      status: "dry_run",
      action: "dry_run",
      commentId: null,
      url: null,
      target: resolvedTarget,
      record,
      body,
    };
  }

  try {
    const upsert = upsertCommentByMarker({
      repo,
      issueNumber: resolvedTarget.number,
      marker: telemetryMarkerFor(milestoneId),
      body,
      ghRunner,
      dryRun: false,
      cwd: root,
    });

    if (!options.noFlush) {
      flushQueue({ root, opportunistic: true, repo }, { ghRunner });
    }

    return {
      status: "published",
      action: upsert.action,
      commentId: upsert.commentId,
      url: upsert.url,
      target: resolvedTarget,
      record,
      body,
    };
  } catch (err) {
    if (options.queueOnError === false) throw err;
    const reason = err instanceof Error ? err.message : String(err);
    const q = enqueueOperation(stateDirs.queueDir, {
      type: "publish-telemetry",
      repo,
      milestone_id: milestoneId,
      target_key: options.targetKey || null,
      concrete_target: resolvedTarget,
      record,
      body,
    });
    return {
      status: "queued",
      queueId: q.queueId,
      queueFile: q.queueFile,
      milestoneId,
      target: resolvedTarget,
      reason,
      record,
    };
  }
}

/**
 * Assemble, hygiene-check, and upsert the single managed PR review evidence comment (`AC-002`).
 *
 * @param {Record<string, any>} options
 * @param {{ ghRunner?: GhRunner }} [deps]
 */
export function publishEvidence(options, { ghRunner = defaultGhRunner } = {}) {
  const root = options.root || REPO_ROOT;
  const prNumber = parseIssueRef(options.prNumber);
  if (prNumber === null) {
    throw new Error("evidence requires a valid positive integer --pr <number>");
  }

  const config = loadTelemetryConfig(root);
  const fileData = options.evidenceJsonPath
    ? loadJsonFileStrict(options.evidenceJsonPath, "evidence-json")
    : {};

  const canonicalIssue = parseIssueRef(options.canonicalIssue ?? fileData.canonicalIssue ?? null);
  const acVerifications = Array.isArray(options.acVerifications)
    ? options.acVerifications
    : Array.isArray(fileData.acVerifications)
      ? fileData.acVerifications
      : [];
  const deterministicChecks = Array.isArray(options.deterministicChecks)
    ? options.deterministicChecks.map(String)
    : Array.isArray(fileData.deterministicChecks)
      ? fileData.deterministicChecks.map(String)
      : [];
  const guardOutcomes = Array.isArray(options.guardOutcomes)
    ? options.guardOutcomes.map(String)
    : Array.isArray(fileData.guardOutcomes)
      ? fileData.guardOutcomes.map(String)
      : [];

  if (options.checksJsonPath) {
    const parsedChecks = loadJsonFileStrict(options.checksJsonPath, "checks-json");
    const cmds = Array.isArray(parsedChecks.commands) ? parsedChecks.commands.join(", ") : "checks";
    deterministicChecks.push(`${cmds} (${parsedChecks.status || "unknown"})`);
  }
  for (const fp of options.guardResultPaths || []) {
    const parsedGuard = loadJsonFileStrict(fp, "guard-result");
    const kind = classifyGuardResult(parsedGuard) || "guard";
    const summary = normalizeGuardSummary(parsedGuard);
    guardOutcomes.push(`${kind}: ${summary.verdict}`);
  }

  const lensSummary = options.lensSummary ?? fileData.lensSummary ?? null;
  const deferredItems = Array.isArray(options.deferredItems)
    ? options.deferredItems.map(String)
    : Array.isArray(fileData.deferredItems)
      ? fileData.deferredItems.map(String)
      : [];
  const proofRefs = Array.isArray(options.proofRefs)
    ? options.proofRefs.map(String)
    : Array.isArray(fileData.proofRefs)
      ? fileData.proofRefs.map(String)
      : [];
  const distributedSummary =
    resolveDistributedSummary(
      options,
      fileData.distributedSummary ?? fileData.distributed_gate ?? null,
    ) ?? null;

  const epicId = options.epicId ?? fileData.epicId ?? null;
  const slug = options.slug ?? fileData.slug ?? null;
  const workItemId = options.workItemId || fileData.workItemId || null;

  const prScope = options.prScope ?? fileData.prScope ?? fileData.pr_scope ?? null;
  if (prScope !== null && !VALID_PR_SCOPES.has(prScope)) {
    throw new Error(
      `Invalid --pr-scope '${prScope}': expected one of ${[...VALID_PR_SCOPES].join(", ")}`,
    );
  }
  const baseBranch = options.baseBranch ?? fileData.baseBranch ?? fileData.base_branch ?? null;

  let manifestPath =
    options.manifestPath ?? fileData.manifestPath ?? fileData.manifest_path ?? null;
  if (!manifestPath && epicId && slug) {
    const autoRel = path.join("docs", "sdlc", `${epicId}-${slug}`, "work-items.json");
    if (fs.existsSync(path.join(root, autoRel))) {
      manifestPath = autoRel;
    }
  }
  const manifest = manifestPath ? readManifestMeta(root, manifestPath) : null;
  const branchMode = options.branchMode ?? fileData.branchMode ?? manifest?.branch_mode ?? null;

  // Validate --pr-scope and --base against declared branch mode
  if (prScope === "wi-to-epic") {
    if (branchMode === "trunk") {
      throw new Error("pr_scope 'wi-to-epic' is invalid for trunk branch_mode");
    }
    if (baseBranch !== null && !baseBranch.startsWith("epic/")) {
      throw new Error(
        `Invalid --base '${baseBranch}' for pr_scope 'wi-to-epic' (expected epic/<num>-<slug>)`,
      );
    }
    if (baseBranch !== null && manifest?.epic_branch && baseBranch !== manifest.epic_branch) {
      throw new Error(
        `Invalid --base '${baseBranch}': does not match manifest epic_branch '${manifest.epic_branch}'`,
      );
    }
  } else if (prScope === "epic-to-main") {
    if (branchMode === "trunk") {
      throw new Error("pr_scope 'epic-to-main' is invalid for trunk branch_mode");
    }
    if (baseBranch !== null && baseBranch !== "main") {
      throw new Error(
        `Invalid --base '${baseBranch}' for pr_scope 'epic-to-main' (expected 'main')`,
      );
    }
  } else if (prScope === "wi-to-main") {
    if (branchMode === "epic") {
      throw new Error(
        "pr_scope 'wi-to-main' is invalid for epic branch_mode (use wi-to-epic or epic-to-main)",
      );
    }
    if (baseBranch !== null && baseBranch !== "main") {
      throw new Error(`Invalid --base '${baseBranch}' for pr_scope 'wi-to-main' (expected 'main')`);
    }
  } else if (prScope === "spec-to-main") {
    if (baseBranch !== null && baseBranch !== "main") {
      throw new Error(
        `Invalid --base '${baseBranch}' for pr_scope 'spec-to-main' (expected 'main')`,
      );
    }
  } else if (baseBranch !== null && branchMode === "trunk" && baseBranch.startsWith("epic/")) {
    throw new Error(`Invalid --base '${baseBranch}' for trunk branch_mode (expected 'main')`);
  }

  const rawLinkedIssues = Array.isArray(options.linkedWorkItemIssues)
    ? options.linkedWorkItemIssues
    : Array.isArray(fileData.linkedWorkItemIssues)
      ? fileData.linkedWorkItemIssues
      : Array.isArray(fileData.linked_work_item_issues)
        ? fileData.linked_work_item_issues
        : [];
  const manifestLinkedIssues =
    prScope === "epic-to-main" &&
    rawLinkedIssues.length === 0 &&
    Array.isArray(manifest?.work_items)
      ? manifest.work_items.map((w) => w?.github_issue).filter(Boolean)
      : [];
  const linkedWorkItemIssues = [
    ...new Set([...rawLinkedIssues, ...manifestLinkedIssues].map(parseIssueRef).filter(Boolean)),
  ];

  const parentEpicIssue = parseIssueRef(
    options.parentEpicIssue ??
      fileData.parentEpicIssue ??
      fileData.parent_epic_issue ??
      manifest?.github_epic ??
      null,
  );

  let epicReceipt = options.epicReceipt ?? fileData.epicReceipt ?? null;
  if (!epicReceipt && prScope === "epic-to-main") {
    const epicRef = manifestPath || (epicId && slug ? `${epicId}-${slug}` : epicId);
    if (epicRef) {
      try {
        const statePaths = resolveEpicStatePaths(root, epicId || manifest?.epic_id || null);
        if (!statePaths.statePath || fs.existsSync(statePaths.statePath)) {
          epicReceipt = buildEpicReceipt({ root, epic: epicRef, format: "evidence-json" });
        }
      } catch {
        // Ignore if epic state is not initialized on disk
      }
    }
  }

  const payload = {
    canonicalIssue,
    acVerifications,
    deterministicChecks,
    guardOutcomes,
    lensSummary,
    deferredItems,
    proofRefs,
    ...(distributedSummary ? { distributedSummary } : {}),
    ...(epicReceipt ? { epicReceipt } : {}),
  };

  const body = renderEvidenceComment(payload);
  if (body.includes("<!-- loop-studio:telemetry")) {
    throw new Error("Internal invariant violation: PR evidence must not include telemetry markers");
  }

  const hygiene = scanPayloadForHygiene(payload, {
    renderedMarkdown: body,
    kind: "evidence",
    maxBytes: config.max_evidence_comment_bytes,
  });
  if (!hygiene.ok) {
    return {
      status: "hygiene_blocked",
      exitCode: HYGIENE_EXIT_CODE,
      violations: hygiene.violations,
    };
  }

  const repo = resolveRepoSlug(root, options.repo || null);
  if (options.dryRun) {
    return {
      status: "dry_run",
      action: "dry_run",
      commentId: null,
      url: null,
      prNumber,
      body,
    };
  }

  const stateDirs = resolveSharedStateDirs(root);
  const headBranch = options.branch || fileData.branch || null;

  // Register/update tracked open PR in shared .loop-studio/pending-prs/
  const prTrackerPath = path.join(stateDirs.pendingPrsDir, `pr-${prNumber}.json`);
  if (!options.skipPendingPrWrite) {
    let existingTracker = {};
    if (fs.existsSync(prTrackerPath)) {
      try {
        existingTracker = JSON.parse(fs.readFileSync(prTrackerPath, "utf8")) || {};
      } catch {
        existingTracker = {};
      }
    }
    const effectivePrScope = prScope ?? existingTracker.pr_scope ?? null;
    const effectiveBaseBranch = baseBranch ?? existingTracker.base_branch ?? null;
    const effectiveLinkedIssues =
      linkedWorkItemIssues.length > 0
        ? linkedWorkItemIssues
        : Array.isArray(existingTracker.linked_work_item_issues)
          ? existingTracker.linked_work_item_issues
          : [];
    const effectiveParentEpicIssue = parentEpicIssue ?? existingTracker.parent_epic_issue ?? null;
    const effectiveManifestPath = manifestPath ?? existingTracker.manifest_path ?? null;

    writeJsonAtomic(prTrackerPath, {
      pr_number: prNumber,
      repo,
      head_branch: headBranch,
      ...(effectiveBaseBranch ? { base_branch: effectiveBaseBranch } : {}),
      ...(effectivePrScope ? { pr_scope: effectivePrScope } : {}),
      ...(effectiveLinkedIssues.length > 0
        ? { linked_work_item_issues: effectiveLinkedIssues }
        : {}),
      ...(effectiveParentEpicIssue ? { parent_epic_issue: effectiveParentEpicIssue } : {}),
      ...(effectiveManifestPath ? { manifest_path: effectiveManifestPath } : {}),
      ...(distributedSummary ? { distributed_summary: distributedSummary } : {}),
      canonical_target: canonicalIssue
        ? { kind: "issue", number: canonicalIssue }
        : { kind: "pr", number: prNumber },
      epic_id: epicId,
      slug,
      phase: options.phase || fileData.phase || "build",
      target: options.target ?? fileData.target ?? null,
      work_item_id: workItemId,
      tier: options.tier || fileData.tier || "standard",
      artifact_path: options.artifactPath ?? fileData.artifactPath ?? null,
      updated_at: new Date().toISOString(),
    });
  }

  // For ticketless runs (no linked canonical Issue), bind symbolic branch:* / wi:* keys to this PR
  if (!canonicalIssue) {
    if (headBranch) {
      upsertResolvedRef(stateDirs.resolvedRefsPath, `branch:${headBranch}`, {
        kind: "pr",
        number: prNumber,
      });
    }
    if (workItemId) {
      upsertResolvedRef(stateDirs.resolvedRefsPath, `wi:${workItemId}`, {
        kind: "pr",
        number: prNumber,
      });
    }
  }

  try {
    const upsert = upsertCommentByMarker({
      repo,
      issueNumber: prNumber,
      marker: PR_EVIDENCE_MARKER,
      body,
      ghRunner,
      dryRun: false,
      cwd: root,
    });

    let flushResult = null;
    if (!options.noFlush) {
      flushResult = flushQueue(
        { root, opportunistic: true, repo, skipPrNumbers: [prNumber] },
        { ghRunner },
      );
    }

    return {
      status: "published",
      action: upsert.action,
      commentId: upsert.commentId,
      url: upsert.url,
      prNumber,
      pendingPrRegistered: true,
      ...(flushResult ? { flush: flushResult } : {}),
      body,
    };
  } catch (err) {
    const warning = err instanceof Error ? err.message : String(err);
    return {
      status: "warning",
      warning,
      prNumber,
      pendingPrRegistered: true,
      body,
    };
  }
}

function parseCliArgs(argv) {
  /** @type {Record<string, any>} */
  const args = {
    _: [],
    "guard-results": [],
    deferred: [],
    lens: [],
    "reviewer-model": [],
    ac: [],
    check: [],
    guard: [],
    proof: [],
    label: [],
    "linked-wi-issue": [],
  };
  const multiFlags = new Set([
    "guard-results",
    "deferred",
    "lens",
    "reviewer-model",
    "ac",
    "check",
    "guard",
    "proof",
    "label",
    "linked-wi-issue",
  ]);

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--")) {
      const key = a.slice(2);
      const next = argv[i + 1];
      if (!next || next.startsWith("--")) {
        args[key] = true;
      } else if (multiFlags.has(key)) {
        args[key].push(argv[++i]);
      } else {
        args[key] = argv[++i];
      }
    } else {
      args._.push(a);
    }
  }
  return args;
}

function parseOptionalNonNegNumber(raw, flagName) {
  if (raw === undefined) return undefined;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) {
    throw new Error(`Invalid --${flagName} '${raw}': expected a non-negative number`);
  }
  return n;
}

function parseAcFlag(raw) {
  const idx = raw.indexOf("=");
  if (idx > 0) {
    return { acId: raw.slice(0, idx).trim(), verification: raw.slice(idx + 1).trim() };
  }
  const colonIdx = raw.indexOf(":");
  if (colonIdx > 0) {
    return { acId: raw.slice(0, colonIdx).trim(), verification: raw.slice(colonIdx + 1).trim() };
  }
  return { acId: raw.trim(), verification: "verified" };
}

function printHelp() {
  console.log(
    [
      "Usage:",
      "  node harness/scripts/ticket-telemetry.mjs file-issue --kind <epic|work-item> --artifact <docs/sdlc/...> --key <epic:id|wi:id> --title <text> [--wi <WI-id>] [--body <text> | --body-file <path>] [--label <l>...] [--repo <owner/name>] [--queue-only] [--force] [--no-flush] [--dry-run]",
      "  node harness/scripts/ticket-telemetry.mjs publish --phase <p> --gate <local|distributed> --tier <t> [--epic <id>] [--slug <s>] [--target <t>] [--wi <id>] [--issue <num>] [--pr <num>] [--target-key <key>] [--branch <name>] [--artifact <path>] [--commit <sha>] [--rev <rev>] [--tool <name>] [--session-model <m>] [--reviewer-model <m>...] [--lens <id>...] [--rounds <n>] [--jev-result <path>] [--route-result <path>] [--guard-results <path>...] [--checks-json <path>] [--distributed-summary <path>] [--deferred <text>...] [--repo <owner/name>] [--no-flush] [--dry-run]",
      "  node harness/scripts/ticket-telemetry.mjs evidence --pr <num> [--canonical-issue <num>] [--branch <name>] [--wi <id>] [--epic <id>] [--slug <s>] [--phase <p>] [--target <t>] [--tier <t>] [--artifact <path>] [--evidence-json <path>] [--distributed-summary <path>] [--ac <AC-ID=verification>...] [--check <text>...] [--guard <text>...] [--checks-json <path>] [--guard-results <path>...] [--lens-summary <text>] [--deferred <text>...] [--proof <text>...] [--repo <owner/name>] [--no-flush] [--dry-run]",
      "  node harness/scripts/ticket-telemetry.mjs status --issue <num> --state <in_progress|awaiting_epic_pr|clear> [--plan <path>] [--approval-status plan_authorized] [--phase <p>] [--tier <t>] [--epic <id>] [--slug <s>] [--target-key <key>] [--repo <owner/name>] [--no-flush] [--dry-run]",
      "  node harness/scripts/ticket-telemetry.mjs flush [--repo <owner/name>]",
    ].join("\n"),
  );
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  const args = parseCliArgs(process.argv.slice(2));
  const cmd = args._[0];

  if (!cmd || args.help) {
    printHelp();
    process.exit(0);
  }

  try {
    let result;
    if (cmd === "file-issue") {
      result = fileIssue({
        kind: args.kind,
        artifactPath: args.artifact || null,
        symbolicKey: args.key || null,
        workItemId: args.wi || null,
        title: args.title || "",
        body: args.body || "",
        bodyFile: args["body-file"] || null,
        labels: args.label,
        repo: args.repo || null,
        queueOnly: Boolean(args["queue-only"]),
        force: Boolean(args.force),
        noFlush: Boolean(args["no-flush"]),
        dryRun: Boolean(args["dry-run"]),
      });
    } else if (cmd === "flush") {
      result = flushQueue({
        repo: args.repo || null,
        opportunistic: false,
      });
    } else if (cmd === "publish") {
      result = publishTelemetry({
        phase: args.phase,
        gate: args.gate || "local",
        tier: args.tier || "standard",
        epicId: args.epic || null,
        slug: args.slug || null,
        target: args.target || null,
        workItemId: args.wi || null,
        issueNumber: args.issue || null,
        prNumber: args.pr || null,
        targetKey: args["target-key"] || null,
        branch: args.branch || null,
        artifactPath: args.artifact || null,
        commitSha: args.commit || null,
        rev: args.rev || null,
        tool: args.tool || null,
        sessionModel: args["session-model"] || null,
        reviewerModels: args["reviewer-model"],
        lenses: args.lens,
        roundsUsed: parseOptionalNonNegNumber(args.rounds, "rounds"),
        jevResultPath: args["jev-result"] || null,
        routeResultPath: args["route-result"] || null,
        guardResultPaths: args["guard-results"],
        checksJsonPath: args["checks-json"] || null,
        distributedSummaryPath: args["distributed-summary"] || null,
        deferredItems: args.deferred,
        durationMs: parseOptionalNonNegNumber(args["duration-ms"], "duration-ms"),
        inputTokens: parseOptionalNonNegNumber(args["input-tokens"], "input-tokens"),
        outputTokens: parseOptionalNonNegNumber(args["output-tokens"], "output-tokens"),
        approvalStatus: args["approval-status"] || null,
        planPath: args.plan || null,
        repo: args.repo || null,
        noFlush: Boolean(args["no-flush"]),
        dryRun: Boolean(args["dry-run"]),
      });
    } else if (cmd === "status") {
      result = updateIssueStatus({
        issueNumber: args.issue || null,
        targetKey: args["target-key"] || null,
        state: args.state,
        planPath: args.plan || null,
        artifactPath: args.artifact || null,
        approvalStatus: args["approval-status"] || null,
        phase: args.phase || "build",
        tier: args.tier || "standard",
        epicId: args.epic || null,
        slug: args.slug || null,
        repo: args.repo || null,
        noFlush: Boolean(args["no-flush"]),
        dryRun: Boolean(args["dry-run"]),
      });
    } else if (cmd === "evidence") {
      result = publishEvidence({
        prNumber: args.pr,
        canonicalIssue: args["canonical-issue"] || null,
        branch: args.branch || null,
        workItemId: args.wi || null,
        epicId: args.epic || null,
        slug: args.slug || null,
        phase: args.phase || null,
        target: args.target || null,
        tier: args.tier || null,
        artifactPath: args.artifact || null,
        evidenceJsonPath: args["evidence-json"] || null,
        distributedSummaryPath: args["distributed-summary"] || null,
        prScope: args["pr-scope"] || null,
        baseBranch: args.base || null,
        linkedWorkItemIssues:
          args["linked-wi-issue"].length > 0 ? args["linked-wi-issue"] : undefined,
        parentEpicIssue: args["parent-epic-issue"] || null,
        manifestPath: args.manifest || null,
        acVerifications: args.ac.length > 0 ? args.ac.map(parseAcFlag) : undefined,
        deterministicChecks: args.check.length > 0 ? args.check : undefined,
        guardOutcomes: args.guard.length > 0 ? args.guard : undefined,
        checksJsonPath: args["checks-json"] || null,
        guardResultPaths: args["guard-results"],
        lensSummary: args["lens-summary"] || null,
        deferredItems: args.deferred.length > 0 ? args.deferred : undefined,
        proofRefs: args.proof.length > 0 ? args.proof : undefined,
        repo: args.repo || null,
        noFlush: Boolean(args["no-flush"]),
        dryRun: Boolean(args["dry-run"]),
      });
    } else {
      console.error(`Unknown subcommand '${cmd}'. Run with --help.`);
      process.exit(1);
    }

    if (result.status === "hygiene_blocked") {
      for (const v of result.violations) {
        console.error(`[hygiene] ${v.field || "(root)"}: ${v.rule} — ${v.detail}`);
      }
      process.exit(HYGIENE_EXIT_CODE);
    }

    console.log(JSON.stringify(result, null, 2));
  } catch (err) {
    const code = err instanceof PreApprovalError ? err.exitCode : 1;
    console.error(`[ticket-telemetry] ${err instanceof Error ? err.message : String(err)}`);
    process.exit(code);
  }
}
