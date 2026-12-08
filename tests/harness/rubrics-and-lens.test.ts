import { describe, expect, it } from "vitest";
import {
  assembleJudgePrompt,
  assembleReviewPrompts,
  evaluateNextRoundPolicy,
  evaluateTriageRoute,
} from "../../harness/scripts/lens-assemble.mjs";
import { lintRubrics } from "../../harness/scripts/lint-rubrics.mjs";

describe("harness-rubrics & lens-assemble", () => {
  it("passes schema and referential integrity checks across all lenses/ files", () => {
    const res = lintRubrics();
    expect(res.errors).toEqual([]);
  });

  it("assembles deduplicated per-lens prompts with sibling lateral exclusion", () => {
    const prompts = assembleReviewPrompts({
      phaseId: "design",
      targetId: "server",
      artifactPath: "docs/sdlc/001-demo/design/server.md",
      supportingArtifacts: ["docs/sdlc/001-demo/intent.md"],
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
    expect(prompts[0]?.prompt).toContain("Review only what changed: /tmp/round2.diff");
    expect(prompts[0]?.prompt).toContain("F-1 (fixed)");
    expect(prompts[0]?.prompt).toContain("handoff-resume-lifecycle");
    expect(prompts[0]?.prompt).not.toContain(
      "- **Intent Fit & Proportionality** (`intent-fit-proportionality`)",
    );
  });

  it("assembles judge prompt with all triage axes and findings", () => {
    const prompt = assembleJudgePrompt({
      phaseId: "intent",
      artifactPath: "docs/sdlc/001-demo/intent.md",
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

  it("enforces round caps (>7 requires human approval, round>=2 requires diff or full) and next-round policy", () => {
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
        roundNumber: 8,
        fullReview: true,
      }),
    ).toThrow(/hard_max_rounds \(7\)/);

    expect(
      assembleReviewPrompts({
        phaseId: "intent",
        artifactPath: "docs/sdlc/001-demo/intent.md",
        roundNumber: 8,
        fullReview: true,
        approveExtendedRounds: true,
      }).length,
    ).toBeGreaterThan(0);

    // Clean round exits early
    const clean = evaluateNextRoundPolicy([
      { disposition: "defer", axes: { severity: "minor" } },
      { disposition: "drop", axes: { severity: "nit" } },
    ]);
    expect(clean.clean).toBe(true);
    expect(clean.needsNextRound).toBe(false);

    // Round 3 with only minor fix stops for human instead of entering rounds 4-7
    const minorAt3 = evaluateNextRoundPolicy(
      [{ disposition: "fix", axes: { severity: "minor" } }],
      { roundNumber: 3 },
    );
    expect(minorAt3.canContinueAutonomously).toBe(false);
    expect(minorAt3.requiresHumanApproval).toBe(true);
    expect(minorAt3.nextReviewMode).toBe("diff");

    // Round 3 with major fix continues autonomously to Round 4 (diff-only)
    const majorAt3 = evaluateNextRoundPolicy(
      [{ disposition: "fix", axes: { severity: "major" } }],
      { roundNumber: 3 },
    );
    expect(majorAt3.canContinueAutonomously).toBe(true);
    expect(majorAt3.nextRoundNumber).toBe(4);
    expect(majorAt3.nextReviewMode).toBe("diff");

    // Round 3 with critical fix continues autonomously to Round 4 with full re-review
    const critAt3 = evaluateNextRoundPolicy(
      [{ disposition: "fix", axes: { severity: "critical" } }],
      { roundNumber: 3 },
    );
    expect(critAt3.canContinueAutonomously).toBe(true);
    expect(critAt3.nextReviewMode).toBe("full");

    // Round 7 requires human approval for Round 8
    const critAt7 = evaluateNextRoundPolicy(
      [{ disposition: "fix", axes: { severity: "critical" } }],
      { roundNumber: 7 },
    );
    expect(critAt7.canContinueAutonomously).toBe(false);
    expect(critAt7.requiresHumanApproval).toBe(true);
    expect(critAt7.nextRoundNumber).toBe(8);
  });
});
