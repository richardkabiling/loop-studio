import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { syncHarness } from "../sync/sync.mjs";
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
