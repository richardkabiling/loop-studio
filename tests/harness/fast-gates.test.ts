import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { mapWithConcurrency } from "../../harness/scripts/lib.mjs";
import { lintSecrets } from "../../harness/scripts/lint-secrets.mjs";
import { STEPS, runTier0 } from "../../harness/scripts/run-tier0.mjs";

describe("Fast Local Gates (AC-010)", () => {
  describe("mapWithConcurrency", () => {
    it("preserves exact input index order despite out-of-order completion and bounds concurrency", async () => {
      const items = [
        { id: "a", delayMs: 60 },
        { id: "b", delayMs: 10 },
        { id: "c", delayMs: 40 },
        { id: "d", delayMs: 5 },
        { id: "e", delayMs: 30 },
      ];
      let inFlight = 0;
      let maxInFlight = 0;

      const results = await mapWithConcurrency(items, 2, async (item, idx) => {
        inFlight += 1;
        if (inFlight > maxInFlight) maxInFlight = inFlight;
        await new Promise((resolve) => setTimeout(resolve, item.delayMs));
        inFlight -= 1;
        return `${idx}:${item.id}`;
      });

      expect(maxInFlight).toBeLessThanOrEqual(2);
      expect(maxInFlight).toBe(2);
      expect(results).toEqual(["0:a", "1:b", "2:c", "3:d", "4:e"]);
    });

    it("clamps limit >= 1 and handles empty input", async () => {
      expect(await mapWithConcurrency([], 4, async () => "x")).toEqual([]);

      let maxInFlight = 0;
      let inFlight = 0;
      const out = await mapWithConcurrency([10, 20, 30], 0, async (val: number) => {
        inFlight += 1;
        if (inFlight > maxInFlight) maxInFlight = inFlight;
        await new Promise((resolve) => setTimeout(resolve, 5));
        inFlight -= 1;
        return val * 2;
      });
      expect(maxInFlight).toBe(1);
      expect(out).toEqual([20, 40, 60]);

      const outNeg = await mapWithConcurrency([1, 2], -5, async (val: number) => val + 1);
      expect(outNeg).toEqual([2, 3]);
    });
  });

  describe("run-tier0.mjs concurrent ordered runner", () => {
    it("exports all 9 canonical Tier 0 steps in order", () => {
      expect(STEPS.map((s: { name: string }) => s.name)).toEqual([
        "lint:rubrics",
        "lint:skills",
        "lint:artifacts",
        "lint:kb",
        "lint:docs-truth",
        "lint:secrets",
        "harness:check",
        "lint:biome",
        "typecheck",
      ]);
    });

    it("runs steps concurrently while emitting PASS/FAIL and failure diagnostics in exact canonical order", async () => {
      const logs: string[] = [];
      const errors: string[] = [];

      const steps = [
        {
          name: "step-slow-fail",
          cmd: [
            "node",
            "-e",
            'setTimeout(() => { console.log("out-slow"); console.error("err-slow"); process.exit(1); }, 80);',
          ],
        },
        {
          name: "step-fast-pass",
          cmd: ["node", "-e", 'console.log("fast-ok"); process.exit(0);'],
        },
        {
          name: "step-mid-fail",
          cmd: [
            "node",
            "-e",
            'setTimeout(() => { console.error("err-mid"); process.exit(2); }, 30);',
          ],
        },
      ];

      const summary = await runTier0({
        steps,
        stdout: (msg: string) => logs.push(msg),
        stderr: (msg: string) => errors.push(msg),
      });

      expect(summary.passed).toBe(false);
      expect(summary.failed).toBe(2);
      expect(
        summary.results.map((r: { name: string; status: number }) => `${r.name}:${r.status}`),
      ).toEqual(["step-slow-fail:1", "step-fast-pass:0", "step-mid-fail:2"]);

      // Verify exact canonical output ordering:
      // step-slow-fail FAIL + stdout/stderr in errors, step-fast-pass PASS in logs, step-mid-fail FAIL in errors
      expect(logs[0]).toMatch(/^PASS {2}step-fast-pass \(\d+ms\)$/);
      expect(logs[1]).toBeUndefined();

      expect(errors[0]).toMatch(/^FAIL {2}step-slow-fail \(\d+ms\)$/);
      expect(errors[1]).toBe("out-slow");
      expect(errors[2]).toBe("err-slow");
      expect(errors[3]).toMatch(/^FAIL {2}step-mid-fail \(\d+ms\)$/);
      expect(errors[4]).toBe("err-mid");
      expect(errors[5]).toMatch(/Tier 0 failed: 2\/3 check\(s\) failed/);
    });

    it("returns passed=true when all steps succeed", async () => {
      const logs: string[] = [];
      const errors: string[] = [];
      const steps = [
        { name: "a", cmd: ["node", "-e", "process.exit(0)"] },
        { name: "b", cmd: ["node", "-e", "process.exit(0)"] },
      ];
      const summary = await runTier0({
        steps,
        stdout: (msg: string) => logs.push(msg),
        stderr: (msg: string) => errors.push(msg),
      });
      expect(summary.passed).toBe(true);
      expect(summary.failed).toBe(0);
      expect(errors).toEqual([]);
      expect(logs).toHaveLength(3);
      expect(logs[0]).toMatch(/^PASS {2}a /);
      expect(logs[1]).toMatch(/^PASS {2}b /);
      expect(logs[2]).toMatch(/Tier 0 passed: all 2 checks green/);
    });
  });

  describe("lint-secrets.mjs non-git fallback ignores", () => {
    it("skips .loop-studio and .worktrees in non-git directories while still scanning other files", () => {
      const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "loop-secrets-ignore-"));
      try {
        fs.mkdirSync(path.join(tmp, ".loop-studio", "cache"), { recursive: true });
        fs.mkdirSync(path.join(tmp, ".worktrees", "wi-1"), { recursive: true });
        fs.mkdirSync(path.join(tmp, "src"), { recursive: true });

        // Put private key / secret-like content inside ignored dirs
        fs.writeFileSync(
          path.join(tmp, ".loop-studio", "cache", "test.pem"),
          "ignored pem in .loop-studio",
        );
        fs.writeFileSync(
          path.join(tmp, ".worktrees", "wi-1", "test.pem"),
          "ignored pem in .worktrees",
        );
        fs.writeFileSync(path.join(tmp, "src", "clean.ts"), "export const ok = true;\n");

        const cleanRes = lintSecrets(tmp);
        expect(cleanRes.errors).toEqual([]);

        // Verify non-ignored files are still checked
        fs.writeFileSync(path.join(tmp, "src", "leaked.pem"), "not ignored");
        const dirtyRes = lintSecrets(tmp);
        expect(dirtyRes.errors).toEqual([
          "src/leaked.pem: forbidden private key/certificate file found in repository",
        ]);
      } finally {
        fs.rmSync(tmp, { recursive: true, force: true });
      }
    });
  });
});
