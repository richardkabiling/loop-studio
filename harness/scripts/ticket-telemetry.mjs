import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { REPO_ROOT, parseFrontmatter, readYaml, relPath } from "./lib.mjs";
import {
  DEFAULT_TELEMETRY_CONFIG,
  HYGIENE_EXIT_CODE,
  scanPayloadForHygiene,
  validateTelemetryRecord,
} from "./telemetry-hygiene.mjs";

export const PR_EVIDENCE_MARKER = "<!-- loop-studio:pr-evidence v1 -->";
export const PRE_APPROVAL_EXIT_CODE = 2;

const VALID_PHASES = new Set(["intent", "design", "plan", "build", "improve"]);
const VALID_GATES = new Set(["local", "distributed"]);
const VALID_TIERS = new Set(["routine", "expedited", "standard", "emergency"]);
const ARTIFACT_APPROVAL_PHASES = new Set(["intent", "design", "plan"]);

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
function inspectArtifact({ root, phase, artifactPath }) {
  const requiresApprovedArtifact = ARTIFACT_APPROVAL_PHASES.has(phase);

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
 * Assemble, validate, hygiene-check, and publish a single milestone telemetry comment.
 *
 * @param {Record<string, any>} options
 * @param {{ ghRunner?: GhRunner }} [deps]
 */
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
  const artifactInfo = inspectArtifact({ root, phase, artifactPath: options.artifactPath || null });

  const fm = artifactInfo.frontmatter;
  const epicId = options.epicId ?? (fm?.epic_id ? String(fm.epic_id) : null);
  const slug = options.slug ?? (fm?.slug ? String(fm.slug) : null);
  const target = options.target ?? (fm?.target ? String(fm.target) : null);
  const workItemId = options.workItemId ?? null;

  // Inherit concrete github_epic from artifact frontmatter only for Epic-scoped phases
  const frontmatterIssue =
    ARTIFACT_APPROVAL_PHASES.has(phase) && fm?.github_epic ? parseIssueRef(fm.github_epic) : null;
  const explicitIssue = parseIssueRef(options.issueNumber);
  const prNumber = parseIssueRef(options.prNumber);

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
  if (routing.status === "deferred") {
    return {
      status: "deferred",
      reason: routing.reason,
      targetKey: routing.targetKey,
    };
  }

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
    canonical_target: routing.target,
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
  const upsert = upsertCommentByMarker({
    repo,
    issueNumber: routing.target.number,
    marker: telemetryMarkerFor(milestoneId),
    body,
    ghRunner,
    dryRun: Boolean(options.dryRun),
    cwd: root,
  });

  return {
    status: options.dryRun ? "dry_run" : "published",
    action: upsert.action,
    commentId: upsert.commentId,
    url: upsert.url,
    target: routing.target,
    record,
    body,
  };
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

  const payload = {
    canonicalIssue,
    acVerifications,
    deterministicChecks,
    guardOutcomes,
    lensSummary,
    deferredItems,
    proofRefs,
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
  const upsert = upsertCommentByMarker({
    repo,
    issueNumber: prNumber,
    marker: PR_EVIDENCE_MARKER,
    body,
    ghRunner,
    dryRun: Boolean(options.dryRun),
    cwd: root,
  });

  return {
    status: options.dryRun ? "dry_run" : "published",
    action: upsert.action,
    commentId: upsert.commentId,
    url: upsert.url,
    prNumber,
    body,
  };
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
      "  node harness/scripts/ticket-telemetry.mjs publish --phase <p> --gate <local|distributed> --tier <t> [--epic <id>] [--slug <s>] [--target <t>] [--wi <id>] [--issue <num>] [--pr <num>] [--artifact <path>] [--commit <sha>] [--rev <rev>] [--tool <name>] [--session-model <m>] [--reviewer-model <m>...] [--lens <id>...] [--rounds <n>] [--jev-result <path>] [--route-result <path>] [--guard-results <path>...] [--checks-json <path>] [--deferred <text>...] [--repo <owner/name>] [--dry-run]",
      "  node harness/scripts/ticket-telemetry.mjs evidence --pr <num> [--canonical-issue <num>] [--evidence-json <path>] [--ac <AC-ID=verification>...] [--check <text>...] [--guard <text>...] [--checks-json <path>] [--guard-results <path>...] [--lens-summary <text>] [--deferred <text>...] [--proof <text>...] [--repo <owner/name>] [--dry-run]",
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
    if (cmd === "publish") {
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
        deferredItems: args.deferred,
        durationMs: parseOptionalNonNegNumber(args["duration-ms"], "duration-ms"),
        inputTokens: parseOptionalNonNegNumber(args["input-tokens"], "input-tokens"),
        outputTokens: parseOptionalNonNegNumber(args["output-tokens"], "output-tokens"),
        approvalStatus: args["approval-status"] || null,
        repo: args.repo || null,
        dryRun: Boolean(args["dry-run"]),
      });
    } else if (cmd === "evidence") {
      result = publishEvidence({
        prNumber: args.pr,
        canonicalIssue: args["canonical-issue"] || null,
        evidenceJsonPath: args["evidence-json"] || null,
        acVerifications: args.ac.length > 0 ? args.ac.map(parseAcFlag) : undefined,
        deterministicChecks: args.check.length > 0 ? args.check : undefined,
        guardOutcomes: args.guard.length > 0 ? args.guard : undefined,
        checksJsonPath: args["checks-json"] || null,
        guardResultPaths: args["guard-results"],
        lensSummary: args["lens-summary"] || null,
        deferredItems: args.deferred.length > 0 ? args.deferred : undefined,
        proofRefs: args.proof.length > 0 ? args.proof : undefined,
        repo: args.repo || null,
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
