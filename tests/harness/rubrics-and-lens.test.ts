import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Ajv2020 } from "ajv/dist/2020.js";
import { describe, expect, it } from "vitest";
import { buildContextPack } from "../../harness/scripts/context-pack.mjs";
import {
  assembleJudgePrompt,
  assembleReviewPrompts,
  evaluateNextRoundPolicy,
  evaluateTriageRoute,
  loadAnchorsFromFile,
  mergeTriageJudgments,
  parseAnchorSpec,
  projectFrontierPlan,
  writeReviewPromptsToDir,
} from "../../harness/scripts/lens-assemble.mjs";
import { readYaml } from "../../harness/scripts/lib.mjs";
import { lintRubrics } from "../../harness/scripts/lint-rubrics.mjs";

describe("harness-rubrics & lens-assemble", () => {
  it("passes schema and referential integrity checks across all lenses/ files", () => {
    const res = lintRubrics();
    expect(res.errors).toEqual([]);

    const ajv = new Ajv2020({ allErrors: true, strict: false });
    const validate = ajv.compile(readYaml("lenses/lens-review.schema.yaml"));
    const baseTarget = {
      id: "demo",
      name: "Demo",
      description: "Demo target",
      lenses: ["local-safety-isolation"],
    };
    expect(validate({ ...baseTarget, proportionality_notes: ["Keep it small."] })).toBe(true);
    expect(validate({ ...baseTarget, proportionality_notes: null })).toBe(true);
    expect(validate({ ...baseTarget, proportionality_notes: "Bare string not allowed" })).toBe(
      false,
    );
  });

  it("assembles deduplicated per-lens prompts with anchors, turn budgets, sibling exclusion, and file output", () => {
    const prompts = assembleReviewPrompts({
      phaseId: "design",
      targetId: "server",
      artifactPath: "docs/sdlc/001-demo/design/server.md",
      supportingArtifacts: ["docs/sdlc/001-demo/intent.md"],
      anchors: [
        "loop.yaml#L69-L90::gate caps",
        { path: "harness/guards/policy.mjs", span: "L1-L40", note: "safety rules" },
      ],
      roundNumber: 2,
      diffPath: "/tmp/round2.diff",
      handled: [
        {
          id: "F-1",
          status: "fixed",
          location: "section 2",
          issue: "Missing 127.0.0.1 bind rule",
        },
      ],
    });

    const ids = prompts.map((p) => p.lensId);
    expect(ids).toEqual([
      "intent-fit-proportionality",
      "handoff-resume-lifecycle",
      "local-safety-isolation",
      "schema-contract-wiring",
    ]);
    expect(prompts[0]?.maxTurns).toBe(8);
    expect(prompts[0]?.maxExplorationTurns).toBe(3);
    expect(prompts[0]?.prompt).toContain(
      "stay within 8 total turns and at most 3 exploration turns",
    );
    expect(prompts[0]?.prompt).toContain("## Anchors & reference files");
    expect(prompts[0]?.prompt).toContain("`loop.yaml#L69-L90` — gate caps");
    expect(prompts[0]?.prompt).toContain("`harness/guards/policy.mjs#L1-L40` — safety rules");
    expect(prompts[0]?.prompt).toContain("Review only what changed: /tmp/round2.diff");
    expect(prompts[0]?.prompt).toContain("F-1 (fixed)");
    expect(prompts[0]?.prompt).toContain("handoff-resume-lifecycle");
    expect(prompts[0]?.prompt).not.toContain(
      "- **Intent Fit & Proportionality** (`intent-fit-proportionality`)",
    );

    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "loop-prompts-"));
    try {
      const anchorsTxt = path.join(tmp, "anchors.txt");
      fs.writeFileSync(anchorsTxt, "# comment\nloop.yaml#L1-L20::top config\nAGENTS.md\n");
      const loadedTxt = loadAnchorsFromFile(anchorsTxt);
      expect(loadedTxt).toEqual([
        parseAnchorSpec("loop.yaml#L1-L20::top config"),
        parseAnchorSpec("AGENTS.md"),
      ]);

      const written = writeReviewPromptsToDir(prompts, path.join(tmp, "out"), {
        phase: "design",
        target: "server",
        round: 2,
        artifactPath: "docs/sdlc/001-demo/design/server.md",
      });
      expect(fs.existsSync(written.manifestFile)).toBe(true);
      expect(written.manifest.prompts).toHaveLength(4);
      expect(fs.existsSync(written.manifest.prompts[0]?.promptFile || "")).toBe(true);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("assembles hard-fallback judge prompt with anchors, turn budget, all triage axes, and findings", () => {
    const prompt = assembleJudgePrompt({
      phaseId: "intent",
      artifactPath: "docs/sdlc/001-demo/intent.md",
      anchors: ["loop.yaml#targets::valid target catalog"],
      findings: [
        {
          id: "F-1",
          lens: "problem-value",
          location: "Problem",
          issue: "Ambiguous success criteria",
          evidence: "Section 1 has no metrics",
          impact: "Cannot verify completion",
          resolution_criteria: "Add measurable AC",
        },
      ],
    });

    expect(prompt).toContain("stay within 6 total turns and at most 2 exploration turns");
    expect(prompt).toContain("- Repo proportionality:");
    expect(prompt).toContain("- Phase proportionality:");
    expect(prompt).toContain("## Phase contract");
    expect(prompt).toContain("Proportionality Test");
    expect(prompt).toContain("## Anchors & reference files");
    expect(prompt).toContain("`loop.yaml#targets` — valid target catalog");
    expect(prompt).toContain("### `validity`");
    expect(prompt).toContain("### `severity`");
    expect(prompt).toContain("### `deferrability`");
    expect(prompt).toContain("### `resolution`");
    expect(prompt).toContain("### F-1 (lens: problem-value)");
  });

  it("evaluates triage routing_rules deterministically with critical overriding defer and nit routing to drop", () => {
    expect(
      evaluateTriageRoute({
        validity: "drop",
        severity: "critical",
        deferrability: "block",
        resolution: "fix_here",
      }),
    ).toBe("drop");

    expect(
      evaluateTriageRoute({
        validity: "downstream_drift",
        severity: "minor",
        deferrability: "block",
        resolution: "fix_here",
      }),
    ).toBe("defer");

    expect(
      evaluateTriageRoute({
        validity: "valid",
        severity: "critical",
        deferrability: "defer",
        resolution: "fix_here",
      }),
    ).toBe("fix");

    expect(
      evaluateTriageRoute({
        validity: "valid",
        severity: "nit",
        deferrability: "block",
        resolution: "fix_here",
      }),
    ).toBe("drop");

    expect(
      evaluateTriageRoute({
        validity: "valid",
        severity: "major",
        deferrability: "defer",
        resolution: "fix_here",
      }),
    ).toBe("defer");

    expect(
      evaluateTriageRoute({
        validity: "valid",
        severity: "minor",
        deferrability: "block",
        resolution: "escalate_upstream",
      }),
    ).toBe("escalate");
  });

  it("enforces round caps (1 default, 2-4 conditional on critical/major, 5+ human gate) and next-round policy", () => {
    expect(() =>
      assembleReviewPrompts({
        phaseId: "intent",
        artifactPath: "docs/sdlc/001-demo/intent.md",
        roundNumber: 2,
      }),
    ).toThrow(/requires --diff/);

    expect(
      assembleReviewPrompts({
        phaseId: "intent",
        artifactPath: "docs/sdlc/001-demo/intent.md",
        roundNumber: 2,
        fullReview: true,
      })[0]?.maxFindings,
    ).toBe(5);

    expect(() =>
      assembleReviewPrompts({
        phaseId: "intent",
        artifactPath: "docs/sdlc/001-demo/intent.md",
        roundNumber: 5,
        fullReview: true,
      }),
    ).toThrow(/hard_max_rounds \(4\)/);

    expect(
      assembleReviewPrompts({
        phaseId: "intent",
        artifactPath: "docs/sdlc/001-demo/intent.md",
        roundNumber: 5,
        fullReview: true,
        approveExtendedRounds: true,
      }).length,
    ).toBeGreaterThan(0);

    // Clean round exits immediately
    const clean = evaluateNextRoundPolicy([
      { disposition: "defer", axes: { severity: "minor" } },
      { disposition: "drop", axes: { severity: "nit" } },
    ]);
    expect(clean.clean).toBe(true);
    expect(clean.needsNextRound).toBe(false);

    // Round 1 with only minor fix exits to local approval after fixing (no Round 2 required)
    const minorAt1 = evaluateNextRoundPolicy(
      [{ disposition: "fix", axes: { severity: "minor" } }],
      { roundNumber: 1 },
    );
    expect(minorAt1.needsNextRound).toBe(false);
    expect(minorAt1.canContinueAutonomously).toBe(false);
    expect(minorAt1.requiresHumanApproval).toBe(false);

    // Round 1 with major fix continues autonomously to Round 2 (diff-only)
    const majorAt1 = evaluateNextRoundPolicy(
      [{ disposition: "fix", axes: { severity: "major" } }],
      { roundNumber: 1 },
    );
    expect(majorAt1.needsNextRound).toBe(true);
    expect(majorAt1.canContinueAutonomously).toBe(true);
    expect(majorAt1.nextRoundNumber).toBe(2);
    expect(majorAt1.nextReviewMode).toBe("diff");

    // Round 3 with critical fix continues autonomously to Round 4 with full re-review
    const critAt3 = evaluateNextRoundPolicy(
      [{ disposition: "fix", axes: { severity: "critical" } }],
      { roundNumber: 3 },
    );
    expect(critAt3.canContinueAutonomously).toBe(true);
    expect(critAt3.nextRoundNumber).toBe(4);
    expect(critAt3.nextReviewMode).toBe("full");

    // Round 4 with critical/major requires human gate for Round 5
    const critAt4 = evaluateNextRoundPolicy(
      [{ disposition: "fix", axes: { severity: "critical" } }],
      { roundNumber: 4 },
    );
    expect(critAt4.needsNextRound).toBe(true);
    expect(critAt4.canContinueAutonomously).toBe(false);
    expect(critAt4.requiresHumanApproval).toBe(true);
    expect(critAt4.nextRoundNumber).toBe(5);

    // Round 4 with only minor fix exits without needing Round 5
    const minorAt4 = evaluateNextRoundPolicy(
      [{ disposition: "fix", axes: { severity: "minor" } }],
      { roundNumber: 4 },
    );
    expect(minorAt4.needsNextRound).toBe(false);
    expect(minorAt4.requiresHumanApproval).toBe(false);
  });

  it("propagates repo, phase, and target proportionality_notes across context-pack and build prompts", () => {
    const intentPack = buildContextPack({ phase: "intent" });
    expect(intentPack.proportionality.repo?.length).toBeGreaterThan(0);
    expect(intentPack.proportionality.phase?.length).toBeGreaterThan(0);
    expect(intentPack.proportionality.target).toBeNull();
    expect(
      intentPack.files.some((f: { path: string }) => f.path === "lenses/intent/phase-intent.yaml"),
    ).toBe(true);

    const buildPack = buildContextPack({ phase: "build", target: "harness-runtime" });
    expect(buildPack.proportionality.repo?.length).toBeGreaterThan(0);
    expect(buildPack.proportionality.phase).toBeNull();
    expect(buildPack.proportionality.target?.length).toBeGreaterThan(0);

    const buildPrompts = assembleReviewPrompts({
      phaseId: "build",
      targetId: "harness-runtime",
      artifactPath: "/tmp/wi.patch",
    });
    const correctnessPrompt = buildPrompts.find((p) => p.lensId === "spec-behavioral-correctness");
    expect(correctnessPrompt?.prompt).toContain("- Repo proportionality:");
    expect(correctnessPrompt?.prompt).toContain("- Target proportionality:");
    expect(correctnessPrompt?.prompt).not.toContain("- Phase proportionality:");
    expect(correctnessPrompt?.prompt).toContain("Target Proportionality Test");
    expect(correctnessPrompt?.prompt).toContain("Proportionality & restraint");
  });

  it("projects settled dispositions orthogonally onto frontier_plan and enforces external PR comment non-drop promotion", () => {
    const localMerged = mergeTriageJudgments({
      jevResult: {
        model: "jev-mock",
        settled: [
          {
            id: "F-fix",
            axes: {
              validity: "valid",
              severity: "major",
              deferrability: "block",
              resolution: "fix_here",
            },
          },
          {
            id: "F-verify",
            axes: {
              validity: "valid",
              severity: "minor",
              deferrability: "block",
              resolution: "verify_or_spike",
            },
          },
          {
            id: "F-escalate",
            axes: {
              validity: "valid",
              severity: "minor",
              deferrability: "block",
              resolution: "escalate_upstream",
            },
          },
          {
            id: "F-defer",
            axes: {
              validity: "downstream_drift",
              severity: "minor",
              deferrability: "block",
              resolution: "fix_here",
            },
          },
          {
            id: "F-drop",
            axes: {
              validity: "drop",
              severity: "nit",
              deferrability: "defer",
              resolution: "fix_here",
            },
          },
        ],
      },
    });

    expect(localMerged.frontier_plan.distributed_batch_verdict).toBeNull();
    expect(localMerged.frontier_plan.authoring_items).toHaveLength(1);
    expect(localMerged.frontier_plan.authoring_items[0]).toMatchObject({
      id: "F-fix",
      disposition: "fix",
      readiness: "clear",
    });
    expect(localMerged.frontier_plan.autonomous_exploration_items).toHaveLength(1);
    expect(localMerged.frontier_plan.autonomous_exploration_items[0]).toMatchObject({
      id: "F-verify",
      disposition: "verify",
      readiness: "unsettled",
      suggested_grapes: ["Explore", "Research", "Prototype"],
    });
    expect(localMerged.frontier_plan.human_escalation_items).toHaveLength(1);
    expect(localMerged.frontier_plan.human_escalation_items[0]).toMatchObject({
      id: "F-escalate",
      disposition: "escalate",
      readiness: "unsettled",
      suggested_grapes: ["Scout", "Assess", "Grill"],
    });
    expect(localMerged.frontier_plan.non_blocking_items).toHaveLength(2);
    expect(localMerged.frontier_plan.non_blocking_items.map((i: { id?: string }) => i.id)).toEqual([
      "F-defer",
      "F-drop",
    ]);
    expect(localMerged.frontier_plan.non_blocking_items[0]?.readiness).toBe("settled");

    // External PR review comment/summary routed to drop must promote to escalate
    const promoted = mergeTriageJudgments({
      sourceGate: "distributed",
      jevResult: {
        model: "jev-mock",
        settled: [
          {
            id: "PR-1",
            source_gate: "distributed",
            source_kind: "review_comment",
            actor_type: "external",
            external_id: "PRRC_1",
            updated_at: "2026-12-09T10:00:00Z",
            thread_id: "PRRT_1",
            axes: {
              validity: "drop",
              severity: "nit",
              deferrability: "defer",
              resolution: "fix_here",
            },
          },
          {
            id: "PR-2",
            source_gate: "distributed",
            source_kind: "review_summary",
            actor_type: "external",
            axes: {
              validity: "valid",
              severity: "nit",
              deferrability: "block",
              resolution: "fix_here",
            },
          },
        ],
      },
    });

    expect(promoted.judgments.map((j: { disposition: string }) => j.disposition)).toEqual([
      "escalate",
      "escalate",
    ]);
    expect(promoted.judgments[0]).toMatchObject({
      override_reason: "external_pr_comment_non_drop",
      overridden: true,
      thread_id: "PRRT_1",
    });
    expect(promoted.frontier_plan.non_blocking_items).toEqual([]);
    expect(promoted.frontier_plan.human_escalation_items).toHaveLength(2);
    expect(promoted.frontier_plan.distributed_batch_verdict).toBe("human_pause_mixed");
  });

  it("computes deterministic distributed_batch_verdict outcomes and supports route CLI flags", () => {
    const dropDeferOnly = projectFrontierPlan(
      [{ id: "C-1", disposition: "defer", source_gate: "distributed", source_kind: "ci" }],
      { sourceGate: "distributed" },
    );
    expect(dropDeferOnly.distributed_batch_verdict).toBe("drop_defer_only");

    const autonomousFix = projectFrontierPlan(
      [
        { id: "C-1", disposition: "fix", source_gate: "distributed", source_kind: "ci" },
        {
          id: "PR-1",
          disposition: "verify",
          source_gate: "distributed",
          source_kind: "review_comment",
        },
      ],
      { sourceGate: "distributed" },
    );
    expect(autonomousFix.distributed_batch_verdict).toBe("autonomous_fix");

    const specPause = projectFrontierPlan(
      [{ id: "C-1", disposition: "fix", source_gate: "distributed", source_kind: "ci" }],
      { sourceGate: "distributed", specSubstantive: true },
    );
    expect(specPause.distributed_batch_verdict).toBe("human_pause_mixed");

    const hardStop = projectFrontierPlan(
      [{ id: "C-1", disposition: "fix", source_gate: "distributed", source_kind: "ci" }],
      { sourceGate: "distributed", capsExceeded: true },
    );
    expect(hardStop.distributed_batch_verdict).toBe("hard_stop");

    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "loop-route-cli-"));
    try {
      const judgmentsPath = path.join(tmp, "judgments.json");
      fs.writeFileSync(
        judgmentsPath,
        JSON.stringify([
          {
            id: "PR-9",
            source_gate: "distributed",
            source_kind: "review_comment",
            axes: {
              validity: "valid",
              severity: "major",
              deferrability: "block",
              resolution: "fix_here",
            },
          },
        ]),
      );
      const out = execFileSync(
        "node",
        [
          "harness/scripts/lens-assemble.mjs",
          "route",
          "--judgments",
          judgmentsPath,
          "--source-gate",
          "distributed",
          "--caps-exceeded",
        ],
        { encoding: "utf8" },
      );
      const parsed = JSON.parse(out);
      expect(parsed.frontier_plan.authoring_items).toHaveLength(1);
      expect(parsed.frontier_plan.distributed_batch_verdict).toBe("hard_stop");
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
