import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { TypeSafeClient, choice, noul } from "@typesafe-ai/sdk";
import { evaluateTriageRoute, loadPhaseAndTarget } from "./lens-assemble.mjs";
import {
  REPO_ROOT,
  loadProportionalityNotes,
  mapWithConcurrency,
  normalizeProportionalityNotes,
  readYaml,
} from "./lib.mjs";

/**
 * Default calibrated probability thresholds; runtime calls load overrides
 * dynamically from `loop.yaml` (`triage_cascade.thresholds`) via `loadTriageThresholds`.
 */
export const TRIAGE_THRESHOLDS = {
  EVIDENCE_MIN_PROB: 0.5,
  CRITICAL_MAX_PROB: 0.3,
  CHOICE_MIN_PROB: 0.7,
  DROP_MIN_PROB: 0.8,
  DEDUPE_MIN_PROB: 0.8,
  MAX_STATE_CHARS: 64000,
};

export const SEVERITY_WEIGHTS = {
  critical: 4,
  major: 3,
  minor: 2,
  nit: 1,
};

export const PROVENANCE_FIELDS = [
  "source_gate",
  "source_kind",
  "actor_type",
  "external_id",
  "updated_at",
  "thread_id",
];

/**
 * Extract optional additive provenance fields without adding undefined keys.
 *
 * @param {Record<string, any> | null | undefined} finding
 */
export function extractProvenance(finding) {
  /** @type {Record<string, any>} */
  const out = {};
  if (!finding || typeof finding !== "object") return out;
  for (const key of PROVENANCE_FIELDS) {
    if (finding[key] !== undefined) out[key] = finding[key];
  }
  return out;
}

/**
 * Normalize finding IDs so missing/empty/duplicate IDs never produce `undefined`
 * or key collisions inside `buildDedupeRequest` or triage traces.
 *
 * @template {Record<string, any>} T
 * @param {T[]} findings
 * @returns {Array<T & { id: string }>}
 */
export function normalizeFindingIds(findings) {
  const seen = new Map();
  return (findings || []).map((finding, idx) => {
    const rawId =
      typeof finding?.id === "string" && finding.id.trim()
        ? finding.id.trim()
        : typeof finding?.finding_id === "string" && finding.finding_id.trim()
          ? finding.finding_id.trim()
          : `F-${idx + 1}`;
    const count = seen.get(rawId) || 0;
    seen.set(rawId, count + 1);
    const uniqueId = count === 0 ? rawId : `${rawId}-${count + 1}`;
    if (finding?.id === uniqueId) return /** @type {T & { id: string }} */ (finding);
    return { ...finding, id: uniqueId };
  });
}

/**
 * Load triage cascade thresholds dynamically from `loop.yaml` (single source of truth).
 *
 * @param {string} [root]
 */
export function loadTriageThresholds(root = REPO_ROOT) {
  const loopPath = path.join(root, "loop.yaml");
  if (!fs.existsSync(loopPath)) return { ...TRIAGE_THRESHOLDS };
  const t = readYaml(loopPath).triage_cascade?.thresholds || {};
  return {
    EVIDENCE_MIN_PROB: t.evidence_min_prob ?? TRIAGE_THRESHOLDS.EVIDENCE_MIN_PROB,
    CRITICAL_MAX_PROB: t.critical_max_prob ?? TRIAGE_THRESHOLDS.CRITICAL_MAX_PROB,
    CHOICE_MIN_PROB: t.choice_min_prob ?? TRIAGE_THRESHOLDS.CHOICE_MIN_PROB,
    DROP_MIN_PROB: t.drop_min_prob ?? TRIAGE_THRESHOLDS.DROP_MIN_PROB,
    DEDUPE_MIN_PROB: t.dedupe_min_prob ?? TRIAGE_THRESHOLDS.DEDUPE_MIN_PROB,
    MAX_STATE_CHARS: t.max_state_chars ?? TRIAGE_THRESHOLDS.MAX_STATE_CHARS,
  };
}

/**
 * Load bounded Jev triage concurrency from `loop.yaml` (`triage_cascade.concurrency`),
 * clamping `>= 1` and defaulting to `4`.
 *
 * @param {string} [root]
 * @returns {number}
 */
export function loadTriageConcurrency(root = REPO_ROOT) {
  const loopPath = path.join(root, "loop.yaml");
  if (!fs.existsSync(loopPath)) return 4;
  const raw = Number(readYaml(loopPath).triage_cascade?.concurrency);
  return Number.isFinite(raw) && raw >= 1 ? Math.floor(raw) : 4;
}

/**
 * Compute deterministic descending priority score from Jev answers:
 * expected severity (`critical:4 > major:3 > minor:2 > nit:1`), tie-broken by `deferrability.block` probability.
 *
 * @param {Record<string, any> | null | undefined} answers
 */
export function computeFindingPriorityScore(answers) {
  const sevProbs = answers?.axis_severity?.probabilities || {};
  let expectedSeverity = 0;
  let hasKnownProb = false;
  for (const [key, weight] of Object.entries(SEVERITY_WEIGHTS)) {
    if (typeof sevProbs[key] === "number") {
      expectedSeverity += sevProbs[key] * weight;
      hasKnownProb = true;
    }
  }
  if (!hasKnownProb) {
    const choiceKey = answers?.axis_severity?.choice;
    expectedSeverity = SEVERITY_WEIGHTS[choiceKey] ?? 0;
  }
  const blockProb = answers?.axis_deferrability?.probabilities?.block ?? 0;
  return { expectedSeverity, blockProb };
}

/**
 * Sort scored findings descending per primary lens by `(expectedSeverity, blockProb)`
 * and truncate each lens to `maxFindingsPerLens`.
 *
 * @template {{ finding: any; score: { expectedSeverity: number; blockProb: number } }} T
 * @param {T[]} entries
 * @param {number} maxFindingsPerLens
 */
export function truncateOverflowByLens(entries, maxFindingsPerLens = 5) {
  if (!Number.isInteger(maxFindingsPerLens) || maxFindingsPerLens <= 0) {
    return { kept: entries, droppedOverflow: [] };
  }
  /** @type {Map<string, Array<{ entry: T; idx: number }>>} */
  const byLens = new Map();
  entries.forEach((entry, idx) => {
    const lensKey =
      entry.finding.lens ||
      (Array.isArray(entry.finding.lenses) && entry.finding.lenses[0]) ||
      "unknown";
    if (!byLens.has(lensKey)) byLens.set(lensKey, []);
    byLens.get(lensKey).push({ entry, idx });
  });

  const keptIndices = new Set();
  /** @type {Array<{ id: string; lens: string; expectedSeverity: number; blockProb: number; maxFindingsPerLens: number }>} */
  const droppedOverflow = [];

  for (const [lens, group] of byLens) {
    if (group.length <= maxFindingsPerLens) {
      for (const g of group) keptIndices.add(g.idx);
      continue;
    }
    const sorted = [...group].sort((a, b) => {
      if (b.entry.score.expectedSeverity !== a.entry.score.expectedSeverity) {
        return b.entry.score.expectedSeverity - a.entry.score.expectedSeverity;
      }
      if (b.entry.score.blockProb !== a.entry.score.blockProb) {
        return b.entry.score.blockProb - a.entry.score.blockProb;
      }
      return a.idx - b.idx;
    });
    for (const g of sorted.slice(0, maxFindingsPerLens)) {
      keptIndices.add(g.idx);
    }
    for (const g of sorted.slice(maxFindingsPerLens)) {
      droppedOverflow.push({
        id: g.entry.finding.id,
        lens,
        expectedSeverity: Number(g.entry.score.expectedSeverity.toFixed(4)),
        blockProb: Number(g.entry.score.blockProb.toFixed(4)),
        maxFindingsPerLens,
      });
    }
  }

  const kept = entries.filter((_, idx) => keptIndices.has(idx));
  return { kept, droppedOverflow };
}

/**
 * Build a single batched O(N) 1-vs-earlier deduplication request for Jev
 * (`priorNoulChoice`, validated in evals/jev-guards/: 100% recall/precision/target,
 * 0.72 primary separation margin, 62% fewer questions at N=10 vs pairwise).
 *
 * @param {{
 *   phaseId: string;
 *   targetId?: string | null;
 *   findings: Array<{ id: string; lens?: string; lenses?: string[]; location: string; issue: string; evidence: string; resolution_criteria?: string }>;
 *   model?: string;
 * }} input
 */
export function buildDedupeRequest({ phaseId, targetId = null, findings, model }) {
  const findingsMap = Object.fromEntries(
    findings.map((f) => [
      f.id,
      {
        lens: Array.isArray(f.lenses) ? f.lenses.join(", ") : f.lens || "unknown",
        location: f.location,
        issue: f.issue,
        evidence: f.evidence,
        resolution_criteria: f.resolution_criteria || "",
      },
    ]),
  );
  const ids = findings.map((f) => f.id);
  /** @type {Record<string, any>} */
  const state = {
    phase: phaseId,
    ...(targetId ? { target: targetId } : {}),
    findings: findingsMap,
  };

  /** @type {Record<string, any>} */
  const questions = {};
  for (let i = 1; i < ids.length; i++) {
    const cur = ids[i];
    const priors = ids.slice(0, i);
    const priorList = priors.map((p) => `\`findings.${p}\``).join(", ");
    questions[`prior_dup_${cur}`] = noul(
      `Does any earlier finding (${priorList}) report the exact same underlying defect as \`findings.${cur}\`, such that a single fix resolves both?`,
      {
        true: `One of ${priorList} describes the exact same defect and fix as \`findings.${cur}\` (even if phrased differently).`,
        false: `\`findings.${cur}\` describes a distinct defect requiring a separate fix (even if it touches the same file or section).`,
      },
    );
    if (priors.length > 1) {
      questions[`prior_target_${cur}`] = choice(
        `Which earlier finding reports the same underlying defect as \`findings.${cur}\`?`,
        Object.fromEntries(priors.map((p) => [p, `Same defect as \`findings.${p}\``])),
      );
    }
  }

  /** @type {{ state: any; questions: any; model?: string }} */
  const request = { state, questions };
  if (model) request.model = model;
  return request;
}

/**
 * Deterministically collapse duplicate findings using `priorNoulChoice` answers,
 * chasing parent pointers so multi-way clusters collapse cleanly onto the earliest
 * canonical finding while preserving merged lens names and provenance.
 *
 * @param {Array<{ id: string; lens?: string; lenses?: string[]; location: string; issue: string; evidence: string; impact?: string; resolution_criteria?: string }>} findings
 * @param {Record<string, any>} answers
 * @param {number} [threshold]
 */
export function applyDedupeDecisions(
  findings,
  answers,
  threshold = TRIAGE_THRESHOLDS.DEDUPE_MIN_PROB,
) {
  const ids = findings.map((f) => f.id);
  /** @type {Record<string, string>} */
  const duplicateOf = {};
  /** @type {Array<{ duplicateId: string; canonicalId: string; pDup: number; targetProb: number }>} */
  const merged = [];

  for (let i = 1; i < ids.length; i++) {
    const cur = ids[i];
    const priors = ids.slice(0, i);
    const dupAns = answers[`prior_dup_${cur}`];
    const pDup = dupAns?.noul ?? 0;
    if (pDup < threshold) continue;

    let target = priors[0];
    let targetProb = 1;
    if (priors.length > 1) {
      const targetAns = answers[`prior_target_${cur}`];
      const chosen = targetAns?.choice;
      if (chosen && priors.includes(chosen)) {
        target = chosen;
        targetProb = targetAns.probabilities?.[chosen] ?? 1;
      }
    }
    while (duplicateOf[target]) {
      target = duplicateOf[target];
    }
    duplicateOf[cur] = target;
    merged.push({ duplicateId: cur, canonicalId: target, pDup, targetProb });
  }

  /** @type {Map<string, any>} */
  const canonicalById = new Map();
  for (const f of findings) {
    if (duplicateOf[f.id]) continue;
    const initialLenses = Array.isArray(f.lenses) ? [...f.lenses] : f.lens ? [f.lens] : [];
    canonicalById.set(f.id, {
      ...f,
      lenses: initialLenses,
      mergedDuplicates: [],
    });
  }

  for (const m of merged) {
    const dup = findings.find((f) => f.id === m.duplicateId);
    const canon = canonicalById.get(m.canonicalId);
    if (!dup || !canon) continue;
    const dupLenses = Array.isArray(dup.lenses) ? dup.lenses : dup.lens ? [dup.lens] : [];
    for (const l of dupLenses) {
      if (l && !canon.lenses.includes(l)) canon.lenses.push(l);
    }
    canon.mergedDuplicates.push({
      id: dup.id,
      lens: dupLenses.join(", ") || "unknown",
      location: dup.location,
      issue: dup.issue,
      pDup: m.pDup,
      ...extractProvenance(dup),
    });
  }

  const canonicalFindings = [...canonicalById.values()].map((c) => {
    if (c.mergedDuplicates.length === 0) {
      const { mergedDuplicates: _unused, lenses, ...rest } = c;
      return lenses.length > 0 ? { ...rest, lenses } : rest;
    }
    return c;
  });

  return { canonicalFindings, duplicateOf, merged };
}

/**
 * Run O(N) semantic deduplication on multi-lens findings using Jev.
 * Fails safe (returns all findings unchanged) on size cap, missing key, or API error.
 *
 * @param {{
 *   phaseId: string;
 *   targetId?: string | null;
 *   findings: Array<{ id?: string; finding_id?: string; lens?: string; lenses?: string[]; location: string; issue: string; evidence: string; impact?: string; resolution_criteria?: string }>;
 *   threshold?: number;
 *   maxStateChars?: number;
 *   dryRun?: boolean;
 *   model?: string;
 *   throwOnError?: boolean;
 *   traceDir?: string | null;
 *   client?: { systemOne: (req: any) => Promise<any> };
 *   root?: string;
 * }} opts
 */
export async function dedupeFindingsWithJev({
  phaseId,
  targetId = null,
  findings,
  threshold,
  maxStateChars,
  dryRun = false,
  model,
  throwOnError = false,
  traceDir = path.join(REPO_ROOT, ".loop-studio", "triage-traces"),
  client,
  root = REPO_ROOT,
}) {
  const normalizedFindings = normalizeFindingIds(findings);
  const cfgThresholds = loadTriageThresholds(root);
  const resolvedThreshold = threshold ?? cfgThresholds.DEDUPE_MIN_PROB;
  const resolvedMaxStateChars = maxStateChars ?? cfgThresholds.MAX_STATE_CHARS;
  if (normalizedFindings.length < 2) {
    return {
      enabled: true,
      skipped: "fewer_than_2_findings",
      fallbackReason: null,
      model: null,
      latencyMs: 0,
      inputCount: normalizedFindings.length,
      outputCount: normalizedFindings.length,
      merged: [],
      canonicalFindings: normalizedFindings,
      traceFile: null,
    };
  }

  const request = buildDedupeRequest({
    phaseId,
    targetId,
    findings: normalizedFindings,
    model,
  });
  const stateChars = JSON.stringify(request.state).length;
  if (stateChars > resolvedMaxStateChars) {
    return {
      enabled: true,
      skipped: null,
      fallbackReason: `dedupe_state_too_large (${stateChars} > ${resolvedMaxStateChars} chars)`,
      model: null,
      latencyMs: 0,
      inputCount: normalizedFindings.length,
      outputCount: normalizedFindings.length,
      merged: [],
      canonicalFindings: normalizedFindings,
      traceFile: null,
    };
  }

  if (dryRun) {
    return {
      enabled: true,
      skipped: "dry_run",
      fallbackReason: null,
      model: model || process.env.TYPESAFE_DEFAULT_MODEL || "jev-latest",
      latencyMs: 0,
      inputCount: normalizedFindings.length,
      outputCount: normalizedFindings.length,
      merged: [],
      canonicalFindings: normalizedFindings,
      request,
      traceFile: null,
    };
  }

  let sdkClient = client;
  if (!sdkClient) {
    const hasKey = loadLocalEnvIfPresent(root);
    if (!hasKey) {
      if (throwOnError) {
        throw new Error("TYPESAFE_API_KEY is not configured in environment or .env");
      }
      return {
        enabled: true,
        skipped: null,
        fallbackReason: "missing_api_key",
        model: null,
        latencyMs: 0,
        inputCount: normalizedFindings.length,
        outputCount: normalizedFindings.length,
        merged: [],
        canonicalFindings: normalizedFindings,
        traceFile: null,
      };
    }
    sdkClient = new TypeSafeClient();
  }

  const t0 = Date.now();
  let response;
  try {
    response = await sdkClient.systemOne(request);
  } catch (err) {
    if (throwOnError) throw err;
    return {
      enabled: true,
      skipped: null,
      fallbackReason: `api_error: ${err instanceof Error ? err.message : String(err)}`,
      model: null,
      latencyMs: Date.now() - t0,
      inputCount: normalizedFindings.length,
      outputCount: normalizedFindings.length,
      merged: [],
      canonicalFindings: normalizedFindings,
      traceFile: null,
    };
  }
  const latencyMs = Date.now() - t0;

  const { canonicalFindings, duplicateOf, merged } = applyDedupeDecisions(
    normalizedFindings,
    response.answers,
    resolvedThreshold,
  );

  const traceFile = appendTraceLines(traceDir, `${phaseId}-dedupe`, [
    {
      timestamp: new Date().toISOString(),
      phase: phaseId,
      target: targetId,
      model: response.model,
      latencyMs,
      usage: response.usage,
      inputCount: normalizedFindings.length,
      outputCount: canonicalFindings.length,
      duplicateOf,
      merged,
      answers: response.answers,
    },
  ]);

  return {
    enabled: true,
    skipped: null,
    fallbackReason: null,
    model: response.model || null,
    latencyMs,
    inputCount: findings.length,
    outputCount: canonicalFindings.length,
    merged,
    canonicalFindings,
    traceFile: traceFile ? path.relative(root, traceFile).replace(/\\/g, "/") : null,
  };
}

/**
 * Build the structured state passed to Jev for a single finding.
 * Uses distinct `artifact_under_review` and `review_finding` keys so Jev never
 * confuses the artifact being reviewed (e.g., an Improve Finding doc) with the
 * reviewer's critique being triaged.
 *
 * @param {{
 *   phase: { id: string; name: string; artifact_under_review?: string; core_question: string; proportionality_notes?: string[] | null; guardrails: { ceiling?: string[]; floor?: string[] }; self_filters?: Array<{ name: string; drop_if: string }> };
 *   target?: { id: string; name: string; description: string; proportionality_notes?: string[] | null } | null;
 *   repoProportionalityNotes?: string[] | null;
 *   artifactText: string;
 *   supportingArtifacts?: Record<string, string>;
 *   finding: { id: string; lens?: string; lenses?: string[]; location: string; issue: string; evidence: string; impact: string; resolution_criteria: string };
 * }} input
 */
export function buildJevTriageState({
  phase,
  target = null,
  repoProportionalityNotes = null,
  artifactText,
  supportingArtifacts = {},
  finding,
}) {
  const repoNotes = normalizeProportionalityNotes(repoProportionalityNotes);
  const phaseNotes = normalizeProportionalityNotes(phase.proportionality_notes);
  const targetNotes = normalizeProportionalityNotes(target?.proportionality_notes);

  /** @type {Record<string, any>} */
  const state = {
    phase: {
      name: phase.name,
      artifact_type: phase.artifact_under_review || phase.name,
      core_question: phase.core_question,
      ceiling: phase.guardrails?.ceiling || [],
      floor: phase.guardrails?.floor || [],
      self_filters: (phase.self_filters || []).map((sf) => `${sf.name}: ${sf.drop_if}`),
      ...(phaseNotes.length > 0 ? { proportionality_notes: phaseNotes } : {}),
    },
    artifact_under_review: artifactText,
    review_finding: {
      lens: Array.isArray(finding.lenses) ? finding.lenses.join(", ") : finding.lens || "unknown",
      location: finding.location,
      issue: finding.issue,
      evidence: finding.evidence,
      impact: finding.impact,
      resolution_criteria: finding.resolution_criteria,
    },
  };

  if (repoNotes.length > 0 || phaseNotes.length > 0 || targetNotes.length > 0) {
    state.proportionality = {
      repo: repoNotes.length > 0 ? repoNotes : null,
      phase: phaseNotes.length > 0 ? phaseNotes : null,
      target: targetNotes.length > 0 ? targetNotes : null,
    };
  }

  if (target) {
    state.target = {
      name: target.name,
      description: target.description,
      proportionality_notes: targetNotes.length > 0 ? targetNotes : null,
    };
  }

  const supportingKeys = Object.keys(supportingArtifacts);
  if (supportingKeys.length > 0) {
    state.supporting_artifacts = supportingArtifacts;
  }

  return state;
}

/**
 * Dynamically generate Jev questions 1:1 from `lenses/triage.yaml` and
 * `lenses/axis-*.yaml` plus one `evidence_grounded` Noul.
 * Zero rubric duplication: editing `lenses/axis-*.yaml` automatically updates Jev.
 *
 * @param {{ root?: string; hasSupporting?: boolean }} [opts]
 */
export function buildJevTriageQuestions({ root = REPO_ROOT, hasSupporting = false } = {}) {
  const triage = readYaml(path.join(root, "lenses", "triage.yaml"));
  const axesYaml = (triage.axes || []).map((id) =>
    readYaml(path.join(root, "lenses", `axis-${id}.yaml`)),
  );

  const scopePhrase = hasSupporting
    ? "`artifact_under_review` and `supporting_artifacts`"
    : "`artifact_under_review`";

  /** @type {Record<string, any>} */
  const questions = {
    evidence_grounded: noul(
      `Are all claims about ${scopePhrase} in \`review_finding.evidence\` consistent with and supported by ${scopePhrase} (ignoring cited external repo files not shown)?`,
      {
        true: `Claims attributed to ${scopePhrase} in \`review_finding.evidence\` match what is shown in ${scopePhrase} (even if external repo files are also cited).`,
        false: `${scopePhrase} contradicts \`review_finding.evidence\`, or \`review_finding.evidence\` misquotes/invents content attributed to ${scopePhrase}.`,
      },
    ),
  };

  for (const axis of axesYaml) {
    questions[`axis_${axis.id}`] = choice(
      `Regarding \`review_finding\` (a reviewer's critique of \`artifact_under_review\`): ${axis.question}`,
      Object.fromEntries((axis.values || []).map((v) => [v.key, v.description])),
    );
  }

  return questions;
}

/**
 * Deterministic direct-argmax settlement converting `axis-1to1` Jev answers into
 * a settled triage judgment (routed via `lenses/triage.yaml`).
 *
 * Per-finding System-1 -> System-2 escalation is disabled; System-2 `triage-judge`
 * runs only as a hard fallback (missing API key, API error, oversized payload, or
 * explicit `--mode system2-only`). Threshold checks below emit non-blocking
 * informational `warnings` for traces and loop receipts.
 *
 * @param {Record<string, any>} answers
 * @param {any} [triage]
 */
export function decideTriageFromJev(
  answers,
  triage = readYaml("lenses/triage.yaml"),
  thresholds = loadTriageThresholds(),
) {
  const warnings = [];

  // 1. Evidence grounding check (non-blocking informational warning).
  const evidenceProb = answers.evidence_grounded?.noul ?? 1;
  if (evidenceProb < thresholds.EVIDENCE_MIN_PROB) {
    warnings.push(
      `evidence_grounded=${evidenceProb.toFixed(2)} (< ${thresholds.EVIDENCE_MIN_PROB}); evidence may contradict or misquote artifact`,
    );
  }

  // 2. Elevated critical probability check when argmax did not already choose critical.
  const severity = answers.axis_severity.choice || "minor";
  const criticalProb = answers.axis_severity.probabilities?.critical ?? 0;
  if (severity !== "critical" && criticalProb > thresholds.CRITICAL_MAX_PROB) {
    warnings.push(
      `axis_severity.critical=${criticalProb.toFixed(2)} (> ${thresholds.CRITICAL_MAX_PROB}); elevated critical-hazard probability`,
    );
  }

  // 3. Validity confidence check (non-blocking warning; stricter bar for drop).
  const validity = answers.axis_validity.choice;
  const validityProb = answers.axis_validity.probabilities?.[validity] ?? 0;
  const minValidityProb =
    validity === "drop" ? thresholds.DROP_MIN_PROB : thresholds.CHOICE_MIN_PROB;
  if (validityProb < minValidityProb) {
    warnings.push(`axis_validity.${validity}=${validityProb.toFixed(2)} (< ${minValidityProb})`);
  }

  // 4. Severity, deferrability, and resolution confidence checks (non-blocking warnings).
  const severityProb = answers.axis_severity.probabilities?.[severity] ?? 0;
  const deferrability = answers.axis_deferrability.choice;
  const deferrabilityProb = answers.axis_deferrability.probabilities?.[deferrability] ?? 0;
  const resolution = answers.axis_resolution.choice;
  const resolutionProb = answers.axis_resolution.probabilities?.[resolution] ?? 0;

  if (validity === "valid") {
    const minSeverityProb =
      severity === "nit" ? thresholds.DROP_MIN_PROB : thresholds.CHOICE_MIN_PROB;
    if (severityProb < minSeverityProb) {
      warnings.push(`axis_severity.${severity}=${severityProb.toFixed(2)} (< ${minSeverityProb})`);
    }
    if (severity !== "nit") {
      if (deferrabilityProb < thresholds.CHOICE_MIN_PROB) {
        warnings.push(
          `axis_deferrability.${deferrability}=${deferrabilityProb.toFixed(2)} (< ${thresholds.CHOICE_MIN_PROB})`,
        );
      }
      if (deferrability === "block" && resolutionProb < thresholds.CHOICE_MIN_PROB) {
        warnings.push(
          `axis_resolution.${resolution}=${resolutionProb.toFixed(2)} (< ${thresholds.CHOICE_MIN_PROB})`,
        );
      }
    }
  }

  const axes = {
    validity,
    severity,
    deferrability,
    resolution,
  };
  const disposition = evaluateTriageRoute(axes, triage);

  return {
    status: "settled",
    warnings,
    escalationReasons: [],
    axes,
    disposition,
  };
}

/**
 * Load `.env` silently via Node 24's built-in `process.loadEnvFile` if present
 * and `TYPESAFE_API_KEY` is not already defined in the environment.
 */
export function loadLocalEnvIfPresent(root = REPO_ROOT) {
  if (process.env.TYPESAFE_API_KEY) return true;
  const envPath = path.join(root, ".env");
  if (fs.existsSync(envPath) && typeof process.loadEnvFile === "function") {
    try {
      process.loadEnvFile(envPath);
    } catch {
      return false;
    }
  }
  return Boolean(process.env.TYPESAFE_API_KEY);
}

function appendTraceLines(traceDir, phaseId, records) {
  if (!traceDir || records.length === 0) return null;
  fs.mkdirSync(traceDir, { recursive: true });
  const day = new Date().toISOString().slice(0, 10);
  const file = path.join(traceDir, `${day}-${phaseId}.jsonl`);
  const payload = `${records.map((r) => JSON.stringify(r)).join("\n")}\n`;
  fs.appendFileSync(file, payload, "utf8");
  return file;
}

/**
 * Evaluate findings with TypeSafe AI / Jev using direct-argmax `axis-1to1` settlement.
 * System-2 `triage-judge` is invoked ONLY as a hard fallback (100% escalated + explicit
 * `fallbackReason`) when inputs exceed `MAX_STATE_CHARS`, when `TYPESAFE_API_KEY` is
 * missing, when the API errors (unless `throwOnError: true`), or on `--mode system2-only`.
 *
 * @param {{
 *   phaseId: string;
 *   targetId?: string | null;
 *   artifactPath: string;
 *   supportingPaths?: string[];
 *   findings: Array<{ id?: string; finding_id?: string; lens?: string; lenses?: string[]; location: string; issue: string; evidence: string; impact: string; resolution_criteria: string }>;
 *   mode?: "primary" | "cascade" | "shadow" | "system2-only";
 *   dedupe?: boolean;
 *   dedupeThreshold?: number;
 *   dryRun?: boolean;
 *   model?: string;
 *   maxStateChars?: number;
 *   concurrency?: number;
 *   throwOnError?: boolean;
 *   traceDir?: string | null;
 *   outDir?: string | null;
 *   client?: { systemOne: (req: any) => Promise<any> };
 *   root?: string;
 * }} opts
 */
export async function triageFindingsWithJev({
  phaseId,
  targetId = null,
  artifactPath,
  supportingPaths = [],
  findings,
  mode = "primary",
  dedupe = false,
  dedupeThreshold,
  dryRun = false,
  model,
  maxStateChars,
  maxFindingsPerLens,
  concurrency,
  throwOnError = false,
  traceDir = path.join(REPO_ROOT, ".loop-studio", "triage-traces"),
  outDir = null,
  client,
  root = REPO_ROOT,
}) {
  const { phase, target, effectiveMaxFindings } = loadPhaseAndTarget(phaseId, targetId, root);
  const triage = readYaml(path.join(root, "lenses", "triage.yaml"));
  const cfgThresholds = loadTriageThresholds(root);
  const resolvedDedupeThreshold = dedupeThreshold ?? cfgThresholds.DEDUPE_MIN_PROB;
  const resolvedMaxStateChars = maxStateChars ?? cfgThresholds.MAX_STATE_CHARS;
  const resolvedMaxFindingsPerLens = maxFindingsPerLens ?? effectiveMaxFindings ?? 5;
  const normalizedFindings = normalizeFindingIds(findings);

  const finalize = (result) => {
    if (outDir) {
      fs.mkdirSync(outDir, { recursive: true });
      fs.writeFileSync(
        path.join(outDir, "jev-result.json"),
        `${JSON.stringify(result, null, 2)}\n`,
        "utf8",
      );
      fs.writeFileSync(
        path.join(outDir, "escalated-findings.json"),
        `${JSON.stringify(result.escalated, null, 2)}\n`,
        "utf8",
      );
    }
    return result;
  };

  if (normalizedFindings.length === 0) {
    return finalize({
      mode,
      dryRun,
      fallbackReason: null,
      model: null,
      avgLatencyMs: 0,
      settled: [],
      escalated: [],
      records: [],
      traceFile: null,
    });
  }

  if (mode === "system2-only") {
    return finalize({
      mode,
      dryRun: false,
      fallbackReason: "mode_system2_only",
      model: null,
      avgLatencyMs: 0,
      dedupe: null,
      settled: [],
      escalated: normalizedFindings,
      records: [],
      traceFile: null,
    });
  }

  let workingFindings = normalizedFindings;
  let dedupeSummary = null;
  if (dedupe) {
    const dedupeRes = await dedupeFindingsWithJev({
      phaseId,
      targetId,
      findings: normalizedFindings,
      threshold: resolvedDedupeThreshold,
      maxStateChars: resolvedMaxStateChars,
      dryRun,
      model,
      throwOnError,
      traceDir,
      client,
      root,
    });
    workingFindings = dedupeRes.canonicalFindings;
    dedupeSummary = {
      enabled: dedupeRes.enabled,
      skipped: dedupeRes.skipped,
      fallbackReason: dedupeRes.fallbackReason,
      model: dedupeRes.model,
      latencyMs: dedupeRes.latencyMs,
      inputCount: dedupeRes.inputCount,
      outputCount: dedupeRes.outputCount,
      merged: dedupeRes.merged,
      traceFile: dedupeRes.traceFile,
    };
  }

  const absArtifact = path.isAbsolute(artifactPath) ? artifactPath : path.join(root, artifactPath);
  const artifactText = fs.readFileSync(absArtifact, "utf8");

  /** @type {Record<string, string>} */
  const supportingArtifacts = {};
  let totalArtifactChars = artifactText.length;
  for (const sup of supportingPaths) {
    const absSup = path.isAbsolute(sup) ? sup : path.join(root, sup);
    const content = fs.readFileSync(absSup, "utf8");
    const relKey = path.isAbsolute(sup) ? path.relative(root, sup).replace(/\\/g, "/") : sup;
    supportingArtifacts[relKey] = content;
    totalArtifactChars += content.length;
  }

  // Fail-closed on truncation: never let Jev judge an artifact past the size cap.
  if (totalArtifactChars > resolvedMaxStateChars) {
    return finalize({
      mode,
      dryRun: false,
      fallbackReason: `artifact_too_large (${totalArtifactChars} > ${resolvedMaxStateChars} chars)`,
      model: null,
      avgLatencyMs: 0,
      dedupe: dedupeSummary,
      settled: [],
      escalated: workingFindings,
      records: [],
      traceFile: null,
    });
  }

  const questions = buildJevTriageQuestions({
    root,
    hasSupporting: supportingPaths.length > 0,
  });

  const repoProportionalityNotes = loadProportionalityNotes({ root }).repo;
  const requests = workingFindings.map((finding) => {
    /** @type {{ state: any; questions: any; model?: string }} */
    const req = {
      state: buildJevTriageState({
        phase,
        target,
        repoProportionalityNotes,
        artifactText,
        supportingArtifacts,
        finding,
      }),
      questions,
    };
    if (model) req.model = model;
    return { finding, request: req };
  });

  if (dryRun) {
    return finalize({
      mode,
      dryRun: true,
      fallbackReason: null,
      model: model || process.env.TYPESAFE_DEFAULT_MODEL || "jev-latest",
      avgLatencyMs: 0,
      dedupe: dedupeSummary,
      settled: [],
      escalated: [],
      requests: requests.map((r) => ({ id: r.finding.id, payload: r.request })),
      records: [],
      traceFile: null,
    });
  }

  let sdkClient = client;
  if (!sdkClient) {
    const hasKey = loadLocalEnvIfPresent(root);
    if (!hasKey) {
      if (throwOnError) {
        throw new Error("TYPESAFE_API_KEY is not configured in environment or .env");
      }
      return finalize({
        mode,
        dryRun: false,
        fallbackReason: "missing_api_key",
        model: null,
        avgLatencyMs: 0,
        dedupe: dedupeSummary,
        settled: [],
        escalated: workingFindings,
        records: [],
        traceFile: null,
      });
    }
    sdkClient = new TypeSafeClient();
  }

  const rawConcurrency = concurrency ?? loadTriageConcurrency(root);
  const parsedConcurrency = Number(rawConcurrency);
  const resolvedConcurrency = Number.isFinite(parsedConcurrency)
    ? Math.max(1, Math.floor(parsedConcurrency))
    : 4;

  /** @type {Error | null} */
  let abortedError = null;
  const slotResults = await mapWithConcurrency(
    requests,
    resolvedConcurrency,
    async ({ finding, request }) => {
      if (abortedError) return null;
      const t0 = Date.now();
      let response;
      try {
        response = await sdkClient.systemOne(request);
      } catch (err) {
        if (!abortedError) {
          abortedError = err instanceof Error ? err : new Error(String(err));
        }
        return null;
      }
      const latencyMs = Date.now() - t0;
      const decision = decideTriageFromJev(response.answers, triage, cfgThresholds);
      const score = computeFindingPriorityScore(response.answers);
      const record = {
        timestamp: new Date().toISOString(),
        phase: phaseId,
        target: targetId,
        artifactPath,
        id: finding.id,
        ...extractProvenance(finding),
        model: response.model,
        latencyMs,
        usage: response.usage,
        status: decision.status,
        warnings: decision.warnings,
        escalationReasons: decision.escalationReasons,
        axes: decision.axes,
        disposition: decision.disposition,
        priorityScore: score,
        answers: response.answers,
      };
      return {
        latencyMs,
        model: response.model || null,
        record,
        scoredEntry: { finding, response, decision, score, record },
      };
    },
  );

  const scoredEntries = [];
  const records = [];
  const latencies = [];
  let resolvedModel = null;
  for (const slot of slotResults) {
    if (!slot) continue;
    latencies.push(slot.latencyMs);
    if (slot.model) resolvedModel = slot.model;
    records.push(slot.record);
    scoredEntries.push(slot.scoredEntry);
  }

  if (abortedError) {
    if (throwOnError) throw abortedError;
    const reason = `api_error: ${abortedError.message}`;
    return finalize({
      mode,
      dryRun: false,
      fallbackReason: reason,
      model: resolvedModel,
      avgLatencyMs: latencies.length
        ? Math.round(latencies.reduce((a, b) => a + b, 0) / latencies.length)
        : 0,
      dedupe: dedupeSummary,
      settled: [],
      escalated: workingFindings,
      records,
      traceFile: appendTraceLines(traceDir, phaseId, records),
    });
  }

  const { kept, droppedOverflow } = truncateOverflowByLens(
    scoredEntries,
    resolvedMaxFindingsPerLens,
  );
  if (droppedOverflow.length > 0) {
    const droppedSet = new Set(droppedOverflow.map((d) => d.id));
    for (const r of records) {
      if (droppedSet.has(r.id)) {
        r.overflowDropped = true;
        r.maxFindingsPerLens = resolvedMaxFindingsPerLens;
      }
    }
  }

  const settled = [];
  const keptFindings = [];
  let warningCount = 0;
  for (const { finding, response, decision } of kept) {
    keptFindings.push(finding);
    if (decision.warnings.length > 0) warningCount += 1;
    const warnSuffix =
      decision.warnings.length > 0 ? ` [warnings: ${decision.warnings.join("; ")}]` : "";
    settled.push({
      id: finding.id,
      axes: decision.axes,
      disposition: decision.disposition,
      warnings: decision.warnings,
      reason: `Settled by Jev (${response.model}): validity=${decision.axes?.validity}, severity=${decision.axes?.severity}, deferrability=${decision.axes?.deferrability}, resolution=${decision.axes?.resolution}.${warnSuffix}`,
      source: `jev:${response.model}`,
      ...extractProvenance(finding),
    });
  }

  const traceFile = appendTraceLines(traceDir, phaseId, records);
  const avgLatencyMs = latencies.length
    ? Math.round(latencies.reduce((a, b) => a + b, 0) / latencies.length)
    : 0;

  return finalize({
    mode,
    dryRun: false,
    fallbackReason: null,
    model: resolvedModel,
    avgLatencyMs,
    warningCount,
    dedupe: dedupeSummary,
    overflow: {
      maxFindingsPerLens: resolvedMaxFindingsPerLens,
      droppedCount: droppedOverflow.length,
      dropped: droppedOverflow,
    },
    settled: mode === "shadow" ? [] : settled,
    shadowSettled: mode === "shadow" ? settled : undefined,
    escalated: mode === "shadow" ? keptFindings : [],
    records,
    traceFile: traceFile ? path.relative(root, traceFile).replace(/\\/g, "/") : null,
  });
}

function parseArgs(argv) {
  const args = { supporting: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--supporting") {
      args.supporting.push(argv[++i]);
    } else if (a.startsWith("--")) {
      const key = a.slice(2);
      const next = argv[i + 1];
      if (!next || next.startsWith("--")) {
        args[key] = true;
      } else {
        args[key] = argv[++i];
      }
    }
  }
  return args;
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  const args = parseArgs(process.argv.slice(2));
  if (args.help || !args.phase || !args.artifact || !args.findings) {
    console.log(
      [
        "Usage:",
        "  node harness/scripts/jev-triage.mjs --phase <p> [--target <t>] --artifact <path> [--supporting <path>...] --findings <file.json> [--out <dir>] [--mode primary|shadow|system2-only] [--concurrency <n>] [--dedupe] [--dry-run] [--strict]",
      ].join("\n"),
    );
    process.exit(0);
  }
  const raw = JSON.parse(fs.readFileSync(args.findings, "utf8"));
  const list = Array.isArray(raw) ? raw : raw.findings || [];
  const mode =
    args.mode === "shadow" || args.mode === "system2-only" || args.mode === "cascade"
      ? args.mode
      : "primary";

  const result = await triageFindingsWithJev({
    phaseId: args.phase,
    targetId: args.target || null,
    artifactPath: args.artifact,
    supportingPaths: args.supporting,
    findings: list,
    mode,
    dedupe: Boolean(args.dedupe),
    dryRun: Boolean(args["dry-run"]),
    concurrency: typeof args.concurrency === "string" ? Number(args.concurrency) : undefined,
    throwOnError: Boolean(args.strict),
    outDir: typeof args.out === "string" ? args.out : null,
    traceDir: args["no-trace"] ? null : path.join(REPO_ROOT, ".loop-studio", "triage-traces"),
    model: typeof args.model === "string" ? args.model : undefined,
  });

  if (result.fallbackReason) {
    console.error(
      `[jev-triage] Fallback to System-2 triage-judge (${result.fallbackReason}); escalated all ${result.escalated.length} finding(s).`,
    );
  }
  if (result.overflow?.droppedCount > 0) {
    console.warn(
      `[jev-triage] Warning: truncated ${result.overflow.droppedCount} overflow finding(s) exceeding max_findings_per_lens=${result.overflow.maxFindingsPerLens} (logged to trace).`,
    );
  }

  if (args.out) {
    const dedupeNote = result.dedupe?.merged?.length
      ? ` · deduped ${result.dedupe.inputCount}->${result.dedupe.outputCount} (${result.dedupe.merged.map((m) => `${m.duplicateId}->${m.canonicalId}`).join(", ")})`
      : "";
    const warnNote = result.warningCount ? ` (${result.warningCount} with warning(s))` : "";
    const denom = result.dedupe ? result.dedupe.outputCount : list.length;
    console.log(
      `Jev (${result.model || "fallback"}): settled ${result.settled.length}/${denom}${warnNote}, fallback-escalated ${result.escalated.length}/${denom}${dedupeNote}${result.avgLatencyMs ? ` (avg ${result.avgLatencyMs}ms)` : ""}${result.fallbackReason ? ` [fallback: ${result.fallbackReason}]` : ""}`,
    );
    console.log(
      `Wrote: ${path.join(args.out, "jev-result.json")}, ${path.join(args.out, "escalated-findings.json")}`,
    );
  } else {
    console.log(JSON.stringify(result, null, 2));
  }
}
