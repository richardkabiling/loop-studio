import { spawnSync } from "node:child_process";
import { REPO_ROOT } from "./lib.mjs";

const STEPS = [
  { name: "lint:rubrics", cmd: ["node", "harness/scripts/lint-rubrics.mjs"] },
  { name: "lint:skills", cmd: ["node", "harness/scripts/lint-skills.mjs"] },
  { name: "lint:artifacts", cmd: ["node", "harness/scripts/lint-artifacts.mjs"] },
  { name: "lint:kb", cmd: ["node", "harness/scripts/lint-kb.mjs"] },
  { name: "lint:docs-truth", cmd: ["node", "harness/scripts/lint-docs-truth.mjs"] },
  { name: "lint:secrets", cmd: ["node", "harness/scripts/lint-secrets.mjs"] },
  { name: "harness:check", cmd: ["node", "harness/sync/sync.mjs", "--check"] },
  { name: "lint:biome", cmd: ["npx", "--no-install", "biome", "check", "."] },
  { name: "typecheck", cmd: ["npx", "--no-install", "tsc", "--noEmit"] },
];

const started = Date.now();
let failed = 0;

for (const step of STEPS) {
  const t0 = Date.now();
  const res = spawnSync(step.cmd[0], step.cmd.slice(1), {
    cwd: REPO_ROOT,
    encoding: "utf8",
  });
  const ms = Date.now() - t0;
  if (res.status === 0) {
    console.log(`PASS  ${step.name} (${ms}ms)`);
  } else {
    failed += 1;
    console.error(`FAIL  ${step.name} (${ms}ms)`);
    if (res.stdout?.trim()) console.error(res.stdout.trim());
    if (res.stderr?.trim()) console.error(res.stderr.trim());
  }
}

const totalMs = Date.now() - started;
if (failed > 0) {
  console.error(`\nTier 0 failed: ${failed}/${STEPS.length} check(s) failed in ${totalMs}ms.`);
  process.exit(1);
}
console.log(`\nTier 0 passed: all ${STEPS.length} checks green in ${totalMs}ms.`);
