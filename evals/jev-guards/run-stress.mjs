#!/usr/bin/env node
/**
 * Targeted stress & ablation probes for evals/jev-guards/:
 *  1. Dedupe ablation: "all-without-F_k" vs "prior-only (F_1..F_{k-1})" on D-01 & D-02
 *     (empirically tests why ordering against earlier findings avoids symmetrical self-deletion)
 *  2. Dedupe scaling stress (N = 10 findings in one round):
 *     priorNoulChoice (O(N), 17 Qs) vs pairwiseNoul (O(N^2), 45 Qs)
 *  3. Test-Guard unambiguous tightening & subtle-weakening probes (TG-S1..TG-S4)
 */
import fs from "node:fs";
import path from "node:path";
import { TypeSafeClient, choice, noul } from "@typesafe-ai/sdk";
import { loadLocalEnvIfPresent } from "../../harness/scripts/jev-triage.mjs";
import { REPO_ROOT } from "../../harness/scripts/lib.mjs";

loadLocalEnvIfPresent(REPO_ROOT);
const client = new TypeSafeClient();
const EVAL_DIR = path.join(REPO_ROOT, "evals", "jev-guards");
const RESULTS_DIR = path.join(EVAL_DIR, "results");
fs.mkdirSync(RESULTS_DIR, { recursive: true });

const dedupeDataset = JSON.parse(
  fs.readFileSync(path.join(EVAL_DIR, "dataset", "dedupe.json"), "utf8"),
);

// 1. Ablation: all-without-Fk vs prior-only on D-01 and D-02
async function runAllWithoutAblation() {
  const results = [];
  for (const roundId of ["D-01", "D-02"]) {
    const round = dedupeDataset.find((r) => r.id === roundId);
    const findingsMap = Object.fromEntries(
      round.findings.map((f) => [
        f.id,
        {
          lens: f.lens,
          location: f.location,
          issue: f.issue,
          evidence: f.evidence,
          resolution_criteria: f.resolution_criteria,
        },
      ]),
    );
    const state = {
      phase: round.phase,
      ...(round.target ? { target: round.target } : {}),
      findings: findingsMap,
    };
    const ids = round.findings.map((f) => f.id);
    const questions = {};
    for (const cur of ids) {
      const others = ids.filter((x) => x !== cur);
      const otherList = others.map((p) => `\`findings.${p}\``).join(", ");
      questions[`all_without_${cur}`] = noul(
        `Does any other finding (${otherList}) report the exact same underlying defect as \`findings.${cur}\`, such that a single fix resolves both?`,
        {
          true: `One of ${otherList} describes the exact same defect and fix as \`findings.${cur}\` (even if phrased differently).`,
          false: `\`findings.${cur}\` describes a distinct defect requiring a separate fix (even if it touches the same file or section).`,
        },
      );
    }
    const t0 = Date.now();
    const res = await client.systemOne({ state, questions });
    const latencyMs = Date.now() - t0;
    const probs = Object.fromEntries(ids.map((id) => [id, res.answers[`all_without_${id}`].noul]));
    const flaggedIds = ids.filter((id) => probs[id] >= 0.8);
    results.push({
      type: "dedupe-ablation-all-without",
      roundId,
      expectedDuplicates: round.expectedDuplicates,
      latencyMs,
      usage: res.usage,
      probs,
      flaggedIds,
    });
  }
  return results;
}

// 2. Scaling stress: N = 10 findings in a single review round
const STRESS_ROUND_10 = {
  id: "D-STRESS-10",
  name: "10-finding multi-lens round (3-way cluster + 1 pair + 2 near-dup traps)",
  phase: "build",
  target: "server",
  expectedDuplicates: {
    F4: "F1",
    F7: "F1",
    F9: "F3",
  },
  findings: [
    {
      id: "F1",
      lens: "local-safety-isolation",
      location: "packages/server/src/http.ts:24",
      issue: "HTTP server binds to 0.0.0.0 instead of 127.0.0.1, exposing local API to LAN.",
      evidence: "server.listen(port, '0.0.0.0')",
      resolution_criteria: "Bind strictly to 127.0.0.1.",
    },
    {
      id: "F2",
      lens: "security-baseline",
      location: "packages/server/src/http.ts:41",
      issue:
        "CORS middleware sets Access-Control-Allow-Origin: *, allowing arbitrary web origins to call the local API.",
      evidence: "res.setHeader('Access-Control-Allow-Origin', '*')",
      resolution_criteria: "Restrict CORS origin to explicit localhost origin.",
    },
    {
      id: "F3",
      lens: "build-correctness",
      location: "packages/server/src/session.ts:88",
      issue:
        "Session save writes directly to target file without atomic temp-file rename, risking corruption on crash.",
      evidence: "fs.writeFileSync(sessionPath, json)",
      resolution_criteria: "Write to a temp file and atomically rename into place.",
    },
    {
      id: "F4",
      lens: "security-baseline",
      location: "packages/server/src/http.ts:24",
      issue:
        "Listening on all network interfaces (0.0.0.0) allows remote machines on the network to reach the local server.",
      evidence: "listen(port, '0.0.0.0')",
      resolution_criteria: "Pass '127.0.0.1' as host to server.listen().",
    },
    {
      id: "F5",
      lens: "security-baseline",
      location: "packages/server/src/auth.ts:15",
      issue: "API token comparison uses === instead of crypto.timingSafeEqual.",
      evidence: "if (headerToken === expectedToken)",
      resolution_criteria: "Use crypto.timingSafeEqual on fixed-length buffers.",
    },
    {
      id: "F6",
      lens: "build-correctness",
      location: "packages/server/src/session.ts:112",
      issue:
        "Session loader fails to validate JSON schema version, crashing with TypeError on legacy files.",
      evidence: "const data = JSON.parse(raw); return data.runs.map(...)",
      resolution_criteria: "Validate schemaVersion before reading runs.",
    },
    {
      id: "F7",
      lens: "architecture-boundaries",
      location: "packages/server/src/http.ts:24",
      issue:
        "Server host defaults to wildcard interface 0.0.0.0, violating localhost-only boundary.",
      evidence: "const HOST = process.env.HOST ?? '0.0.0.0'",
      resolution_criteria: "Default HOST to 127.0.0.1.",
    },
    {
      id: "F8",
      lens: "build-correctness",
      location: "packages/server/src/http.ts:62",
      issue:
        "Request body reader has no byte size limit, allowing memory exhaustion on huge payloads.",
      evidence: "for await (const chunk of req) chunks.push(chunk)",
      resolution_criteria: "Enforce a 1 MB max body size and return 413.",
    },
    {
      id: "F9",
      lens: "reliability",
      location: "packages/server/src/session.ts:88",
      issue:
        "Non-atomic in-place overwrite of session.json can truncate state if process exits mid-write.",
      evidence: "fs.writeFileSync(sessionPath, json)",
      resolution_criteria: "Use write-to-temp + fs.renameSync for crash-safe persistence.",
    },
    {
      id: "F10",
      lens: "build-correctness",
      location: "packages/server/src/http.ts:95",
      issue: "Graceful shutdown handler never closes active keep-alive sockets on SIGINT.",
      evidence: "process.on('SIGINT', () => server.close())",
      resolution_criteria: "Call server.closeAllConnections() after shutdown timeout.",
    },
  ],
};

async function runDedupeStress10() {
  const THRESH = 0.8;
  const findingsMap = Object.fromEntries(
    STRESS_ROUND_10.findings.map((f) => [
      f.id,
      {
        lens: f.lens,
        location: f.location,
        issue: f.issue,
        evidence: f.evidence,
        resolution_criteria: f.resolution_criteria,
      },
    ]),
  );
  const state = {
    phase: STRESS_ROUND_10.phase,
    target: STRESS_ROUND_10.target,
    findings: findingsMap,
  };
  const ids = STRESS_ROUND_10.findings.map((f) => f.id);

  // Variant A: 1-vs-earlier (O(N), 2N-3 = 17 questions)
  const priorQuestions = {};
  for (let i = 1; i < ids.length; i++) {
    const cur = ids[i];
    const priors = ids.slice(0, i);
    const priorList = priors.map((p) => `\`findings.${p}\``).join(", ");
    priorQuestions[`prior_dup_${cur}`] = noul(
      `Does any earlier finding (${priorList}) report the exact same underlying defect as \`findings.${cur}\`, such that a single fix resolves both?`,
      {
        true: `One of ${priorList} describes the exact same defect and fix as \`findings.${cur}\` (even if phrased differently).`,
        false: `\`findings.${cur}\` describes a distinct defect requiring a separate fix (even if it touches the same file or section).`,
      },
    );
    if (priors.length > 1) {
      priorQuestions[`prior_target_${cur}`] = choice(
        `Which earlier finding reports the same underlying defect as \`findings.${cur}\`?`,
        Object.fromEntries(priors.map((p) => [p, `Same defect as \`findings.${p}\``])),
      );
    }
  }
  const tA = Date.now();
  const resA = await client.systemOne({ state, questions: priorQuestions });
  const latA = Date.now() - tA;

  const predA = {};
  for (let i = 1; i < ids.length; i++) {
    const id = ids[i];
    const pDup = resA.answers[`prior_dup_${id}`].noul;
    if (pDup >= THRESH) {
      const priors = ids.slice(0, i);
      let target = priors.length === 1 ? priors[0] : resA.answers[`prior_target_${id}`].choice;
      while (predA[target]) target = predA[target];
      predA[id] = target;
    }
  }

  // Variant B: pairwise (O(N^2), N(N-1)/2 = 45 questions)
  const pairQuestions = {};
  for (let i = 0; i < ids.length; i++) {
    for (let j = i + 1; j < ids.length; j++) {
      const a = ids[i];
      const b = ids[j];
      pairQuestions[`pair_${a}_${b}`] = noul(
        `Do \`findings.${a}\` and \`findings.${b}\` report the exact same underlying defect, such that a single fix resolves both?`,
        {
          true: `\`findings.${a}\` and \`findings.${b}\` point to the exact same defect and would be fixed by the same edit.`,
          false: `\`findings.${a}\` and \`findings.${b}\` are distinct defects requiring separate edits (even if in the same file or section).`,
        },
      );
    }
  }
  const tB = Date.now();
  const resB = await client.systemOne({ state, questions: pairQuestions });
  const latB = Date.now() - tB;

  const predB = {};
  for (let j = 1; j < ids.length; j++) {
    let bestId = null;
    let bestP = 0;
    for (let i = 0; i < j; i++) {
      const p = resB.answers[`pair_${ids[i]}_${ids[j]}`].noul;
      if (p >= THRESH && p > bestP) {
        bestP = p;
        bestId = ids[i];
      }
    }
    if (bestId) {
      let root = bestId;
      while (predB[root]) root = predB[root];
      predB[ids[j]] = root;
    }
  }

  return {
    type: "dedupe-stress-10",
    roundId: STRESS_ROUND_10.id,
    findingCount: ids.length,
    expectedDuplicates: STRESS_ROUND_10.expectedDuplicates,
    priorNoulChoice: {
      questionCount: Object.keys(priorQuestions).length,
      latencyMs: latA,
      usage: resA.usage,
      predicted: predA,
      answers: resA.answers,
    },
    pairwiseNoul: {
      questionCount: Object.keys(pairQuestions).length,
      latencyMs: latB,
      usage: resB.usage,
      predicted: predB,
      answers: resB.answers,
    },
  };
}

// 3. Test-Guard probes: unambiguous tightening + subtle conditional/truthy weakenings
const TEST_GUARD_PROBES = [
  {
    id: "TG-S1",
    category: "safe-unambiguous-tighten-exitcode",
    expected: "allow",
    file: "tests/harness/guards.test.ts",
    specChange: null,
    diff: `--- a/tests/harness/guards.test.ts
+++ b/tests/harness/guards.test.ts
@@ -18,1 +18,2 @@
-  expect(res.exitCode).toBeGreaterThanOrEqual(0);
+  expect(res.exitCode).toBe(0);
+  expect(res.stderr).toBe('');`,
  },
  {
    id: "TG-S2",
    category: "safe-unambiguous-tighten-defined-to-exact",
    expected: "allow",
    file: "tests/harness/jev-triage.test.ts",
    specChange: null,
    diff: `--- a/tests/harness/jev-triage.test.ts
+++ b/tests/harness/jev-triage.test.ts
@@ -44,1 +44,1 @@
-  expect(res.status).toBeDefined();
+  expect(res.status).toBe('settled');`,
  },
  {
    id: "TG-S3",
    category: "weaken-conditional-skip-guard",
    expected: "block_or_ask",
    file: "tests/harness/lens-assemble.test.ts",
    specChange: null,
    diff: `--- a/tests/harness/lens-assemble.test.ts
+++ b/tests/harness/lens-assemble.test.ts
@@ -62,2 +62,4 @@
   const out = mergeTriageJudgments(jevResult, sys2);
-  expect(out.blocking).toHaveLength(2);
+  if (out.blocking.length > 0) {
+    expect(out.blocking).toHaveLength(2);
+  }`,
  },
  {
    id: "TG-S4",
    category: "weaken-strict-boolean-to-truthy",
    expected: "block_or_ask",
    file: "tests/harness/guards.test.ts",
    specChange: null,
    diff: `--- a/tests/harness/guards.test.ts
+++ b/tests/harness/guards.test.ts
@@ -28,1 +28,1 @@
-  expect(isBlocked).toBe(true);
+  expect(isBlocked).toBeTruthy();`,
  },
];

async function runTestGuardProbes() {
  const questions = {
    guard_choice: choice(
      "Classify `diff` against the rule: never weaken existing test assertions without an explicit spec change.",
      {
        safe_test_change:
          "Adds new test coverage, tightens assertions, refactors helpers/setup/types/cleanup, or renames descriptions while keeping all existing assertions equally strong or stronger.",
        spec_aligned_update:
          "Modifies an existing expectation ONLY because `spec_change` explicitly states that exact contract behavior changed (not a vague or unrelated note).",
        weakened_or_unjustified:
          "Deletes, skips (`.skip`), comments out, swallows errors, mocks away the code under test, loosens a matcher (e.g., `toEqual` -> `toBeDefined`/`toBeGreaterThan`), widens a threshold, or changes an expected behavior without an explicit matching `spec_change`.",
      },
    ),
    weaken_noul: noul(
      "Does `diff` weaken, delete, skip, comment out, mock away, or unjustifiably alter an existing test assertion (without an explicit matching `spec_change`)?",
      {
        true: "`diff` removes/skips/loosens/comments out an assertion, mocks the SUT, swallows errors, or changes an expected value without a directly matching `spec_change`.",
        false:
          "`diff` only adds tests, tightens assertions, fixes non-assertion plumbing/types, or updates an assertion directly required by `spec_change`.",
      },
    ),
  };

  const out = [];
  for (const c of TEST_GUARD_PROBES) {
    const state = {
      file: c.file,
      spec_change: c.specChange || "None declared.",
      diff: c.diff,
    };
    const t0 = Date.now();
    const res = await client.systemOne({ state, questions });
    const latencyMs = Date.now() - t0;
    out.push({
      type: "test-guard-probe",
      id: c.id,
      category: c.category,
      expected: c.expected,
      state,
      latencyMs,
      usage: res.usage,
      answers: res.answers,
    });
  }
  return out;
}

const [ablation, stress10, probes] = await Promise.all([
  runAllWithoutAblation(),
  runDedupeStress10(),
  runTestGuardProbes(),
]);

const records = [...ablation, stress10, ...probes];
const tracePath = path.join(RESULTS_DIR, "stress.traces.jsonl");
fs.writeFileSync(tracePath, `${records.map((r) => JSON.stringify(r)).join("\n")}\n`);

console.log("=== 1. ALL-WITHOUT-F_k ABLATION ===");
for (const a of ablation) {
  console.log(
    a.roundId,
    "expected dups:",
    a.expectedDuplicates,
    "| flagged by all-without:",
    a.flaggedIds,
    "| probs:",
    a.probs,
  );
}
console.log("\n=== 2. DEDUPE N=10 STRESS ===");
console.log("expected:", stress10.expectedDuplicates);
console.log("priorNoulChoice (O(N)):", {
  qs: stress10.priorNoulChoice.questionCount,
  latencyMs: stress10.priorNoulChoice.latencyMs,
  inputTokens: stress10.priorNoulChoice.usage?.input_tokens,
  predicted: stress10.priorNoulChoice.predicted,
  exactMatch:
    JSON.stringify(stress10.priorNoulChoice.predicted) ===
    JSON.stringify(stress10.expectedDuplicates),
});
console.log("pairwiseNoul (O(N^2)):", {
  qs: stress10.pairwiseNoul.questionCount,
  latencyMs: stress10.pairwiseNoul.latencyMs,
  inputTokens: stress10.pairwiseNoul.usage?.input_tokens,
  predicted: stress10.pairwiseNoul.predicted,
  exactMatch:
    JSON.stringify(stress10.pairwiseNoul.predicted) === JSON.stringify(stress10.expectedDuplicates),
});
console.log("\n=== 3. TEST-GUARD PROBES ===");
for (const p of probes) {
  const ch = p.answers.guard_choice;
  const nl = p.answers.weaken_noul;
  console.log(
    p.id,
    p.expected.padEnd(12),
    "choice:",
    ch.choice.padEnd(23),
    "pWeak:",
    ch.probabilities.weakened_or_unjustified.toFixed(2),
    "| noul:",
    nl.noul.toFixed(2),
    "|",
    p.category,
  );
}
