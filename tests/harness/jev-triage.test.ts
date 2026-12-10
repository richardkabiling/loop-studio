import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  applyDedupeDecisions,
  buildJevTriageQuestions,
  buildJevTriageState,
  computeFindingPriorityScore,
  decideTriageFromJev,
  loadTriageThresholds,
  normalizeFindingIds,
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
        proportionality_notes: ["Single-user localhost only"],
      },
      repoProportionalityNotes: ["Solo-maintained local developer tooling."],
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
    expect(state.target?.proportionality_notes).toEqual(["Single-user localhost only"]);
    expect(state.proportionality).toEqual({
      repo: ["Solo-maintained local developer tooling."],
      phase: null,
      target: ["Single-user localhost only"],
    });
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

  it("settles 100% of Jev answers via direct argmax while emitting non-blocking confidence/grounding warnings", () => {
    const fix = decideTriageFromJev(makeAnswers());
    expect(fix.status).toBe("settled");
    expect(fix.disposition).toBe("fix");
    expect(fix.axes?.severity).toBe("major");
    expect(fix.warnings).toEqual([]);
    expect(fix.escalationReasons).toEqual([]);

    // Borderline nit (0.74 < 0.80) settles via argmax with non-blocking warning (no System-2 escalation)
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
    expect(borderlineNit.status).toBe("settled");
    expect(borderlineNit.disposition).toBe("drop");
    expect(borderlineNit.escalationReasons).toEqual([]);
    expect(borderlineNit.warnings[0]).toContain("< 0.8");

    // Decisive nit (0.91 >= 0.80) auto-drops cleanly with zero warnings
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
    expect(clearNit.warnings).toEqual([]);

    // Borderline drop (0.74 < 0.80) settles via argmax with warning (no System-2 escalation)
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
    expect(borderlineDrop.status).toBe("settled");
    expect(borderlineDrop.disposition).toBe("drop");
    expect(borderlineDrop.warnings[0]).toContain("< 0.8");

    // Downstream drift settles cleanly to defer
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
    expect(downstream.warnings).toEqual([]);
  });

  it("logs warnings instead of escalating on ungrounded evidence, critical severity, or uncertain axis choices", () => {
    const ungrounded = decideTriageFromJev(
      makeAnswers({ evidence_grounded: { type: "noul", noul: 0.35 } }),
    );
    expect(ungrounded.status).toBe("settled");
    expect(ungrounded.warnings.some((w) => w.includes("evidence_grounded"))).toBe(true);

    const elevatedCrit = decideTriageFromJev(
      makeAnswers({
        axis_severity: {
          type: "choice",
          choice: "major",
          confidence: 0.58,
          probabilities: { critical: 0.42, major: 0.58, minor: 0, nit: 0 },
        },
      }),
    );
    expect(elevatedCrit.status).toBe("settled");
    expect(elevatedCrit.axes?.severity).toBe("major");
    expect(elevatedCrit.warnings.some((w) => w.includes("axis_severity.critical"))).toBe(true);

    // Already-critical findings must not emit the redundant elevated critical-hazard warning
    const alreadyCrit = decideTriageFromJev(
      makeAnswers({
        axis_severity: {
          type: "choice",
          choice: "critical",
          confidence: 0.95,
          probabilities: { critical: 0.95, major: 0.04, minor: 0.01, nit: 0 },
        },
      }),
    );
    expect(alreadyCrit.axes?.severity).toBe("critical");
    expect(alreadyCrit.warnings).toEqual([]);

    const uncertainMajor = decideTriageFromJev(
      makeAnswers({
        axis_severity: {
          type: "choice",
          choice: "major",
          confidence: 0.55,
          probabilities: { critical: 0.02, major: 0.55, minor: 0.41, nit: 0.02 },
        },
      }),
    );
    expect(uncertainMajor.status).toBe("settled");
    expect(uncertainMajor.warnings.some((w) => w.includes("axis_severity.major"))).toBe(true);

    const uncertainRes = decideTriageFromJev(
      makeAnswers({
        axis_resolution: {
          type: "choice",
          choice: "fix_here",
          confidence: 0.52,
          probabilities: { fix_here: 0.52, verify_or_spike: 0.44, escalate_upstream: 0.04 },
        },
      }),
    );
    expect(uncertainRes.status).toBe("settled");
    expect(uncertainRes.disposition).toBe("fix");
    expect(uncertainRes.warnings.some((w) => w.includes("axis_resolution.fix_here"))).toBe(true);
  });

  it("settles all findings in primary mode, writes --out handoff & traces, and uses System-2 strictly as hard fallback", async () => {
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

      const primary = await triageFindingsWithJev({
        phaseId: "design",
        targetId: "server",
        artifactPath: artifact,
        supportingPaths: [intent],
        findings,
        mode: "primary",
        outDir,
        traceDir,
        client: mockClient,
      });

      expect(primary.fallbackReason).toBeNull();
      expect(primary.settled).toHaveLength(2);
      expect(primary.escalated).toHaveLength(0);
      expect(primary.warningCount).toBe(0);
      expect(primary.settled[1]?.axes?.severity).toBe("critical");
      expect(primary.settled[1]?.warnings).toEqual([]);
      expect(fs.existsSync(path.join(outDir, "jev-result.json"))).toBe(true);
      expect(fs.existsSync(path.join(outDir, "escalated-findings.json"))).toBe(true);
      expect(fs.readdirSync(traceDir).some((f) => f.endsWith("-design.jsonl"))).toBe(true);

      // Route Jev-only settled judgments cleanly (no System-2 required)
      const merged = mergeTriageJudgments({ jevResult: primary });
      expect(merged.summary.total).toBe(2);
      expect(merged.summary.jevSettled).toBe(2);
      expect(merged.summary.sys2Judged).toBe(0);
      expect(merged.summary.missingEscalatedIds).toEqual([]);
      expect(merged.judgments.map((j) => `${j.id}:${j.disposition}:${j.source}`)).toEqual([
        "F-1:fix:jev:jev-mock",
        "F-2:fix:jev:jev-mock",
      ]);

      // Oversized artifact triggers hard fallback to System-2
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

      // API failure triggers hard fallback to System-2 (100% escalated, never silent drop)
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

      // Explicit system2-only mode triggers hard fallback
      const forcedSys2 = await triageFindingsWithJev({
        phaseId: "design",
        targetId: "server",
        artifactPath: artifact,
        findings,
        mode: "system2-only",
        traceDir: null,
        client: mockClient,
      });
      expect(forcedSys2.fallbackReason).toBe("mode_system2_only");
      expect(forcedSys2.escalated).toHaveLength(2);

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
    expect(thresholds.EVIDENCE_MIN_PROB).toBe(0.5);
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

  it("preserves optional additive provenance fields through dedupe and triage outputs without altering local-gate findings", async () => {
    const provenanceA = {
      source_gate: "distributed",
      source_kind: "review_comment",
      actor_type: "external",
      external_id: "PRRC_101",
      updated_at: "2026-12-09T10:00:00Z",
      thread_id: "PRRT_1",
    };
    const provenanceB = {
      source_gate: "distributed",
      source_kind: "review_summary",
      actor_type: "external",
      external_id: "PRR_202",
      updated_at: "2026-12-09T10:05:00Z",
      thread_id: null,
    };

    const findings = [
      {
        id: "PR-1",
        lens: "distributed-pr-review",
        location: "src/app.ts#L10",
        issue: "Missing null check",
        evidence: "Some artifact text.",
        impact: "Crash on empty input",
        resolution_criteria: "Guard null input",
        ...provenanceA,
      },
      {
        id: "PR-2",
        lens: "distributed-pr-review",
        location: "src/app.ts#L10",
        issue: "Null check absent",
        evidence: "Some artifact text.",
        impact: "Crash on empty input",
        resolution_criteria: "Guard null input",
        ...provenanceB,
      },
    ];

    const deduped = applyDedupeDecisions(findings, {
      "prior_dup_PR-2": { type: "noul", noul: 0.95 },
    });
    expect(deduped.canonicalFindings).toHaveLength(1);
    expect(deduped.canonicalFindings[0]).toMatchObject(provenanceA);
    expect(deduped.canonicalFindings[0]?.mergedDuplicates?.[0]).toMatchObject(provenanceB);

    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "loop-jev-prov-"));
    try {
      const artifact = path.join(tmp, "design.md");
      fs.writeFileSync(artifact, "# Design\nSome artifact text.\n");

      const mockClient = {
        systemOne: async (req: { questions: Record<string, unknown> }) => {
          if ("prior_dup_PR-2" in req.questions) {
            return {
              model: "jev-mock",
              usage: { input_tokens: 50, output_tokens: 0 },
              answers: { "prior_dup_PR-2": { type: "noul", noul: 0.95 } },
            };
          }
          return {
            model: "jev-mock",
            usage: { input_tokens: 80, output_tokens: 0 },
            answers: makeAnswers(),
          };
        },
      };

      const res = await triageFindingsWithJev({
        phaseId: "design",
        artifactPath: artifact,
        findings,
        dedupe: true,
        traceDir: null,
        client: mockClient,
      });

      expect(res.settled).toHaveLength(1);
      expect(res.settled[0]).toMatchObject({ id: "PR-1", disposition: "fix", ...provenanceA });
      expect(res.records[0]).toMatchObject({ id: "PR-1", ...provenanceA });

      // Local-gate findings without provenance do not gain undefined provenance keys
      const localRes = await triageFindingsWithJev({
        phaseId: "design",
        artifactPath: artifact,
        findings: [
          {
            id: "L-1",
            lens: "local-safety-isolation",
            location: "Line 1",
            issue: "Minor gap",
            evidence: "Some artifact text.",
            impact: "Low",
            resolution_criteria: "Fix",
          },
        ],
        traceDir: null,
        client: mockClient,
      });
      expect("source_gate" in (localRes.settled[0] || {})).toBe(false);
      expect("thread_id" in (localRes.settled[0] || {})).toBe(false);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("synthesizes unique finding IDs when id is missing or duplicated before dedupe and triage", async () => {
    const normalized = normalizeFindingIds([
      {
        lens: "a",
        location: "L1",
        issue: "one",
        evidence: "x",
        impact: "y",
        resolution_criteria: "z",
      },
      {
        finding_id: "F-custom",
        lens: "b",
        location: "L2",
        issue: "two",
        evidence: "x",
        impact: "y",
        resolution_criteria: "z",
      },
      {
        id: "F-custom",
        lens: "c",
        location: "L3",
        issue: "three",
        evidence: "x",
        impact: "y",
        resolution_criteria: "z",
      },
    ]);
    expect(normalized.map((f) => f.id)).toEqual(["F-1", "F-custom", "F-custom-2"]);

    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "loop-jev-ids-"));
    try {
      const artifact = path.join(tmp, "design.md");
      const traceDir = path.join(tmp, "traces");
      fs.writeFileSync(artifact, "# Design\nSome artifact text.\n");

      const mockClient = {
        systemOne: async (req: { questions: Record<string, unknown> }) => {
          if ("prior_dup_F-custom" in req.questions) {
            return {
              model: "jev-mock",
              usage: { input_tokens: 40, output_tokens: 0 },
              answers: {
                "prior_dup_F-custom": { type: "noul", noul: 0.05 },
                "prior_dup_F-custom-2": { type: "noul", noul: 0.05 },
              },
            };
          }
          return {
            model: "jev-mock",
            usage: { input_tokens: 50, output_tokens: 0 },
            answers: makeAnswers(),
          };
        },
      };

      const rawInputs = [
        {
          lens: "a",
          location: "L1",
          issue: "one",
          evidence: "x",
          impact: "y",
          resolution_criteria: "z",
        },
        {
          id: "F-custom",
          lens: "b",
          location: "L2",
          issue: "two",
          evidence: "x",
          impact: "y",
          resolution_criteria: "z",
        },
        {
          id: "F-custom",
          lens: "c",
          location: "L3",
          issue: "three",
          evidence: "x",
          impact: "y",
          resolution_criteria: "z",
        },
      ];
      const res = await triageFindingsWithJev({
        phaseId: "design",
        artifactPath: artifact,
        findings: rawInputs,
        dedupe: true,
        traceDir,
        client: mockClient,
      });

      expect(res.settled.map((s: { id: string }) => s.id)).toEqual([
        "F-1",
        "F-custom",
        "F-custom-2",
      ]);
      expect(
        res.records.every((r: { id?: string }) => typeof r.id === "string" && r.id.length > 0),
      ).toBe(true);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("evaluates findings with bounded concurrency in exact workingFindings order and aborts atomically on api_error", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "loop-jev-conc-"));
    try {
      const artifact = path.join(tmp, "design.md");
      const traceDir = path.join(tmp, "traces");
      fs.writeFileSync(artifact, "# Design\nSome artifact text.\n");

      const findings = [1, 2, 3, 4, 5, 6].map((n) => ({
        id: `F-${n}`,
        lens: n <= 3 ? "local-safety-isolation" : "architecture-boundaries",
        location: `Line ${n}`,
        issue: `Issue ${n}`,
        evidence: "Some artifact text.",
        impact: "Impact",
        resolution_criteria: "Fix",
      }));

      let inFlight = 0;
      let maxInFlight = 0;
      const delays: Record<string, number> = {
        "Line 1": 50,
        "Line 2": 10,
        "Line 3": 35,
        "Line 4": 5,
        "Line 5": 25,
        "Line 6": 15,
      };

      const orderedClient = {
        systemOne: async (req: { state: { review_finding: { location: string } } }) => {
          inFlight += 1;
          if (inFlight > maxInFlight) maxInFlight = inFlight;
          const loc = req.state.review_finding.location;
          await new Promise((resolve) => setTimeout(resolve, delays[loc] ?? 10));
          inFlight -= 1;
          return {
            model: "jev-mock",
            usage: { input_tokens: 50, output_tokens: 0 },
            answers: makeAnswers(),
          };
        },
      };

      const res = await triageFindingsWithJev({
        phaseId: "design",
        artifactPath: artifact,
        findings,
        concurrency: 2,
        traceDir: null,
        client: orderedClient,
      });

      expect(maxInFlight).toBe(2);
      expect(res.settled.map((s: { id: string }) => s.id)).toEqual([
        "F-1",
        "F-2",
        "F-3",
        "F-4",
        "F-5",
        "F-6",
      ]);
      expect(res.records.map((r: { id: string }) => r.id)).toEqual([
        "F-1",
        "F-2",
        "F-3",
        "F-4",
        "F-5",
        "F-6",
      ]);

      // Atomic api_error abort: F-2 fails fast, F-1 in-flight settles, F-3..F-6 are NOT dispatched
      const dispatched: string[] = [];
      const abortClient = {
        systemOne: async (req: { state: { review_finding: { location: string } } }) => {
          const loc = req.state.review_finding.location;
          dispatched.push(loc);
          if (loc === "Line 2") {
            await new Promise((resolve) => setTimeout(resolve, 10));
            throw new Error("boom-rate-limit");
          }
          await new Promise((resolve) => setTimeout(resolve, 40));
          return {
            model: "jev-mock",
            usage: { input_tokens: 50, output_tokens: 0 },
            answers: makeAnswers(),
          };
        },
      };

      const aborted = await triageFindingsWithJev({
        phaseId: "design",
        artifactPath: artifact,
        findings,
        concurrency: 2,
        traceDir,
        client: abortClient,
      });

      expect(aborted.fallbackReason).toContain("api_error: boom-rate-limit");
      expect(aborted.settled).toEqual([]);
      expect(aborted.escalated.map((f: { id: string }) => f.id)).toEqual([
        "F-1",
        "F-2",
        "F-3",
        "F-4",
        "F-5",
        "F-6",
      ]);
      // Only the initial 2 concurrent slots should have been dispatched before abort
      expect(dispatched).toEqual(["Line 1", "Line 2"]);
      // Partial trace for F-1 (which settled while in-flight) is recorded and written
      expect(aborted.records.map((r: { id: string }) => r.id)).toEqual(["F-1"]);
      expect(aborted.traceFile).toBeTruthy();
      expect(fs.readdirSync(traceDir).some((f) => f.endsWith("-design.jsonl"))).toBe(true);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
