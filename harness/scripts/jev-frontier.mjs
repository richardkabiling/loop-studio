import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { TypeSafeClient, choice, noul } from "@typesafe-ai/sdk";
import { DEFAULT_MAX_DEPTH, getAncestorChain, getNodeDepth, loadFrontier } from "./frontier.mjs";
import { loadLocalEnvIfPresent } from "./jev-triage.mjs";
import { REPO_ROOT, readYaml } from "./lib.mjs";

export const FRONTIER_JEV_DEFAULTS = {
  EVIDENCE_MIN_PROB: 0.7,
  HUMAN_DECISION_MIN_PROB: 0.7,
  DECOMPOSE_MIN_PROB: 0.7,
  GROUNDED_FOR_GRILL_MIN_PROB: 0.7,
  PLACE_BELONGS_MIN_PROB: 0.7,
  PLACE_CHILD_MIN_PROB: 0.65,
  PLACE_MARGIN_MIN: 0.2,
  MAX_STATE_CHARS: 64000,
  CONCURRENCY: 4,
};

export function loadFrontierJevThresholds(root = REPO_ROOT) {
  const loopPath = path.join(root, "loop.yaml");
  if (!fs.existsSync(loopPath)) return { ...FRONTIER_JEV_DEFAULTS };
  const cfg = readYaml(loopPath)?.system1_guards?.frontier || {};
  return {
    EVIDENCE_MIN_PROB: cfg.evidence_min_prob ?? FRONTIER_JEV_DEFAULTS.EVIDENCE_MIN_PROB,
    HUMAN_DECISION_MIN_PROB:
      cfg.human_decision_min_prob ?? FRONTIER_JEV_DEFAULTS.HUMAN_DECISION_MIN_PROB,
    DECOMPOSE_MIN_PROB: cfg.decompose_min_prob ?? FRONTIER_JEV_DEFAULTS.DECOMPOSE_MIN_PROB,
    GROUNDED_FOR_GRILL_MIN_PROB:
      cfg.grounded_for_grill_min_prob ?? FRONTIER_JEV_DEFAULTS.GROUNDED_FOR_GRILL_MIN_PROB,
    PLACE_BELONGS_MIN_PROB:
      cfg.place_belongs_min_prob ?? FRONTIER_JEV_DEFAULTS.PLACE_BELONGS_MIN_PROB,
    PLACE_CHILD_MIN_PROB: cfg.place_child_min_prob ?? FRONTIER_JEV_DEFAULTS.PLACE_CHILD_MIN_PROB,
    PLACE_MARGIN_MIN: cfg.place_margin_min ?? FRONTIER_JEV_DEFAULTS.PLACE_MARGIN_MIN,
    MAX_STATE_CHARS: cfg.max_state_chars ?? FRONTIER_JEV_DEFAULTS.MAX_STATE_CHARS,
    CONCURRENCY: cfg.concurrency ?? FRONTIER_JEV_DEFAULTS.CONCURRENCY,
  };
}

function loadPhaseGuardrails(phase, root = REPO_ROOT) {
  const phasePath = path.join(root, "lenses", phase, `phase-${phase}.yaml`);
  if (!fs.existsSync(phasePath)) return { ceiling: [], floor: [] };
  const doc = readYaml(phasePath);
  return {
    ceiling: doc?.guardrails?.ceiling || [],
    floor: doc?.guardrails?.floor || [],
  };
}

/**
 * Build a compact, deterministic ancestor-scoped state string for TypeSafe Jev.
 */
export function buildJevNodeState(tree, nodeId, { root = REPO_ROOT, maxChars = 64000 } = {}) {
  const node = tree.nodes[nodeId];
  if (!node) throw new Error(`Unknown frontier node '${nodeId}'`);
  const { ceiling, floor } = loadPhaseGuardrails(tree.phase || "design", root);
  const ancestors = getAncestorChain(tree, nodeId);
  const otherNodes = Object.values(tree.nodes).filter((n) => n.id !== nodeId);

  const lines = [
    `PHASE: ${tree.phase}${tree.target ? ` | TARGET: ${tree.target}` : ""}`,
    `PHASE CEILING: ${ceiling.join("; ") || "Upstream phase artifacts are settled."}`,
    `PHASE FLOOR: ${floor.join("; ") || "Avoid downstream implementation minutiae."}`,
    "",
    "ANCESTOR PATH (root -> parent):",
    ...(ancestors.length > 0
      ? ancestors.flatMap((a) => [
          `- ${a.id} [${a.status}]: ${a.question}`,
          ...(a.history || []).map(
            (h) =>
              `  • [${h.step}|${h.actor}] ${h.result}${h.evidence?.length ? ` (evidence: ${h.evidence.join(", ")})` : ""}`,
          ),
        ])
      : ["- (root node)"]),
    "",
    "EXISTING TREE QUESTIONS (for dedupe & decomposition check):",
    ...(otherNodes.length > 0
      ? otherNodes.map((n) => `- ${n.id} [${n.status}]: ${n.question}`)
      : ["- (none)"]),
    "",
    `CURRENT NODE: ${node.id} [${node.status}]`,
    `QUESTION: ${node.question}`,
    "HISTORY:",
    ...((node.history || []).length > 0
      ? node.history.map(
          (h) =>
            `- [${h.step}|${h.actor}] ${h.result}${h.evidence?.length ? ` (evidence: ${h.evidence.join(", ")})` : ""}`,
        )
      : ["- (empty)"]),
  ];

  const text = lines.join("\n");
  return text.length > maxChars ? text.slice(0, maxChars) : text;
}

function createClient(injectedClient = null) {
  if (injectedClient) return injectedClient;
  loadLocalEnvIfPresent();
  const apiKey = process.env.TYPESAFE_API_KEY;
  if (!apiKey) return null;
  return new TypeSafeClient({ apiKey });
}

function getChoiceArgmax(choiceResult) {
  const probs = choiceResult?.probabilities || choiceResult?.scores || {};
  const entries = Object.entries(probs).sort((a, b) => b[1] - a[1]);
  if (entries.length === 0) {
    return { key: choiceResult?.choice || null, prob: 0, secondProb: 0, margin: 0, probs };
  }
  const [topKey, topProb] = entries[0];
  const secondProb = entries[1]?.[1] ?? 0;
  return { key: topKey, prob: topProb, secondProb, margin: topProb - secondProb, probs };
}

function getNoulProb(noulResult) {
  if (typeof noulResult === "number") return noulResult;
  if (typeof noulResult?.probability === "number") return noulResult.probability;
  if (typeof noulResult?.score === "number") return noulResult.score;
  if (typeof noulResult?.yes === "number") return noulResult.yes;
  return 0;
}

/**
 * Jev #1: Judge whether a frontier node is settled (with deterministic pre-Jev & post-Jev G0 guards).
 *
 * @param {any} tree
 * @param {string} nodeId
 * @param {{ root?: string; client?: any }} [opts]
 */
export async function judgeFrontierNode(
  tree,
  nodeId,
  { root = REPO_ROOT, client: injectedClient = null } = {},
) {
  const node = tree.nodes[nodeId];
  if (!node) throw new Error(`Unknown frontier node '${nodeId}'`);
  const thresholds = loadFrontierJevThresholds(root);

  // Pre-Jev G0 deterministic checks (never waste an API call on deterministic invariants)
  const openChildren = (node.children || []).filter(
    (cid) => tree.nodes[cid] && tree.nodes[cid].status === "open",
  );
  if (openChildren.length > 0) {
    return {
      nodeId,
      verdict: "unsettled",
      source: "deterministic:g0_open_children",
      expansionRequired: false,
      reason: `Node has ${openChildren.length} open child node(s): ${openChildren.join(", ")}`,
    };
  }
  const nonSeedHistory = (node.history || []).filter((h) => h.step !== "seed");
  if ((node.history || []).length === 0) {
    return {
      nodeId,
      verdict: "unsettled",
      source: "deterministic:g0_empty_history",
      expansionRequired: false,
      reason: "Node history is empty.",
    };
  }

  const hasHumanDecision = (node.history || []).some(
    (h) => h.actor === "human" && h.step !== "seed",
  );
  const depth = getNodeDepth(tree, nodeId);
  const maxDepth = tree.max_depth || DEFAULT_MAX_DEPTH;
  const canDecompose = depth < maxDepth;

  const client = createClient(injectedClient);
  if (!client) {
    // Non-blocking offline deterministic fallback
    const hasEvidence = (node.history || []).some((h) => (h.evidence || []).length > 0);
    const settled = hasHumanDecision || (nonSeedHistory.length > 0 && hasEvidence);
    return {
      nodeId,
      verdict: settled ? "settled" : "unsettled",
      source: "fallback:offline",
      expansionRequired: false,
      reason: settled
        ? "Offline fallback: human confirmation or cited evidence present."
        : "Offline fallback: insufficient grounded history.",
    };
  }

  const rubric = readYaml(path.join(root, "lenses", "frontier-settled.yaml"));
  const state = buildJevNodeState(tree, nodeId, { root, maxChars: thresholds.MAX_STATE_CHARS });
  const options = Object.fromEntries(rubric.values.map((v) => [v.key, v.description]));
  const diagByKey = Object.fromEntries(rubric.diagnostics.map((d) => [d.key, d]));

  const questions = {
    settled_choice: choice(rubric.question, options),
    evidence_grounded: noul(
      `${diagByKey.evidence_grounded.question} TRUE: ${diagByKey.evidence_grounded.true_criteria} FALSE: ${diagByKey.evidence_grounded.false_criteria}`,
    ),
    requires_human_decision: noul(
      `${diagByKey.requires_human_decision.question} TRUE: ${diagByKey.requires_human_decision.true_criteria} FALSE: ${diagByKey.requires_human_decision.false_criteria}`,
    ),
    needs_decomposition: noul(
      `${diagByKey.needs_decomposition.question} TRUE: ${diagByKey.needs_decomposition.true_criteria} FALSE: ${diagByKey.needs_decomposition.false_criteria}`,
    ),
  };

  try {
    const res = await client.systemOne(state, questions);
    const chosen = getChoiceArgmax(res.settled_choice);
    const evidenceProb = getNoulProb(res.evidence_grounded);
    const humanProb = hasHumanDecision ? 0 : getNoulProb(res.requires_human_decision);
    const decomposeProb = canDecompose ? getNoulProb(res.needs_decomposition) : 0;

    let verdict = chosen.key || "unsettled";
    const overrides = [];
    const expansionRequired = decomposeProb >= thresholds.DECOMPOSE_MIN_PROB;
    if (expansionRequired) {
      verdict = "unsettled";
      overrides.push(
        `needs_decomposition=${decomposeProb.toFixed(2)} >= ${thresholds.DECOMPOSE_MIN_PROB}`,
      );
    }
    if (humanProb >= thresholds.HUMAN_DECISION_MIN_PROB && !hasHumanDecision) {
      verdict = "unsettled";
      overrides.push(`requires_human_decision=${humanProb.toFixed(2)} without actor='human'`);
    }
    if (verdict === "settled" && evidenceProb < thresholds.EVIDENCE_MIN_PROB) {
      verdict = "unsettled";
      overrides.push(
        `evidence_grounded=${evidenceProb.toFixed(2)} < ${thresholds.EVIDENCE_MIN_PROB} (fail-closed)`,
      );
    }

    return {
      nodeId,
      verdict,
      rawChoice: chosen.key,
      choiceProb: chosen.prob,
      diagnostics: {
        evidence_grounded: evidenceProb,
        requires_human_decision: humanProb,
        needs_decomposition: decomposeProb,
      },
      expansionRequired,
      overrides,
      source: "jev:frontier-settled",
    };
  } catch (err) {
    return {
      nodeId,
      verdict: "unsettled",
      source: `fallback:api_error:${err.message}`,
      expansionRequired: false,
      reason: `Jev API error: ${err.message}`,
    };
  }
}

/**
 * Jev #2: Route an unsettled frontier node to its next GRAPES activity.
 *
 * @param {any} tree
 * @param {string} nodeId
 * @param {{ root?: string; client?: any }} [opts]
 */
export async function routeFrontierNode(
  tree,
  nodeId,
  { root = REPO_ROOT, client: injectedClient = null } = {},
) {
  const node = tree.nodes[nodeId];
  if (!node) throw new Error(`Unknown frontier node '${nodeId}'`);
  const thresholds = loadFrontierJevThresholds(root);

  const hasRepoOrResearchEvidence =
    (node.history || []).some((h) => ["scout", "explore", "research"].includes(h.step)) ||
    getAncestorChain(tree, nodeId).some((a) =>
      (a.history || []).some((h) => ["scout", "explore", "research"].includes(h.step)),
    );
  const hasAssess = (node.history || []).some((h) => h.step === "assess");

  const client = createClient(injectedClient);
  if (!client) {
    let route = "scout";
    if (hasRepoOrResearchEvidence && !hasAssess) route = "assess";
    else if (hasRepoOrResearchEvidence && hasAssess) route = "grill";
    return { nodeId, route, diverted: false, source: "fallback:offline" };
  }

  const rubric = readYaml(path.join(root, "lenses", "frontier-grapes.yaml"));
  const state = buildJevNodeState(tree, nodeId, { root, maxChars: thresholds.MAX_STATE_CHARS });
  const options = Object.fromEntries(rubric.values.map((v) => [v.key, v.description]));
  const diag = rubric.diagnostics[0];

  const questions = {
    grapes_choice: choice(rubric.question, options),
    grounded_for_grill: noul(
      `${diag.question} TRUE: ${diag.true_criteria} FALSE: ${diag.false_criteria}`,
    ),
  };

  try {
    const res = await client.systemOne(state, questions);
    const chosen = getChoiceArgmax(res.grapes_choice);
    const groundedProb = getNoulProb(res.grounded_for_grill);
    let route = chosen.key || "scout";
    let diverted = false;
    let diversionReason = null;

    if (route === "grill" && groundedProb < thresholds.GROUNDED_FOR_GRILL_MIN_PROB) {
      diverted = true;
      route = hasRepoOrResearchEvidence ? "assess" : "scout";
      diversionReason = `grounded_for_grill=${groundedProb.toFixed(2)} < ${thresholds.GROUNDED_FOR_GRILL_MIN_PROB}; diverted to '${route}'`;
    }

    return {
      nodeId,
      route,
      rawChoice: chosen.key,
      choiceProb: chosen.prob,
      groundedForGrill: groundedProb,
      diverted,
      diversionReason,
      source: "jev:frontier-grapes",
    };
  } catch (err) {
    return {
      nodeId,
      route: hasRepoOrResearchEvidence ? "assess" : "scout",
      diverted: false,
      source: `fallback:api_error:${err.message}`,
    };
  }
}

/**
 * Jev #3: Top-down strict-tree parent placement (`priorNoulChoice`: companion `belongs_under_child`
 * noul + speculative `target_child` choice). Only dives if:
 *   p(belongs_under_child) >= 0.70 AND p(target_child) >= 0.65 AND (p1 - p2) >= 0.20.
 *
 * @param {any} tree
 * @param {string} questionText
 * @param {{ root?: string; client?: any }} [opts]
 */
export async function placeFrontierItem(
  tree,
  questionText,
  { root = REPO_ROOT, client: injectedClient = null } = {},
) {
  const thresholds = loadFrontierJevThresholds(root);
  const rootId = tree.root_id || "FR-1";
  const client = createClient(injectedClient);
  const trace = [];

  if (!client) {
    return { parentId: rootId, depth: 0, trace, source: "fallback:offline" };
  }

  let currentId = rootId;
  const maxDepth = tree.max_depth || DEFAULT_MAX_DEPTH;

  while (getNodeDepth(tree, currentId) < maxDepth) {
    const current = tree.nodes[currentId];
    const childIds = (current?.children || []).filter((cid) => Boolean(tree.nodes[cid]));
    if (childIds.length === 0) break;

    const state = [
      `NEW ITEM TO PLACE: ${questionText}`,
      `CURRENT PARENT NODE (${currentId}): ${current.question}`,
      "CANDIDATE CHILD BRANCHES:",
      ...childIds.map((cid) => `- ${cid}: ${tree.nodes[cid].question}`),
    ].join("\n");

    const belongsQ = noul(
      "Does NEW ITEM TO PLACE belong specifically inside ONE of the CANDIDATE CHILD BRANCHES rather than directly at CURRENT PARENT NODE (or spanning multiple child branches)?",
    );

    try {
      if (childIds.length === 1) {
        const res = await client.systemOne(state, { belongs_under_child: belongsQ });
        const belongsProb = getNoulProb(res.belongs_under_child);
        trace.push({ currentId, belongsProb, singleChild: childIds[0] });
        if (belongsProb >= thresholds.PLACE_BELONGS_MIN_PROB) {
          currentId = childIds[0];
          continue;
        }
        break;
      }

      const childOptions = Object.fromEntries(
        childIds.map((cid) => [cid, `Specific sub-branch: ${tree.nodes[cid].question}`]),
      );
      const res = await client.systemOne(state, {
        belongs_under_child: belongsQ,
        target_child: choice(
          "Which single CANDIDATE CHILD BRANCH is the most specific parent for NEW ITEM TO PLACE?",
          childOptions,
        ),
      });

      const belongsProb = getNoulProb(res.belongs_under_child);
      const chosen = getChoiceArgmax(res.target_child);
      const shouldDive =
        belongsProb >= thresholds.PLACE_BELONGS_MIN_PROB &&
        chosen.prob >= thresholds.PLACE_CHILD_MIN_PROB &&
        chosen.margin >= thresholds.PLACE_MARGIN_MIN &&
        Boolean(chosen.key && tree.nodes[chosen.key]);

      trace.push({
        currentId,
        belongsProb,
        winner: chosen.key,
        winnerProb: chosen.prob,
        margin: chosen.margin,
        dived: shouldDive,
      });

      if (!shouldDive) break;
      currentId = chosen.key;
    } catch (err) {
      trace.push({ currentId, error: err.message });
      return {
        parentId: currentId,
        depth: getNodeDepth(tree, currentId),
        trace,
        source: `fallback:api_error:${err.message}`,
      };
    }
  }

  return {
    parentId: currentId,
    depth: getNodeDepth(tree, currentId),
    trace,
    source: "jev:frontier-place",
  };
}

function parseArgs(argv) {
  const args = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--")) {
      const k = a.slice(2);
      const next = argv[i + 1];
      if (!next || next.startsWith("--")) args[k] = true;
      else {
        args[k] = next;
        i++;
      }
    } else args._.push(a);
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
        "Usage: node harness/scripts/jev-frontier.mjs <judge|route|place> [options]",
        "  judge --file <ledger.json> --node <id>",
        "  route --file <ledger.json> --node <id>",
        "  place --file <ledger.json> --question <text>",
      ].join("\n"),
    );
    process.exit(0);
  }

  const tree = loadFrontier(args.file);
  if (!tree) {
    console.error(`[jev-frontier] Ledger not found: ${args.file}`);
    process.exit(1);
  }

  if (cmd === "judge") {
    console.log(JSON.stringify(await judgeFrontierNode(tree, args.node), null, 2));
  } else if (cmd === "route") {
    console.log(JSON.stringify(await routeFrontierNode(tree, args.node), null, 2));
  } else if (cmd === "place") {
    console.log(JSON.stringify(await placeFrontierItem(tree, args.question), null, 2));
  } else {
    console.error(`Unknown command: ${cmd}`);
    process.exit(1);
  }
}
