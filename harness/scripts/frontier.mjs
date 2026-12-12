import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { REPO_ROOT, readYaml } from "./lib.mjs";

export const FRONTIER_SCHEMA_VERSION = "1.0";
export const DEFAULT_MAX_DEPTH = 5;
export const VALID_GRAPES_STEPS = new Set([
  "seed",
  "scout",
  "explore",
  "research",
  "assess",
  "prototype",
  "grill",
]);
export const CLOSED_STATUSES = new Set(["settled", "deferred", "out_of_scope", "decomposed"]);

/**
 * Read `phases.<phase>.steps.frontier_exploration` from `loop.yaml` generically.
 * Returns `"required" | "optional" | "disabled"`.
 *
 * @param {string} phase
 * @param {string} [root]
 */
export function getFrontierPhaseMode(phase, root = REPO_ROOT) {
  const loopPath = path.join(root, "loop.yaml");
  if (!fs.existsSync(loopPath)) return "required";
  const cfg = readYaml(loopPath);
  const raw = cfg?.phases?.[phase]?.steps?.frontier_exploration;
  if (raw === "disabled" || raw === "empty") return "disabled";
  if (raw === "optional") return "optional";
  return "required";
}

/**
 * Compute deterministic frontier ledger key `<epic>-<phase>[-<target>]`.
 *
 * @param {{ epic: string; phase: string; target?: string | null }} opts
 */
export function frontierKey({ epic, phase, target = null }) {
  const clean = (s) =>
    String(s || "")
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9._-]+/g, "-")
      .replace(/^-+|-+$/g, "");
  const parts = [clean(epic), clean(phase)];
  if (target) parts.push(clean(target));
  return parts.filter(Boolean).join("-");
}

/**
 * Resolve `.loop-studio/frontier/<key>.json` under `root`.
 *
 * @param {{ epic: string; phase: string; target?: string | null; root?: string; file?: string }} opts
 */
export function resolveFrontierPath({ epic, phase, target = null, root = REPO_ROOT, file = null }) {
  if (file) return path.isAbsolute(file) ? file : path.join(root, file);
  return path.join(
    root,
    ".loop-studio",
    "frontier",
    `${frontierKey({ epic, phase, target })}.json`,
  );
}

export function loadFrontier(filePath) {
  if (!fs.existsSync(filePath)) return null;
  return JSON.parse(fs.readFileSync(filePath, "utf8"));
}

export function saveFrontier(filePath, tree) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  tree.updated_at = new Date().toISOString();
  fs.writeFileSync(filePath, `${JSON.stringify(tree, null, 2)}\n`, "utf8");
  return tree;
}

export function getNodeDepth(tree, nodeId) {
  let depth = 0;
  let cur = tree.nodes[nodeId];
  const seen = new Set();
  while (cur?.parent_id) {
    if (seen.has(cur.id)) break;
    seen.add(cur.id);
    depth += 1;
    cur = tree.nodes[cur.parent_id];
  }
  return depth;
}

export function getAncestorChain(tree, nodeId) {
  const chain = [];
  let cur = tree.nodes[nodeId];
  const seen = new Set();
  while (cur?.parent_id) {
    if (seen.has(cur.parent_id)) break;
    seen.add(cur.parent_id);
    const parent = tree.nodes[cur.parent_id];
    if (!parent) break;
    chain.unshift(parent);
    cur = parent;
  }
  return chain;
}

/**
 * Detect whether adding `after` edges to `nodeId` creates a cycle in the `after[]` graph.
 */
export function hasAfterCycle(tree, nodeId, proposedAfter = []) {
  const visited = new Set();
  const stack = [...proposedAfter];
  while (stack.length > 0) {
    const depId = stack.pop();
    if (depId === nodeId) return true;
    if (visited.has(depId)) continue;
    visited.add(depId);
    const dep = tree.nodes[depId];
    if (dep && Array.isArray(dep.after)) {
      for (const next of dep.after) stack.push(next);
    }
  }
  return false;
}

/**
 * Initialize a fresh Exploration Tree with root node `FR-1` and mandatory `history[0]: seed`.
 *
 * @param {{ epic: string; phase: string; target?: string | null; question?: string; seedResult?: string; seedActor?: string; seedEvidence?: string[]; root?: string; file?: string | null; maxDepth?: number }} opts
 */
export function initFrontier({
  epic,
  phase,
  target = null,
  question,
  seedResult,
  seedActor = "human",
  seedEvidence = [],
  root = REPO_ROOT,
  file = null,
  maxDepth = DEFAULT_MAX_DEPTH,
}) {
  const mode = getFrontierPhaseMode(phase, root);
  const filePath = resolveFrontierPath({ epic, phase, target, root, file });
  const now = new Date().toISOString();
  const tree = {
    schema_version: FRONTIER_SCHEMA_VERSION,
    epic,
    phase,
    target: target || null,
    mode,
    max_depth: maxDepth,
    root_id: "FR-1",
    created_at: now,
    updated_at: now,
    nodes: {
      "FR-1": {
        id: "FR-1",
        parent_id: null,
        after: [],
        origin: "step1_seed",
        question: String(question || `Explore ${phase}${target ? ` (${target})` : ""}`).trim(),
        status: mode === "disabled" ? "settled" : "open",
        history: [
          {
            step: "seed",
            actor: seedActor,
            result: String(seedResult || question || "Phase initialized").trim(),
            evidence: Array.isArray(seedEvidence) ? seedEvidence : [],
            at: now,
          },
        ],
        children: [],
        resolution:
          mode === "disabled"
            ? {
                summary: "Frontier exploration disabled for this phase (pre-settled upstream).",
                confirmed_by: "upstream",
                evidence: Array.isArray(seedEvidence) ? seedEvidence : [],
              }
            : null,
      },
    },
  };
  saveFrontier(filePath, tree);
  return { filePath, tree };
}

/**
 * Compute active frontier: all `open` nodes whose `after[]` prerequisites are closed.
 */
export function getActiveFrontier(tree) {
  if (!tree || !tree.nodes) return [];
  const active = [];
  for (const node of Object.values(tree.nodes)) {
    if (node.status !== "open") continue;
    const blocked = (node.after || []).some((depId) => {
      const dep = tree.nodes[depId];
      return dep && !CLOSED_STATUSES.has(dep.status);
    });
    if (!blocked) active.push(node);
  }
  return active;
}

/**
 * Validate prototype path boundary: throwaway prototypes in non-build phases must stay
 * under `.loop-studio/scratch/`.
 */
export function isValidPrototypeEvidence(evidenceList = [], phase = "design") {
  if (phase === "build") return true;
  for (const ref of evidenceList) {
    const clean = String(ref || "")
      .replace(/\\/g, "/")
      .replace(/^\.\//, "");
    if (clean.endsWith(".html") || clean.includes("prototype")) {
      if (!clean.startsWith(".loop-studio/scratch/")) return false;
    }
  }
  return true;
}

/**
 * Append a GRAPES execution result to `node.history[]` (NEVER directly marks a node settled).
 *
 * @param {string} filePath
 * @param {{ nodeId: string; step: string; actor?: string; result: string; evidence?: string[]; root?: string }} opts
 */
export function logNodeResult(
  filePath,
  { nodeId, step, actor = "agent", result, evidence = [], root = REPO_ROOT },
) {
  const tree = loadFrontier(filePath);
  if (!tree) throw new Error(`Frontier ledger not found: ${filePath}`);
  const node = tree.nodes[nodeId];
  if (!node) throw new Error(`Unknown frontier node '${nodeId}'`);
  if (!VALID_GRAPES_STEPS.has(step)) {
    throw new Error(`Invalid GRAPES step '${step}'`);
  }
  if (!String(result || "").trim()) {
    throw new Error("Result text is required when logging a GRAPES step");
  }
  if (step === "prototype" && !isValidPrototypeEvidence(evidence, tree.phase)) {
    throw new Error(
      "G0 violation: non-build prototype artifacts must stay under gitignored '.loop-studio/scratch/'",
    );
  }
  // Verify cited local research/*.md files exist on disk
  for (const ev of evidence) {
    const clean = String(ev || "")
      .split("#")[0]
      .trim()
      .replace(/^\.\//, "");
    if (clean.startsWith("research/") && clean.endsWith(".md")) {
      if (!fs.existsSync(path.join(root, clean))) {
        throw new Error(`G0 violation: cited research file '${clean}' does not exist on disk`);
      }
    }
  }

  node.history.push({
    step,
    actor,
    result: String(result).trim(),
    evidence: [...evidence],
    at: new Date().toISOString(),
  });
  saveFrontier(filePath, tree);
  return node;
}

/**
 * Mark a node `settled`, `deferred`, or `out_of_scope` enforcing G0 deterministic invariants.
 *
 * @param {string} filePath
 * @param {{ nodeId: string; status?: string; summary?: string; confirmedBy?: string; evidence?: string[]; requiresHuman?: boolean; root?: string }} opts
 */
export function settleNode(
  filePath,
  {
    nodeId,
    status = "settled",
    summary,
    confirmedBy = "agent",
    evidence = [],
    requiresHuman = false,
    root = REPO_ROOT,
  },
) {
  const tree = loadFrontier(filePath);
  if (!tree) throw new Error(`Frontier ledger not found: ${filePath}`);
  const node = tree.nodes[nodeId];
  if (!node) throw new Error(`Unknown frontier node '${nodeId}'`);
  if (!["settled", "deferred", "out_of_scope"].includes(status)) {
    throw new Error(`Invalid settlement status '${status}'`);
  }

  // G0: open children block settlement
  const openChildren = (node.children || []).filter(
    (cid) => tree.nodes[cid] && tree.nodes[cid].status === "open",
  );
  if (openChildren.length > 0) {
    throw new Error(
      `G0 violation: cannot settle '${nodeId}' while child node(s) remain open: ${openChildren.join(", ")}`,
    );
  }

  if (status === "settled") {
    const allEvidence = [
      ...evidence,
      ...node.history.flatMap((h) => h.evidence || []),
      ...getAncestorChain(tree, nodeId).flatMap((a) => a.history.flatMap((h) => h.evidence || [])),
    ].filter(Boolean);
    const hasHumanHistory = node.history.some((h) => h.actor === "human");

    if (requiresHuman && !hasHumanHistory && confirmedBy !== "human") {
      throw new Error(
        `G0 violation: node '${nodeId}' requires human confirmation (no actor='human' entry in history)`,
      );
    }
    if (allEvidence.length === 0 && !hasHumanHistory && confirmedBy !== "human") {
      throw new Error(
        `G0 violation: cannot settle '${nodeId}' without verifiable evidence or human confirmation`,
      );
    }
    for (const ev of allEvidence) {
      const clean = String(ev).split("#")[0].trim().replace(/^\.\//, "");
      if (clean.startsWith("research/") && clean.endsWith(".md")) {
        if (!fs.existsSync(path.join(root, clean))) {
          throw new Error(`G0 violation: cited research file '${clean}' does not exist on disk`);
        }
      }
    }
  }

  node.status = status;
  node.resolution = {
    summary: String(summary || node.history.at(-1)?.result || status).trim(),
    confirmed_by: confirmedBy,
    evidence: [...evidence],
    at: new Date().toISOString(),
  };
  saveFrontier(filePath, tree);
  return node;
}

function nextChildId(tree, parentId, prefix = "") {
  const parent = tree.nodes[parentId];
  const matchingCount = (parent.children || []).filter((cid) =>
    prefix ? cid.startsWith(`${parentId}.${prefix}`) : !cid.startsWith(`${parentId}.G`),
  ).length;
  let idx = matchingCount + 1;
  while (tree.nodes[`${parentId}.${prefix}${idx}`]) idx += 1;
  return `${parentId}.${prefix}${idx}`;
}

/**
 * Add a child node under `parentId` (enforcing depth cap and `after[]` cycle check).
 */
export function addChildNode(
  filePath,
  {
    parentId,
    question,
    after = [],
    origin = "step1_child",
    seedResult = null,
    seedActor = "agent",
    seedEvidence = [],
    idPrefix = "",
  },
) {
  const tree = loadFrontier(filePath);
  if (!tree) throw new Error(`Frontier ledger not found: ${filePath}`);
  const parent = tree.nodes[parentId];
  if (!parent) throw new Error(`Unknown parent node '${parentId}'`);

  const maxDepth = tree.max_depth || DEFAULT_MAX_DEPTH;
  const parentDepth = getNodeDepth(tree, parentId);
  if (parentDepth + 1 > maxDepth) {
    throw new Error(`G0 violation: max exploration depth (${maxDepth}) reached at '${parentId}'`);
  }

  const childId = nextChildId(tree, parentId, idPrefix);
  for (const depId of after) {
    if (!tree.nodes[depId]) {
      throw new Error(`Unknown 'after' dependency '${depId}'`);
    }
  }
  if (hasAfterCycle(tree, childId, after)) {
    throw new Error(`Cycle detected in 'after' dependencies for '${childId}'`);
  }

  const now = new Date().toISOString();
  const child = {
    id: childId,
    parent_id: parentId,
    after: [...after],
    origin,
    question: String(question || "").trim(),
    status: "open",
    history: [
      {
        step: "seed",
        actor: seedActor,
        result: String(seedResult || question || "").trim(),
        evidence: [...seedEvidence],
        at: now,
      },
    ],
    children: [],
    resolution: null,
  };

  tree.nodes[childId] = child;
  parent.children.push(childId);
  saveFrontier(filePath, tree);
  return child;
}

/**
 * Decompose (replace) a broad node into concrete child nodes, marking the parent `decomposed`.
 *
 * @param {string} filePath
 * @param {{ nodeId: string; children?: Array<string | { question: string; after?: string[] }> }} opts
 */
export function decomposeNode(filePath, { nodeId, children = [] }) {
  if (!Array.isArray(children) || children.length === 0) {
    throw new Error("decompose requires at least one child question");
  }
  const tree = loadFrontier(filePath);
  if (!tree) throw new Error(`Frontier ledger not found: ${filePath}`);
  const parent = tree.nodes[nodeId];
  if (!parent) throw new Error(`Unknown node '${nodeId}'`);

  const created = [];
  for (const spec of children) {
    const q = typeof spec === "string" ? spec : spec.question;
    const after = typeof spec === "string" ? [] : spec.after || [];
    const child = addChildNode(filePath, {
      parentId: nodeId,
      question: q,
      after,
      origin: "step1_child",
      seedResult: `Decomposed from ${nodeId}: ${q}`,
      seedActor: "agent",
    });
    created.push(child);
  }

  const updated = loadFrontier(filePath);
  updated.nodes[nodeId].status = "decomposed";
  saveFrontier(filePath, updated);
  return { parent: updated.nodes[nodeId], children: created };
}

/**
 * Ingest `verify` / `escalate` findings from `lens-assemble.mjs route` or `pr-listen.mjs`
 * as `FR-1.G#` open branches under the root (lazily creating the tree if absent).
 *
 * @param {string} filePath
 * @param {{ epic: string; phase: string; target?: string | null; origin?: string; findings?: Array<Record<string, any>>; root?: string }} opts
 */
export function ingestGateFindings(
  filePath,
  { epic, phase, target = null, origin = "local_gate", findings = [], root = REPO_ROOT },
) {
  let tree = loadFrontier(filePath);
  if (!tree) {
    const res = initFrontier({
      epic,
      phase,
      target,
      question: `Gate findings for ${phase}${target ? ` (${target})` : ""}`,
      seedResult: `Lazily initialized from ${origin}`,
      seedActor: "gate",
      root,
      file: filePath,
    });
    tree = res.tree;
    tree.nodes["FR-1"].status = "decomposed";
    saveFrontier(filePath, tree);
  }

  const added = [];
  for (const f of findings) {
    const label = `[${f.id || "finding"}] (${f.disposition || "verify"}) ${f.issue || f.reason || f.question || "Unresolved gate finding"}`;
    const child = addChildNode(filePath, {
      parentId: tree.root_id || "FR-1",
      question: label,
      origin,
      seedResult: f.evidence ? `${label} — Evidence: ${f.evidence}` : label,
      seedActor: "gate",
      idPrefix: "G",
    });
    added.push(child);
  }
  return added;
}

/**
 * Check whether the Exploration Tree is complete (zero `open` nodes, valid citations).
 *
 * @param {string} filePath
 * @param {{ phase?: string | null; root?: string }} [opts]
 */
export function checkFrontier(filePath, { phase = null, root = REPO_ROOT } = {}) {
  const mode = phase ? getFrontierPhaseMode(phase, root) : null;
  const tree = loadFrontier(filePath);
  if (!tree) {
    if (mode === "disabled") {
      return {
        ok: true,
        disabled: true,
        openCount: 0,
        settledCount: 0,
        decomposedCount: 0,
        errors: [],
      };
    }
    return {
      ok: false,
      disabled: false,
      openCount: 0,
      settledCount: 0,
      decomposedCount: 0,
      errors: [`Frontier ledger missing at ${filePath}`],
    };
  }

  const nodes = Object.values(tree.nodes || {});
  const open = nodes.filter((n) => n.status === "open");
  const settled = nodes.filter(
    (n) => n.status === "settled" || n.status === "deferred" || n.status === "out_of_scope",
  );
  const decomposed = nodes.filter((n) => n.status === "decomposed");
  const errors = [];

  if (nodes.length === 0) {
    errors.push("Frontier ledger has zero nodes");
  }
  if (open.length > 0) {
    errors.push(`${open.length} frontier node(s) remain open: ${open.map((n) => n.id).join(", ")}`);
  }

  // Verify cited research/*.md files exist on disk
  for (const n of nodes) {
    for (const h of n.history || []) {
      for (const ev of h.evidence || []) {
        const clean = String(ev).split("#")[0].trim().replace(/^\.\//, "");
        if (clean.startsWith("research/") && clean.endsWith(".md")) {
          if (!fs.existsSync(path.join(root, clean))) {
            errors.push(`Node ${n.id}: cited research file '${clean}' does not exist on disk`);
          }
        }
      }
    }
  }

  return {
    ok: errors.length === 0,
    disabled: tree.mode === "disabled" && open.length === 0,
    openCount: open.length,
    settledCount: settled.length,
    decomposedCount: decomposed.length,
    errors,
  };
}

/**
 * Render the Exploration Tree into a compact `## Settled Decisions (Exploration Tree Log)` Markdown table.
 */
export function renderFrontierMarkdown(filePath) {
  const tree = loadFrontier(filePath);
  if (!tree) throw new Error(`Frontier ledger not found: ${filePath}`);
  const rows = [];
  for (const node of Object.values(tree.nodes)) {
    if (node.status === "decomposed") continue;
    const summary = (node.resolution?.summary || node.history.at(-1)?.result || "")
      .replace(/\r?\n/g, " ")
      .replace(/\|/g, "\\|")
      .slice(0, 160);
    const ev = [
      ...(node.resolution?.evidence || []),
      ...node.history.flatMap((h) => h.evidence || []),
    ]
      .filter((v, i, arr) => v && arr.indexOf(v) === i)
      .slice(0, 3)
      .join(", ");
    const by = node.resolution?.confirmed_by || node.history.at(-1)?.actor || "agent";
    rows.push(
      `| \`${node.id}\` | ${node.question.replace(/\|/g, "\\|")} | \`${node.status}\` (${by}) | ${summary}${ev ? ` (${ev})` : ""} |`,
    );
  }

  return [
    "## Settled Decisions (Exploration Tree Log)",
    "",
    "| Node | Question | Status | Resolution & Evidence |",
    "| :--- | :--- | :--- | :--- |",
    ...(rows.length > 0 ? rows : ["| `FR-1` | Pre-settled upstream | `settled` | None |"]),
  ].join("\n");
}

function parseArgs(argv) {
  const args = { _: [], evidence: [], after: [], children: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--evidence") args.evidence.push(argv[++i]);
    else if (a === "--after") args.after.push(argv[++i]);
    else if (a === "--child") args.children.push(argv[++i]);
    else if (a.startsWith("--")) {
      const k = a.slice(2);
      const next = argv[i + 1];
      if (!next || next.startsWith("--")) args[k] = true;
      else {
        args[k] = next;
        i++;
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
        "Usage: node harness/scripts/frontier.mjs <command> [options]",
        "Commands:",
        "  init        --epic <slug> --phase <p> [--target <t>] --question <q> [--seed <text>] [--actor human|upstream|gate]",
        "  next        --epic <slug> --phase <p> [--target <t>] | --file <path>",
        "  log         --file <path> --node <id> --step <grapes> --result <text> [--actor agent|human] [--evidence <ref>...]",
        "  settle      --file <path> --node <id> [--status settled|deferred|out_of_scope] --summary <text> [--confirmed-by human|agent]",
        "  decompose   --file <path> --node <id> --child <q1> [--child <q2>...]",
        "  add         --file <path> --parent <id> --question <q> [--after <id>...]",
        "  check       --epic <slug> --phase <p> [--target <t>] | --file <path>",
        "  render      --epic <slug> --phase <p> [--target <t>] | --file <path>",
        "  status      --epic <slug> --phase <p> [--target <t>] | --file <path>",
      ].join("\n"),
    );
    process.exit(0);
  }

  try {
    const filePath = resolveFrontierPath({
      epic: args.epic,
      phase: args.phase,
      target: args.target,
      file: args.file,
    });
    if (cmd === "init") {
      const res = initFrontier({
        epic: args.epic,
        phase: args.phase,
        target: args.target,
        question: args.question,
        seedResult: args.seed || args.question,
        seedActor: args.actor || "human",
        seedEvidence: args.evidence,
        file: args.file,
      });
      console.log(JSON.stringify(res, null, 2));
    } else if (cmd === "next") {
      const tree = loadFrontier(filePath);
      if (!tree) {
        console.error(
          JSON.stringify(
            {
              filePath,
              missing: true,
              error: `Frontier ledger not found at '${filePath}'. Initialize with: node harness/scripts/frontier.mjs init --epic <slug> --phase <phase> --question <q>`,
            },
            null,
            2,
          ),
        );
        process.exit(1);
      }
      console.log(JSON.stringify({ filePath, active: getActiveFrontier(tree) }, null, 2));
    } else if (cmd === "log") {
      const node = logNodeResult(filePath, {
        nodeId: args.node,
        step: args.step,
        actor: args.actor || "agent",
        result: args.result,
        evidence: args.evidence,
      });
      console.log(JSON.stringify(node, null, 2));
    } else if (cmd === "settle") {
      const node = settleNode(filePath, {
        nodeId: args.node,
        status: args.status || "settled",
        summary: args.summary,
        confirmedBy: args["confirmed-by"] || "agent",
        evidence: args.evidence,
        requiresHuman: Boolean(args["requires-human"]),
      });
      console.log(JSON.stringify(node, null, 2));
    } else if (cmd === "decompose") {
      const res = decomposeNode(filePath, { nodeId: args.node, children: args.children });
      console.log(JSON.stringify(res, null, 2));
    } else if (cmd === "add") {
      const child = addChildNode(filePath, {
        parentId: args.parent,
        question: args.question,
        after: args.after,
        origin: args.origin || "step1_child",
      });
      console.log(JSON.stringify(child, null, 2));
    } else if (cmd === "check") {
      const res = checkFrontier(filePath, { phase: args.phase });
      console.log(JSON.stringify(res, null, 2));
      if (!res.ok) process.exit(1);
    } else if (cmd === "render") {
      console.log(renderFrontierMarkdown(filePath));
    } else if (cmd === "status") {
      const tree = loadFrontier(filePath);
      const check = checkFrontier(filePath, { phase: args.phase });
      console.log(JSON.stringify({ filePath, ...check, active: getActiveFrontier(tree) }, null, 2));
    } else {
      console.error(`Unknown command: ${cmd}`);
      process.exit(1);
    }
  } catch (err) {
    console.error(`[frontier] ${err.message}`);
    process.exit(1);
  }
}
