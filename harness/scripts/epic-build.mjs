import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { REPO_ROOT, parseFrontmatter, readYaml, relPath } from "./lib.mjs";

export const PRE_APPROVAL_EXIT_CODE = 2;
export const DEFAULT_EPIC_LOCK_TTL_MS = 5 * 60 * 1000;
const VALID_WI_STATUSES = new Set([
  "pending",
  "in_progress",
  "built_local",
  "pr_open",
  "halted",
  "reverify_needed",
  "merged",
]);
const ACTIVE_LEASE_STATUSES = new Set(["in_progress", "pr_open", "halted"]);
const COMPLETE_DEP_STATUSES = new Set(["built_local", "merged"]);

export class PreApprovalError extends Error {
  constructor(message) {
    super(message);
    this.name = "PreApprovalError";
    this.exitCode = PRE_APPROVAL_EXIT_CODE;
  }
}

function runGit(cwd, args) {
  return spawnSync("git", args, { cwd, encoding: "utf8" });
}

function runGitOrThrow(cwd, args, context = "git command") {
  const res = runGit(cwd, args);
  if (res.status !== 0) {
    const detail = (res.stderr || res.stdout || "").trim() || `exit ${res.status}`;
    throw new Error(`${context} failed (git ${args.join(" ")}): ${detail}`);
  }
  return (res.stdout || "").trim();
}

function defaultShellRunner(command, cwd) {
  return spawnSync("bash", ["-lc", command], { cwd, encoding: "utf8" });
}

function defaultPushRunner(cwd, epicBranch) {
  return runGit(cwd, ["push", "origin", epicBranch]);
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

/**
 * Resolve shared git-common-dir paths for `.loop-studio/epic-state/` and `.loop-studio/worktrees/`.
 *
 * @param {string} [root]
 * @param {string | null} [epicId]
 */
export function resolveEpicStatePaths(root = REPO_ROOT, epicId = null) {
  const resolvedRoot = fs.existsSync(root) ? fs.realpathSync(root) : path.resolve(root);
  let stateBase = resolvedRoot;

  const probe = runGit(resolvedRoot, ["rev-parse", "--git-common-dir"]);
  if (probe.status === 0 && probe.stdout.trim()) {
    const rawCommon = probe.stdout.trim();
    const absCommon = path.isAbsolute(rawCommon)
      ? rawCommon
      : path.resolve(resolvedRoot, rawCommon);
    const realCommon = fs.existsSync(absCommon) ? fs.realpathSync(absCommon) : absCommon;
    stateBase = path.basename(realCommon) === ".git" ? path.dirname(realCommon) : realCommon;
  }

  const epicStateDir = path.join(stateBase, ".loop-studio", "epic-state");
  const worktreesDir = path.join(stateBase, ".loop-studio", "worktrees");
  const id = epicId ? String(epicId).trim() : null;

  return {
    stateBase,
    epicStateDir,
    worktreesDir,
    statePath: id ? path.join(epicStateDir, `${id}.json`) : null,
    lockPath: id ? path.join(epicStateDir, `${id}.lock`) : null,
  };
}

function acquireEpicLock(lockPath, ttlMs = DEFAULT_EPIC_LOCK_TTL_MS) {
  const dir = path.dirname(lockPath);
  fs.mkdirSync(dir, { recursive: true });
  const token = crypto.randomBytes(8).toString("hex");
  const payload = `${JSON.stringify(
    { pid: process.pid, token, acquired_at: new Date().toISOString(), ttl_ms: ttlMs },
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
          fs.unlinkSync(lockPath);
        } catch {
          // raced with another clearer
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

/**
 * Execute `fn` under the per-epic PID+TTL lock.
 * When coordinating with telemetry flush, callers must acquire `.flush.lock` before calling this.
 *
 * @template T
 * @param {string} root
 * @param {string} epicId
 * @param {() => T} fn
 * @param {{ ttlMs?: number }} [opts]
 * @returns {T}
 */
export function withEpicLock(root, epicId, fn, { ttlMs = DEFAULT_EPIC_LOCK_TTL_MS } = {}) {
  const paths = resolveEpicStatePaths(root, epicId);
  if (!paths.lockPath) throw new Error("epicId is required for withEpicLock");
  const lock = acquireEpicLock(paths.lockPath, ttlMs);
  if (!lock.acquired) {
    const holder = lock.lockHolder ? ` (holder pid=${lock.lockHolder.pid})` : "";
    throw new Error(`Could not acquire per-epic lock at ${paths.lockPath}${holder}`);
  }
  try {
    return fn(paths);
  } finally {
    lock.release();
  }
}

export function readEpicState(root, epicId) {
  const { statePath } = resolveEpicStatePaths(root, epicId);
  if (!statePath || !fs.existsSync(statePath)) return null;
  return JSON.parse(fs.readFileSync(statePath, "utf8"));
}

export function writeEpicStateAtomic(root, epicId, state) {
  const { statePath } = resolveEpicStatePaths(root, epicId);
  if (!statePath) throw new Error("epicId is required for writeEpicStateAtomic");
  const next = { ...state, updated_at: new Date().toISOString() };
  writeJsonAtomic(statePath, next);
  return next;
}

/**
 * Resolve `work-items.json` and sibling `plan.md` from an epic slug, ID, or manifest path.
 * Never mutates `work-items.json`.
 *
 * @param {string} root
 * @param {string} epicRef
 */
export function resolveEpicManifest(root, epicRef) {
  const resolvedRoot = fs.existsSync(root) ? fs.realpathSync(root) : path.resolve(root);
  if (!epicRef) throw new Error("--epic <slug-or-manifest> is required");

  const directPath = path.isAbsolute(epicRef) ? epicRef : path.resolve(resolvedRoot, epicRef);
  let manifestPath = null;

  if (fs.existsSync(directPath) && fs.statSync(directPath).isFile()) {
    manifestPath = directPath;
  } else {
    const sdlcRoot = path.join(resolvedRoot, "docs", "sdlc");
    const candidate = path.join(sdlcRoot, epicRef, "work-items.json");
    if (fs.existsSync(candidate)) {
      manifestPath = candidate;
    } else if (fs.existsSync(sdlcRoot)) {
      for (const entry of fs.readdirSync(sdlcRoot, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        const p = path.join(sdlcRoot, entry.name, "work-items.json");
        if (!fs.existsSync(p)) continue;
        const parsed = JSON.parse(fs.readFileSync(p, "utf8"));
        if (
          entry.name === epicRef ||
          parsed.epic_id === epicRef ||
          parsed.slug === epicRef ||
          `${parsed.epic_id}-${parsed.slug}` === epicRef
        ) {
          manifestPath = p;
          break;
        }
      }
    }
  }

  if (!manifestPath || !fs.existsSync(manifestPath)) {
    throw new Error(`Could not resolve work-items.json for epic "${epicRef}"`);
  }

  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  const planPath = path.join(path.dirname(manifestPath), "plan.md");
  return {
    root: resolvedRoot,
    manifestPath,
    relManifestPath: relPath(manifestPath, resolvedRoot),
    planPath,
    manifest,
  };
}

function isPlanApproved(planPath) {
  if (!fs.existsSync(planPath)) return false;
  const { data } = parseFrontmatter(fs.readFileSync(planPath, "utf8"));
  return data?.status === "approved";
}

function assertPlanApproved(planPath, { allowInteractiveWi = false } = {}) {
  if (allowInteractiveWi) return;
  if (!isPlanApproved(planPath)) {
    throw new PreApprovalError(
      `Plan authorization required: sibling ${path.basename(planPath)} must have status: approved`,
    );
  }
}

function normalizePathPattern(raw) {
  return String(raw || "")
    .trim()
    .replace(/\\/g, "/")
    .replace(/^\.\//, "")
    .replace(/\/+$/, "");
}

function staticPrefix(pattern) {
  const norm = normalizePathPattern(pattern);
  const idx = norm.search(/[*?[]/);
  if (idx === -1) return norm;
  const before = norm.slice(0, idx);
  const lastSlash = before.lastIndexOf("/");
  return lastSlash === -1 ? "" : before.slice(0, lastSlash);
}

function hasWildcard(pattern) {
  return /[*?[]/.test(pattern);
}

function globToRegExp(glob) {
  const norm = normalizePathPattern(glob);
  let regex = "^";
  for (let i = 0; i < norm.length; i++) {
    const ch = norm[i];
    if (ch === "*") {
      if (norm[i + 1] === "*") {
        if (norm[i + 2] === "/") {
          regex += "(?:.*/)?";
          i += 2;
        } else {
          regex += ".*";
          i += 1;
        }
      } else {
        regex += "[^/]*";
      }
    } else if (ch === "?") {
      regex += "[^/]";
    } else if (".+^${}()|[]\\".includes(ch)) {
      regex += `\\${ch}`;
    } else {
      regex += ch;
    }
  }
  regex += "$";
  return new RegExp(regex);
}

function isDirPrefix(prefix, target) {
  if (!prefix) return true;
  return target === prefix || target.startsWith(`${prefix}/`);
}

function singlePatternsOverlap(rawA, rawB) {
  const a = normalizePathPattern(rawA);
  const b = normalizePathPattern(rawB);
  if (!a || !b) return false;
  if (a === b) return true;

  const wildA = hasWildcard(a);
  const wildB = hasWildcard(b);

  if (!wildA && !wildB) {
    return isDirPrefix(a, b) || isDirPrefix(b, a);
  }
  if (wildA && !wildB) {
    return globToRegExp(a).test(b) || isDirPrefix(b, staticPrefix(a));
  }
  if (!wildA && wildB) {
    return globToRegExp(b).test(a) || isDirPrefix(a, staticPrefix(b));
  }
  const prefA = staticPrefix(a);
  const prefB = staticPrefix(b);
  return isDirPrefix(prefA, prefB) || isDirPrefix(prefB, prefA);
}

export function pathsOverlap(patternsA = [], patternsB = []) {
  for (const a of patternsA) {
    for (const b of patternsB) {
      if (singlePatternsOverlap(a, b)) return true;
    }
  }
  return false;
}

export function matchesOwnedPaths(filePath, ownedPaths = []) {
  const norm = normalizePathPattern(filePath);
  if (!norm) return false;
  for (const pattern of ownedPaths) {
    const p = normalizePathPattern(pattern);
    if (!p) continue;
    if (!hasWildcard(p)) {
      if (isDirPrefix(p, norm)) return true;
    } else if (globToRegExp(p).test(norm)) {
      return true;
    }
  }
  return false;
}

function parseIssueNum(raw) {
  if (raw === null || raw === undefined) return null;
  const m = String(raw)
    .trim()
    .match(/^#?(\d+)$/);
  return m ? Number(m[1]) : null;
}

function slugify(text) {
  return String(text || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
}

function buildWorkItemBranchName(wi) {
  const issueNum = parseIssueNum(wi.github_issue);
  const prefix = issueNum ? String(issueNum) : String(wi.id).toLowerCase();
  const slug = slugify(wi.title) || String(wi.id).toLowerCase();
  return `wi/${prefix}-${slug}`;
}

function loadLoopConfig(root) {
  const loopPath = path.join(root, "loop.yaml");
  if (!fs.existsSync(loopPath)) return {};
  return readYaml(loopPath) || {};
}

function pruneOrphanedIntegrationWorktrees(root, worktreesDir, epicId) {
  const pruned = [];
  const prefix = `${epicId}-integrate-`;
  if (fs.existsSync(worktreesDir)) {
    for (const entry of fs.readdirSync(worktreesDir, { withFileTypes: true })) {
      if (!entry.isDirectory() || !entry.name.startsWith(prefix)) continue;
      const fullPath = path.join(worktreesDir, entry.name);
      runGit(root, ["worktree", "remove", "--force", fullPath]);
      if (fs.existsSync(fullPath)) {
        fs.rmSync(fullPath, { recursive: true, force: true });
      }
      pruned.push(fullPath);
    }
  }
  runGit(root, ["worktree", "prune"]);
  return pruned;
}

function localBranchExists(root, branchName) {
  return runGit(root, ["show-ref", "--verify", "--quiet", `refs/heads/${branchName}`]).status === 0;
}

function remoteBranchExists(root, branchName) {
  return (
    runGit(root, ["show-ref", "--verify", "--quiet", `refs/remotes/origin/${branchName}`])
      .status === 0
  );
}

function ensureEpicBranch(root, epicBranch) {
  if (localBranchExists(root, epicBranch)) return;
  if (remoteBranchExists(root, epicBranch)) {
    runGitOrThrow(
      root,
      ["branch", epicBranch, `refs/remotes/origin/${epicBranch}`],
      "create epic branch from origin",
    );
    return;
  }
  const baseRef = localBranchExists(root, "main") ? "main" : "HEAD";
  runGitOrThrow(root, ["branch", epicBranch, baseRef], "create epic branch");
}

function seedWorkItemRecord(wi) {
  return {
    id: wi.id,
    title: wi.title,
    target: wi.target,
    github_issue: wi.github_issue ?? "#TBD",
    depends_on: Array.isArray(wi.depends_on) ? [...wi.depends_on] : [],
    owned_paths: Array.isArray(wi.owned_paths) ? [...wi.owned_paths] : [],
    verify_command: wi.verify_command ?? null,
    status: "pending",
    worktree: null,
    branch: null,
    base_sha: null,
    integrated_sha: null,
    pr_number: null,
    requires_manual_approval: false,
    human_approved: false,
    gate_passed: false,
    gate_summary: null,
    halt_reason: null,
    rework_count: 0,
    updated_at: new Date().toISOString(),
  };
}

function reconcileLandedCommitsFromEpicBranch(root, state) {
  if (state.branch_mode !== "epic" || !localBranchExists(root, state.epic_branch)) {
    return [];
  }
  const range = localBranchExists(root, "main") ? `main..${state.epic_branch}` : state.epic_branch;
  const logRes = runGit(root, ["log", range, "--format=%H\t%s"]);
  if (logRes.status !== 0 || !logRes.stdout.trim()) return [];

  const reconciled = [];
  const seen = new Set();
  for (const line of logRes.stdout.trim().split("\n")) {
    const [sha, ...rest] = line.split("\t");
    const subject = rest.join("\t");
    for (const wi of Object.values(state.work_items)) {
      if (seen.has(wi.id)) continue;
      if (wi.status !== "pending" && wi.status !== "in_progress") continue;
      const trailerRe = new RegExp(`\\(${wi.id}(?:,\\s*#\\d+)?\\)`);
      if (trailerRe.test(subject)) {
        seen.add(wi.id);
        wi.status = "built_local";
        wi.integrated_sha = sha;
        wi.gate_passed = true;
        wi.halt_reason = null;
        delete state.leases[wi.id];
        wi.updated_at = new Date().toISOString();
        reconciled.push(wi.id);
      }
    }
  }
  return reconciled;
}

/**
 * Initialize or reconcile epic state from `work-items.json`, `epic/*` history, and remote parity.
 *
 * @param {{ root?: string; epic: string; ghStates?: Record<string, { state?: string; prNumber?: number }> }} opts
 */
export function initEpic({ root = REPO_ROOT, epic, ghStates = null }) {
  const resolved = resolveEpicManifest(root, epic);
  assertPlanApproved(resolved.planPath);

  const { manifest } = resolved;
  const epicId = String(manifest.epic_id);
  const branchMode = manifest.branch_mode || "epic";
  const epicBranch =
    manifest.epic_branch ||
    `epic/${parseIssueNum(manifest.github_epic) || epicId}-${manifest.slug}`;

  return withEpicLock(resolved.root, epicId, (paths) => {
    const prunedIntegrationWorktrees = pruneOrphanedIntegrationWorktrees(
      resolved.root,
      paths.worktreesDir,
      epicId,
    );

    if (branchMode === "epic") {
      ensureEpicBranch(resolved.root, epicBranch);
    }

    const existing = readEpicState(resolved.root, epicId);
    const state = existing || {
      schema_version: "1.0",
      epic_id: epicId,
      slug: manifest.slug,
      github_epic: manifest.github_epic ?? "#TBD",
      branch_mode: branchMode,
      epic_branch: epicBranch,
      manifest_path: resolved.relManifestPath,
      push_status: "none",
      push_error: null,
      last_pushed_sha: null,
      halted: false,
      halt_reason: null,
      leases: {},
      work_items: {},
      updated_at: new Date().toISOString(),
    };

    state.branch_mode = branchMode;
    state.epic_branch = epicBranch;
    state.manifest_path = resolved.relManifestPath;

    for (const wi of manifest.work_items || []) {
      if (!state.work_items[wi.id]) {
        state.work_items[wi.id] = seedWorkItemRecord(wi);
      } else {
        state.work_items[wi.id].depends_on = Array.isArray(wi.depends_on) ? [...wi.depends_on] : [];
        state.work_items[wi.id].owned_paths = Array.isArray(wi.owned_paths)
          ? [...wi.owned_paths]
          : [];
        state.work_items[wi.id].verify_command = wi.verify_command ?? null;
        state.work_items[wi.id].github_issue =
          wi.github_issue ?? state.work_items[wi.id].github_issue;
      }
    }

    const reconciledFromGit = reconcileLandedCommitsFromEpicBranch(resolved.root, state);

    if (ghStates && typeof ghStates === "object") {
      for (const [wiId, info] of Object.entries(ghStates)) {
        const wi = state.work_items[wiId];
        if (!wi) continue;
        if (info?.state === "MERGED") {
          wi.status = "merged";
          wi.pr_number = info.prNumber ?? wi.pr_number;
          delete state.leases[wiId];
        } else if (info?.state === "OPEN" && wi.status === "pending") {
          wi.status = "pr_open";
          wi.pr_number = info.prNumber ?? wi.pr_number;
          state.leases[wiId] = [...wi.owned_paths];
        }
      }
    }

    // Check remote origin/epic/* ancestry parity to clear reconciled diverged halts
    if (
      state.push_status === "diverged" &&
      branchMode === "epic" &&
      remoteBranchExists(resolved.root, epicBranch) &&
      localBranchExists(resolved.root, epicBranch)
    ) {
      const ancestorCheck = runGit(resolved.root, [
        "merge-base",
        "--is-ancestor",
        `refs/remotes/origin/${epicBranch}`,
        `refs/heads/${epicBranch}`,
      ]);
      if (ancestorCheck.status === 0) {
        const localSha = runGitOrThrow(resolved.root, ["rev-parse", `refs/heads/${epicBranch}`]);
        const remoteSha = runGitOrThrow(resolved.root, [
          "rev-parse",
          `refs/remotes/origin/${epicBranch}`,
        ]);
        state.push_status = localSha === remoteSha ? "pushed" : "push_pending";
        state.push_error = null;
        if (state.halt_reason === "remote_diverged") {
          const anyHaltedWi = Object.values(state.work_items).some((w) => w.status === "halted");
          if (!anyHaltedWi) {
            state.halted = false;
            state.halt_reason = null;
          }
        }
      }
    }

    const resumableWorktrees = Object.values(state.work_items)
      .filter(
        (wi) =>
          (wi.status === "halted" ||
            wi.status === "in_progress" ||
            wi.status === "reverify_needed") &&
          wi.worktree &&
          fs.existsSync(wi.worktree),
      )
      .map((wi) => ({ id: wi.id, status: wi.status, worktree: wi.worktree, branch: wi.branch }));

    const saved = writeEpicStateAtomic(resolved.root, epicId, state);
    return {
      epic_id: saved.epic_id,
      branch_mode: saved.branch_mode,
      epic_branch: saved.epic_branch,
      halted: saved.halted,
      push_status: saved.push_status,
      pruned_integration_worktrees: prunedIntegrationWorktrees,
      reconciled_from_git: reconciledFromGit,
      resumable_worktrees: resumableWorktrees,
      state_path: paths.statePath,
    };
  });
}

function collectActiveLeases(state, excludeWiId = null) {
  const active = [];
  for (const [wiId, paths] of Object.entries(state.leases || {})) {
    if (wiId === excludeWiId) continue;
    if (Array.isArray(paths) && paths.length > 0) {
      active.push({ wiId, paths });
    }
  }
  for (const wi of Object.values(state.work_items || {})) {
    if (wi.id === excludeWiId) continue;
    if (ACTIVE_LEASE_STATUSES.has(wi.status) && !state.leases?.[wi.id]) {
      active.push({ wiId: wi.id, paths: wi.owned_paths || [] });
    }
  }
  return active;
}

/**
 * Evaluate dynamic DAG eligibility, exclusive `owned_paths[]` leases, and concurrency cap.
 *
 * @param {{ root?: string; epic: string; prPerWi?: boolean; maxParallel?: number | null }} opts
 */
export function nextWorkItems({ root = REPO_ROOT, epic, prPerWi = false, maxParallel = null }) {
  const resolved = resolveEpicManifest(root, epic);
  const epicId = String(resolved.manifest.epic_id);
  const state = readEpicState(resolved.root, epicId);
  if (!state) {
    throw new Error(`Epic state not initialized for ${epicId}. Run init first.`);
  }

  const haltedWis = Object.values(state.work_items).filter((w) => w.status === "halted");
  if (state.halted || state.push_status === "diverged" || haltedWis.length > 0) {
    return {
      epic_id: epicId,
      halted: true,
      halt_reason: state.halt_reason || haltedWis[0]?.halt_reason || "halted",
      dispatchable: [],
      reverify_needed: [],
      blocked_by_pr: [],
      blocked_by_lease: [],
      blocked_by_deps: [],
    };
  }

  const loopCfg = loadLoopConfig(resolved.root);
  const cap = maxParallel ?? loopCfg.caps?.parallel_worktrees_max ?? 7;

  const activeCount = Object.values(state.work_items).filter((w) =>
    ACTIVE_LEASE_STATUSES.has(w.status),
  ).length;
  let remainingSlots = Math.max(0, cap - activeCount);

  const activeLeases = collectActiveLeases(state);
  const dispatchable = [];
  const reverifyNeeded = [];
  const blockedByLease = [];
  const blockedByDeps = [];
  const blockedByPr = [];

  for (const wi of Object.values(state.work_items)) {
    if (wi.status === "reverify_needed") {
      const depsOk = (wi.depends_on || []).every((depId) =>
        COMPLETE_DEP_STATUSES.has(state.work_items[depId]?.status),
      );
      if (depsOk) reverifyNeeded.push(wi);
      continue;
    }
    if (wi.status !== "pending") continue;

    const incompleteDeps = (wi.depends_on || []).filter(
      (depId) => !COMPLETE_DEP_STATUSES.has(state.work_items[depId]?.status),
    );
    if (incompleteDeps.length > 0) {
      const waitingOnPr = incompleteDeps.some(
        (depId) => state.work_items[depId]?.status === "pr_open",
      );
      if (waitingOnPr) blockedByPr.push({ id: wi.id, waiting_on: incompleteDeps });
      else blockedByDeps.push({ id: wi.id, waiting_on: incompleteDeps });
      continue;
    }

    const leaseConflictWith = activeLeases
      .filter((l) => pathsOverlap(wi.owned_paths, l.paths))
      .map((l) => l.wiId);
    const batchConflictWith = dispatchable
      .filter((sel) => pathsOverlap(wi.owned_paths, sel.owned_paths))
      .map((sel) => sel.id);

    if (leaseConflictWith.length > 0 || batchConflictWith.length > 0) {
      const conflictIds = [...leaseConflictWith, ...batchConflictWith];
      const conflictWithPr = conflictIds.some((id) => state.work_items[id]?.status === "pr_open");
      if (conflictWithPr) blockedByPr.push({ id: wi.id, lease_conflict: conflictIds });
      else blockedByLease.push({ id: wi.id, lease_conflict: conflictIds });
      continue;
    }

    if (remainingSlots > 0) {
      dispatchable.push({
        id: wi.id,
        title: wi.title,
        target: wi.target,
        owned_paths: wi.owned_paths,
        pr_per_wi: prPerWi || state.branch_mode === "trunk",
      });
      remainingSlots -= 1;
    }
  }

  return {
    epic_id: epicId,
    halted: false,
    halt_reason: null,
    dispatchable,
    reverify_needed: reverifyNeeded,
    blocked_by_pr: blockedByPr,
    blocked_by_lease: blockedByLease,
    blocked_by_deps: blockedByDeps,
  };
}

/**
 * Claim a Work Item: acquire exclusive `owned_paths[]` lease, create or reuse single-layer worktree,
 * and transition to `in_progress`.
 *
 * @param {{
 *   root?: string;
 *   epic: string;
 *   wi: string;
 *   manualApproval?: boolean;
 *   interactiveWi?: boolean;
 *   reset?: boolean;
 *   confirmReset?: boolean;
 * }} opts
 */
export function claimWorkItem({
  root = REPO_ROOT,
  epic,
  wi: wiId,
  manualApproval = false,
  interactiveWi = false,
  reset = false,
  confirmReset = false,
}) {
  const resolved = resolveEpicManifest(root, epic);
  assertPlanApproved(resolved.planPath, { allowInteractiveWi: interactiveWi });
  const epicId = String(resolved.manifest.epic_id);

  return withEpicLock(resolved.root, epicId, (paths) => {
    const state = readEpicState(resolved.root, epicId);
    if (!state) {
      throw new Error(`Epic state not initialized for ${epicId}. Run init first.`);
    }

    const wi = state.work_items[wiId];
    if (!wi) throw new Error(`Unknown Work Item "${wiId}" in epic ${epicId}`);
    if (wi.status === "merged") {
      throw new Error(`Cannot claim ${wiId}: Work Item is already merged`);
    }

    const prevStatus = wi.status;
    const isResumeOfPreserved = prevStatus === "halted" || prevStatus === "in_progress";
    if (!isResumeOfPreserved && (state.halted || state.push_status === "diverged")) {
      throw new Error(
        `Cannot claim ${wiId}: epic ${epicId} is halted (${state.halt_reason || state.push_status})`,
      );
    }

    const activeLeases = collectActiveLeases(state, wiId);
    const conflicts = activeLeases
      .filter((l) => pathsOverlap(wi.owned_paths, l.paths))
      .map((l) => l.wiId);
    if (conflicts.length > 0) {
      throw new Error(
        `Owned-path lease conflict claiming ${wiId}: overlaps with active ${conflicts.join(", ")}`,
      );
    }

    const parentBranch = state.branch_mode === "epic" ? state.epic_branch : "main";
    if (state.branch_mode === "epic") {
      ensureEpicBranch(resolved.root, parentBranch);
    }
    const parentSha = runGitOrThrow(
      resolved.root,
      ["rev-parse", `refs/heads/${parentBranch}`],
      `resolve ${parentBranch}`,
    );

    const worktreePath = path.join(paths.worktreesDir, `${epicId}-${wi.id}`);
    const branchName = wi.branch || buildWorkItemBranchName(wi);
    let reused = false;

    const compareBase = wi.base_sha || parentSha;
    if (fs.existsSync(worktreePath)) {
      if (!reset) {
        reused = true;
      } else {
        const dirty = runGitOrThrow(
          worktreePath,
          ["status", "--porcelain"],
          "check worktree status",
        );
        const aheadCountRaw = runGitOrThrow(
          worktreePath,
          ["rev-list", "--count", `${compareBase}..HEAD`],
          "check unintegrated commits",
        );
        const aheadCount = Number(aheadCountRaw) || 0;
        if ((dirty.length > 0 || aheadCount > 0) && !confirmReset) {
          throw new Error(
            `Reset blocked for ${wiId}: worktree has ${dirty ? "uncommitted changes" : "clean status"} and ${aheadCount} unintegrated commit(s). Pass --confirm-reset to discard.`,
          );
        }
        runGit(resolved.root, ["worktree", "remove", "--force", worktreePath]);
        if (fs.existsSync(worktreePath)) {
          fs.rmSync(worktreePath, { recursive: true, force: true });
        }
        runGit(resolved.root, ["worktree", "prune"]);
        if (localBranchExists(resolved.root, branchName)) {
          runGit(resolved.root, ["branch", "-D", branchName]);
        }
      }
    } else if (reset && localBranchExists(resolved.root, branchName)) {
      const aheadCountRaw = runGitOrThrow(
        resolved.root,
        ["rev-list", "--count", `${compareBase}..${branchName}`],
        "check unintegrated commits on orphaned branch",
      );
      const aheadCount = Number(aheadCountRaw) || 0;
      if (aheadCount > 0 && !confirmReset) {
        throw new Error(
          `Reset blocked for ${wiId}: branch ${branchName} has ${aheadCount} unintegrated commit(s). Pass --confirm-reset to discard.`,
        );
      }
      runGit(resolved.root, ["branch", "-D", branchName]);
    }

    if (!fs.existsSync(worktreePath)) {
      fs.mkdirSync(path.dirname(worktreePath), { recursive: true });
      if (localBranchExists(resolved.root, branchName)) {
        runGitOrThrow(
          resolved.root,
          ["worktree", "add", worktreePath, branchName],
          `attach worktree ${wiId}`,
        );
        if (!wi.base_sha) {
          const mb = runGit(resolved.root, ["merge-base", parentBranch, branchName]);
          wi.base_sha = mb.status === 0 && mb.stdout.trim() ? mb.stdout.trim() : parentSha;
        }
      } else {
        runGitOrThrow(
          resolved.root,
          ["worktree", "add", "-b", branchName, worktreePath, parentSha],
          `create worktree ${wiId}`,
        );
        wi.base_sha = parentSha;
      }
    } else if (!wi.base_sha) {
      wi.base_sha = parentSha;
    }

    wi.status = "in_progress";
    wi.worktree = worktreePath;
    wi.branch = branchName;
    wi.halt_reason = null;
    if (prevStatus === "built_local") {
      wi.rework_count = (wi.rework_count || 0) + 1;
      wi.gate_passed = false;
      wi.human_approved = false;
      for (const depId of findTransitiveDependents(state.work_items, wiId)) {
        const depWi = state.work_items[depId];
        if (depWi && depWi.status === "built_local") {
          depWi.status = "reverify_needed";
          depWi.updated_at = new Date().toISOString();
        }
      }
    }
    if (manualApproval || interactiveWi) {
      wi.requires_manual_approval = true;
    }
    wi.updated_at = new Date().toISOString();
    state.leases[wiId] = [...wi.owned_paths];

    if (isResumeOfPreserved && state.halted && state.push_status !== "diverged") {
      const otherHalted = Object.values(state.work_items).some(
        (w) => w.id !== wiId && w.status === "halted",
      );
      if (!otherHalted) {
        state.halted = false;
        state.halt_reason = null;
      }
    }

    writeEpicStateAtomic(resolved.root, epicId, state);
    return {
      epic_id: epicId,
      wi: wiId,
      status: wi.status,
      worktree: wi.worktree,
      branch: wi.branch,
      base_sha: wi.base_sha,
      reused,
      requires_manual_approval: wi.requires_manual_approval,
    };
  });
}

function findTransitiveDependents(workItemsMap, rootWiId) {
  const visited = new Set();
  const queue = [rootWiId];
  while (queue.length > 0) {
    const current = queue.shift();
    for (const wi of Object.values(workItemsMap)) {
      if (visited.has(wi.id)) continue;
      if (Array.isArray(wi.depends_on) && wi.depends_on.includes(current)) {
        visited.add(wi.id);
        queue.push(wi.id);
      }
    }
  }
  return Array.from(visited);
}

/**
 * Transition a Work Item status, record gate summary, release leases, and propagate
 * `reverify_needed` on rework superseding (`built_local` -> `in_progress`).
 *
 * @param {{
 *   root?: string;
 *   epic: string;
 *   wi: string;
 *   status: string;
 *   gatePassed?: boolean;
 *   gateSummary?: Record<string, unknown> | null;
 *   humanApproved?: boolean;
 *   haltReason?: string | null;
 *   prNumber?: number | null;
 * }} opts
 */
export function transitionWorkItem({
  root = REPO_ROOT,
  epic,
  wi: wiId,
  status,
  gatePassed = undefined,
  gateSummary = null,
  humanApproved = undefined,
  haltReason = null,
  prNumber = undefined,
}) {
  if (!VALID_WI_STATUSES.has(status)) {
    throw new Error(`Invalid Work Item status "${status}"`);
  }
  const resolved = resolveEpicManifest(root, epic);
  const epicId = String(resolved.manifest.epic_id);

  return withEpicLock(resolved.root, epicId, () => {
    const state = readEpicState(resolved.root, epicId);
    if (!state) {
      throw new Error(`Epic state not initialized for ${epicId}. Run init first.`);
    }
    const wi = state.work_items[wiId];
    if (!wi) throw new Error(`Unknown Work Item "${wiId}" in epic ${epicId}`);

    const prevStatus = wi.status;
    wi.status = status;

    if (gateSummary !== null) {
      wi.gate_summary = gateSummary;
      if (gatePassed === undefined && typeof gateSummary.passed === "boolean") {
        wi.gate_passed = gateSummary.passed;
      }
    }
    if (gatePassed !== undefined) wi.gate_passed = Boolean(gatePassed);
    if (humanApproved !== undefined) wi.human_approved = Boolean(humanApproved);
    if (prNumber !== undefined) wi.pr_number = prNumber;

    if (status === "halted") {
      wi.halt_reason = haltReason || "halted";
      state.halted = true;
      state.halt_reason = wi.halt_reason;
    } else if (status === "built_local" || status === "merged" || status === "pending") {
      delete state.leases[wiId];
      if (status !== "pending") wi.halt_reason = null;
    }

    const reverifyNeededIds = [];
    if (prevStatus === "built_local" && status === "in_progress") {
      wi.rework_count = (wi.rework_count || 0) + 1;
      wi.gate_passed = false;
      wi.human_approved = false;
      state.leases[wiId] = [...wi.owned_paths];
      for (const depId of findTransitiveDependents(state.work_items, wiId)) {
        const depWi = state.work_items[depId];
        if (depWi && depWi.status === "built_local") {
          depWi.status = "reverify_needed";
          depWi.updated_at = new Date().toISOString();
          reverifyNeededIds.push(depId);
        }
      }
    }

    wi.updated_at = new Date().toISOString();
    writeEpicStateAtomic(resolved.root, epicId, state);

    return {
      epic_id: epicId,
      wi: wiId,
      previous_status: prevStatus,
      status: wi.status,
      reverify_needed_ids: reverifyNeededIds,
    };
  });
}

function findCheckedOutBranchWorktree(root, branchName) {
  const res = runGit(root, ["worktree", "list", "--porcelain"]);
  if (res.status !== 0) return null;
  const targetRef = `refs/heads/${branchName}`;
  let currentPath = null;
  for (const rawLine of res.stdout.split("\n")) {
    const line = rawLine.trim();
    if (line.startsWith("worktree ")) {
      currentPath = line.slice("worktree ".length).trim();
    } else if (line.startsWith("branch ") && line.slice("branch ".length).trim() === targetRef) {
      return currentPath;
    } else if (line === "") {
      currentPath = null;
    }
  }
  return null;
}

function collectMovedTipVerifyCommands(root, state, wi, baseSha, epicTipSha) {
  const cmds = new Set(["npm run check:tier0"]);
  const loopCfg = loadLoopConfig(root);
  const targetsById = new Map((loopCfg.targets || []).map((t) => [t.id, t]));

  const addForWi = (item) => {
    if (!item) return;
    if (item.verify_command) cmds.add(item.verify_command);
    const targetCfg = targetsById.get(item.target);
    if (targetCfg?.tier1) cmds.add(targetCfg.tier1);
  };

  addForWi(wi);

  if (baseSha && epicTipSha && baseSha !== epicTipSha) {
    const logRes = runGit(root, ["log", `${baseSha}..${epicTipSha}`, "--format=%s"]);
    if (logRes.status === 0 && logRes.stdout.trim()) {
      for (const subject of logRes.stdout.trim().split("\n")) {
        for (const candidate of Object.values(state.work_items)) {
          if (new RegExp(`\\(${candidate.id}(?:,\\s*#\\d+)?\\)`).test(subject)) {
            addForWi(candidate);
          }
        }
      }
    }
  }

  return Array.from(cmds);
}

function classifyPushFailure(stderrText) {
  const text = String(stderrText || "");
  if (
    /non-fast-forward|fetch first|tip of your current branch is behind|rejected.*stale info/i.test(
      text,
    )
  ) {
    return "diverged";
  }
  return "push_pending";
}

function haltWiAndSave(root, epicId, state, wi, reason) {
  wi.status = "halted";
  wi.halt_reason = reason;
  wi.updated_at = new Date().toISOString();
  state.halted = true;
  state.halt_reason = reason;
  writeEpicStateAtomic(root, epicId, state);
}

/**
 * Serially squash-integrate a passed Work Item onto `epic/<num>-<slug>` inside a detached
 * integration worktree, run moved-tip deterministic re-verification if `epic/*` advanced,
 * and incrementally push `epic/<num>-<slug>` (unless `--skip-push`).
 *
 * @param {{
 *   root?: string;
 *   epic: string;
 *   wi: string;
 *   skipPush?: boolean;
 *   interactiveWi?: boolean;
 *   commitType?: string;
 *   runVerifyCommand?: (cmd: string, cwd: string) => { status: number | null; stdout?: string; stderr?: string };
 *   pushRunner?: (cwd: string, epicBranch: string) => { status: number | null; stdout?: string; stderr?: string };
 * }} opts
 */
export function integrateWorkItem({
  root = REPO_ROOT,
  epic,
  wi: wiId,
  skipPush = false,
  interactiveWi = false,
  commitType = "feat",
  runVerifyCommand = defaultShellRunner,
  pushRunner = defaultPushRunner,
}) {
  const resolved = resolveEpicManifest(root, epic);
  const epicId = String(resolved.manifest.epic_id);

  return withEpicLock(resolved.root, epicId, (paths) => {
    const state = readEpicState(resolved.root, epicId);
    if (!state) {
      throw new Error(`Epic state not initialized for ${epicId}. Run init first.`);
    }
    const wi = state.work_items[wiId];
    if (!wi) throw new Error(`Unknown Work Item "${wiId}" in epic ${epicId}`);

    if (state.branch_mode !== "epic") {
      throw new PreApprovalError(
        `PR-less local integration is disallowed in "${state.branch_mode}" branch mode`,
      );
    }
    assertPlanApproved(resolved.planPath, { allowInteractiveWi: interactiveWi });

    const otherHalted = Object.values(state.work_items).some(
      (w) => w.id !== wiId && w.status === "halted",
    );
    if (state.halted || state.push_status === "diverged" || otherHalted) {
      haltWiAndSave(resolved.root, epicId, state, wi, "epic_halted");
      throw new PreApprovalError(
        `Cannot integrate ${wiId}: epic ${epicId} is halted; ${wiId} transitioned to halted with worktree preserved`,
      );
    }

    if (!wi.gate_passed) {
      throw new PreApprovalError(`Cannot integrate ${wiId}: local gate has not passed`);
    }
    if (
      (wi.requires_manual_approval || interactiveWi || !isPlanApproved(resolved.planPath)) &&
      !wi.human_approved
    ) {
      throw new PreApprovalError(
        `Cannot integrate ${wiId}: requires explicit human approval in epic state`,
      );
    }

    if (!wi.worktree || !fs.existsSync(wi.worktree)) {
      haltWiAndSave(resolved.root, epicId, state, wi, "missing_worktree");
      throw new Error(`Worktree for ${wiId} is missing: ${wi.worktree}`);
    }

    const dirty = runGitOrThrow(wi.worktree, ["status", "--porcelain"], "check WI worktree status");
    if (dirty.length > 0) {
      haltWiAndSave(resolved.root, epicId, state, wi, "uncommitted_changes");
      throw new Error(`Worktree for ${wiId} has uncommitted changes; commit or clean first`);
    }

    if (wi.base_sha) {
      const diffOut = runGitOrThrow(
        wi.worktree,
        ["diff", "--name-only", `${wi.base_sha}...HEAD`],
        "check owned_paths diff",
      );
      const changedFiles = diffOut ? diffOut.split("\n").filter(Boolean) : [];
      const violations = changedFiles.filter((f) => !matchesOwnedPaths(f, wi.owned_paths));
      if (violations.length > 0) {
        haltWiAndSave(resolved.root, epicId, state, wi, "owned_path_violation");
        throw new Error(
          `Owned-path violation in ${wiId}: out-of-scope file(s) outside owned_paths: ${violations.join(", ")}`,
        );
      }
    }

    const checkedOutAt = findCheckedOutBranchWorktree(resolved.root, state.epic_branch);
    if (checkedOutAt) {
      haltWiAndSave(resolved.root, epicId, state, wi, "epic_branch_checked_out");
      throw new Error(
        `${state.epic_branch} is currently checked out at ${checkedOutAt}; switch away before integrating`,
      );
    }

    pruneOrphanedIntegrationWorktrees(resolved.root, paths.worktreesDir, epicId);
    ensureEpicBranch(resolved.root, state.epic_branch);
    const epicTipSha = runGitOrThrow(
      resolved.root,
      ["rev-parse", `refs/heads/${state.epic_branch}`],
      "resolve epic tip",
    );
    const epicMoved = Boolean(wi.base_sha && epicTipSha !== wi.base_sha);

    const integratePath = path.join(
      paths.worktreesDir,
      `${epicId}-integrate-${wi.id}-${crypto.randomBytes(3).toString("hex")}`,
    );

    const cleanupIntegrateWt = () => {
      runGit(resolved.root, ["worktree", "remove", "--force", integratePath]);
      if (fs.existsSync(integratePath)) {
        fs.rmSync(integratePath, { recursive: true, force: true });
      }
      runGit(resolved.root, ["worktree", "prune"]);
    };

    let newEpicSha;
    try {
      runGitOrThrow(
        resolved.root,
        ["worktree", "add", "--detach", integratePath, epicTipSha],
        "create detached integration worktree",
      );

      const mergeRes = runGit(integratePath, ["merge", "--squash", wi.branch]);
      if (mergeRes.status !== 0) {
        cleanupIntegrateWt();
        haltWiAndSave(resolved.root, epicId, state, wi, "merge_conflict");
        throw new Error(
          `Merge conflict integrating ${wiId} (${wi.branch}) onto ${state.epic_branch}: ${(mergeRes.stderr || mergeRes.stdout || "").trim()}`,
        );
      }

      const issueNum = parseIssueNum(wi.github_issue);
      const trailer = issueNum ? `(${wi.id}, #${issueNum})` : `(${wi.id})`;
      const commitMsg = `${commitType}(${wi.target}): ${wi.title} ${trailer}`;
      runGitOrThrow(integratePath, ["commit", "--allow-empty", "-m", commitMsg], "squash commit");
      newEpicSha = runGitOrThrow(integratePath, ["rev-parse", "HEAD"], "resolve squash SHA");

      if (epicMoved) {
        const verifyCmds = collectMovedTipVerifyCommands(
          resolved.root,
          state,
          wi,
          wi.base_sha,
          epicTipSha,
        );
        for (const cmd of verifyCmds) {
          const vRes = runVerifyCommand(cmd, integratePath);
          if (vRes.status !== 0) {
            cleanupIntegrateWt();
            haltWiAndSave(resolved.root, epicId, state, wi, "moved_tip_reverify_failed");
            throw new Error(
              `Moved-tip re-verification failed on "${cmd}" for ${wiId}: ${(vRes.stderr || vRes.stdout || "").trim()}`,
            );
          }
        }
      }

      runGitOrThrow(
        resolved.root,
        ["update-ref", `refs/heads/${state.epic_branch}`, newEpicSha, epicTipSha],
        "advance epic branch ref",
      );
    } finally {
      cleanupIntegrateWt();
    }

    wi.status = "built_local";
    wi.integrated_sha = newEpicSha;
    wi.halt_reason = null;
    wi.updated_at = new Date().toISOString();
    delete state.leases[wiId];
    if (!skipPush) {
      state.push_status = "push_pending";
    }
    writeEpicStateAtomic(resolved.root, epicId, state);

    if (!skipPush) {
      const pushRes = pushRunner(resolved.root, state.epic_branch);
      if (pushRes.status === 0) {
        state.push_status = "pushed";
        state.push_error = null;
        state.last_pushed_sha = newEpicSha;
      } else {
        const stderrText = (pushRes.stderr || pushRes.stdout || "").trim();
        const classification = classifyPushFailure(stderrText);
        state.push_status = classification;
        state.push_error = stderrText;
        if (classification === "diverged") {
          state.halted = true;
          state.halt_reason = "remote_diverged";
          writeEpicStateAtomic(resolved.root, epicId, state);
          throw new Error(
            `Remote branch ${state.epic_branch} diverged (non-fast-forward). Reconcile local and remote before continuing.`,
          );
        }
        console.warn(
          `Warning: incremental push to ${state.epic_branch} failed offline/unauth (${stderrText}); marked push_pending.`,
        );
      }
    }

    writeEpicStateAtomic(resolved.root, epicId, state);
    return {
      epic_id: epicId,
      wi: wiId,
      status: wi.status,
      integrated_sha: newEpicSha,
      moved_tip_reverified: epicMoved,
      push_status: state.push_status,
    };
  });
}

/**
 * Reconcile a PR lifecycle event (`MERGED` or `CLOSED`) against epic state under per-epic lock.
 * Designed for `ticket-telemetry.mjs` and `pr-listen.mjs` under `.flush.lock -> per-epic lock`.
 */
export function reconcileEpicPrEvent({
  root = REPO_ROOT,
  epic,
  workItemId = null,
  prScope,
  outcome,
  prNumber = null,
}) {
  const resolved = resolveEpicManifest(root, epic);
  const epicId = String(resolved.manifest.epic_id);

  return withEpicLock(resolved.root, epicId, () => {
    const state = readEpicState(resolved.root, epicId);
    if (!state) return { updated: false, reason: "missing_epic_state" };

    if (outcome === "MERGED") {
      if (prScope === "wi-to-epic" && workItemId && state.work_items[workItemId]) {
        state.work_items[workItemId].status = "built_local";
        state.work_items[workItemId].pr_number = prNumber ?? state.work_items[workItemId].pr_number;
        delete state.leases[workItemId];
      } else if (prScope === "wi-to-main" && workItemId && state.work_items[workItemId]) {
        state.work_items[workItemId].status = "merged";
        state.work_items[workItemId].pr_number = prNumber ?? state.work_items[workItemId].pr_number;
        delete state.leases[workItemId];
      } else if (prScope === "epic-to-main") {
        for (const wi of Object.values(state.work_items)) {
          wi.status = "merged";
          delete state.leases[wi.id];
        }
      }
    } else if (outcome === "CLOSED") {
      if (workItemId && state.work_items[workItemId]) {
        state.work_items[workItemId].status = "in_progress";
        state.leases[workItemId] = [...state.work_items[workItemId].owned_paths];
      }
    }

    const allMerged = Object.values(state.work_items).every((w) => w.status === "merged");
    writeEpicStateAtomic(resolved.root, epicId, state);
    return { updated: true, epic_id: epicId, all_merged: allMerged };
  });
}

/**
 * Aggregate consolidated Epic Loop Receipt or PR evidence JSON.
 *
 * @param {{ root?: string; epic: string; format?: "markdown" | "evidence-json" }} opts
 */
export function buildEpicReceipt({ root = REPO_ROOT, epic, format = "evidence-json" }) {
  const resolved = resolveEpicManifest(root, epic);
  const epicId = String(resolved.manifest.epic_id);
  const state = readEpicState(resolved.root, epicId);
  if (!state) {
    throw new Error(`Epic state not initialized for ${epicId}. Run init first.`);
  }

  const items = Object.values(state.work_items);
  const counts = {};
  const reverifyNeeded = [];
  const guardWarnings = [];
  const deferred = [];

  for (const wi of items) {
    counts[wi.status] = (counts[wi.status] || 0) + 1;
    if (wi.status === "reverify_needed") reverifyNeeded.push(wi.id);
    const warnings = wi.gate_summary?.guard_warnings;
    if (Array.isArray(warnings)) {
      for (const w of warnings) guardWarnings.push(`${wi.id}: ${w}`);
    }
    const defItems = wi.gate_summary?.deferred;
    if (Array.isArray(defItems)) {
      for (const d of defItems) deferred.push(`${wi.id}: ${d}`);
    }
  }

  const payload = {
    epic_id: state.epic_id,
    slug: state.slug,
    github_epic: state.github_epic,
    branch_mode: state.branch_mode,
    epic_branch: state.epic_branch,
    push_status: state.push_status,
    halted: state.halted,
    halt_reason: state.halt_reason,
    counts,
    reverify_needed: reverifyNeeded,
    guard_warnings: guardWarnings,
    deferred,
    work_items: items.map((wi) => ({
      id: wi.id,
      title: wi.title,
      target: wi.target,
      github_issue: wi.github_issue,
      status: wi.status,
      branch: wi.branch,
      integrated_sha: wi.integrated_sha,
      pr_number: wi.pr_number,
      gate_passed: wi.gate_passed,
      gate_summary: wi.gate_summary,
      halt_reason: wi.halt_reason,
    })),
  };

  if (format === "markdown") {
    const rows = payload.work_items.map(
      (wi) =>
        `| ${wi.id} | ${wi.github_issue} | ${wi.target} | ${wi.status} | ${wi.integrated_sha ? wi.integrated_sha.slice(0, 8) : "-"} | ${wi.gate_passed ? "pass" : "pending"} |`,
    );
    const md = [
      `## Epic Loop Receipt — ${payload.epic_id} (${payload.slug})`,
      "",
      `- **Branch Mode:** \`${payload.branch_mode}\` (\`${payload.epic_branch}\`)`,
      `- **Push Status:** \`${payload.push_status}\``,
      `- **Halted:** \`${payload.halted}\`${payload.halt_reason ? ` (${payload.halt_reason})` : ""}`,
      "",
      "| WI | Issue | Target | Status | Integrated SHA | Local Gate |",
      "| :--- | :--- | :--- | :--- | :--- | :--- |",
      ...rows,
      "",
      ...(reverifyNeeded.length > 0
        ? [`- **Re-verify Needed:** ${reverifyNeeded.join(", ")}`]
        : []),
      ...(guardWarnings.length > 0 ? [`- **Guard Warnings:** ${guardWarnings.join("; ")}`] : []),
      ...(deferred.length > 0 ? [`- **Deferred:** ${deferred.join("; ")}`] : []),
    ].join("\n");
    return { ...payload, markdown: md };
  }

  return payload;
}

function parseCliArgs(argv) {
  const [subcommand, ...rest] = argv;
  const flags = {};
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i];
    if (!arg.startsWith("--")) continue;
    const key = arg.slice(2);
    const next = rest[i + 1];
    if (!next || next.startsWith("--")) {
      flags[key] = true;
    } else {
      flags[key] = next;
      i += 1;
    }
  }
  return { subcommand, flags };
}

function main() {
  const { subcommand, flags } = parseCliArgs(process.argv.slice(2));
  const root = flags.root ? path.resolve(String(flags.root)) : REPO_ROOT;

  let result;
  if (subcommand === "init") {
    result = initEpic({
      root,
      epic: String(flags.epic || ""),
      ghStates: flags["gh-states"] ? JSON.parse(String(flags["gh-states"])) : null,
    });
  } else if (subcommand === "next") {
    result = nextWorkItems({
      root,
      epic: String(flags.epic || ""),
      prPerWi: Boolean(flags["pr-per-wi"]),
      maxParallel: flags["max-parallel"] ? Number(flags["max-parallel"]) : null,
    });
  } else if (subcommand === "claim") {
    result = claimWorkItem({
      root,
      epic: String(flags.epic || ""),
      wi: String(flags.wi || ""),
      manualApproval: Boolean(flags["manual-approval"]),
      interactiveWi: Boolean(flags["interactive-wi"]),
      reset: Boolean(flags.reset),
      confirmReset: Boolean(flags["confirm-reset"]),
    });
  } else if (subcommand === "transition") {
    result = transitionWorkItem({
      root,
      epic: String(flags.epic || ""),
      wi: String(flags.wi || ""),
      status: String(flags.status || ""),
      gatePassed:
        flags["gate-passed"] !== undefined
          ? flags["gate-passed"] === "true" || flags["gate-passed"] === true
          : undefined,
      gateSummary: flags["gate-summary"] ? JSON.parse(String(flags["gate-summary"])) : null,
      humanApproved:
        flags["human-approved"] !== undefined
          ? flags["human-approved"] === "true" || flags["human-approved"] === true
          : undefined,
      haltReason: flags["halt-reason"] ? String(flags["halt-reason"]) : null,
      prNumber: flags["pr-number"] ? Number(flags["pr-number"]) : undefined,
    });
  } else if (subcommand === "integrate") {
    result = integrateWorkItem({
      root,
      epic: String(flags.epic || ""),
      wi: String(flags.wi || ""),
      skipPush: Boolean(flags["skip-push"]),
      interactiveWi: Boolean(flags["interactive-wi"]),
      commitType: flags["commit-type"] ? String(flags["commit-type"]) : "feat",
    });
  } else if (subcommand === "receipt") {
    const fmt = flags.format === "markdown" ? "markdown" : "evidence-json";
    result = buildEpicReceipt({
      root,
      epic: String(flags.epic || ""),
      format: fmt,
    });
    if (fmt === "markdown") {
      console.log(result.markdown);
      return;
    }
  } else {
    throw new Error(
      `Unknown or missing subcommand "${subcommand || ""}". Expected: init | next | claim | transition | integrate | receipt`,
    );
  }

  console.log(JSON.stringify(result, null, 2));
}

const isMain = process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url;
if (isMain) {
  try {
    main();
  } catch (err) {
    console.error(err?.message || String(err));
    process.exit(err instanceof PreApprovalError ? err.exitCode : 1);
  }
}
