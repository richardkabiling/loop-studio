import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { syncHarness } from "../sync/sync.mjs";
import { resolveEpicStatePaths } from "./epic-build.mjs";
import { loadLocalEnvIfPresent } from "./jev-triage.mjs";
import { REPO_ROOT } from "./lib.mjs";
import { lintRubrics } from "./lint-rubrics.mjs";
import { listActivePrListeners } from "./pr-listen.mjs";
import { getTelemetryQueueStatus } from "./ticket-telemetry.mjs";

export function formatPrListenerDoctorCheck(root = REPO_ROOT) {
  const activeFiles = listActivePrListeners(root);
  const count = activeFiles.length;
  return {
    name: "Active PR listeners",
    ok: true,
    detail: `${count} active listener(s)`,
    fix: "Resume via `node harness/scripts/pr-listen.mjs listen --pr <num>` if needed.",
  };
}

export function formatTelemetryDoctorCheck(root = REPO_ROOT) {
  const status = getTelemetryQueueStatus(root);
  const parts = [
    `pending queue: ${status.pendingCount}`,
    `failed: ${status.failedCount}`,
    `pending PRs: ${status.pendingPrCount}`,
  ];
  if (status.patchPendingCount > 0) {
    parts.push(`patch_pending: ${status.patchPendingCount}`);
  }
  const suffix =
    status.pendingCount > 0 || status.pendingPrCount > 0
      ? " (run `node harness/scripts/ticket-telemetry.mjs flush` when online)"
      : "";
  return {
    name: "Telemetry publish queue & pending PRs",
    ok: true,
    detail: `${parts.join(", ")}${suffix}`,
    fix: "Run `node harness/scripts/ticket-telemetry.mjs flush` when GitHub access is available.",
  };
}

function defaultGitRunner(args, root) {
  return spawnSync("git", args, { cwd: root, encoding: "utf8" });
}

/**
 * @param {string} [root]
 * @param {{ gitRunner?: (args: string[], root: string) => { status: number | null; stdout?: string; stderr?: string } }} [deps]
 */
export function formatWorktreeDoctorCheck(root = REPO_ROOT, { gitRunner = defaultGitRunner } = {}) {
  const resolvedRoot = fs.existsSync(root) ? fs.realpathSync(root) : path.resolve(root);
  let stateBase = resolvedRoot;

  const commonProbe = gitRunner(["rev-parse", "--git-common-dir"], resolvedRoot);
  if (commonProbe?.status === 0 && String(commonProbe.stdout || "").trim()) {
    const rawCommon = String(commonProbe.stdout).trim();
    const absCommon = path.isAbsolute(rawCommon)
      ? rawCommon
      : path.resolve(resolvedRoot, rawCommon);
    const realCommon = fs.existsSync(absCommon) ? fs.realpathSync(absCommon) : absCommon;
    stateBase = path.basename(realCommon) === ".git" ? path.dirname(realCommon) : realCommon;
  }

  const worktreesDir = path.join(stateBase, ".loop-studio", "worktrees");
  if (!fs.existsSync(worktreesDir)) {
    return {
      name: "Worktree hygiene (.loop-studio/worktrees)",
      ok: true,
      detail: "0 stale worktree dir(s)",
      fix: "Unlink any symlinked node_modules (`unlink <dir>/node_modules`), remove stale dirs (`rmdir`), and run `git worktree prune`.",
    };
  }

  const registered = new Set();
  const listRes = gitRunner(["worktree", "list", "--porcelain"], resolvedRoot);
  if (listRes?.status === 0) {
    for (const line of String(listRes.stdout || "").split(/\r?\n/)) {
      if (!line.startsWith("worktree ")) continue;
      const wtPath = line.slice("worktree ".length).trim();
      if (!wtPath) continue;
      const absWt = path.isAbsolute(wtPath) ? wtPath : path.resolve(resolvedRoot, wtPath);
      registered.add(fs.existsSync(absWt) ? fs.realpathSync(absWt) : path.normalize(absWt));
    }
  }

  const stale = [];
  for (const entry of fs.readdirSync(worktreesDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const full = path.join(worktreesDir, entry.name);
    const real = fs.existsSync(full) ? fs.realpathSync(full) : path.normalize(full);
    if (!registered.has(real)) {
      stale.push(entry.name);
    }
  }

  return {
    name: "Worktree hygiene (.loop-studio/worktrees)",
    ok: stale.length === 0,
    detail:
      stale.length === 0
        ? "0 stale worktree dir(s)"
        : `${stale.length} stale dir(s): ${stale.join(", ")}`,
    fix: "Unlink any symlinked node_modules (`unlink <dir>/node_modules`), remove stale dirs (`rmdir`), and run `git worktree prune`.",
  };
}

/**
 * Summarize `.loop-studio/epic-state/*.json` (active, halted, reverify_needed,
 * push_pending, diverged) for `harness:doctor`.
 *
 * @param {string} [root]
 */
export function formatEpicStateDoctorCheck(root = REPO_ROOT) {
  const { epicStateDir } = resolveEpicStatePaths(root);
  if (!fs.existsSync(epicStateDir)) {
    return {
      name: "Epic build state (.loop-studio/epic-state)",
      ok: true,
      detail: "0 epic state file(s)",
      fix: "",
    };
  }

  const files = fs
    .readdirSync(epicStateDir)
    .filter((name) => name.endsWith(".json") && !name.startsWith("."))
    .sort();

  if (files.length === 0) {
    return {
      name: "Epic build state (.loop-studio/epic-state)",
      ok: true,
      detail: "0 epic state file(s)",
      fix: "",
    };
  }

  let active = 0;
  let halted = 0;
  let reverifyNeeded = 0;
  let pushPending = 0;
  let diverged = 0;
  let corrupt = 0;

  for (const file of files) {
    try {
      const state = JSON.parse(fs.readFileSync(path.join(epicStateDir, file), "utf8"));
      const wis = Object.values(state?.work_items || {});
      const isHalted = Boolean(state?.halted) || wis.some((w) => w?.status === "halted");
      const hasActiveWi = wis.some((w) => w?.status === "in_progress" || w?.status === "pr_open");
      const hasIncomplete = wis.some((w) => w?.status !== "merged");

      if (hasActiveWi || (!isHalted && hasIncomplete)) active += 1;
      if (isHalted) halted += 1;
      for (const w of wis) {
        if (w?.status === "reverify_needed") reverifyNeeded += 1;
      }
      if (state?.push_status === "push_pending") pushPending += 1;
      if (state?.push_status === "diverged") diverged += 1;
    } catch {
      corrupt += 1;
    }
  }

  const ok =
    halted === 0 && reverifyNeeded === 0 && pushPending === 0 && diverged === 0 && corrupt === 0;
  const parts = [
    `${files.length} epic(s)`,
    `active: ${active}`,
    `halted: ${halted}`,
    `reverify_needed: ${reverifyNeeded}`,
    `push_pending: ${pushPending}`,
    `diverged: ${diverged}`,
  ];
  if (corrupt > 0) parts.push(`corrupt: ${corrupt}`);

  return {
    name: "Epic build state (.loop-studio/epic-state)",
    ok,
    detail: parts.join(", "),
    fix: "Inspect halted/diverged/reverify_needed epics with `node harness/scripts/epic-build.mjs next --epic <slug>` or `git push origin epic/<num>-<slug>`.",
  };
}

/**
 * @param {string} [root]
 * @param {{ gitRunner?: (args: string[], root: string) => { status: number | null; stdout?: string; stderr?: string } }} [deps]
 */
export function formatMainSyncDoctorCheck(root = REPO_ROOT, { gitRunner = defaultGitRunner } = {}) {
  const hasMain = gitRunner(["rev-parse", "--verify", "refs/heads/main"], root);
  const hasOriginMain = gitRunner(["rev-parse", "--verify", "refs/remotes/origin/main"], root);
  if (hasMain?.status !== 0 || hasOriginMain?.status !== 0) {
    return {
      name: "Local main vs origin/main",
      ok: true,
      detail: "origin/main not tracked",
      fix: "",
    };
  }

  const countRes = gitRunner(["rev-list", "--count", "origin/main..main"], root);
  if (countRes?.status !== 0) {
    return {
      name: "Local main vs origin/main",
      ok: true,
      detail: "origin/main not tracked",
      fix: "",
    };
  }

  const ahead = Number.parseInt(String(countRes.stdout || "0").trim(), 10) || 0;
  return {
    name: "Local main vs origin/main",
    ok: ahead === 0,
    detail:
      ahead === 0
        ? "in sync (0 unpushed commit(s))"
        : `${ahead} unpushed local commit(s) ahead of origin/main`,
    fix: "Push main (or sync) before branching new worktrees so unrelated local spec commits do not ride along into feature/epic PRs.",
  };
}

function run(cmd, args) {
  return spawnSync(cmd, args, { cwd: REPO_ROOT, encoding: "utf8" });
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  const checks = [];

  // 1. Node version >= 24
  const major = Number(process.versions.node.split(".")[0]);
  checks.push({
    name: "Node.js >= 24",
    ok: major >= 24,
    detail: `v${process.versions.node}`,
    fix: "Install Node 24+ via nvm (nvm install 24).",
  });

  // 2. Git repo initialized
  const gitCheck = run("git", ["rev-parse", "--is-inside-work-tree"]);
  const isGit = gitCheck.status === 0 && gitCheck.stdout.trim() === "true";
  checks.push({
    name: "Git repository initialized",
    ok: isGit,
    detail: isGit ? "git work tree active" : "not a git repository yet",
    fix: "Run ./scripts/setup-github.sh (or `git init -b main`).",
  });

  // 3. Git hooks configured
  const hooksPath = isGit ? run("git", ["config", "--get", "core.hooksPath"]).stdout.trim() : "";
  checks.push({
    name: "Git hooks (.githooks)",
    ok: hooksPath === ".githooks",
    detail: hooksPath || "not configured",
    fix: "Run `git config core.hooksPath .githooks` (or ./scripts/setup-github.sh).",
  });

  // 4. gh CLI installed & authenticated
  const ghVer = run("gh", ["--version"]);
  const hasGh = ghVer.status === 0;
  checks.push({
    name: "GitHub CLI (gh)",
    ok: hasGh,
    detail: hasGh ? ghVer.stdout.split("\n")[0] : "not installed",
    fix: "Run ./scripts/setup-github.sh to install and authenticate `gh`.",
  });

  if (hasGh) {
    const ghAuth = run("gh", ["auth", "status"]);
    checks.push({
      name: "GitHub CLI auth",
      ok: ghAuth.status === 0,
      detail: ghAuth.status === 0 ? "authenticated" : "not logged in",
      fix: "Run `gh auth login`.",
    });
  }

  // 5. AGENTS.md size < 24 KB
  const agentsBytes = fs.existsSync(path.join(REPO_ROOT, "AGENTS.md"))
    ? fs.statSync(path.join(REPO_ROOT, "AGENTS.md")).size
    : 0;
  checks.push({
    name: "AGENTS.md < 24 KB budget",
    ok: agentsBytes > 0 && agentsBytes < 24000,
    detail: `${agentsBytes} / 24000 bytes`,
    fix: "Trim AGENTS.md below 24,000 bytes (Antigravity cap).",
  });

  // 6. Rubrics valid
  const rubrics = lintRubrics(REPO_ROOT);
  checks.push({
    name: "Rubrics schema & referential integrity",
    ok: rubrics.errors.length === 0,
    detail: rubrics.errors.length === 0 ? "0 errors" : `${rubrics.errors.length} error(s)`,
    fix: "Run `npm run lint:rubrics` to inspect errors.",
  });

  // 7. Four-tool sync drift
  const syncRes = syncHarness({ check: true, root: REPO_ROOT });
  checks.push({
    name: "Four-tool adapter sync",
    ok: syncRes.drift.length === 0,
    detail: syncRes.drift.length === 0 ? "in sync" : `${syncRes.drift.length} drifted file(s)`,
    fix: "Run `npm run harness:sync`.",
  });

  // 8. TypeSafe AI / Jev primary triage availability (never prints key value)
  const hasTypesafeKey = loadLocalEnvIfPresent(REPO_ROOT);
  checks.push({
    name: "TypeSafe AI / Jev triage key",
    ok: true,
    detail: hasTypesafeKey
      ? "TYPESAFE_API_KEY configured (Jev primary triage active; System-2 judge is hard fallback only)"
      : "not set (will gracefully fall back to System-2 triage-judge)",
    fix: "Optional: copy .env.example to .env and set TYPESAFE_API_KEY.",
  });

  // 9. Telemetry publish queue & tracked pending PRs (informational, non-blocking)
  checks.push(formatTelemetryDoctorCheck(REPO_ROOT));
  checks.push(formatPrListenerDoctorCheck(REPO_ROOT));
  checks.push(formatWorktreeDoctorCheck(REPO_ROOT));
  checks.push(formatMainSyncDoctorCheck(REPO_ROOT));
  checks.push(formatEpicStateDoctorCheck(REPO_ROOT));

  let failed = 0;
  for (const c of checks) {
    const icon = c.ok ? "OK  " : "WARN";
    console.log(`${icon}  ${c.name}: ${c.detail}`);
    if (!c.ok) {
      failed += 1;
      console.log(`      -> ${c.fix}`);
    }
  }

  if (failed > 0) {
    console.log(`\nharness:doctor found ${failed} item(s) needing setup or sync.`);
  } else {
    console.log("\nharness:doctor passed: environment ready.");
  }
}
