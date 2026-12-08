import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  buildJevTriageQuestions,
  buildJevTriageState,
  computeFindingPriorityScore,
  decideTriageFromJev,
  loadTriageThresholds,
  triageFindingsWithJev,
  truncateOverflowByLens,
} from "../../harness/scripts/jev-triage.mjs";
import { mergeTriageJudgments } from "../../harness/scripts/lens-assemble.mjs";

function makeAnswers(overrides: Record<string, unknown> = {}) {
  return {
    evidence_grounded: { type: "noul", noul: 0.96 },
    axis_validity: {
      type: "choice",
      choice: "valid",
      confidence: 0.94,
      probabilities: { valid: 0.94, downstream_drift: 0.04, drop: 0.02 },
    },
    axis_severity: {
      type: "choice",
      choice: "major",
      confidence: 0.88,
      probabilities: { critical: 0.04, major: 0.88, minor: 0.06, nit: 0.02 },
    },
    axis_deferrability: {
      type: "choice",
      choice: "block",
      confidence: 0.95,
      probabilities: { block: 0.95, defer: 0.05 },
    },
    axis_resolution: {
      type: "choice",
      choice: "fix_here",
      confidence: 0.91,
      probabilities: { fix_here: 0.91, verify_or_spike: 0.06, escalate_upstream: 0.03 },
    },
    ...overrides,
  };
}

describe("TypeSafe AI / Jev primary triage cascade (axis-1to1)", () => {
  it("builds structured state with supporting artifacts and dynamically derives 1:1 questions", () => {
    const state = buildJevTriageState({
      phase: {
        id: "design",
        name: "Design",
        artifact_under_review: "Deliverable design document",
        core_question: "Does this solve intent proportionately?",
        guardrails: { ceiling: ["Intent settled"], floor: ["No regexes"] },
        self_filters: [{ name: "Proportionality", drop_if: "Enterprise bloat" }],
      },
      target: {
        id: "server",
        name: "Local Server",
        description: "Localhost server",
        proportionality_note: "Single-user localhost only",
      },
      artifactText: "# Design: Server\nBinds 0.0.0.0",
      supportingArtifacts: { "docs/sdlc/001/intent.md": "- **AC-001:** Bind 127.0.0.1 only." },
      finding: {
        id: "F-1",
        lens: "local-safety-isolation",
        location: "Line 2",
        issue: "Binds 0.0.0.0 instead of 127.0.0.1",
        evidence: "Binds 0.0.0.0",
        impact: "Exposes local server on LAN",
        resolution_criteria: "Bind strictly to 127.0.0.1",
      },
    });

    expect(state.target?.name).toBe("Local Server");
    expect(state.review_finding.evidence).toBe("Binds 0.0.0.0");
    expect(state.supporting_artifacts?.["docs/sdlc/001/intent.md"]).toContain("AC-001");

    const questions = buildJevTriageQuestions({ hasSupporting: true });
    expect(Object.keys(questions)).toEqual([
      "evidence_grounded",
      "axis_validity",
      "axis_severity",
      "axis_deferrability",
      "axis_resolution",
    ]);
    expect(questions.evidence_grounded.instructions).toContain("supporting_artifacts");
  });

  it("enforces asymmetric 0.80 floor for auto-drop and nit while settling clear 4-level severities", () => {
    const fix = decideTriageFromJev(makeAnswers());
    expect(fix.status).toBe("settled");
    expect(fix.disposition).toBe("fix");
    expect(fix.axes?.severity).toBe("major");

    // Borderline nit (0.74 < 0.80) escalates to System-2
    const borderlineNit = decideTriageFromJev(
      makeAnswers({
        axis_severity: {
          type: "choice",
          choice: "nit",
          confidence: 0.74,
          probabilities: { critical: 0.01, major: 0.05, minor: 0.2, nit: 0.74 },
        },
      }),
    );
    expect(borderlineNit.status).toBe("escalate_system2");
    expect(borderlineNit.escalationReasons[0]).toContain("< 0.8");

    // Decisive nit (0.91 >= 0.80) auto-drops without blocking
    const clearNit = decideTriageFromJev(
      makeAnswers({
        axis_severity: {
          type: "choice",
          choice: "nit",
          confidence: 0.91,
          probabilities: { critical: 0.01, major: 0.02, minor: 0.06, nit: 0.91 },
        },
      }),
    );
    expect(clearNit.status).toBe("settled");
    expect(clearNit.disposition).toBe("drop");
    expect(clearNit.axes?.severity).toBe("nit");

    // Borderline drop (0.74 < 0.80) escalates to System-2 (prevents T-12 style false drop)
    const borderlineDrop = decideTriageFromJev(
      makeAnswers({
        axis_validity: {
          type: "choice",
          choice: "drop",
          confidence: 0.74,
          probabilities: { valid: 0.21, downstream_drift: 0.05, drop: 0.74 },
        },
      }),
    );
    expect(borderlineDrop.status).toBe("escalate_system2");
    expect(borderlineDrop.escalationReasons[0]).toContain("< 0.8");

    // Decisive drop (0.95 >= 0.80) settles cleanly
    const clearDrop = decideTriageFromJev(
      makeAnswers({
        axis_validity: {
          type: "choice",
          choice: "drop",
          confidence: 0.95,
          probabilities: { valid: 0.03, downstream_drift: 0.02, drop: 0.95 },
        },
      }),
    );
    expect(clearDrop.status).toBe("settled");
    expect(clearDrop.disposition).toBe("drop");

    // Downstream drift settles at >= 0.70
    const downstream = decideTriageFromJev(
      makeAnswers({
        axis_validity: {
          type: "choice",
          choice: "downstream_drift",
          confidence: 0.78,
          probabilities: { valid: 0.02, downstream_drift: 0.78, drop: 0.2 },
        },
      }),
    );
    expect(downstream.status).toBe("settled");
    expect(downstream.disposition).toBe("defer");
  });

  it("escalates on ungrounded evidence, critical severity, or uncertain axis choices", () => {
    expect(
      decideTriageFromJev(makeAnswers({ evidence_grounded: { type: "noul", noul: 0.35 } })).status,
    ).toBe("escalate_system2");

    expect(
      decideTriageFromJev(
        makeAnswers({
          axis_severity: {
            type: "choice",
            choice: "major",
            confidence: 0.58,
            probabilities: { critical: 0.42, major: 0.58, minor: 0, nit: 0 },
          },
        }),
      ).status,
    ).toBe("escalate_system2");

    // Uncertain major vs minor (< 0.70) escalates to System-2
    expect(
      decideTriageFromJev(
        makeAnswers({
          axis_severity: {
            type: "choice",
            choice: "major",
            confidence: 0.55,
            probabilities: { critical: 0.02, major: 0.55, minor: 0.41, nit: 0.02 },
          },
        }),
      ).status,
    ).toBe("escalate_system2");

    expect(
      decideTriageFromJev(
        makeAnswers({
          axis_resolution: {
            type: "choice",
            choice: "fix_here",
            confidence: 0.52,
            probabilities: { fix_here: 0.52, verify_or_spike: 0.44, escalate_upstream: 0.04 },
          },
        }),
      ).status,
    ).toBe("escalate_system2");
  });

  it("writes --out handoff files, persists JSONL traces, merges with System-2, and fails safe on size/API errors", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "loop-jev-"));
    try {
      const artifact = path.join(tmp, "design.md");
      const intent = path.join(tmp, "intent.md");
      const outDir = path.join(tmp, "gate");
      const traceDir = path.join(tmp, "traces");
      fs.writeFileSync(artifact, "# Design\nSome artifact text.\n");
      fs.writeFileSync(intent, "# Intent\n- **AC-001:** Must stay local.\n");

      const findings = [
        {
          id: "F-1",
          lens: "local-safety-isolation",
          location: "Line 2",
          issue: "Minor clarity gap",
          evidence: "Some artifact text.",
          impact: "Small confusion",
          resolution_criteria: "Clarify sentence",
        },
        {
          id: "F-2",
          lens: "local-safety-isolation",
          location: "Line 2",
          issue: "Potential localhost escape",
          evidence: "Some artifact text.",
          impact: "LAN exposure",
          resolution_criteria: "Bind 127.0.0.1",
        },
      ];

      let call = 0;
      const mockClient = {
        systemOne: async () => {
          call += 1;
          return {
            model: "jev-mock",
            usage: { input_tokens: 100, output_tokens: 0 },
            answers:
              call === 1
                ? makeAnswers()
                : makeAnswers({
                    axis_severity: {
                      type: "choice",
                      choice: "critical",
                      confidence: 0.95,
                      probabilities: { critical: 0.95, major: 0.04, minor: 0.01, nit: 0 },
                    },
                  }),
          };
        },
      };

      const cascade = await triageFindingsWithJev({
        phaseId: "design",
        targetId: "server",
        artifactPath: artifact,
        supportingPaths: [intent],
        findings,
        mode: "cascade",
        outDir,
        traceDir,
        client: mockClient,
      });

      expect(cascade.fallbackReason).toBeNull();
      expect(cascade.settled).toHaveLength(1);
      expect(cascade.escalated).toHaveLength(1);
      expect(fs.existsSync(path.join(outDir, "jev-result.json"))).toBe(true);
      expect(fs.existsSync(path.join(outDir, "escalated-findings.json"))).toBe(true);
      expect(fs.readdirSync(traceDir).some((f) => f.endsWith("-design.jsonl"))).toBe(true);

      // Merge Jev settled (F-1) + System-2 judgment (F-2)
      const merged = mergeTriageJudgments({
        jevResult: cascade,
        system2Judgments: [
          {
            id: "F-2",
            axes: {
              validity: "valid",
              severity: "critical",
              deferrability: "block",
              resolution: "fix_here",
            },
            disposition: "fix",
            reason: "Verified critical localhost escape.",
          },
        ],
      });
      expect(merged.summary.total).toBe(2);
      expect(merged.summary.jevSettled).toBe(1);
      expect(merged.summary.sys2Judged).toBe(1);
      expect(merged.summary.missingEscalatedIds).toEqual([]);
      expect(merged.judgments.map((j) => `${j.id}:${j.disposition}:${j.source}`)).toEqual([
        "F-1:fix:jev:jev-mock",
        "F-2:fix:system2:triage-judge",
      ]);

      // Oversized artifact fails closed to System-2
      const tooLarge = await triageFindingsWithJev({
        phaseId: "design",
        targetId: "server",
        artifactPath: artifact,
        findings,
        maxStateChars: 10,
        traceDir: null,
        client: mockClient,
      });
      expect(tooLarge.fallbackReason).toContain("artifact_too_large");
      expect(tooLarge.settled).toEqual([]);
      expect(tooLarge.escalated).toHaveLength(2);

      // API failure defaults to explicit System-2 fallback (100% escalated, never silent drop)
      const failingClient = {
        systemOne: async () => {
          throw new Error("Simulated TypeSafe API outage");
        },
      };
      const fallback = await triageFindingsWithJev({
        phaseId: "design",
        targetId: "server",
        artifactPath: artifact,
        findings,
        traceDir: null,
        client: failingClient,
      });
      expect(fallback.fallbackReason).toContain("api_error");
      expect(fallback.settled).toEqual([]);
      expect(fallback.escalated).toHaveLength(2);

      // Strict mode throws explicitly
      await expect(
        triageFindingsWithJev({
          phaseId: "design",
          targetId: "server",
          artifactPath: artifact,
          findings: findings.slice(0, 1),
          throwOnError: true,
          traceDir: null,
          client: failingClient,
        }),
      ).rejects.toThrow("Simulated TypeSafe API outage");
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("loads thresholds dynamically from loop.yaml and sorts overflow descending by severity + block prob before truncating to 5", () => {
    const thresholds = loadTriageThresholds();
    expect(thresholds.CRITICAL_MAX_PROB).toBe(0.3);
    expect(thresholds.DROP_MIN_PROB).toBe(0.8);
    expect(thresholds.MAX_STATE_CHARS).toBe(64000);

    const entries = [
      {
        finding: { id: "F-nit", lens: "problem-value" },
        score: computeFindingPriorityScore(
          makeAnswers({
            axis_severity: {
              choice: "nit",
              probabilities: { critical: 0, major: 0, minor: 0.1, nit: 0.9 },
            },
            axis_deferrability: { choice: "defer", probabilities: { block: 0.05, defer: 0.95 } },
          }),
        ),
      },
      {
        finding: { id: "F-minor-defer", lens: "problem-value" },
        score: computeFindingPriorityScore(
          makeAnswers({
            axis_severity: {
              choice: "minor",
              probabilities: { critical: 0, major: 0.05, minor: 0.9, nit: 0.05 },
            },
            axis_deferrability: { choice: "defer", probabilities: { block: 0.1, defer: 0.9 } },
          }),
        ),
      },
      {
        finding: { id: "F-minor-block", lens: "problem-value" },
        score: computeFindingPriorityScore(
          makeAnswers({
            axis_severity: {
              choice: "minor",
              probabilities: { critical: 0, major: 0.05, minor: 0.9, nit: 0.05 },
            },
            axis_deferrability: { choice: "block", probabilities: { block: 0.9, defer: 0.1 } },
          }),
        ),
      },
      {
        finding: { id: "F-major-1", lens: "problem-value" },
        score: computeFindingPriorityScore(makeAnswers()),
      },
      {
        finding: { id: "F-major-2", lens: "problem-value" },
        score: computeFindingPriorityScore(makeAnswers()),
      },
      {
        finding: { id: "F-major-3", lens: "problem-value" },
        score: computeFindingPriorityScore(makeAnswers()),
      },
      {
        finding: { id: "F-critical", lens: "problem-value" },
        score: computeFindingPriorityScore(
          makeAnswers({
            axis_severity: {
              choice: "critical",
              probabilities: { critical: 0.95, major: 0.05, minor: 0, nit: 0 },
            },
          }),
        ),
      },
    ];

    const { kept, droppedOverflow } = truncateOverflowByLens(entries, 5);
    expect(kept).toHaveLength(5);
    expect(droppedOverflow.map((d) => d.id)).toEqual(["F-minor-defer", "F-nit"]);
    expect(kept.map((k) => k.finding.id)).toContain("F-critical");
    expect(kept.map((k) => k.finding.id)).toContain("F-minor-block");
  });
});
