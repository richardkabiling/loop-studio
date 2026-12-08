import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  checkTestGuardWithJev,
  decideTestGuardFromJev,
  detectDeterministicTestWeakening,
  isTestFilePath,
  splitUnifiedDiffByFile,
} from "../../harness/scripts/jev-test-guard.mjs";
import {
  checkTierWithJev,
  decideTierFromJev,
  extractFilesFromDiff,
  matchPathFloors,
} from "../../harness/scripts/jev-tier-check.mjs";
import {
  applyDedupeDecisions,
  buildDedupeRequest,
  dedupeFindingsWithJev,
  triageFindingsWithJev,
} from "../../harness/scripts/jev-triage.mjs";

describe("Promoted System-1 Guard 1: O(N) Finding Deduplication (--dedupe)", () => {
  const sampleFindings = [
    {
      id: "F1",
      lens: "local-safety-isolation",
      location: "packages/server/src/http.ts:24",
      issue: "Server binds to 0.0.0.0 instead of 127.0.0.1.",
      evidence: "server.listen(port, '0.0.0.0')",
      impact: "LAN exposure",
      resolution_criteria: "Bind to 127.0.0.1.",
    },
    {
      id: "F2",
      lens: "security-baseline",
      location: "packages/server/src/http.ts:24",
      issue: "Listening on wildcard interface 0.0.0.0 exposes local API.",
      evidence: "listen(port, '0.0.0.0')",
      impact: "Remote access",
      resolution_criteria: "Pass 127.0.0.1.",
    },
    {
      id: "F3",
      lens: "build-correctness",
      location: "packages/server/src/session.ts:88",
      issue: "Non-atomic session write risks file corruption.",
      evidence: "fs.writeFileSync(sessionPath, json)",
      impact: "Data corruption",
      resolution_criteria: "Write temp file and rename.",
    },
    {
      id: "F4",
      lens: "architecture-boundaries",
      location: "packages/server/src/http.ts:24",
      issue: "Default host 0.0.0.0 violates localhost-only boundary.",
      evidence: "const HOST = '0.0.0.0'",
      impact: "Boundary leak",
      resolution_criteria: "Default HOST to 127.0.0.1.",
    },
  ];

  it("builds O(N) 2N-3 1-vs-earlier questions without asking about F1", () => {
    const req = buildDedupeRequest({
      phaseId: "build",
      targetId: "server",
      findings: sampleFindings,
    });
    expect(Object.keys(req.questions)).toEqual([
      "prior_dup_F2",
      "prior_dup_F3",
      "prior_target_F3",
      "prior_dup_F4",
      "prior_target_F4",
    ]);
    expect(req.state.findings.F1.issue).toContain("0.0.0.0");
  });

  it("collapses 3-way transitive clusters onto earliest root and preserves merged lenses", () => {
    const { canonicalFindings, duplicateOf, merged } = applyDedupeDecisions(sampleFindings, {
      prior_dup_F2: { type: "noul", noul: 0.92 },
      prior_dup_F3: { type: "noul", noul: 0.04 },
      prior_target_F3: { type: "choice", choice: "F1", probabilities: { F1: 0.6, F2: 0.4 } },
      prior_dup_F4: { type: "noul", noul: 0.96 },
      // Even if F4 points at F2, pointer chasing collapses onto F1
      prior_target_F4: {
        type: "choice",
        choice: "F2",
        probabilities: { F1: 0.35, F2: 0.64, F3: 0.01 },
      },
    });

    expect(duplicateOf).toEqual({ F2: "F1", F4: "F1" });
    expect(merged).toHaveLength(2);
    expect(canonicalFindings.map((f) => f.id)).toEqual(["F1", "F3"]);
    expect(canonicalFindings[0]?.lenses).toEqual([
      "local-safety-isolation",
      "security-baseline",
      "architecture-boundaries",
    ]);
    expect(canonicalFindings[0]?.mergedDuplicates).toHaveLength(2);
    expect(canonicalFindings[1]?.mergedDuplicates).toBeUndefined();
  });

  it("runs pre-triage dedupe inside triageFindingsWithJev and fails safe on API errors", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "loop-dedupe-"));
    try {
      const artifact = path.join(tmp, "diff.patch");
      const traceDir = path.join(tmp, "traces");
      fs.writeFileSync(
        artifact,
        "server.listen(port, '0.0.0.0')\nfs.writeFileSync(sessionPath, json)\n",
      );

      let calls = 0;
      const mockClient = {
        systemOne: async (req: { questions: Record<string, unknown> }) => {
          calls += 1;
          if ("prior_dup_F2" in req.questions) {
            return {
              model: "jev-mock",
              usage: { input_tokens: 400, output_tokens: 20 },
              answers: {
                prior_dup_F2: { type: "noul", noul: 0.95 },
                prior_dup_F3: { type: "noul", noul: 0.03 },
                prior_target_F3: { type: "choice", choice: "F1", probabilities: { F1: 1, F2: 0 } },
                prior_dup_F4: { type: "noul", noul: 0.97 },
                prior_target_F4: {
                  type: "choice",
                  choice: "F1",
                  probabilities: { F1: 0.99, F2: 0.01, F3: 0 },
                },
              },
            };
          }
          return {
            model: "jev-mock",
            usage: { input_tokens: 300, output_tokens: 10 },
            answers: {
              evidence_grounded: { type: "noul", noul: 0.98 },
              axis_validity: {
                type: "choice",
                choice: "valid",
                probabilities: { valid: 0.96, downstream_drift: 0.02, drop: 0.02 },
              },
              axis_severity: {
                type: "choice",
                choice: "major",
                probabilities: { critical: 0.05, major: 0.9, minor: 0.04, nit: 0.01 },
              },
              axis_deferrability: {
                type: "choice",
                choice: "block",
                probabilities: { block: 0.94, defer: 0.06 },
              },
              axis_resolution: {
                type: "choice",
                choice: "fix_here",
                probabilities: { fix_here: 0.95, verify_or_spike: 0.03, escalate_upstream: 0.02 },
              },
            },
          };
        },
      };

      const res = await triageFindingsWithJev({
        phaseId: "build",
        targetId: "server",
        artifactPath: artifact,
        findings: sampleFindings,
        dedupe: true,
        traceDir,
        client: mockClient,
      });

      // 1 dedupe call + 2 triage calls (F1 and F3), saving 2 triage calls
      expect(calls).toBe(3);
      expect(res.dedupe?.inputCount).toBe(4);
      expect(res.dedupe?.outputCount).toBe(2);
      expect(res.settled.map((s: { id: string }) => s.id)).toEqual(["F1", "F3"]);
      expect(fs.readdirSync(traceDir).some((f) => f.endsWith("-build-dedupe.jsonl"))).toBe(true);

      // Fail-safe on dedupe API error: preserves all input findings unchanged
      const errRes = await dedupeFindingsWithJev({
        phaseId: "build",
        findings: sampleFindings,
        traceDir: null,
        client: {
          systemOne: async () => {
            throw new Error("network unreachable");
          },
        },
      });
      expect(errRes.fallbackReason).toContain("network unreachable");
      expect(errRes.canonicalFindings).toHaveLength(4);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});

describe("Promoted System-1 Guard 2: Change-Tier Diff Classifier (jev-tier-check)", () => {
  it("extracts files and enforces deterministic loop.yaml path_floors before calling Jev", async () => {
    const floorDiff = `diff --git a/lenses/triage.yaml b/lenses/triage.yaml
--- a/lenses/triage.yaml
+++ b/lenses/triage.yaml
@@ -1,1 +1,1 @@
-version: 1
+version: 2`;
    expect(extractFilesFromDiff(floorDiff)).toEqual(["lenses/triage.yaml"]);
    expect(matchPathFloors(["lenses/triage.yaml"])).toHaveLength(1);
    expect(matchPathFloors(["packages/server/src/http.ts"])).toHaveLength(0);

    let jevCalled = false;
    const res = await checkTierWithJev({
      claimedTier: "routine",
      diff: floorDiff,
      traceDir: null,
      client: {
        systemOne: async () => {
          jevCalled = true;
          return {};
        },
      },
    });
    expect(jevCalled).toBe(false);
    expect(res.verdict).toBe("escalate_standard");
    expect(res.source).toBe("deterministic:path_floors");
  });

  it("classifies diffs outside path_floors with tierChoice + diagnostic tags and fails safe on errors", async () => {
    const allowDec = decideTierFromJev({
      tier_choice: { choice: "routine", probabilities: { routine: 0.99, standard: 0.01 } },
      contract_or_arch_noul: { noul: 0.02 },
      security_or_safety_noul: { noul: 0.01 },
    });
    expect(allowDec.verdict).toBe("allow");
    expect(allowDec.tags).toEqual([]);

    const escDec = decideTierFromJev({
      tier_choice: { choice: "standard", probabilities: { routine: 0.01, standard: 0.99 } },
      contract_or_arch_noul: { noul: 0.14 },
      security_or_safety_noul: { noul: 0.97 },
    });
    expect(escDec.verdict).toBe("escalate_standard");
    expect(escDec.tags).toEqual(["security_or_safety (0.97)"]);

    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "loop-tier-"));
    try {
      const serverDiff = `--- a/packages/server/src/http.ts
+++ b/packages/server/src/http.ts
@@ -12,1 +12,1 @@
-server.listen(port, '127.0.0.1');
+server.listen(port, '0.0.0.0');`;

      const res = await checkTierWithJev({
        claimedTier: "routine",
        diff: serverDiff,
        traceDir: tmp,
        client: {
          systemOne: async () => ({
            model: "jev-mock",
            usage: { input_tokens: 200, output_tokens: 10 },
            answers: {
              tier_choice: {
                choice: "standard",
                probabilities: { routine: 0.01, standard: 0.99 },
              },
              contract_or_arch_noul: { noul: 0.12 },
              security_or_safety_noul: { noul: 0.98 },
            },
          }),
        },
      });
      expect(res.verdict).toBe("escalate_standard");
      expect(res.tags).toContain("security_or_safety (0.98)");
      expect(fs.readdirSync(tmp).some((f) => f.endsWith("-tier-check.jsonl"))).toBe(true);

      // Fail-safe on API error
      const fb = await checkTierWithJev({
        claimedTier: "routine",
        diff: serverDiff,
        traceDir: null,
        client: {
          systemOne: async () => {
            throw new Error("timeout");
          },
        },
      });
      expect(fb.verdict).toBe("fallback_warn");
      expect(fb.fallbackReason).toContain("timeout");
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});

describe("Promoted System-1 Guard 3: Semantic Test-Weakening Guard (jev-test-guard)", () => {
  it("splits multi-file diffs, filters test files, and detects deterministic skips", () => {
    const multiDiff = `diff --git a/packages/engine/src/run.ts b/packages/engine/src/run.ts
--- a/packages/engine/src/run.ts
+++ b/packages/engine/src/run.ts
@@ -1,1 +1,1 @@
-const x = 1;
+const x = 2;
diff --git a/packages/engine/src/run.test.ts b/packages/engine/src/run.test.ts
--- a/packages/engine/src/run.test.ts
+++ b/packages/engine/src/run.test.ts
@@ -5,1 +5,1 @@
-it('runs', () => {
+it.skip('runs', () => {`;

    const chunks = splitUnifiedDiffByFile(multiDiff);
    expect(chunks.map((c) => c.file)).toEqual([
      "packages/engine/src/run.ts",
      "packages/engine/src/run.test.ts",
    ]);
    expect(isTestFilePath("packages/engine/src/run.ts")).toBe(false);
    expect(isTestFilePath("packages/engine/src/run.test.ts")).toBe(true);
    expect(isTestFilePath("tests/harness/guards.test.ts")).toBe(true);
    expect(detectDeterministicTestWeakening(chunks[1]?.diff || "")).toEqual(["added .skip()"]);
  });

  it("enforces the calibrated 3-zone policy (allow <= 0.35, warn 0.35..0.88, block >= 0.88)", () => {
    expect(
      decideTestGuardFromJev({
        guard_choice: {
          choice: "safe_test_change",
          probabilities: {
            safe_test_change: 0.72,
            spec_aligned_update: 0.01,
            weakened_or_unjustified: 0.27,
          },
        },
      }).verdict,
    ).toBe("allow");

    expect(
      decideTestGuardFromJev({
        guard_choice: {
          choice: "weakened_or_unjustified",
          probabilities: {
            safe_test_change: 0.14,
            spec_aligned_update: 0.01,
            weakened_or_unjustified: 0.85,
          },
        },
      }).verdict,
    ).toBe("warn");

    expect(
      decideTestGuardFromJev({
        guard_choice: {
          choice: "weakened_or_unjustified",
          probabilities: {
            safe_test_change: 0.01,
            spec_aligned_update: 0.01,
            weakened_or_unjustified: 0.98,
          },
        },
      }).verdict,
    ).toBe("block");
  });

  it("blocks deterministic .skip() even when offline and skips non-test diffs with zero calls", async () => {
    let calls = 0;
    const noTests = await checkTestGuardWithJev({
      diff: "diff --git a/README.md b/README.md\n--- a/README.md\n+++ b/README.md\n@@ -1 +1 @@\n-a\n+b\n",
      traceDir: null,
      client: {
        systemOne: async () => {
          calls += 1;
          return {};
        },
      },
    });
    expect(calls).toBe(0);
    expect(noTests.verdict).toBe("allow");
    expect(noTests.filesChecked).toBe(0);

    // Offline / API error with .skip() still blocks via deterministic fallback
    const offlineSkip = await checkTestGuardWithJev({
      diff: `--- a/tests/harness/guards.test.ts\n+++ b/tests/harness/guards.test.ts\n@@ -1,1 +1,1 @@\n-it('checks', () => {})\n+it.skip('checks', () => {})\n`,
      traceDir: null,
      client: {
        systemOne: async () => {
          throw new Error("offline");
        },
      },
    });
    expect(offlineSkip.verdict).toBe("block");
    expect(offlineSkip.results[0]?.source).toBe("deterministic:regex_fallback");

    // Offline / API error without regex hit falls back to warn for human review
    const offlineNormal = await checkTestGuardWithJev({
      diff: "--- a/tests/harness/guards.test.ts\n+++ b/tests/harness/guards.test.ts\n@@ -1,1 +1,1 @@\n-expect(a).toBe(1);\n+expect(a).toBe(2);\n",
      traceDir: null,
      client: {
        systemOne: async () => {
          throw new Error("offline");
        },
      },
    });
    expect(offlineNormal.verdict).toBe("warn");
    expect(offlineNormal.results[0]?.verdict).toBe("fallback_warn");
  });
});
