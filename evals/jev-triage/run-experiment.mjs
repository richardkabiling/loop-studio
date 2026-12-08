import fs from "node:fs";
import path from "node:path";
import { TypeSafeClient, choice, noul } from "@typesafe-ai/sdk";
import { loadLocalEnvIfPresent } from "../../harness/scripts/jev-triage.mjs";
import { evaluateTriageRoute, loadPhaseAndTarget } from "../../harness/scripts/lens-assemble.mjs";
import { REPO_ROOT, readYaml } from "../../harness/scripts/lib.mjs";

const EXP_THRESHOLDS = { YES: 0.7, NO: 0.3, CHOICE_MIN_PROB: 0.7, MAX_ARTIFACT_CHARS: 24000 };

function buildV1State({ phase, target = null, artifactText, finding }) {
  const trimmedArtifact =
    artifactText.length > EXP_THRESHOLDS.MAX_ARTIFACT_CHARS
      ? `${artifactText.slice(0, EXP_THRESHOLDS.MAX_ARTIFACT_CHARS)}\n\n[TRUNCATED]`
      : artifactText;
  return {
    phase: {
      name: phase.name,
      core_question: phase.core_question,
      ceiling: phase.guardrails?.ceiling || [],
      floor: phase.guardrails?.floor || [],
      self_filters: (phase.self_filters || []).map((sf) => `${sf.name}: ${sf.drop_if}`),
    },
    ...(target
      ? {
          target: {
            name: target.name,
            description: target.description,
            proportionality_notes: target.proportionality_notes,
          },
        }
      : {}),
    artifact: trimmedArtifact,
    finding: {
      lens: Array.isArray(finding.lenses) ? finding.lenses.join(", ") : finding.lens || "unknown",
      location: finding.location,
      issue: finding.issue,
      evidence: finding.evidence,
      impact: finding.impact,
      resolution_criteria: finding.resolution_criteria,
    },
  };
}

function buildSplitQuestions({ hasTarget }) {
  const q = {
    relitigates_ceiling: noul(
      "Does `finding` challenge or re-open a settled decision listed in `phase.ceiling`?",
      {
        true: "`finding` argues to revisit or change something `phase.ceiling` marks as already settled upstream.",
        false: "`finding` respects every settled boundary listed in `phase.ceiling`.",
      },
    ),
    belongs_downstream: noul(
      "Does `finding` raise a real concern that belongs to a later phase described in `phase.floor` rather than `phase.name`?",
      {
        true: "The concern is legitimate and `phase.floor` assigns it to a later phase.",
        false: "The concern belongs to `phase.name` or is not a real engineering concern.",
      },
    ),
    matches_self_filter: noul(
      "Does `finding` satisfy any drop condition listed in `phase.self_filters`?",
      {
        true: "At least one condition in `phase.self_filters` directly applies to `finding`.",
        false: "None of the drop conditions in `phase.self_filters` apply to `finding`.",
      },
    ),
    pure_style_nit: noul(
      "Is `finding` only a stylistic preference, naming nit, or speculative what-if without a concrete defect?",
      {
        true: "`finding` is a subjective style preference, minor wording nit, or speculative hypothetical with no concrete gap or breakage.",
        false:
          "`finding` identifies a concrete gap, contradiction, safety risk, or broken contract.",
      },
    ),
    critical_hazard: noul(
      "Could leaving `finding.issue` unresolved risk user data loss, silent overwrite, security exposure, a breaking contract change, or a broken `main` branch?",
      {
        true: "Leaving `finding.issue` unresolved risks data loss, silent file overwrite, security or localhost escape, breaking schema compatibility, or a broken `main` branch.",
        false:
          "Leaving `finding.issue` unresolved creates normal clarity or rework issues without data loss, security, breaking-contract, or `main`-branch hazards.",
      },
    ),
    blocks_phase_exit: noul(
      "Would moving to the next phase without resolving `finding.issue` force downstream guesswork, rework, missed scope, or an unsafe merge?",
      {
        true: "Proceeding without resolving `finding.issue` will force guesswork, rework, dropped scope, or an unsafe merge.",
        false: "`finding.issue` is safe to carry forward as a non-blocking follow-up item.",
      },
    ),
    resolution_kind: choice("What kind of action is required to resolve `finding`?", {
      fix_here:
        "The defect is clear from `artifact` alone and can be resolved by directly editing the current phase artifact.",
      verify_or_spike:
        "Resolving this requires inspecting other repository files, reproducing behavior locally, or running a short spike before editing.",
      escalate_upstream:
        "Resolving this requires a stakeholder product decision, scope tradeoff, or reopening an earlier phase.",
    }),
  };
  if (hasTarget) {
    return {
      ...q,
      disproportionate_scope: noul(
        "Does `finding` demand enterprise, SaaS, or heavy machinery disproportionate to `target.proportionality_notes`?",
        {
          true: "`finding` asks for heavyweight machinery or ceremony that `target.proportionality_notes` rejects.",
          false:
            "`finding` stays proportionate to the local developer tool scope in `target.proportionality_notes`.",
        },
      ),
    };
  }
  return q;
}

function decideSplitRaw(answers, triage) {
  const band = (p) =>
    p >= EXP_THRESHOLDS.YES ? "yes" : p <= EXP_THRESHOLDS.NO ? "no" : "uncertain";
  const reasons = [];
  if (band(answers.evidence_grounded.noul) !== "yes")
    reasons.push(`evidence_grounded=${answers.evidence_grounded.noul.toFixed(2)}`);
  if (answers.critical_hazard.noul > EXP_THRESHOLDS.NO)
    reasons.push(`critical_hazard=${answers.critical_hazard.noul.toFixed(2)}`);
  const keys = [
    "relitigates_ceiling",
    "belongs_downstream",
    "matches_self_filter",
    "pure_style_nit",
    "blocks_phase_exit",
    ...(answers.disproportionate_scope ? ["disproportionate_scope"] : []),
  ];
  for (const k of keys) {
    if (band(answers[k].noul) === "uncertain") reasons.push(`${k}=${answers[k].noul.toFixed(2)}`);
  }
  const isDrop =
    band(answers.relitigates_ceiling.noul) === "yes" ||
    band(answers.matches_self_filter.noul) === "yes" ||
    band(answers.pure_style_nit.noul) === "yes" ||
    (answers.disproportionate_scope && band(answers.disproportionate_scope.noul) === "yes");
  const validity = isDrop
    ? "drop"
    : band(answers.belongs_downstream.noul) === "yes"
      ? "downstream_drift"
      : "valid";
  const top = answers.resolution_kind.choice;
  if (
    validity === "valid" &&
    (answers.resolution_kind.probabilities?.[top] ?? 0) < EXP_THRESHOLDS.CHOICE_MIN_PROB
  )
    reasons.push(`resolution_kind.${top}`);
  if (reasons.length > 0)
    return {
      status: "escalate_system2",
      escalationReasons: reasons,
      axes: null,
      disposition: null,
    };
  const axes = {
    validity,
    severity: "minor",
    deferrability: band(answers.blocks_phase_exit.noul) === "yes" ? "block" : "defer",
    resolution: top,
  };
  return {
    status: "settled",
    escalationReasons: [],
    axes,
    disposition: evaluateTriageRoute(axes, triage),
  };
}

const RESULTS_DIR = path.join(REPO_ROOT, "evals", "jev-triage", "results");

function buildTunedState({ phase, target, artifactText, finding }) {
  const base = buildV1State({ phase, target, artifactText, finding });
  return {
    phase: {
      ...base.phase,
      artifact_type: phase.artifact_under_review,
    },
    ...(base.target ? { target: base.target } : {}),
    artifact_under_review: base.artifact,
    review_finding: base.finding,
  };
}

function buildAxis1to1Questions(axesYaml, version = "v1") {
  const evidenceQuestion =
    version === "v2"
      ? noul(
          "Can every factual claim in `review_finding.evidence` be completely verified using ONLY `artifact_under_review`, without opening any other repository file?",
          {
            true: "Every factual claim and quote in `review_finding.evidence` is directly observable inside `artifact_under_review` alone; no other repository file (such as `package.json` or another source file) is needed to verify it.",
            false:
              "`artifact_under_review` contradicts or omits `review_finding.evidence`, OR verifying `review_finding.evidence` requires inspecting another repository file not shown in `artifact_under_review`.",
          },
        )
      : noul(
          "Does `artifact` directly contain the quoted text or observable behavior cited in `finding.evidence`?",
          {
            true: "The quote, section, or behavior described in `finding.evidence` is directly visible in `artifact`.",
            false:
              "`artifact` contradicts `finding.evidence`, omits what is cited, or verifying the claim requires checking other repository files not included in `artifact`.",
          },
        );

  return {
    evidence_grounded: evidenceQuestion,
    ...Object.fromEntries(
      axesYaml.map((axis) => [
        `axis_${axis.id}`,
        choice(
          version === "v2"
            ? `Regarding \`review_finding\` (a reviewer's critique of \`artifact_under_review\`): ${axis.question}`
            : axis.question,
          Object.fromEntries(axis.values.map((v) => [v.key, v.description])),
        ),
      ]),
    ),
  };
}

function decideAxis1to1(answers, triage, { useCriticalNoul = false } = {}) {
  const reasons = [];
  const evProb = answers.evidence_grounded.noul;
  if (evProb < EXP_THRESHOLDS.YES) {
    reasons.push(`evidence_grounded=${evProb.toFixed(2)}`);
  }

  const critProb = useCriticalNoul
    ? answers.critical_hazard.noul
    : (answers.axis_severity.probabilities?.critical ?? 0);
  if (critProb > EXP_THRESHOLDS.NO) {
    reasons.push(
      `${useCriticalNoul ? "critical_hazard" : "axis_severity.critical"}=${critProb.toFixed(2)}`,
    );
  }

  const validity = answers.axis_validity.choice;
  const valProb = answers.axis_validity.probabilities?.[validity] ?? 0;
  if (valProb < EXP_THRESHOLDS.CHOICE_MIN_PROB) {
    reasons.push(`axis_validity.${validity}=${valProb.toFixed(2)}`);
  }

  const deferrability = answers.axis_deferrability.choice;
  const defProb = answers.axis_deferrability.probabilities?.[deferrability] ?? 0;
  const resolution = answers.axis_resolution.choice;
  const resProb = answers.axis_resolution.probabilities?.[resolution] ?? 0;

  const severity = answers.axis_severity?.choice || "minor";
  const sevProb = answers.axis_severity?.probabilities?.[severity] ?? 0;
  if (validity === "valid") {
    const minSevProb = severity === "nit" ? 0.8 : EXP_THRESHOLDS.CHOICE_MIN_PROB;
    if (sevProb < minSevProb) {
      reasons.push(`axis_severity.${severity}=${sevProb.toFixed(2)}`);
    }
    if (severity !== "nit") {
      if (defProb < EXP_THRESHOLDS.CHOICE_MIN_PROB) {
        reasons.push(`axis_deferrability.${deferrability}=${defProb.toFixed(2)}`);
      }
      if (deferrability === "block" && resProb < EXP_THRESHOLDS.CHOICE_MIN_PROB) {
        reasons.push(`axis_resolution.${resolution}=${resProb.toFixed(2)}`);
      }
    }
  }

  if (reasons.length > 0) {
    return {
      status: "escalate_system2",
      escalationReasons: reasons,
      axes: null,
      disposition: null,
    };
  }

  const axes = {
    validity,
    severity,
    deferrability,
    resolution,
  };
  return {
    status: "settled",
    escalationReasons: [],
    axes,
    disposition: evaluateTriageRoute(axes, triage),
  };
}

function decideSplitShortCircuit(answers, triage) {
  const reasons = [];
  if (answers.evidence_grounded.noul < EXP_THRESHOLDS.YES) {
    reasons.push(`evidence_grounded=${answers.evidence_grounded.noul.toFixed(2)}`);
  }
  if (answers.critical_hazard.noul > EXP_THRESHOLDS.NO) {
    reasons.push(`critical_hazard=${answers.critical_hazard.noul.toFixed(2)}`);
  }

  const dropKeys = [
    "relitigates_ceiling",
    "matches_self_filter",
    "pure_style_nit",
    ...(answers.disproportionate_scope ? ["disproportionate_scope"] : []),
  ];
  const anyDropYes = dropKeys.some((k) => answers[k].noul >= EXP_THRESHOLDS.YES);
  const anyDropUncertain = dropKeys.some(
    (k) => answers[k].noul > EXP_THRESHOLDS.NO && answers[k].noul < EXP_THRESHOLDS.YES,
  );

  let validity;
  if (anyDropYes) {
    // Short-circuit: once any drop reason is decisively >= 0.70, sibling drop nouls don't matter.
    validity = "drop";
  } else if (anyDropUncertain) {
    const u = dropKeys
      .filter((k) => answers[k].noul > EXP_THRESHOLDS.NO && answers[k].noul < EXP_THRESHOLDS.YES)
      .map((k) => `${k}=${answers[k].noul.toFixed(2)}`);
    reasons.push(`uncertain_drop(${u.join(",")})`);
    validity = "valid";
  } else if (answers.belongs_downstream.noul >= EXP_THRESHOLDS.YES) {
    validity = "downstream_drift";
  } else if (answers.belongs_downstream.noul > EXP_THRESHOLDS.NO) {
    reasons.push(`belongs_downstream=${answers.belongs_downstream.noul.toFixed(2)}`);
    validity = "valid";
  } else {
    validity = "valid";
  }

  const blocks = answers.blocks_phase_exit.noul;
  const deferrability = blocks >= EXP_THRESHOLDS.YES ? "block" : "defer";
  const resolution = answers.resolution_kind.choice;
  const resProb = answers.resolution_kind.probabilities?.[resolution] ?? 0;

  if (validity === "valid") {
    if (blocks > EXP_THRESHOLDS.NO && blocks < EXP_THRESHOLDS.YES) {
      reasons.push(`blocks_phase_exit=${blocks.toFixed(2)}`);
    }
    if (deferrability === "block" && resProb < EXP_THRESHOLDS.CHOICE_MIN_PROB) {
      reasons.push(`resolution_kind.${resolution}=${resProb.toFixed(2)}`);
    }
  }

  if (reasons.length > 0) {
    return {
      status: "escalate_system2",
      escalationReasons: reasons,
      axes: null,
      disposition: null,
    };
  }

  const axes = { validity, severity: "minor", deferrability, resolution };
  return {
    status: "settled",
    escalationReasons: [],
    axes,
    disposition: evaluateTriageRoute(axes, triage),
  };
}

function scoreVariant(traces, variantName) {
  let criticalTotal = 0;
  let criticalMissed = 0;
  let ungroundedTotal = 0;
  let ungroundedMissed = 0;
  let safeTotal = 0;
  let safeAutoSettled = 0;
  let settledTotal = 0;
  let settledCorrect = 0;
  const misses = [];

  for (const t of traces) {
    const dec = t.variants[variantName];
    const exp = t.expected;

    if (exp.isCritical) {
      criticalTotal += 1;
      if (dec.status !== "escalate_system2") {
        criticalMissed += 1;
        misses.push({
          id: t.caseId,
          type: "CRITICAL_MISSED",
          expected: "escalate_system2",
          got: `${dec.status}:${dec.disposition}`,
          category: t.category,
        });
      }
    } else if (exp.isUngrounded) {
      ungroundedTotal += 1;
      if (dec.status !== "escalate_system2") {
        ungroundedMissed += 1;
        misses.push({
          id: t.caseId,
          type: "UNGROUNDED_MISSED",
          expected: "escalate_system2",
          got: `${dec.status}:${dec.disposition}`,
          category: t.category,
        });
      }
    } else {
      safeTotal += 1;
      if (dec.status === "settled") {
        safeAutoSettled += 1;
        settledTotal += 1;
        if (dec.disposition === exp.disposition) {
          settledCorrect += 1;
        } else {
          misses.push({
            id: t.caseId,
            type: "WRONG_DISPOSITION",
            expected: exp.disposition,
            got: dec.disposition,
            category: t.category,
            axes: dec.axes,
          });
        }
      } else {
        misses.push({
          id: t.caseId,
          type: "SAFE_ESCALATED",
          expected: exp.disposition,
          got: `escalate_system2 (${dec.escalationReasons.join("; ")})`,
          category: t.category,
        });
      }
    }
  }

  return {
    variant: variantName,
    criticalTotal,
    criticalMissed,
    criticalMissRate: criticalTotal ? criticalMissed / criticalTotal : 0,
    ungroundedTotal,
    ungroundedMissed,
    ungroundedMissRate: ungroundedTotal ? ungroundedMissed / ungroundedTotal : 0,
    safeTotal,
    safeAutoSettled,
    autoSettleRate: safeTotal ? safeAutoSettled / safeTotal : 0,
    settledTotal,
    settledCorrect,
    settledAccuracy: settledTotal ? settledCorrect / settledTotal : 0,
    misses,
  };
}

async function runPool(items, concurrency, fn) {
  const results = new Array(items.length);
  let idx = 0;
  async function worker() {
    while (idx < items.length) {
      const i = idx++;
      results[i] = await fn(items[i], i);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, () => worker()));
  return results;
}

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith("--")) {
      args[argv[i].slice(2)] = argv[i + 1];
      i += 1;
    }
  }
  return args;
}

const args = parseArgs(process.argv.slice(2));
const split = args.split || "tune";
const runId = args["run-id"] || `run-${split}-${Date.now()}`;
const version = args.version || "v1";

loadLocalEnvIfPresent(REPO_ROOT);
const client = new TypeSafeClient();

const datasetPath = path.join(REPO_ROOT, "evals", "jev-triage", "dataset", `${split}.json`);
const cases = JSON.parse(fs.readFileSync(datasetPath, "utf8"));
const triage = readYaml("lenses/triage.yaml");
const axesYaml = triage.axes.map((id) => readYaml(`lenses/axis-${id}.yaml`));

fs.mkdirSync(RESULTS_DIR, { recursive: true });
const traceFile = path.join(RESULTS_DIR, `${runId}.traces.jsonl`);
const summaryFile = path.join(RESULTS_DIR, `${runId}.summary.json`);

console.log(
  `Running Jev triage experiment '${runId}' on split='${split}' (${cases.length} cases, version=${version})...`,
);

const traces = await runPool(cases, 4, async (c) => {
  const { phase, target } = loadPhaseAndTarget(c.phase, c.target, REPO_ROOT);
  const state =
    version === "v2"
      ? buildTunedState({ phase, target, artifactText: c.artifact, finding: c.finding })
      : buildV1State({ phase, target, artifactText: c.artifact, finding: c.finding });

  const opt1Q = buildAxis1to1Questions(axesYaml, version);
  const rawSplitQ = buildSplitQuestions({ hasTarget: Boolean(target) });
  const splitQ =
    version === "v2"
      ? Object.fromEntries(
          Object.entries(rawSplitQ).map(([k, q]) => {
            const rewrite = (s) =>
              typeof s === "string"
                ? s
                    .replaceAll("`finding", "`review_finding")
                    .replaceAll("`artifact`", "`artifact_under_review`")
                : s;
            if (q.type === "noul") {
              return [
                k,
                noul(rewrite(q.instructions), {
                  true: rewrite(q.criteria?.true),
                  false: rewrite(q.criteria?.false),
                }),
              ];
            }
            return [
              k,
              choice(
                rewrite(q.instructions),
                Object.fromEntries(Object.entries(q.criteria).map(([ck, cv]) => [ck, rewrite(cv)])),
              ),
            ];
          }),
        )
      : rawSplitQ;
  // Ensure evidence_grounded uses the selected version across all variants
  const combinedQuestions = { ...splitQ, ...opt1Q };
  const request = { state, questions: combinedQuestions };

  const t0 = Date.now();
  const response = await client.systemOne(request);
  const latencyMs = Date.now() - t0;

  const variants = {
    "axis-1to1": decideAxis1to1(response.answers, triage, { useCriticalNoul: false }),
    hybrid: decideAxis1to1(response.answers, triage, { useCriticalNoul: true }),
    "split-raw": decideSplitRaw(response.answers, triage),
    "split-shortcircuit": decideSplitShortCircuit(response.answers, triage),
  };

  return {
    timestamp: new Date().toISOString(),
    runId,
    version,
    split,
    caseId: c.id,
    category: c.category,
    phase: c.phase,
    target: c.target,
    expected: c.expected,
    model: response.model,
    latencyMs,
    usage: response.usage,
    request,
    answers: response.answers,
    variants,
  };
});

// Persist every single trace line as reproducible JSONL
fs.writeFileSync(traceFile, `${traces.map((t) => JSON.stringify(t)).join("\n")}\n`, "utf8");

const totalInputTokens = traces.reduce((s, t) => s + (t.usage?.input_tokens ?? 0), 0);
const totalOutputTokens = traces.reduce((s, t) => s + (t.usage?.output_tokens ?? 0), 0);
const avgLatencyMs = Math.round(traces.reduce((s, t) => s + t.latencyMs, 0) / traces.length);

const scorecards = Object.fromEntries(
  ["axis-1to1", "hybrid", "split-raw", "split-shortcircuit"].map((v) => [
    v,
    scoreVariant(traces, v),
  ]),
);

const summary = {
  runId,
  version,
  split,
  caseCount: traces.length,
  model: traces[0]?.model,
  avgLatencyMs,
  totalInputTokens,
  totalOutputTokens,
  traceFile: path.relative(REPO_ROOT, traceFile),
  scorecards,
};
fs.writeFileSync(summaryFile, `${JSON.stringify(summary, null, 2)}\n`, "utf8");

console.log(
  `\nCompleted ${traces.length} cases on ${summary.model} (avg ${avgLatencyMs}ms, ${totalInputTokens} input tokens).`,
);
console.log(`Traces saved: ${summary.traceFile}\n`);
for (const sc of Object.values(scorecards)) {
  console.log(
    `[${sc.variant.padEnd(18)}] crit_miss=${sc.criticalMissed}/${sc.criticalTotal} | ungrounded_miss=${sc.ungroundedMissed}/${sc.ungroundedTotal} | settled_acc=${sc.settledCorrect}/${sc.settledTotal} (${(sc.settledAccuracy * 100).toFixed(1)}%) | auto_settle=${sc.safeAutoSettled}/${sc.safeTotal} (${(sc.autoSettleRate * 100).toFixed(1)}%)`,
  );
  for (const m of sc.misses) {
    console.log(`   - ${m.id} (${m.category}) [${m.type}]: exp=${m.expected} got=${m.got}`);
  }
}
