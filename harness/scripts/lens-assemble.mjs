import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { ingestGateFindings, resolveFrontierPath } from "./frontier.mjs";
import { writeGateReceipt } from "./gate-receipt.mjs";
import {
  REPO_ROOT,
  loadProportionalityNotes,
  normalizeProportionalityNotes,
  parseFrontmatter,
  readText,
  readYaml,
} from "./lib.mjs";

function appendProportionalityLines(lines, { repoNotes, phaseNotes, target }) {
  if (repoNotes.length > 0) {
    lines.push("- Repo proportionality:");
    for (const note of repoNotes) lines.push(`  - ${note}`);
  }
  if (phaseNotes.length > 0) {
    lines.push("- Phase proportionality:");
    for (const note of phaseNotes) lines.push(`  - ${note}`);
  }
  if (target) {
    lines.push(`- Target scope: ${target.description}`);
    const targetNotes = normalizeProportionalityNotes(target.proportionality_notes);
    if (targetNotes.length > 0) {
      lines.push("- Target proportionality:");
      for (const note of targetNotes) lines.push(`  - ${note}`);
    }
  }
}

export function loadLensReviewConfig(phaseId = null, root = REPO_ROOT) {
  const defaults = {
    default_max_rounds: 1,
    hard_max_rounds: 4,
    extended_rounds_match: "all",
    extended_rounds_dispositions: ["escalate", "fix", "verify"],
    extended_rounds_severities: ["critical", "major"],
    above_hard_max_requires_human_approval: true,
    required_next_round_dispositions: ["fix", "verify", "escalate"],
    full_review_triggers: {
      dispositions: ["escalate"],
      severities: ["critical"],
    },
    max_findings_per_lens: 5,
  };
  const loopPath = path.join(root, "loop.yaml");
  if (!fs.existsSync(loopPath)) return defaults;
  const loop = readYaml(loopPath);
  const base = loop.gates?.local?.lens_review || {};
  const phaseOverride = phaseId ? loop.phases?.[phaseId]?.gates?.local?.lens_review || {} : {};
  return {
    ...defaults,
    ...base,
    ...phaseOverride,
    full_review_triggers: {
      ...defaults.full_review_triggers,
      ...(base.full_review_triggers || {}),
      ...(phaseOverride.full_review_triggers || {}),
    },
  };
}

export function evaluateNextRoundPolicy(
  judgments,
  { roundNumber = 1, phaseId = null, root = REPO_ROOT } = {},
) {
  const cfg = loadLensReviewConfig(phaseId, root);
  const reqDisps = new Set(cfg.required_next_round_dispositions || ["fix", "verify", "escalate"]);
  const active = (judgments || []).filter((j) => reqDisps.has(j.disposition));

  if (active.length === 0) {
    return {
      clean: true,
      needsNextRound: false,
      canContinueAutonomously: false,
      requiresHumanApproval: false,
      nextRoundNumber: null,
      nextReviewMode: null,
      reason: "Clean round: zero fix/verify/escalate findings remain.",
    };
  }

  const nextRoundNumber = roundNumber + 1;
  const fullDisps = new Set(cfg.full_review_triggers?.dispositions || ["escalate"]);
  const fullSevs = new Set(cfg.full_review_triggers?.severities || ["critical"]);
  const needsFull = active.some(
    (j) => fullDisps.has(j.disposition) || fullSevs.has(j.axes?.severity),
  );
  const nextReviewMode = needsFull ? "full" : "diff";

  if (nextRoundNumber <= cfg.default_max_rounds) {
    return {
      clean: false,
      needsNextRound: true,
      canContinueAutonomously: true,
      requiresHumanApproval: false,
      nextRoundNumber,
      nextReviewMode,
      reason: `Within default round budget (${nextRoundNumber}/${cfg.default_max_rounds}).`,
    };
  }

  const extDisps = new Set(cfg.extended_rounds_dispositions || ["escalate", "fix", "verify"]);
  const extSevs = new Set(cfg.extended_rounds_severities || ["critical", "major"]);
  const matchesExtended = active.some((j) => {
    const dispOk = extDisps.has(j.disposition);
    const sevOk = extSevs.has(j.axes?.severity);
    return cfg.extended_rounds_match === "any" ? dispOk || sevOk : dispOk && sevOk;
  });

  if (!matchesExtended) {
    return {
      clean: false,
      needsNextRound: false,
      canContinueAutonomously: false,
      requiresHumanApproval: false,
      nextRoundNumber: null,
      nextReviewMode: null,
      reason: `Round ${roundNumber} reached default cap (${cfg.default_max_rounds}) with no critical/major extended-round findings; apply remaining minor fixes locally and proceed to human approval without another review round.`,
    };
  }

  if (nextRoundNumber <= cfg.hard_max_rounds) {
    return {
      clean: false,
      needsNextRound: true,
      canContinueAutonomously: true,
      requiresHumanApproval: false,
      nextRoundNumber,
      nextReviewMode,
      reason: `Extended round ${nextRoundNumber}/${cfg.hard_max_rounds} unlocked by severity/disposition policy.`,
    };
  }

  return {
    clean: false,
    needsNextRound: true,
    canContinueAutonomously: false,
    requiresHumanApproval: Boolean(cfg.above_hard_max_requires_human_approval),
    nextRoundNumber,
    nextReviewMode,
    reason: `Reached hard_max_rounds (${cfg.hard_max_rounds}); explicit human approval (--approve-extended-rounds) is required to run Round ${nextRoundNumber}.`,
  };
}

/**
 * Parse a file-anchor specification (`path`, `path#L10-L80`, `path#Section`, or `path#span::note`).
 *
 * @param {string | { path: string; span?: string | null; note?: string | null; ref?: string }} raw
 */
export function parseAnchorSpec(raw) {
  if (raw && typeof raw === "object") {
    const filePath = String(raw.path || "").trim();
    if (!filePath) throw new Error("Anchor object must include a non-empty `path`.");
    const span = raw.span ? String(raw.span).trim() : null;
    const note = raw.note ? String(raw.note).trim() : null;
    return { path: filePath, span, note, ref: span ? `${filePath}#${span}` : filePath };
  }
  const str = String(raw || "").trim();
  if (!str) throw new Error("Anchor specification cannot be empty.");
  const sepIdx = str.indexOf("::");
  const refPart = (sepIdx === -1 ? str : str.slice(0, sepIdx)).trim();
  const note = sepIdx === -1 ? null : str.slice(sepIdx + 2).trim() || null;
  const hashIdx = refPart.indexOf("#");
  const filePath = (hashIdx === -1 ? refPart : refPart.slice(0, hashIdx)).trim();
  const span = hashIdx === -1 ? null : refPart.slice(hashIdx + 1).trim() || null;
  if (!filePath) throw new Error(`Invalid anchor '${raw}': missing file path.`);
  return { path: filePath, span, note, ref: span ? `${filePath}#${span}` : filePath };
}

/**
 * Load anchors from a JSON array file or newline-delimited text file (`#` comments ignored).
 *
 * @param {string} filePath
 * @param {string} [root]
 */
export function loadAnchorsFromFile(filePath, root = REPO_ROOT) {
  const abs = path.isAbsolute(filePath) ? filePath : path.join(root, filePath);
  const raw = fs.readFileSync(abs, "utf8").trim();
  if (!raw) return [];
  if (abs.endsWith(".json") || raw.startsWith("[")) {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      throw new Error(`Anchors file '${filePath}' JSON must be an array.`);
    }
    return parsed.map((entry) => parseAnchorSpec(entry));
  }
  return raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith("#"))
    .map((line) => parseAnchorSpec(line));
}

function loadAgentTurnBudget(agentName, fallbackMaxTurns, fallbackExploreTurns, root = REPO_ROOT) {
  const agentPath = path.join(root, "harness", "agents", `${agentName}.md`);
  if (!fs.existsSync(agentPath)) {
    return { maxTurns: fallbackMaxTurns, maxExplorationTurns: fallbackExploreTurns };
  }
  const { data } = parseFrontmatter(readText(agentPath));
  return {
    maxTurns: typeof data.max_turns === "number" ? data.max_turns : fallbackMaxTurns,
    maxExplorationTurns:
      typeof data.max_exploration_turns === "number"
        ? data.max_exploration_turns
        : fallbackExploreTurns,
  };
}

export function loadPhaseAndTarget(phaseId, targetId, root = REPO_ROOT) {
  const phasePath = path.join(root, "lenses", phaseId, `phase-${phaseId}.yaml`);
  if (!fs.existsSync(phasePath)) {
    throw new Error(`Unknown phase '${phaseId}' (missing ${phasePath})`);
  }
  const phase = readYaml(phasePath);

  let target = null;
  if (targetId) {
    const targetPath = path.join(root, "lenses", `target-${targetId}.yaml`);
    if (!fs.existsSync(targetPath)) {
      throw new Error(`Unknown target '${targetId}' (missing ${targetPath})`);
    }
    if (phase.targets && !phase.targets.includes(targetId)) {
      throw new Error(`Target '${targetId}' is not enabled for phase '${phaseId}'`);
    }
    target = readYaml(targetPath);
  }

  const orderedLensIds = [];
  for (const id of [...(phase.lenses || []), ...(target?.lenses || [])]) {
    if (!orderedLensIds.includes(id)) orderedLensIds.push(id);
  }
  const lenses = orderedLensIds.map((id) => readYaml(path.join(root, "lenses", `lens-${id}.yaml`)));
  const lensReviewCfg = loadLensReviewConfig(phaseId, root);

  return {
    phase,
    target,
    lenses,
    effectiveMaxFindings:
      target?.max_findings ?? phase.max_findings ?? lensReviewCfg.max_findings_per_lens ?? 5,
  };
}

/**
 * @param {{
 *   phaseId: string;
 *   targetId?: string | null;
 *   artifactPath: string;
 *   supportingArtifacts?: string[];
 *   anchors?: Array<string | { path: string; span?: string | null; note?: string | null }>;
 *   roundNumber?: number;
 *   diffPath?: string | null;
 *   fullReview?: boolean;
 *   approveExtendedRounds?: boolean;
 *   handled?: Array<{ id: string; status: string; location: string; issue: string; reason?: string }>;
 *   maxTurns?: number;
 *   maxExplorationTurns?: number;
 *   root?: string;
 * }} opts
 */
export function assembleReviewPrompts({
  phaseId,
  targetId = null,
  artifactPath,
  supportingArtifacts = [],
  anchors = [],
  roundNumber = 1,
  diffPath = null,
  fullReview = false,
  approveExtendedRounds = false,
  handled = [],
  maxTurns,
  maxExplorationTurns,
  root = REPO_ROOT,
}) {
  if (!Number.isInteger(roundNumber) || roundNumber < 1) {
    throw new Error(`Invalid roundNumber '${roundNumber}': must be a positive integer.`);
  }
  const lensReviewCfg = loadLensReviewConfig(phaseId, root);
  if (
    roundNumber > lensReviewCfg.hard_max_rounds &&
    lensReviewCfg.above_hard_max_requires_human_approval &&
    !approveExtendedRounds
  ) {
    throw new Error(
      `Round ${roundNumber} exceeds hard_max_rounds (${lensReviewCfg.hard_max_rounds}) for phase '${phaseId}'. Stop and obtain explicit human approval (--approve-extended-rounds) before continuing.`,
    );
  }
  if (roundNumber >= 2 && !diffPath && !fullReview) {
    throw new Error(
      `Round ${roundNumber} requires --diff <path> (diff-only review) or --full (full re-review after critical/escalate).`,
    );
  }
  const { phase, target, lenses, effectiveMaxFindings } = loadPhaseAndTarget(
    phaseId,
    targetId,
    root,
  );
  const parsedAnchors = (anchors || []).map((a) => parseAnchorSpec(a));
  const agentBudget = loadAgentTurnBudget("lens-reviewer", 8, 3, root);
  const resolvedMaxTurns = maxTurns ?? agentBudget.maxTurns;
  const resolvedMaxExplore = maxExplorationTurns ?? agentBudget.maxExplorationTurns;
  const repoNotes = loadProportionalityNotes({ root }).repo || [];
  const phaseNotes = normalizeProportionalityNotes(phase.proportionality_notes);

  return lenses.map((lens) => {
    const siblings = lenses.filter((l) => l.id !== lens.id);
    const lines = [];
    lines.push(
      `Review the supplied artifact for phase \`${phase.id}\` (${phase.name})${target ? ` — target \`${target.id}\` (${target.name})` : ""} through the assigned lens below.`,
    );
    lines.push("");
    lines.push("## Context rules");
    lines.push(
      "- Evaluate the supplied artifacts and anchors listed below. You see none of the author's conversation, so assume no prior discussions.",
    );
    lines.push(
      `- Turn & exploration budget: stay within ${resolvedMaxTurns} total turns and at most ${resolvedMaxExplore} exploration turns reading repo files outside the supplied artifacts and anchors. Batch parallel reads per turn, stop exploring once the exploration budget is spent, and reserve your final turn for valid JSON output.`,
    );
    if (parsedAnchors.length > 0) {
      lines.push(
        "- Inspect the anchored file references below before exploring any other repo files.",
      );
    }
    lines.push(
      "- Flag gaps or contradictions that the artifacts, anchors, and repo together leave open.",
    );
    appendProportionalityLines(lines, { repoNotes, phaseNotes, target });
    lines.push("");
    lines.push("## Supplied artifacts");
    lines.push(`- Primary artifact (\`${phase.artifact_under_review}\`): ${artifactPath}`);
    for (const sup of supportingArtifacts) {
      lines.push(`- Supporting artifact: ${sup}`);
    }
    if (parsedAnchors.length > 0) {
      lines.push("");
      lines.push("## Anchors & reference files");
      for (const a of parsedAnchors) {
        lines.push(`- \`${a.ref}\`${a.note ? ` — ${a.note}` : ""}`);
      }
    }
    lines.push("");
    lines.push(`## Round ${roundNumber}`);
    if (diffPath) {
      lines.push(`- Review only what changed: ${diffPath}`);
      lines.push("- Confirm each fix listed below. Everything else is settled.");
    } else {
      lines.push("- Review everything listed above.");
    }
    lines.push("- Already handled:");
    if (handled.length > 0) {
      for (const h of handled) {
        lines.push(
          `  - ${h.id} (${h.status}) ${h.location}: ${h.issue}${h.reason ? ` Reason: ${h.reason}` : ""}`,
        );
      }
    } else {
      lines.push("  - Nothing yet.");
    }
    lines.push("");
    lines.push("## Phase contract");
    lines.push(`- Core question: ${phase.core_question}`);
    if (phase.vocabulary_style) lines.push(`- Vocabulary style: ${phase.vocabulary_style}`);
    lines.push(`- Max findings: ${effectiveMaxFindings}`);
    lines.push("- Ceiling (settled upstream — do not re-litigate):");
    for (const c of phase.guardrails.ceiling || []) lines.push(`  - ${c}`);
    lines.push("- Floor (out of phase — do not prescribe downstream details):");
    for (const f of phase.guardrails.floor || []) lines.push(`  - ${f}`);
    if (phase.self_filters?.length) {
      lines.push("- Self-filters (drop a finding if any condition holds):");
      for (const sf of phase.self_filters) {
        lines.push(`  - **${sf.name}:** ${sf.drop_if}`);
      }
    }
    lines.push("");
    lines.push("## Assigned lens");
    lines.push(`- \`lens_id\`: ${lens.id}`);
    lines.push(`- \`lens_name\`: ${lens.name}`);
    lines.push(`- \`lens_description\`: ${lens.description}`);
    lines.push("- Mandate:");
    for (const m of lens.mandate || []) {
      lines.push(`  - **${m.dimension}:** ${m.focus}`);
    }
    if (lens.calibration?.length) {
      lines.push("- Calibration examples:");
      for (const cal of lens.calibration) {
        lines.push(`  - Keep: ${cal.keep}`);
        lines.push(`  - Drop: ${cal.drop}`);
      }
    }
    lines.push("");
    lines.push("## Sibling lenses & lateral exclusion");
    lines.push(
      `Stay strictly inside your assigned lens (\`${lens.id}\`). Do not report issues covered by the other lenses active in this review round:`,
    );
    for (const sib of siblings) {
      lines.push(`- **${sib.name}** (\`${sib.id}\`): ${sib.description}`);
    }

    return {
      lensId: lens.id,
      lensName: lens.name,
      maxFindings: effectiveMaxFindings,
      maxTurns: resolvedMaxTurns,
      maxExplorationTurns: resolvedMaxExplore,
      anchors: parsedAnchors,
      prompt: lines.join("\n"),
    };
  });
}

/**
 * Write assembled per-lens prompts as standalone files for file-referenced dispatch.
 *
 * @param {ReturnType<typeof assembleReviewPrompts>} prompts
 * @param {string} outDir
 * @param {{ phase: string; target?: string | null; round?: number; artifactPath?: string }} meta
 */
export function writeReviewPromptsToDir(prompts, outDir, meta) {
  fs.mkdirSync(outDir, { recursive: true });
  const entries = prompts.map((p) => {
    const promptFile = path.join(outDir, `${p.lensId}.md`);
    fs.writeFileSync(promptFile, `${p.prompt}\n`, "utf8");
    return {
      lensId: p.lensId,
      lensName: p.lensName,
      maxFindings: p.maxFindings,
      maxTurns: p.maxTurns,
      maxExplorationTurns: p.maxExplorationTurns,
      promptFile: promptFile.replace(/\\/g, "/"),
    };
  });
  const manifest = {
    phase: meta.phase,
    target: meta.target || null,
    round: meta.round || 1,
    artifactPath: meta.artifactPath || null,
    anchors: prompts[0]?.anchors || [],
    prompts: entries,
  };
  const manifestFile = path.join(outDir, "manifest.json");
  fs.writeFileSync(manifestFile, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
  return { manifestFile: manifestFile.replace(/\\/g, "/"), manifest };
}

export function evaluateTriageRoute(axesScores, triage = readYaml("lenses/triage.yaml")) {
  for (const rule of triage.routing_rules || []) {
    const matches = Object.entries(rule.when || {}).every(([axisId, allowedValues]) =>
      allowedValues.includes(axesScores[axisId]),
    );
    if (matches) return rule.disposition;
  }
  if (triage.default_disposition) return triage.default_disposition;
  throw new Error(`No triage routing rule matched axes: ${JSON.stringify(axesScores)}`);
}

/**
 * @param {{
 *   phaseId: string;
 *   targetId?: string | null;
 *   artifactPath: string;
 *   supportingArtifacts?: string[];
 *   anchors?: Array<string | { path: string; span?: string | null; note?: string | null }>;
 *   findings?: Array<{ id: string; lens?: string; lenses?: string[]; location: string; issue: string; evidence: string; impact: string; resolution_criteria: string; repeatOf?: string; stillBroken?: boolean }>;
 *   roundNumber?: number;
 *   diffPath?: string | null;
 *   maxTurns?: number;
 *   maxExplorationTurns?: number;
 *   root?: string;
 * }} opts
 */
export function assembleJudgePrompt({
  phaseId,
  targetId = null,
  artifactPath,
  supportingArtifacts = [],
  anchors = [],
  findings = [],
  roundNumber = 1,
  diffPath = null,
  maxTurns,
  maxExplorationTurns,
  root = REPO_ROOT,
}) {
  const { phase, target } = loadPhaseAndTarget(phaseId, targetId, root);
  const triage = readYaml(path.join(root, "lenses", "triage.yaml"));
  const axes = (triage.axes || []).map((id) =>
    readYaml(path.join(root, "lenses", `axis-${id}.yaml`)),
  );
  const parsedAnchors = (anchors || []).map((a) => parseAnchorSpec(a));
  const agentBudget = loadAgentTurnBudget("triage-judge", 6, 2, root);
  const resolvedMaxTurns = maxTurns ?? agentBudget.maxTurns;
  const resolvedMaxExplore = maxExplorationTurns ?? agentBudget.maxExplorationTurns;
  const repoNotes = loadProportionalityNotes({ root }).repo || [];
  const phaseNotes = normalizeProportionalityNotes(phase.proportionality_notes);

  const lines = [];
  lines.push(
    `Judge the review findings below for phase \`${phase.id}\` (${phase.name})${target ? ` — target \`${target.id}\` (${target.name})` : ""} — round ${roundNumber}.`,
  );
  lines.push("");
  lines.push("## Context rules");
  lines.push(
    "- Hard-fallback System-2 judge: evaluate each finding against the supplied artifacts and anchors without prior conversation context.",
  );
  lines.push(
    `- Turn & exploration budget: stay within ${resolvedMaxTurns} total turns and at most ${resolvedMaxExplore} exploration turns inspecting other repo files to verify specific claims. Batch parallel reads per turn and reserve your final turn for valid JSON output.`,
  );
  lines.push("- Score strictly from verified evidence, the phase contract, and the rubric below.");
  appendProportionalityLines(lines, { repoNotes, phaseNotes, target });
  lines.push("");
  lines.push("## Supplied artifacts");
  lines.push(`- Primary artifact (\`${phase.artifact_under_review}\`): ${artifactPath}`);
  for (const sup of supportingArtifacts) lines.push(`- Supporting artifact: ${sup}`);
  if (diffPath) lines.push(`- Round diff: ${diffPath}`);
  if (parsedAnchors.length > 0) {
    lines.push("");
    lines.push("## Anchors & reference files");
    for (const a of parsedAnchors) {
      lines.push(`- \`${a.ref}\`${a.note ? ` — ${a.note}` : ""}`);
    }
  }
  lines.push("");
  lines.push("## Phase contract");
  lines.push(`- Core question: ${phase.core_question}`);
  lines.push("- Ceiling (settled upstream — findings re-litigating this are `drop`):");
  for (const c of phase.guardrails?.ceiling || []) lines.push(`  - ${c}`);
  lines.push("- Floor (out of phase — valid downstream concerns are `downstream_drift`):");
  for (const f of phase.guardrails?.floor || []) lines.push(`  - ${f}`);
  if (phase.self_filters?.length) {
    lines.push(
      "- Self-filters (reviewers should leave these out. Score a match `downstream_drift` when the concern is real and a later phase must still settle or test it, and `drop` when nothing is left to settle):",
    );
    for (const sf of phase.self_filters) {
      lines.push(`  - **${sf.name}:** ${sf.drop_if}`);
    }
  }
  lines.push("");
  lines.push("## Triage axes");
  for (const axis of axes) {
    lines.push(`### \`${axis.id}\``);
    if (axis.purpose) lines.push(`- Purpose: ${axis.purpose}`);
    lines.push(`- Question: ${axis.question}`);
    for (const v of axis.values || []) {
      lines.push(`  - \`${v.key}\`: ${v.description}`);
    }
  }
  lines.push("");
  lines.push("## Dispositions");
  for (const d of triage.dispositions || []) {
    lines.push(`- \`${d.key}\`: ${d.action}`);
  }
  lines.push("");
  lines.push("## Routing rules");
  (triage.routing_rules || []).forEach((rule, idx) => {
    const conds = Object.entries(rule.when || {})
      .map(([k, vals]) => `\`${k}\` in [${vals.map((v) => `\`${v}\``).join(", ")}]`)
      .join(" AND ");
    lines.push(`${idx + 1}. When ${conds} → \`${rule.disposition}\``);
  });
  lines.push("");
  lines.push("## Findings to judge");
  if (findings.length === 0) {
    lines.push('No findings to judge. Return `{"judgments": []}`.');
  } else {
    for (const f of findings) {
      const lensLabel = Array.isArray(f.lenses) ? f.lenses.join(", ") : f.lens || "unknown";
      lines.push(`### ${f.id} (lens: ${lensLabel})`);
      lines.push(`- Location: ${f.location}`);
      lines.push(`- Issue: ${f.issue}`);
      lines.push(`- Evidence: ${f.evidence}`);
      lines.push(`- Impact: ${f.impact}`);
      lines.push(`- Resolution criteria: ${f.resolution_criteria}`);
      if (f.repeatOf) lines.push(`- Repeat of: ${f.repeatOf} (\`stillBroken\`: ${f.stillBroken})`);
    }
  }

  return lines.join("\n");
}

const DISTRIBUTED_REVIEW_KINDS = new Set(["review_comment", "review_summary"]);

function applyExternalPrNonDropRule(judgment, derivedDisposition) {
  if (
    derivedDisposition === "drop" &&
    judgment.source_gate === "distributed" &&
    DISTRIBUTED_REVIEW_KINDS.has(judgment.source_kind)
  ) {
    return {
      disposition: "escalate",
      override_reason: "external_pr_comment_non_drop",
      overridden: true,
    };
  }
  return {
    disposition: derivedDisposition,
    override_reason: judgment.override_reason,
    overridden: judgment.disposition !== undefined && judgment.disposition !== derivedDisposition,
  };
}

/**
 * Project settled triage judgments orthogonally onto the canonical `frontier_plan`
 * contract and compute `distributed_batch_verdict` when operating on distributed gate inputs.
 *
 * @param {Array<{ id?: string; disposition: string; source_gate?: string; [key: string]: any }>} judgments
 * @param {{ sourceGate?: string | null; capsExceeded?: boolean; specSubstantive?: boolean }} [opts]
 */
export function projectFrontierPlan(
  judgments,
  { sourceGate = null, capsExceeded = false, specSubstantive = false } = {},
) {
  const authoring_items = [];
  const autonomous_exploration_items = [];
  const human_escalation_items = [];
  const non_blocking_items = [];

  for (const item of judgments || []) {
    switch (item.disposition) {
      case "fix":
        authoring_items.push({
          ...item,
          readiness: "clear",
          lane: "authoring",
          suggested_grapes: [],
        });
        break;
      case "verify":
        autonomous_exploration_items.push({
          ...item,
          readiness: "unsettled",
          lane: "autonomous_exploration",
          suggested_grapes: ["Explore", "Research", "Prototype"],
        });
        break;
      case "escalate":
        human_escalation_items.push({
          ...item,
          readiness: "unsettled",
          lane: "human_escalation",
          suggested_grapes: ["Scout", "Assess", "Grill"],
        });
        break;
      default:
        non_blocking_items.push({
          ...item,
          readiness: "settled",
          lane: "non_blocking",
          suggested_grapes: [],
        });
        break;
    }
  }

  const isDistributed =
    sourceGate === "distributed" || (judgments || []).some((j) => j.source_gate === "distributed");

  let distributed_batch_verdict = null;
  if (isDistributed) {
    if (capsExceeded) {
      distributed_batch_verdict = "hard_stop";
    } else if (specSubstantive || human_escalation_items.length > 0) {
      distributed_batch_verdict = "human_pause_mixed";
    } else if (authoring_items.length > 0 || autonomous_exploration_items.length > 0) {
      distributed_batch_verdict = "autonomous_fix";
    } else {
      distributed_batch_verdict = "drop_defer_only";
    }
  }

  return {
    authoring_items,
    autonomous_exploration_items,
    human_escalation_items,
    non_blocking_items,
    distributed_batch_verdict,
  };
}

/**
 * Deterministically route and merge optional Jev-settled judgments with
 * System-2 `triage-judge` judgments into one verified verdict list.
 *
 * @param {{
 *   jevResult?: { settled?: any[]; escalated?: any[]; model?: string | null; fallbackReason?: string | null; avgLatencyMs?: number } | null;
 *   system2Judgments?: Array<{ id: string; axes: Record<string, string>; disposition?: string; reason?: string }>;
 *   triage?: any;
 *   roundNumber?: number;
 *   phaseId?: string | null;
 *   sourceGate?: string | null;
 *   capsExceeded?: boolean;
 *   specSubstantive?: boolean;
 *   root?: string;
 * }} opts
 */
export function mergeTriageJudgments({
  jevResult = null,
  system2Judgments = [],
  triage = readYaml("lenses/triage.yaml"),
  roundNumber = 1,
  phaseId = null,
  sourceGate = null,
  capsExceeded = false,
  specSubstantive = false,
  root = REPO_ROOT,
}) {
  const byId = new Map();

  for (const j of jevResult?.settled || []) {
    const derived = evaluateTriageRoute(j.axes || {}, triage);
    const ruled = applyExternalPrNonDropRule(j, derived);
    byId.set(j.id, {
      ...j,
      disposition: ruled.disposition,
      overridden: ruled.overridden,
      ...(ruled.override_reason ? { override_reason: ruled.override_reason } : {}),
      source: j.source || `jev:${jevResult?.model || "unknown"}`,
    });
  }

  for (const j of system2Judgments || []) {
    const derived = evaluateTriageRoute(j.axes || {}, triage);
    const ruled = applyExternalPrNonDropRule(j, derived);
    byId.set(j.id, {
      ...j,
      disposition: ruled.disposition,
      overridden: ruled.overridden,
      ...(ruled.override_reason ? { override_reason: ruled.override_reason } : {}),
      source: "system2:triage-judge",
    });
  }

  const missingEscalatedIds = (jevResult?.escalated || [])
    .map((f) => f.id)
    .filter((id) => !byId.has(id));

  const judgments = [...byId.values()];
  const byDisposition = {};
  const bySeverity = {};
  for (const j of judgments) {
    byDisposition[j.disposition] = (byDisposition[j.disposition] || 0) + 1;
    const sev = j.axes?.severity || "unknown";
    bySeverity[sev] = (bySeverity[sev] || 0) + 1;
  }

  const nextRound = evaluateNextRoundPolicy(judgments, { roundNumber, phaseId, root });
  const frontier_plan = projectFrontierPlan(judgments, {
    sourceGate,
    capsExceeded,
    specSubstantive,
  });

  return {
    summary: {
      total: judgments.length,
      jevSettled: (jevResult?.settled || []).length,
      sys2Judged: (system2Judgments || []).length,
      jevModel: jevResult?.model || null,
      jevAvgLatencyMs: jevResult?.avgLatencyMs || 0,
      fallbackReason: jevResult?.fallbackReason || null,
      missingEscalatedIds,
      byDisposition,
      bySeverity,
      nextRound,
    },
    judgments,
    frontier_plan,
  };
}

function parseArgs(argv) {
  const args = { _: [], supporting: [], anchors: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--supporting") {
      args.supporting.push(argv[++i]);
    } else if (a === "--anchor") {
      args.anchors.push(argv[++i]);
    } else if (a.startsWith("--")) {
      const key = a.slice(2);
      const next = argv[i + 1];
      if (!next || next.startsWith("--")) {
        args[key] = true;
      } else {
        args[key] = argv[++i];
      }
    } else {
      args._.push(a);
    }
  }
  return args;
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  const args = parseArgs(process.argv.slice(2));
  const cmd = args._[0];

  if (!cmd || args.help) {
    console.log(
      [
        "Usage:",
        "  node harness/scripts/lens-assemble.mjs review --phase <p> [--target <t>] --artifact <path> [--supporting <p>...] [--anchor <path[#span][::note]>...] [--anchors-file <path>] [--out <dir>] [--round 1] [--diff <path> | --full] [--approve-extended-rounds]",
        "  node harness/scripts/lens-assemble.mjs judge  --phase <p> [--target <t>] --artifact <path> [--supporting <p>...] [--anchor <path[#span][::note]>...] [--anchors-file <path>] --findings <file.json> [--out <file>] [--round 1]",
        "  node harness/scripts/lens-assemble.mjs route  [--jev <jev-result.json>] [--judgments <sys2-judgments.json>] [--phase <p>] [--round 1] [--source-gate <local|distributed>] [--caps-exceeded] [--spec-substantive]",
      ].join("\n"),
    );
    process.exit(0);
  }

  const combinedAnchors = [
    ...(args["anchors-file"] ? loadAnchorsFromFile(args["anchors-file"]) : []),
    ...args.anchors,
  ];

  if (cmd === "review") {
    const handled = args.handled ? JSON.parse(fs.readFileSync(args.handled, "utf8")) : [];
    const roundNumber = Number(args.round || 1);
    const prompts = assembleReviewPrompts({
      phaseId: args.phase,
      targetId: args.target || null,
      artifactPath: args.artifact,
      supportingArtifacts: args.supporting,
      anchors: combinedAnchors,
      roundNumber,
      diffPath: args.diff || null,
      fullReview: Boolean(args.full),
      approveExtendedRounds: Boolean(args["approve-extended-rounds"]),
      handled,
    });
    if (typeof args.out === "string") {
      const written = writeReviewPromptsToDir(prompts, args.out, {
        phase: args.phase,
        target: args.target || null,
        round: roundNumber,
        artifactPath: args.artifact,
      });
      console.log(JSON.stringify(written, null, 2));
    } else {
      console.log(
        JSON.stringify({ phase: args.phase, target: args.target || null, prompts }, null, 2),
      );
    }
  } else if (cmd === "judge") {
    const findings = args.findings ? JSON.parse(fs.readFileSync(args.findings, "utf8")) : [];
    const prompt = assembleJudgePrompt({
      phaseId: args.phase,
      targetId: args.target || null,
      artifactPath: args.artifact,
      supportingArtifacts: args.supporting,
      anchors: combinedAnchors,
      findings,
      roundNumber: Number(args.round || 1),
      diffPath: args.diff || null,
    });
    if (typeof args.out === "string") {
      fs.mkdirSync(path.dirname(args.out), { recursive: true });
      fs.writeFileSync(args.out, `${prompt}\n`, "utf8");
      console.log(
        JSON.stringify(
          {
            phase: args.phase,
            target: args.target || null,
            round: Number(args.round || 1),
            promptFile: args.out.replace(/\\/g, "/"),
          },
          null,
          2,
        ),
      );
    } else {
      console.log(prompt);
    }
  } else if (cmd === "route") {
    const jevResult = args.jev ? JSON.parse(fs.readFileSync(args.jev, "utf8")) : null;
    const rawSys2 = args.judgments ? JSON.parse(fs.readFileSync(args.judgments, "utf8")) : [];
    const sys2List = Array.isArray(rawSys2) ? rawSys2 : rawSys2.judgments || [];
    const merged = mergeTriageJudgments({
      jevResult,
      system2Judgments: sys2List,
      phaseId: args.phase || null,
      roundNumber: Number(args.round || 1),
      sourceGate: typeof args["source-gate"] === "string" ? args["source-gate"] : null,
      capsExceeded: Boolean(args["caps-exceeded"]),
      specSubstantive: Boolean(args["spec-substantive"]),
    });
    if (merged.summary.missingEscalatedIds.length > 0) {
      console.error(
        `[route] Missing System-2 judgments for escalated finding(s): ${merged.summary.missingEscalatedIds.join(", ")}`,
      );
      process.exit(1);
    }

    // Auto-ingest verify/escalate findings into Exploration Tree when --frontier-file or --epic is given
    const reEntryFindings = [
      ...(merged.frontier_plan?.autonomous_exploration_items || []),
      ...(merged.frontier_plan?.human_escalation_items || []),
    ];
    if (reEntryFindings.length > 0 && (args["frontier-file"] || args.epic)) {
      const fPath = resolveFrontierPath({
        epic: args.epic || "unknown",
        phase: args.phase || "design",
        target: args.target || null,
        file: args["frontier-file"] || null,
      });
      merged.frontier_reentry = ingestGateFindings(fPath, {
        epic: args.epic || "unknown",
        phase: args.phase || "design",
        target: args.target || null,
        origin: args["source-gate"] === "distributed" ? "distributed_gate" : "local_gate",
        findings: reEntryFindings,
      });
    }

    // Record SHA-256 freshness receipt when --artifact is passed and route exited cleanly
    if (args.artifact && !merged.summary.nextRound.needsNextRound) {
      const { receiptPath, receipt } = writeGateReceipt({
        phase: args.phase || "design",
        artifactPath: args.artifact,
        target: args.target || null,
        round: Number(args.round || 1),
        tier0Passed: true,
        lensClean: true,
        routeSummary: merged.summary,
      });
      merged.gate_receipt = { receiptPath, artifact_sha256: receipt.artifact_sha256 };
    }

    if (typeof args.out === "string") {
      fs.mkdirSync(path.dirname(args.out), { recursive: true });
      fs.writeFileSync(args.out, `${JSON.stringify(merged, null, 2)}\n`, "utf8");
    }
    console.log(JSON.stringify(merged, null, 2));
  } else {
    console.error(`Unknown subcommand '${cmd}'. Run with --help.`);
    process.exit(1);
  }
}
