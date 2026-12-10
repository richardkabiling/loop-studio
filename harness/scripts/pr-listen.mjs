import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { REPO_ROOT, readYaml } from "./lib.mjs";
import { HYGIENE_EXIT_CODE, scanPayloadForHygiene } from "./telemetry-hygiene.mjs";
import {
  defaultGhRunner,
  reconcileClosedPr,
  reconcileMergedPr,
  resolveRepoSlug,
  resolveSharedStateDirs,
} from "./ticket-telemetry.mjs";

export const NON_DROP_GUARD_EXIT_CODE = 2;
export const DEFAULT_LOCK_TTL_MS = 5 * 60 * 1000;

export const PR_EVIDENCE_MARKER = "<!-- loop-studio:pr-evidence v1 -->";
export const TELEMETRY_MARKER_PREFIX = "<!-- loop-studio:telemetry v1";
export const PR_REPLY_MARKER_PREFIX = "<!-- loop-studio:pr-reply";

export const DEFAULT_DISTRIBUTED_GATE_CONFIG = {
  max_wait_seconds: 900,
  poll_interval_seconds: 30,
  settle_grace_seconds: 45,
  ci: {
    fix_attempts_per_check: 2,
    stop_on_repeat_failure: 2,
  },
  pr_review: {
    max_autonomous_cycles: 2,
    stop_on_repeat_failure: 2,
  },
  max_total_fix_pushes: 3,
};

const VALID_DISPOSITIONS = new Set(["fix", "verify", "escalate", "defer", "drop"]);
const REVIEW_SOURCE_KINDS = new Set(["review_comment", "review_summary"]);
const FAILED_CHECK_CONCLUSIONS = new Set([
  "FAILURE",
  "TIMED_OUT",
  "ACTION_REQUIRED",
  "STARTUP_FAILURE",
]);
const PASSING_CHECK_CONCLUSIONS = new Set(["SUCCESS", "NEUTRAL", "SKIPPED"]);

/**
 * Load `gates.distributed` configuration from `loop.yaml` with ADR-002 fallback defaults.
 *
 * @param {string} [root]
 */
export function loadDistributedGateConfig(root = REPO_ROOT) {
  const loopPath = path.join(root, "loop.yaml");
  const loopCfg = fs.existsSync(loopPath) ? readYaml(loopPath) || {} : {};
  const dist = loopCfg.gates?.distributed || {};
  const listen = dist.listen || {};

  return {
    max_wait_seconds:
      typeof listen.max_wait_seconds === "number"
        ? listen.max_wait_seconds
        : typeof dist.max_wait_seconds === "number"
          ? dist.max_wait_seconds
          : DEFAULT_DISTRIBUTED_GATE_CONFIG.max_wait_seconds,
    poll_interval_seconds:
      typeof listen.poll_interval_seconds === "number"
        ? listen.poll_interval_seconds
        : typeof dist.poll_interval_seconds === "number"
          ? dist.poll_interval_seconds
          : DEFAULT_DISTRIBUTED_GATE_CONFIG.poll_interval_seconds,
    settle_grace_seconds:
      typeof listen.settle_grace_seconds === "number"
        ? listen.settle_grace_seconds
        : typeof dist.settle_grace_seconds === "number"
          ? dist.settle_grace_seconds
          : DEFAULT_DISTRIBUTED_GATE_CONFIG.settle_grace_seconds,
    ci: {
      fix_attempts_per_check:
        typeof dist.ci?.fix_attempts_per_check === "number"
          ? dist.ci.fix_attempts_per_check
          : DEFAULT_DISTRIBUTED_GATE_CONFIG.ci.fix_attempts_per_check,
      stop_on_repeat_failure:
        typeof dist.ci?.stop_on_repeat_failure === "number"
          ? dist.ci.stop_on_repeat_failure
          : DEFAULT_DISTRIBUTED_GATE_CONFIG.ci.stop_on_repeat_failure,
    },
    pr_review: {
      max_autonomous_cycles:
        typeof dist.pr_review?.max_autonomous_cycles === "number"
          ? dist.pr_review.max_autonomous_cycles
          : DEFAULT_DISTRIBUTED_GATE_CONFIG.pr_review.max_autonomous_cycles,
      stop_on_repeat_failure:
        typeof dist.pr_review?.stop_on_repeat_failure === "number"
          ? dist.pr_review.stop_on_repeat_failure
          : DEFAULT_DISTRIBUTED_GATE_CONFIG.pr_review.stop_on_repeat_failure,
    },
    max_total_fix_pushes:
      typeof dist.max_total_fix_pushes === "number"
        ? dist.max_total_fix_pushes
        : DEFAULT_DISTRIBUTED_GATE_CONFIG.max_total_fix_pushes,
  };
}

/**
 * Resolve shared `.loop-studio/pr-listener` directory under git-common-dir.
 *
 * @param {string} [root]
 * @param {number | string | null} [prNumber]
 */
export function resolvePrListenerPaths(root = REPO_ROOT, prNumber = null) {
  const { stateBase } = resolveSharedStateDirs(root);
  const listenerDir = path.join(stateBase, ".loop-studio", "pr-listener");
  if (prNumber === null || prNumber === undefined) {
    return { stateBase, listenerDir, statePath: null, lockPath: null };
  }
  const num = parsePrNumber(prNumber);
  return {
    stateBase,
    listenerDir,
    statePath: path.join(listenerDir, `pr-${num}.json`),
    lockPath: path.join(listenerDir, `pr-${num}.lock`),
  };
}

/**
 * List active `pr-*.json` listener state files in `.loop-studio/pr-listener`.
 *
 * @param {string} [root]
 */
export function listActivePrListeners(root = REPO_ROOT) {
  const { listenerDir } = resolvePrListenerPaths(root);
  if (!fs.existsSync(listenerDir)) return [];
  return fs
    .readdirSync(listenerDir)
    .filter((name) => /^pr-\d+\.json$/.test(name))
    .sort()
    .map((name) => path.join(listenerDir, name));
}

function parsePrNumber(raw) {
  const n = Number(raw);
  if (!Number.isInteger(n) || n <= 0) {
    throw new Error(`Invalid PR number: '${raw}' (expected positive integer)`);
  }
  return n;
}

function writeJsonAtomic(filePath, data) {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmpPath = path.join(
    dir,
    `.${path.basename(filePath)}.tmp.${process.pid}.${crypto.randomBytes(4).toString("hex")}`,
  );
  try {
    fs.writeFileSync(tmpPath, `${JSON.stringify(data, null, 2)}\n`, "utf8");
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

function isPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err?.code === "EPERM";
  }
}

function acquirePrLock(lockPath, { ttlMs = DEFAULT_LOCK_TTL_MS, now = () => Date.now() } = {}) {
  const dir = path.dirname(lockPath);
  fs.mkdirSync(dir, { recursive: true });
  const token = crypto.randomBytes(8).toString("hex");
  const nowMs = now();
  const payload = `${JSON.stringify(
    { pid: process.pid, token, acquired_at: new Date(nowMs).toISOString(), ttl_ms: ttlMs },
    null,
    2,
  )}\n`;
  const tmpLock = path.join(dir, `.${path.basename(lockPath)}.tmp.${process.pid}.${token}`);

  for (let attempt = 0; attempt < 2; attempt++) {
    fs.writeFileSync(tmpLock, payload, "utf8");
    try {
      fs.linkSync(tmpLock, lockPath);
      return {
        acquired: true,
        release: () => {
          try {
            if (!fs.existsSync(lockPath)) return;
            const current = JSON.parse(fs.readFileSync(lockPath, "utf8"));
            if (current?.token === token) fs.unlinkSync(lockPath);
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
        existing = JSON.parse(fs.readFileSync(lockPath, "utf8"));
      } catch {
        try {
          const stat = fs.statSync(lockPath);
          isFreshUnparseable = now() - stat.mtimeMs < 2000;
        } catch {
          isFreshUnparseable = false;
        }
      }
      const acquiredAtMs = existing?.acquired_at ? Date.parse(existing.acquired_at) : Number.NaN;
      const effectiveTtl = existing?.ttl_ms || ttlMs;
      const isExpired = Number.isFinite(acquiredAtMs) && now() - acquiredAtMs > effectiveTtl;
      const alive = existing?.pid ? isPidAlive(existing.pid) : false;

      if (isFreshUnparseable || (alive && !isExpired)) {
        return { acquired: false, lockHolder: existing, release: () => {} };
      }

      // Stale lock (dead PID or expired TTL): recover and retry once.
      try {
        fs.unlinkSync(lockPath);
      } catch {
        // ignore race
      }
    } finally {
      if (fs.existsSync(tmpLock)) {
        try {
          fs.unlinkSync(tmpLock);
        } catch {
          // ignore
        }
      }
    }
  }
  return { acquired: false, lockHolder: null, release: () => {} };
}

function createInitialState(prNumber, { repo = null, phase = null, target = null, now } = {}) {
  const ts = new Date((now || Date.now)()).toISOString();
  return {
    schema_version: "1.0",
    pr_number: prNumber,
    repo,
    phase,
    target,
    last_seen_head_sha: null,
    green_since_ms: null,
    announced_ready_sha: null,
    last_status: null,
    addressed_items: {},
    replied_items: {},
    dispositions: { fix: 0, verify: 0, escalate: 0, defer: 0, drop: 0 },
    cycle_counts: {
      ci_failures_by_check: {},
      pr_review_cycles: 0,
      total_fix_pushes: 0,
      consecutive_repeat_signatures: {},
    },
    last_failure_signature: null,
    recorded_push_commits: [],
    created_at: ts,
    updated_at: ts,
  };
}

export function loadPrListenerState(root, prNumber) {
  const { statePath } = resolvePrListenerPaths(root, prNumber);
  if (!fs.existsSync(statePath)) return null;
  return JSON.parse(fs.readFileSync(statePath, "utf8"));
}

function withPrStateLock(root, prNumber, fn, { now = () => Date.now(), defaults = {} } = {}) {
  const { statePath, lockPath } = resolvePrListenerPaths(root, prNumber);
  const lock = acquirePrLock(lockPath, { now });
  if (!lock.acquired) {
    const err = new Error(`PR #${prNumber} listener lock is currently held`);
    err.code = "LOCK_ACTIVE";
    err.lockHolder = lock.lockHolder;
    throw err;
  }
  try {
    const existing = fs.existsSync(statePath)
      ? JSON.parse(fs.readFileSync(statePath, "utf8"))
      : createInitialState(prNumber, { ...defaults, now });
    const result = fn(existing, { statePath });
    if (result?.removeState) {
      if (fs.existsSync(statePath)) fs.unlinkSync(statePath);
    } else if (result?.persist !== false) {
      existing.updated_at = new Date(now()).toISOString();
      writeJsonAtomic(statePath, existing);
    }
    return result?.value !== undefined ? result.value : existing;
  } finally {
    lock.release();
  }
}

function addressedKey(itemId, updatedAt) {
  return `${itemId}::${updatedAt || ""}`;
}

function isSelfAuthoredComment(body, commentId, repliedItems = {}) {
  const text = typeof body === "string" ? body : "";
  if (
    text.includes(PR_EVIDENCE_MARKER) ||
    text.includes(TELEMETRY_MARKER_PREFIX) ||
    text.includes(PR_REPLY_MARKER_PREFIX)
  ) {
    return true;
  }
  if (commentId !== null && commentId !== undefined) {
    const idStr = String(commentId);
    for (const entry of Object.values(repliedItems || {})) {
      if (entry && String(entry.reply_id) === idStr) return true;
    }
  }
  return false;
}

function classifyGhError(stderr = "") {
  const lower = String(stderr).toLowerCase();
  if (
    lower.includes("rate limit") ||
    lower.includes("secondary rate limit") ||
    lower.includes("429") ||
    lower.includes("abuse detection")
  ) {
    return "rate_limited";
  }
  if (
    lower.includes("could not resolve") ||
    lower.includes("network") ||
    lower.includes("connection") ||
    lower.includes("timed out") ||
    lower.includes("econnrefused") ||
    lower.includes("enotfound") ||
    lower.includes("etimedout") ||
    lower.includes("not logged in") ||
    lower.includes("authentication") ||
    lower.includes("gh auth login") ||
    lower.includes("http 502") ||
    lower.includes("http 503") ||
    lower.includes("http 504")
  ) {
    return "offline";
  }
  return "error";
}

function parseRepoOwnerName(repo) {
  const parts = String(repo || "").split("/");
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    throw new Error(`Invalid repository slug '${repo}' (expected owner/repo)`);
  }
  return { owner: parts[0], name: parts[1] };
}

const REVIEW_THREADS_QUERY = `
query($owner: String!, $repo: String!, $number: Int!) {
  repository(owner: $owner, name: $repo) {
    pullRequest(number: $number) {
      reviewThreads(first: 100) {
        nodes {
          id
          isResolved
          path
          line
          comments(first: 100) {
            nodes {
              id
              databaseId
              body
              createdAt
              updatedAt
              url
              author { login }
            }
          }
        }
      }
    }
  }
}`.trim();

function fetchPrSnapshot({ repo, prNumber, root, ghRunner }) {
  const viewRes = ghRunner(
    [
      "pr",
      "view",
      String(prNumber),
      "--repo",
      repo,
      "--json",
      "state,baseRefName,headRefOid,mergedAt,mergeCommit,statusCheckRollup,url,reviews,comments",
    ],
    { cwd: root },
  );
  if (viewRes.status !== 0) {
    return {
      ok: false,
      errorKind: classifyGhError(viewRes.stderr),
      stderr: (viewRes.stderr || "").trim(),
    };
  }
  const pr = JSON.parse(viewRes.stdout || "{}");
  if (pr.state === "MERGED" || pr.state === "CLOSED") {
    return { ok: true, pr, reviewThreads: [] };
  }

  const { owner, name } = parseRepoOwnerName(repo);
  const threadsRes = ghRunner(
    [
      "api",
      "graphql",
      "-f",
      `query=${REVIEW_THREADS_QUERY}`,
      "-f",
      `owner=${owner}`,
      "-f",
      `repo=${name}`,
      "-F",
      `number=${prNumber}`,
    ],
    { cwd: root },
  );
  if (threadsRes.status !== 0) {
    return {
      ok: false,
      errorKind: classifyGhError(threadsRes.stderr),
      stderr: (threadsRes.stderr || "").trim(),
    };
  }
  const gql = JSON.parse(threadsRes.stdout || "{}");
  const reviewThreads = gql?.data?.repository?.pullRequest?.reviewThreads?.nodes || [];
  return { ok: true, pr, reviewThreads };
}

function extractUnaddressedReviewFindings(pr, reviewThreads, state) {
  const findings = [];
  const addressed = state.addressed_items || {};
  const replied = state.replied_items || {};

  // 1. Inline review threads & comments
  for (const thread of reviewThreads || []) {
    const comments = thread?.comments?.nodes || [];
    for (const comment of comments) {
      const externalId = String(comment.databaseId || comment.id || "");
      if (!externalId || isSelfAuthoredComment(comment.body, externalId, replied)) continue;
      const body = String(comment.body || "").trim();
      if (!body) continue;
      const updatedAt = comment.updatedAt || comment.createdAt || "";
      const itemId = `review_comment:${externalId}`;
      if (addressed[addressedKey(itemId, updatedAt)]) continue;

      const loc = thread.path
        ? `${thread.path}${thread.line ? `:${thread.line}` : ""}`
        : "PR inline review";
      findings.push({
        id: itemId,
        lens: "distributed-pr-review",
        source_gate: "distributed",
        source_kind: "review_comment",
        actor_type: "external",
        author: comment.author?.login || "external",
        location: loc,
        issue: body,
        evidence: comment.url || `${loc} (${externalId})`,
        external_id: externalId,
        updated_at: updatedAt,
        thread_id: thread.id || null,
      });
    }
  }

  // 2. PR review summaries (with non-empty body)
  for (const review of pr?.reviews || []) {
    const body = String(review.body || "").trim();
    if (!body) continue;
    const externalId = String(review.id || "");
    if (!externalId || isSelfAuthoredComment(body, externalId, replied)) continue;
    const updatedAt = review.updatedAt || review.submittedAt || "";
    const itemId = `review_summary:${externalId}`;
    if (addressed[addressedKey(itemId, updatedAt)]) continue;

    findings.push({
      id: itemId,
      lens: "distributed-pr-review",
      source_gate: "distributed",
      source_kind: "review_summary",
      actor_type: "external",
      author: review.author?.login || "external",
      location: pr.url || `PR #${state.pr_number}`,
      issue: body,
      evidence: `Review state: ${review.state || "COMMENTED"}`,
      external_id: externalId,
      updated_at: updatedAt,
      thread_id: null,
    });
  }

  // 3. PR issue comments
  for (const comment of pr?.comments || []) {
    const body = String(comment.body || "").trim();
    if (!body) continue;
    const externalId = String(comment.id || "");
    if (!externalId || isSelfAuthoredComment(body, externalId, replied)) continue;
    const updatedAt = comment.updatedAt || comment.createdAt || "";
    const itemId = `review_comment:${externalId}`;
    if (addressed[addressedKey(itemId, updatedAt)]) continue;

    findings.push({
      id: itemId,
      lens: "distributed-pr-review",
      source_gate: "distributed",
      source_kind: "review_comment",
      actor_type: "external",
      author: comment.author?.login || "external",
      location: pr.url || `PR #${state.pr_number}`,
      issue: body,
      evidence: comment.url || `PR issue comment (${externalId})`,
      external_id: externalId,
      updated_at: updatedAt,
      thread_id: null,
    });
  }

  return findings;
}

function classifyStatusChecks(rollup = []) {
  const inFlight = [];
  const failed = [];
  const passing = [];

  for (const item of rollup || []) {
    if (!item || typeof item !== "object") continue;
    const isStatusContext =
      item.__typename === "StatusContext" ||
      (item.context !== undefined && item.status === undefined);
    if (isStatusContext) {
      const name = item.context || "status-context";
      const state = String(item.state || "").toUpperCase();
      const url = item.targetUrl || null;
      if (state === "PENDING" || state === "EXPECTED") {
        inFlight.push({ name, status: state, conclusion: null, url });
      } else if (state === "FAILURE" || state === "ERROR") {
        failed.push({ name, status: "COMPLETED", conclusion: state, url });
      } else {
        passing.push({ name, status: "COMPLETED", conclusion: state || "SUCCESS", url });
      }
      continue;
    }

    const name = item.name || "check-run";
    const status = String(item.status || "").toUpperCase();
    const conclusion = item.conclusion ? String(item.conclusion).toUpperCase() : null;
    const url = item.detailsUrl || null;

    if (status !== "COMPLETED") {
      inFlight.push({ name, status, conclusion, url });
    } else if (conclusion && FAILED_CHECK_CONCLUSIONS.has(conclusion)) {
      failed.push({ name, status, conclusion, url });
    } else if (!conclusion || PASSING_CHECK_CONCLUSIONS.has(conclusion)) {
      passing.push({ name, status, conclusion: conclusion || "SUCCESS", url });
    } else {
      failed.push({ name, status, conclusion, url });
    }
  }

  return { inFlight, failed, passing };
}

function buildCiFindings(failedChecks) {
  return failedChecks.map((chk) => {
    const signature = `ci:${chk.name}:${chk.conclusion || "FAILURE"}`;
    return {
      id: `ci:${chk.name}`,
      source_gate: "distributed",
      source_kind: "ci",
      check_name: chk.name,
      conclusion: chk.conclusion || "FAILURE",
      failure_signature: signature,
      location: chk.name,
      issue: `CI check '${chk.name}' failed (${chk.conclusion || "FAILURE"})`,
      evidence: chk.url || `Check '${chk.name}' concluded ${chk.conclusion || "FAILURE"}`,
      url: chk.url || null,
    };
  });
}

function buildDistributedSummaryFromState(state, exitReason, openItems = 0) {
  const cycles = state.cycle_counts || {};
  const ciRetries = Object.values(cycles.ci_failures_by_check || {}).reduce(
    (sum, n) => sum + Number(n || 0),
    0,
  );
  return {
    findings_collected: Object.keys(state.addressed_items || {}).length + openItems,
    dispositions: {
      fix: Number(state.dispositions?.fix || 0),
      verify: Number(state.dispositions?.verify || 0),
      escalate: Number(state.dispositions?.escalate || 0),
      defer: Number(state.dispositions?.defer || 0),
      drop: Number(state.dispositions?.drop || 0),
    },
    cycles_used: {
      ci_retries: ciRetries,
      review_cycles: Number(cycles.pr_review_cycles || 0),
      total_pushes: Number(cycles.total_fix_pushes || 0),
    },
    open_items: openItems,
    deferred_items: Number(state.dispositions?.defer || 0),
    exit_reason: exitReason,
  };
}

/**
 * Bounded PR listener (`listen` subcommand).
 *
 * @param {{
 *   root?: string;
 *   prNumber: number | string;
 *   phase?: string | null;
 *   target?: string | null;
 *   repo?: string | null;
 *   timeoutSeconds?: number;
 *   pollIntervalSeconds?: number;
 *   graceSeconds?: number;
 *   once?: boolean;
 * }} options
 * @param {{ ghRunner?: Function; now?: () => number; sleep?: (ms: number) => Promise<void>; onEvent?: (ev: any) => void }} [deps]
 */
export async function listenPr(
  options,
  {
    ghRunner = defaultGhRunner,
    now = () => Date.now(),
    sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    onEvent = null,
  } = {},
) {
  const root = options.root || REPO_ROOT;
  const prNumber = parsePrNumber(options.prNumber);
  const cfg = loadDistributedGateConfig(root);

  const timeoutMs =
    (typeof options.timeoutSeconds === "number" ? options.timeoutSeconds : cfg.max_wait_seconds) *
    1000;
  const pollIntervalMs =
    (typeof options.pollIntervalSeconds === "number"
      ? options.pollIntervalSeconds
      : cfg.poll_interval_seconds) * 1000;
  const graceMs =
    (typeof options.graceSeconds === "number" ? options.graceSeconds : cfg.settle_grace_seconds) *
    1000;
  const once = Boolean(options.once);
  const resumeCommand = `node harness/scripts/pr-listen.mjs listen --pr ${prNumber}`;

  const existingState = loadPrListenerState(root, prNumber);
  const repo = options.repo || existingState?.repo || resolveRepoSlug(root, null);
  const initialPhase = options.phase ?? existingState?.phase ?? null;
  const initialTarget = options.target ?? existingState?.target ?? null;

  // Ensure initial state exists on disk
  withPrStateLock(
    root,
    prNumber,
    (state) => {
      state.repo = repo;
      if (initialPhase !== null) state.phase = initialPhase;
      if (initialTarget !== null) state.target = initialTarget;
    },
    { now, defaults: { repo, phase: initialPhase, target: initialTarget } },
  );

  const startMs = now();
  let rateLimitRetries = 0;
  const maxRateLimitRetries = 2;

  while (true) {
    const snap = fetchPrSnapshot({ repo, prNumber, root, ghRunner });
    if (!snap.ok) {
      if (snap.errorKind === "rate_limited" && !once && rateLimitRetries < maxRateLimitRetries) {
        rateLimitRetries += 1;
        const backoffMs = Math.min(pollIntervalMs * 2 ** rateLimitRetries, 120_000);
        const remainingMs = timeoutMs - (now() - startMs);
        if (remainingMs > backoffMs) {
          await sleep(backoffMs);
          continue;
        }
      }
      const snapshotState = withPrStateLock(
        root,
        prNumber,
        (state) => {
          state.last_status = "offline_or_rate_limited";
          return { value: { ...state } };
        },
        { now },
      );
      return {
        status: "offline_or_rate_limited",
        pr_number: prNumber,
        repo,
        phase: snapshotState.phase,
        target: snapshotState.target,
        ready_to_merge: Boolean(
          snapshotState.announced_ready_sha &&
            snapshotState.announced_ready_sha === snapshotState.last_seen_head_sha,
        ),
        error: snap.stderr || "GitHub CLI offline or rate-limited",
        resume_command: resumeCommand,
      };
    }

    rateLimitRetries = 0;
    const { pr, reviewThreads } = snap;

    // 1. merged (immediate) — release pr-<N>.lock BEFORE calling ticket-telemetry.mjs
    if (pr.state === "MERGED") {
      const currentState = loadPrListenerState(root, prNumber);
      const distributedSummary = buildDistributedSummaryFromState(
        currentState || createInitialState(prNumber, { repo, now }),
        "merged",
        0,
      );
      const rec = reconcileMergedPr(
        {
          root,
          repo,
          prNumber,
          prInfo: pr,
          phase: currentState?.phase ?? initialPhase,
          target: currentState?.target ?? initialTarget,
          distributedSummary,
        },
        { ghRunner },
      );
      if (rec?.status === "locked") {
        return {
          status: "reconciliation_locked",
          pr_number: prNumber,
          repo,
          scope: null,
          base_ref: pr.baseRefName || null,
          merged_at: pr.mergedAt || null,
          merge_commit: pr.mergeCommit?.oid || pr.headRefOid || null,
          reconciliation: rec,
          distributed_gate: distributedSummary,
          resume_command: `node harness/scripts/pr-listen.mjs listen --pr ${prNumber}`,
        };
      }
      withPrStateLock(root, prNumber, () => ({ removeState: true, value: true }), { now });
      return {
        status: "merged",
        pr_number: prNumber,
        repo,
        scope: rec.scope ?? null,
        base_ref: pr.baseRefName || null,
        merged_at: pr.mergedAt || null,
        merge_commit: pr.mergeCommit?.oid || pr.headRefOid || null,
        reconciliation: rec,
        distributed_gate: distributedSummary,
      };
    }

    // 2. closed (immediate) — release pr-<N>.lock BEFORE calling ticket-telemetry.mjs
    if (pr.state === "CLOSED") {
      const rec = reconcileClosedPr({ root, prNumber, repo }, { ghRunner });
      if (rec?.status === "locked") {
        return {
          status: "reconciliation_locked",
          pr_number: prNumber,
          repo,
          base_ref: pr.baseRefName || null,
          reconciliation: rec,
          resume_command: `node harness/scripts/pr-listen.mjs listen --pr ${prNumber}`,
        };
      }
      withPrStateLock(root, prNumber, () => ({ removeState: true, value: true }), { now });
      return {
        status: "closed",
        pr_number: prNumber,
        repo,
        base_ref: pr.baseRefName || null,
        reconciliation: rec,
      };
    }

    // PR is OPEN
    const pollNowMs = now();
    const stateSnapshot = withPrStateLock(
      root,
      prNumber,
      (state) => {
        if (pr.headRefOid && state.last_seen_head_sha !== pr.headRefOid) {
          state.last_seen_head_sha = pr.headRefOid;
          state.green_since_ms = null;
        }
        return { value: { ...state } };
      },
      { now },
    );

    // 3. External PR comments/reviews/threads (immediate exit)
    const reviewFindings = extractUnaddressedReviewFindings(pr, reviewThreads, stateSnapshot);
    if (reviewFindings.length > 0) {
      withPrStateLock(
        root,
        prNumber,
        (state) => {
          state.green_since_ms = null;
          state.last_status = "findings_review";
        },
        { now },
      );
      return {
        status: "findings",
        source_kind: "review",
        pr_number: prNumber,
        repo,
        head_sha: pr.headRefOid || null,
        findings: reviewFindings,
        resume_command: resumeCommand,
      };
    }

    // 4. CI check classification
    const checks = classifyStatusChecks(pr.statusCheckRollup || []);
    if (checks.failed.length > 0) {
      if (checks.inFlight.length === 0) {
        withPrStateLock(
          root,
          prNumber,
          (state) => {
            state.green_since_ms = null;
            state.last_status = "findings_ci";
          },
          { now },
        );
        return {
          status: "findings",
          source_kind: "ci",
          pr_number: prNumber,
          repo,
          head_sha: pr.headRefOid || null,
          findings: buildCiFindings(checks.failed),
          resume_command: resumeCommand,
        };
      }
      // Sibling checks still in flight: reset green timer and continue polling
      withPrStateLock(
        root,
        prNumber,
        (state) => {
          state.green_since_ms = null;
          state.last_status = "ci_settling";
        },
        { now },
      );
    } else if (checks.inFlight.length > 0) {
      withPrStateLock(
        root,
        prNumber,
        (state) => {
          state.green_since_ms = null;
          state.last_status = "ci_pending";
        },
        { now },
      );
    } else {
      // 5. All CI checks green (or none) & zero unaddressed review findings
      const readyState = withPrStateLock(
        root,
        prNumber,
        (state) => {
          if (state.green_since_ms === null) {
            state.green_since_ms = pollNowMs;
          }
          const elapsedGreenMs = pollNowMs - state.green_since_ms;
          let newlyAnnounced = false;
          if (
            elapsedGreenMs >= graceMs &&
            pr.headRefOid &&
            state.announced_ready_sha !== pr.headRefOid
          ) {
            state.announced_ready_sha = pr.headRefOid;
            newlyAnnounced = true;
          }
          state.last_status =
            state.announced_ready_sha === pr.headRefOid ? "ready_to_merge" : "settling_grace";
          return {
            value: {
              readyToMerge: state.announced_ready_sha === pr.headRefOid && Boolean(pr.headRefOid),
              newlyAnnounced,
              announcedSha: state.announced_ready_sha,
            },
          };
        },
        { now },
      );

      if (readyState.newlyAnnounced && typeof onEvent === "function") {
        onEvent({
          type: "ready_to_merge",
          pr_number: prNumber,
          head_sha: pr.headRefOid,
        });
      }

      if (once && readyState.readyToMerge) {
        return {
          status: "ready_to_merge",
          pr_number: prNumber,
          repo,
          head_sha: pr.headRefOid || null,
          ready_to_merge: true,
          announced_ready_sha: readyState.announcedSha,
          resume_command: resumeCommand,
        };
      }
    }

    // Check bounded window / --once
    const elapsedMs = now() - startMs;
    if (once || elapsedMs >= timeoutMs) {
      const finalState = withPrStateLock(
        root,
        prNumber,
        (state) => {
          state.last_status = "timeout";
          return { value: { ...state } };
        },
        { now },
      );
      return {
        status: "timeout",
        pr_number: prNumber,
        repo,
        phase: finalState.phase,
        target: finalState.target,
        head_sha: pr.headRefOid || null,
        ready_to_merge: Boolean(
          finalState.announced_ready_sha && finalState.announced_ready_sha === pr.headRefOid,
        ),
        announced_ready_sha: finalState.announced_ready_sha || null,
        ci_summary: {
          passing: checks.passing.length,
          failed: checks.failed.length,
          in_flight: checks.inFlight.length,
        },
        resume_command: resumeCommand,
      };
    }

    const remainingMs = Math.max(0, timeoutMs - elapsedMs);
    await sleep(Math.min(pollIntervalMs, remainingMs));
  }
}

function parseItemsInput(itemsArg) {
  if (Array.isArray(itemsArg)) return itemsArg;
  if (typeof itemsArg === "string") {
    const trimmed = itemsArg.trim();
    let rawJson = trimmed;
    if (!trimmed.startsWith("[") && !trimmed.startsWith("{") && fs.existsSync(trimmed)) {
      rawJson = fs.readFileSync(trimmed, "utf8");
    }
    const parsed = JSON.parse(rawJson);
    if (Array.isArray(parsed)) return parsed;
    if (Array.isArray(parsed?.items)) return parsed.items;
    if (parsed && typeof parsed === "object") return [parsed];
  }
  throw new Error("mark-addressed requires --items as a JSON array/object or path to JSON file");
}

function inferCycleKind(items, explicitKind) {
  if (explicitKind) return explicitKind;
  let hasCi = false;
  let hasReview = false;
  for (const item of items) {
    if (item.source_kind === "ci") hasCi = true;
    if (REVIEW_SOURCE_KINDS.has(item.source_kind)) hasReview = true;
  }
  if (hasCi && hasReview) return "mixed";
  if (hasCi) return "ci";
  if (hasReview) return "review";
  return "ci";
}

/**
 * Mark collected PR/CI findings as addressed and optionally record a fix push commit.
 *
 * @param {{
 *   root?: string;
 *   prNumber: number | string;
 *   items: any;
 *   pushCommit?: string | null;
 *   cycleKind?: "ci" | "review" | "mixed" | null;
 * }} options
 * @param {{ now?: () => number }} [deps]
 */
export function markAddressed(options, { now = () => Date.now() } = {}) {
  const root = options.root || REPO_ROOT;
  const prNumber = parsePrNumber(options.prNumber);
  const items = parseItemsInput(options.items);
  const cfg = loadDistributedGateConfig(root);

  // Fail-closed validation BEFORE mutating any state
  for (const item of items) {
    if (!item || typeof item !== "object") {
      throw new Error("Each item in --items must be an object");
    }
    if (!VALID_DISPOSITIONS.has(item.disposition)) {
      throw new Error(`Invalid disposition '${item.disposition}'`);
    }
    if (item.disposition === "drop" && REVIEW_SOURCE_KINDS.has(item.source_kind)) {
      const err = new Error(
        `Fail-closed non-drop guard: cannot mark external PR ${item.source_kind} '${item.item_id || item.id || item.external_id}' as 'drop'`,
      );
      err.exitCode = NON_DROP_GUARD_EXIT_CODE;
      throw err;
    }
  }

  return withPrStateLock(
    root,
    prNumber,
    (state) => {
      const ts = new Date(now()).toISOString();
      for (const item of items) {
        const itemId = String(item.item_id || item.id || item.external_id || "");
        if (!itemId) {
          throw new Error("Each item must include item_id, external_id, or id");
        }
        const updatedAt = item.updated_at || "";
        const key = addressedKey(itemId, updatedAt);
        if (!state.addressed_items[key]) {
          state.dispositions[item.disposition] =
            Number(state.dispositions[item.disposition] || 0) + 1;
        }
        state.addressed_items[key] = {
          item_id: itemId,
          updated_at: updatedAt,
          disposition: item.disposition,
          source_kind: item.source_kind || null,
          recorded_at: ts,
        };
      }

      const cycleKind = inferCycleKind(items, options.cycleKind || null);
      const pushCommit = options.pushCommit ? String(options.pushCommit).trim() : null;
      let idempotentReplay = false;
      if (pushCommit) {
        if (state.recorded_push_commits.includes(pushCommit)) {
          idempotentReplay = true;
        } else {
          state.recorded_push_commits.push(pushCommit);
          state.cycle_counts.total_fix_pushes += 1;

          if (cycleKind === "ci" || cycleKind === "mixed") {
            const seenChecks = new Set();
            for (const item of items) {
              if (item.source_kind === "ci" || cycleKind === "ci") {
                const checkName = String(item.check_name || item.location || item.item_id || "ci");
                if (!seenChecks.has(checkName)) {
                  seenChecks.add(checkName);
                  state.cycle_counts.ci_failures_by_check[checkName] =
                    Number(state.cycle_counts.ci_failures_by_check[checkName] || 0) + 1;
                }
              }
            }
          }
          if (cycleKind === "review" || cycleKind === "mixed") {
            state.cycle_counts.pr_review_cycles += 1;
          }

          const sigs = items
            .map(
              (i) =>
                i.failure_signature || (i.check_name ? `ci:${i.check_name}` : i.item_id || i.id),
            )
            .filter(Boolean)
            .sort();
          const batchSig = sigs.join("|") || null;
          if (batchSig) {
            if (state.last_failure_signature === batchSig) {
              state.cycle_counts.consecutive_repeat_signatures[batchSig] =
                Number(state.cycle_counts.consecutive_repeat_signatures[batchSig] || 1) + 1;
            } else {
              state.cycle_counts.consecutive_repeat_signatures = { [batchSig]: 1 };
              state.last_failure_signature = batchSig;
            }
          }
        }
      }

      // Evaluate hard-stop caps
      const reasons = [];
      if (state.cycle_counts.total_fix_pushes > cfg.max_total_fix_pushes) {
        reasons.push(
          `max_total_fix_pushes (${state.cycle_counts.total_fix_pushes} > ${cfg.max_total_fix_pushes})`,
        );
      }
      if (state.cycle_counts.pr_review_cycles > cfg.pr_review.max_autonomous_cycles) {
        reasons.push(
          `pr_review.max_autonomous_cycles (${state.cycle_counts.pr_review_cycles} > ${cfg.pr_review.max_autonomous_cycles})`,
        );
      }
      for (const [checkName, count] of Object.entries(state.cycle_counts.ci_failures_by_check)) {
        if (count > cfg.ci.fix_attempts_per_check) {
          reasons.push(
            `ci.fix_attempts_per_check[${checkName}] (${count} > ${cfg.ci.fix_attempts_per_check})`,
          );
        }
      }
      const repeatThreshold =
        cycleKind === "ci"
          ? cfg.ci.stop_on_repeat_failure
          : cycleKind === "review"
            ? cfg.pr_review.stop_on_repeat_failure
            : Math.min(cfg.ci.stop_on_repeat_failure, cfg.pr_review.stop_on_repeat_failure);
      for (const [sig, count] of Object.entries(state.cycle_counts.consecutive_repeat_signatures)) {
        if (count >= repeatThreshold) {
          reasons.push(`stop_on_repeat_failure[${sig}] (${count} >= ${repeatThreshold})`);
        }
      }

      const ciRetries = Object.values(state.cycle_counts.ci_failures_by_check).reduce(
        (sum, n) => sum + Number(n || 0),
        0,
      );

      return {
        value: {
          status: "recorded",
          pr_number: prNumber,
          addressed_count: items.length,
          idempotent_replay: idempotentReplay,
          caps_exceeded: reasons.length > 0,
          hard_stop_reason: reasons.length > 0 ? reasons.join("; ") : null,
          cycles_used: {
            ci_retries: ciRetries,
            review_cycles: state.cycle_counts.pr_review_cycles,
            total_pushes: state.cycle_counts.total_fix_pushes,
            ci_failures_by_check: { ...state.cycle_counts.ci_failures_by_check },
          },
        },
      };
    },
    { now },
  );
}

const THREAD_COMMENTS_QUERY = `
query($id: ID!) {
  node(id: $id) {
    ... on PullRequestReviewThread {
      comments(first: 100) {
        nodes {
          id
          databaseId
          body
        }
      }
    }
  }
}`.trim();

const ADD_THREAD_REPLY_MUTATION = `
mutation($threadId: ID!, $body: String!) {
  addPullRequestReviewThreadReply(input: { pullRequestReviewThreadId: $threadId, body: $body }) {
    comment {
      id
      databaseId
      url
    }
  }
}`.trim();

/**
 * Post a hygiene-checked, idempotent reply to a PR review thread or comment (`reply` subcommand).
 * Never resolves review threads.
 *
 * @param {{
 *   root?: string;
 *   prNumber: number | string;
 *   threadId?: string | null;
 *   commentId?: string | null;
 *   itemId: string;
 *   body: string;
 *   repo?: string | null;
 *   dryRun?: boolean;
 * }} options
 * @param {{ ghRunner?: Function; now?: () => number }} [deps]
 */
export function replyToPrItem(
  options,
  { ghRunner = defaultGhRunner, now = () => Date.now() } = {},
) {
  const root = options.root || REPO_ROOT;
  const prNumber = parsePrNumber(options.prNumber);
  const itemId = String(options.itemId || "").trim();
  if (!itemId) throw new Error("reply requires --item-id");
  const rawBody = String(options.body || "").trim();
  if (!rawBody) throw new Error("reply requires non-empty --body");

  const marker = `<!-- loop-studio:pr-reply item:${itemId} -->`;
  const fullBody = rawBody.includes(marker) ? rawBody : `${rawBody}\n\n${marker}`;

  const hygiene = scanPayloadForHygiene(
    { body: fullBody },
    { renderedMarkdown: fullBody, kind: "evidence" },
  );
  if (!hygiene.ok) {
    const err = new Error(
      `Reply blocked by telemetry-hygiene (${hygiene.violations.map((v) => v.rule).join(", ")})`,
    );
    err.exitCode = HYGIENE_EXIT_CODE;
    err.hygiene = hygiene;
    throw err;
  }

  const existingState = loadPrListenerState(root, prNumber);
  if (existingState?.replied_items?.[itemId]) {
    return {
      status: "already_replied",
      idempotent: true,
      backfilled: false,
      pr_number: prNumber,
      item_id: itemId,
      reply_id: existingState.replied_items[itemId].reply_id,
    };
  }

  if (options.dryRun) {
    return {
      status: "dry_run",
      pr_number: prNumber,
      item_id: itemId,
      body: fullBody,
      hygiene,
    };
  }

  const repo = options.repo || existingState?.repo || resolveRepoSlug(root, null);
  const threadId = options.threadId ? String(options.threadId).trim() : null;
  const commentId = options.commentId ? String(options.commentId).trim() : null;

  // Check remote replies for marker before posting (retry idempotency)
  let existingRemoteReplyId = null;
  if (threadId) {
    const checkRes = ghRunner(
      ["api", "graphql", "-f", `query=${THREAD_COMMENTS_QUERY}`, "-f", `id=${threadId}`],
      { cwd: root },
    );
    if (checkRes.status === 0) {
      const nodes = JSON.parse(checkRes.stdout || "{}")?.data?.node?.comments?.nodes || [];
      const match = nodes.find((n) => String(n.body || "").includes(marker));
      if (match) existingRemoteReplyId = String(match.databaseId || match.id);
    }
  } else if (commentId) {
    const checkRes = ghRunner(["api", `repos/${repo}/pulls/${prNumber}/comments`, "--paginate"], {
      cwd: root,
    });
    if (checkRes.status === 0) {
      const comments = JSON.parse(checkRes.stdout || "[]");
      const match = (Array.isArray(comments) ? comments : []).find(
        (c) =>
          String(c.in_reply_to_id || "") === commentId && String(c.body || "").includes(marker),
      );
      if (match) existingRemoteReplyId = String(match.id);
    }
  } else {
    const checkRes = ghRunner(
      ["pr", "view", String(prNumber), "--repo", repo, "--json", "comments"],
      { cwd: root },
    );
    if (checkRes.status === 0) {
      const comments = JSON.parse(checkRes.stdout || "{}")?.comments || [];
      const match = comments.find((c) => String(c.body || "").includes(marker));
      if (match) existingRemoteReplyId = String(match.id);
    }
  }

  if (existingRemoteReplyId) {
    withPrStateLock(
      root,
      prNumber,
      (state) => {
        state.replied_items[itemId] = {
          reply_id: existingRemoteReplyId,
          target_type: threadId ? "thread" : commentId ? "review_comment" : "issue_comment",
          target_id: threadId || commentId || String(prNumber),
          replied_at: new Date(now()).toISOString(),
        };
      },
      { now, defaults: { repo } },
    );
    return {
      status: "already_replied",
      idempotent: true,
      backfilled: true,
      pr_number: prNumber,
      item_id: itemId,
      reply_id: existingRemoteReplyId,
    };
  }

  // Post reply (never calls resolveReviewThread)
  let postedReplyId = null;
  if (threadId) {
    const postRes = ghRunner(
      [
        "api",
        "graphql",
        "-f",
        `query=${ADD_THREAD_REPLY_MUTATION}`,
        "-f",
        `threadId=${threadId}`,
        "-f",
        `body=${fullBody}`,
      ],
      { cwd: root },
    );
    if (postRes.status !== 0) {
      throw new Error(
        `gh thread reply failed: ${(postRes.stderr || "").trim() || "unknown error"}`,
      );
    }
    const comment = JSON.parse(postRes.stdout || "{}")?.data?.addPullRequestReviewThreadReply
      ?.comment;
    postedReplyId = String(comment?.databaseId || comment?.id || "posted");
  } else if (commentId) {
    const postRes = ghRunner(
      [
        "api",
        `repos/${repo}/pulls/${prNumber}/comments/${commentId}/replies`,
        "-f",
        `body=${fullBody}`,
      ],
      { cwd: root },
    );
    if (postRes.status !== 0) {
      throw new Error(
        `gh comment reply failed: ${(postRes.stderr || "").trim() || "unknown error"}`,
      );
    }
    const parsed = JSON.parse(postRes.stdout || "{}");
    postedReplyId = String(parsed?.id || "posted");
  } else {
    const postRes = ghRunner(
      ["pr", "comment", String(prNumber), "--repo", repo, "--body", fullBody],
      { cwd: root },
    );
    if (postRes.status !== 0) {
      throw new Error(`gh pr comment failed: ${(postRes.stderr || "").trim() || "unknown error"}`);
    }
    postedReplyId = (postRes.stdout || "").trim() || "posted";
  }

  withPrStateLock(
    root,
    prNumber,
    (state) => {
      state.replied_items[itemId] = {
        reply_id: postedReplyId,
        target_type: threadId ? "thread" : commentId ? "review_comment" : "issue_comment",
        target_id: threadId || commentId || String(prNumber),
        replied_at: new Date(now()).toISOString(),
      };
    },
    { now, defaults: { repo } },
  );

  return {
    status: "replied",
    pr_number: prNumber,
    item_id: itemId,
    reply_id: postedReplyId,
    target_type: threadId ? "thread" : commentId ? "review_comment" : "issue_comment",
    target_id: threadId || commentId || String(prNumber),
  };
}

function parseCliArgs(argv) {
  const [subcommand, ...rest] = argv;
  const args = { _: [] };
  for (let i = 0; i < rest.length; i++) {
    const token = rest[i];
    if (!token.startsWith("--")) {
      args._.push(token);
      continue;
    }
    const key = token.slice(2);
    const next = rest[i + 1];
    if (next === undefined || next.startsWith("--")) {
      args[key] = true;
    } else {
      args[key] = next;
      i += 1;
    }
  }
  return { subcommand, args };
}

function parseOptionalNumber(raw, flagName) {
  if (raw === undefined || raw === null || raw === true) return undefined;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) {
    throw new Error(`Invalid --${flagName} value '${raw}'`);
  }
  return n;
}

function printHelp() {
  console.log(
    `Usage: node harness/scripts/pr-listen.mjs <subcommand> [options]

Subcommands:
  listen          Bounded PR polling for merge, close, CI checks, and external PR reviews
    --pr <num>                PR number (required)
    --phase <phase>           Phase name (persisted on initial listen)
    --target <target>         Target name (persisted on initial listen)
    --repo <owner/repo>       Repository slug override
    --timeout <sec>           Max wait window in seconds (default from loop.yaml or 900)
    --poll-interval <sec>     Poll interval in seconds (default from loop.yaml or 30)
    --grace <sec>             Green settle grace seconds (default from loop.yaml or 45)
    --once                    Perform a single poll and exit

  mark-addressed  Record addressed findings and optional push-commit cycle counts
    --pr <num>                PR number (required)
    --items <json-or-file>    JSON array/object or path to JSON file (required)
    --push-commit <sha>       Fix commit SHA (idempotent per SHA)
    --cycle-kind <kind>       ci | review | mixed

  reply           Post a hygiene-checked, idempotent reply to a PR thread or comment
    --pr <num>                PR number (required)
    --thread-id <id>          GraphQL review thread ID (PRRT_...)
    --comment-id <id>         REST review comment ID
    --item-id <item_id>       Canonical finding/item ID (required)
    --body <text>             Reply body text (required)
    --repo <owner/repo>       Repository slug override
    --dry-run                 Validate hygiene without posting
`,
  );
}

const isDirectExecution =
  process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isDirectExecution) {
  const argv = process.argv.slice(2);
  if (argv.length === 0 || argv.includes("--help") || argv.includes("-h")) {
    printHelp();
    process.exit(0);
  }

  const { subcommand, args } = parseCliArgs(argv);
  try {
    if (subcommand === "listen") {
      const res = await listenPr(
        {
          prNumber: args.pr,
          phase: typeof args.phase === "string" ? args.phase : null,
          target: typeof args.target === "string" ? args.target : null,
          repo: typeof args.repo === "string" ? args.repo : null,
          timeoutSeconds: parseOptionalNumber(args.timeout, "timeout"),
          pollIntervalSeconds: parseOptionalNumber(args["poll-interval"], "poll-interval"),
          graceSeconds: parseOptionalNumber(args.grace, "grace"),
          once: Boolean(args.once),
        },
        {
          onEvent: (ev) => {
            if (ev.type === "ready_to_merge") {
              console.error(
                `[pr-listen] PR #${ev.pr_number} ready_to_merge (sha: ${ev.head_sha}); continuing bounded wait.`,
              );
            }
          },
        },
      );
      console.log(JSON.stringify(res, null, 2));
      process.exit(0);
    } else if (subcommand === "mark-addressed") {
      const res = markAddressed({
        prNumber: args.pr,
        items: args.items,
        pushCommit: typeof args["push-commit"] === "string" ? args["push-commit"] : null,
        cycleKind: typeof args["cycle-kind"] === "string" ? args["cycle-kind"] : null,
      });
      console.log(JSON.stringify(res, null, 2));
      process.exit(0);
    } else if (subcommand === "reply") {
      const res = replyToPrItem({
        prNumber: args.pr,
        threadId: typeof args["thread-id"] === "string" ? args["thread-id"] : null,
        commentId: typeof args["comment-id"] === "string" ? args["comment-id"] : null,
        itemId: args["item-id"],
        body: args.body,
        repo: typeof args.repo === "string" ? args.repo : null,
        dryRun: Boolean(args["dry-run"]),
      });
      console.log(JSON.stringify(res, null, 2));
      process.exit(0);
    } else {
      console.error(`Unknown subcommand '${subcommand}'. Run with --help for usage.`);
      process.exit(1);
    }
  } catch (err) {
    console.error(err?.message || String(err));
    process.exit(typeof err?.exitCode === "number" ? err.exitCode : 1);
  }
}
