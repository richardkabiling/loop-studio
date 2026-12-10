import { spawn } from "node:child_process";
import { pathToFileURL } from "node:url";
import { REPO_ROOT } from "./lib.mjs";

export const STEPS = [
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

/**
 * Spawn a single Tier 0 step asynchronously and buffer stdout, stderr, status, and duration.
 *
 * @param {{ name: string; cmd: string[] }} step
 * @param {string} [cwd]
 * @returns {Promise<{ name: string; status: number; stdout: string; stderr: string; ms: number }>}
 */
export function runStep(step, cwd = REPO_ROOT) {
  return new Promise((resolve) => {
    const t0 = Date.now();
    const child = spawn(step.cmd[0], step.cmd.slice(1), {
      cwd,
      stdio: ["ignore", "pipe", "pipe"],
    });

    /** @type {Buffer[]} */
    const stdoutChunks = [];
    /** @type {Buffer[]} */
    const stderrChunks = [];
    let settled = false;

    child.stdout?.on("data", (chunk) => stdoutChunks.push(Buffer.from(chunk)));
    child.stderr?.on("data", (chunk) => stderrChunks.push(Buffer.from(chunk)));

    child.on("error", (err) => {
      if (settled) return;
      settled = true;
      const stderr = Buffer.concat(stderrChunks).toString("utf8");
      const errMsg = err instanceof Error ? err.message : String(err);
      resolve({
        name: step.name,
        status: 1,
        stdout: Buffer.concat(stdoutChunks).toString("utf8"),
        stderr: stderr ? `${stderr}\n${errMsg}` : errMsg,
        ms: Date.now() - t0,
      });
    });

    child.on("close", (code) => {
      if (settled) return;
      settled = true;
      resolve({
        name: step.name,
        status: code ?? 1,
        stdout: Buffer.concat(stdoutChunks).toString("utf8"),
        stderr: Buffer.concat(stderrChunks).toString("utf8"),
        ms: Date.now() - t0,
      });
    });
  });
}

/**
 * Run all Tier 0 steps concurrently, buffer each step independently, and emit
 * PASS/FAIL lines plus complete failure diagnostics in exact canonical `steps` order.
 *
 * @param {{
 *   steps?: Array<{ name: string; cmd: string[] }>;
 *   cwd?: string;
 *   stdout?: (msg: string) => void;
 *   stderr?: (msg: string) => void;
 * }} [opts]
 */
export async function runTier0({
  steps = STEPS,
  cwd = REPO_ROOT,
  stdout = console.log,
  stderr = console.error,
} = {}) {
  const started = Date.now();
  const results = await Promise.all(steps.map((step) => runStep(step, cwd)));
  let failed = 0;

  for (const res of results) {
    if (res.status === 0) {
      stdout(`PASS  ${res.name} (${res.ms}ms)`);
    } else {
      failed += 1;
      stderr(`FAIL  ${res.name} (${res.ms}ms)`);
      if (res.stdout.trim()) stderr(res.stdout.trim());
      if (res.stderr.trim()) stderr(res.stderr.trim());
    }
  }

  const totalMs = Date.now() - started;
  if (failed > 0) {
    stderr(`\nTier 0 failed: ${failed}/${steps.length} check(s) failed in ${totalMs}ms.`);
  } else {
    stdout(`\nTier 0 passed: all ${steps.length} checks green in ${totalMs}ms.`);
  }

  return {
    passed: failed === 0,
    failed,
    totalMs,
    results,
  };
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  const summary = await runTier0();
  if (!summary.passed) {
    process.exit(1);
  }
}
