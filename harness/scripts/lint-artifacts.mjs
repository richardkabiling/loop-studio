import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { REPO_ROOT, parseFrontmatter, readText, readYaml, relPath } from "./lib.mjs";

function extractAcIds(markdown) {
  const matches = [...markdown.matchAll(/\b(AC-\d{3,})\b/g)].map((m) => m[1]);
  return matches;
}

function hasCycle(workItems) {
  const byId = new Map(workItems.map((wi) => [wi.id, wi]));
  const state = new Map(); // 0=unvisited, 1=visiting, 2=done

  function visit(id) {
    const s = state.get(id) || 0;
    if (s === 1) return true;
    if (s === 2) return false;
    state.set(id, 1);
    const node = byId.get(id);
    for (const dep of node?.depends_on || []) {
      if (visit(dep)) return true;
    }
    state.set(id, 2);
    return false;
  }

  for (const wi of workItems) {
    if (visit(wi.id)) return true;
  }
  return false;
}

function pathsOverlap(a, b) {
  const normA = a.replace(/\*+$/, "").replace(/\/$/, "");
  const normB = b.replace(/\*+$/, "").replace(/\/$/, "");
  if (!normA || !normB) return true;
  return normA === normB || normA.startsWith(`${normB}/`) || normB.startsWith(`${normA}/`);
}

export function lintArtifacts(root = REPO_ROOT) {
  const errors = [];
  const warnings = [];
  const sdlcDir = path.join(root, "docs", "sdlc");
  if (!fs.existsSync(sdlcDir)) return { errors, warnings };

  const loopPath = path.join(root, "loop.yaml");
  const loopDoc = fs.existsSync(loopPath) ? readYaml(loopPath) : null;
  const validTargets = loopDoc ? new Set((loopDoc.targets || []).map((t) => t.id)) : null;
  const maxWaveWorktrees = loopDoc?.caps?.parallel_worktrees_max ?? 7;

  for (const entry of fs.readdirSync(sdlcDir, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name === "improve") continue;
    const epicDir = path.join(sdlcDir, entry.name);
    const intentPath = path.join(epicDir, "intent.md");
    const intentAcs = new Set();

    if (fs.existsSync(intentPath)) {
      const raw = readText(intentPath);
      const { data, body } = parseFrontmatter(raw);
      const r = relPath(intentPath, root);
      const acLines = [...body.matchAll(/^\s*-\s+\*\*(AC-\d{3,}):\*\*/gm)].map((m) => m[1]);
      if (acLines.length === 0) {
        errors.push(
          `${r}: must define at least one EARS acceptance criterion ('- **AC-001:** ...')`,
        );
      }
      for (const id of acLines) {
        if (intentAcs.has(id)) {
          errors.push(`${r}: duplicate acceptance criterion ID '${id}'`);
        }
        intentAcs.add(id);
      }
      if (data?.targets && validTargets) {
        for (const tid of data.targets) {
          if (!validTargets.has(tid)) {
            errors.push(`${r}: unknown target '${tid}' in frontmatter`);
          }
        }
      }
    }

    // Validate design/<target>.md files
    const designDir = path.join(epicDir, "design");
    if (fs.existsSync(designDir)) {
      for (const f of fs.readdirSync(designDir)) {
        if (!f.endsWith(".md")) continue;
        const targetId = f.replace(/\.md$/, "");
        if (validTargets && !validTargets.has(targetId)) {
          errors.push(`${relPath(path.join(designDir, f), root)}: unknown target '${targetId}'`);
        }
      }
    }

    // Validate work-items.json if present
    const wiPath = path.join(epicDir, "work-items.json");
    if (fs.existsSync(wiPath)) {
      const r = relPath(wiPath, root);
      let manifest;
      try {
        manifest = JSON.parse(readText(wiPath));
      } catch (err) {
        errors.push(`${r}: invalid JSON (${err.message})`);
        continue;
      }

      if (!["trunk", "epic"].includes(manifest.branch_mode)) {
        errors.push(`${r}: 'branch_mode' must be 'trunk' or 'epic'`);
      }
      if (manifest.branch_mode === "epic" && !manifest.epic_branch) {
        errors.push(`${r}: 'epic_branch' is required when branch_mode is 'epic'`);
      }

      const items = Array.isArray(manifest.work_items) ? manifest.work_items : [];
      const ids = new Set(items.map((w) => w.id));
      const coveredAcs = new Set();
      const byWave = new Map();

      for (const wi of items) {
        if (validTargets && wi.target && !validTargets.has(wi.target)) {
          errors.push(`${r}: work item '${wi.id}' references unknown target '${wi.target}'`);
        }
        for (const dep of wi.depends_on || []) {
          if (!ids.has(dep)) {
            errors.push(`${r}: work item '${wi.id}' depends on missing work item '${dep}'`);
          }
        }
        for (const ac of wi.ac_ids || []) coveredAcs.add(ac);
        const wave = wi.wave ?? 1;
        if (!byWave.has(wave)) byWave.set(wave, []);
        byWave.get(wave).push(wi);
      }

      if (hasCycle(items)) {
        errors.push(`${r}: work_items dependency graph contains a cycle`);
      }

      // Wave concurrency cap & disjoint owned_paths within each parallel wave
      for (const [wave, waveItems] of byWave) {
        if (waveItems.length > maxWaveWorktrees) {
          errors.push(
            `${r}: wave ${wave} has ${waveItems.length} work items, exceeding parallel_worktrees_max (${maxWaveWorktrees})`,
          );
        }
        for (let i = 0; i < waveItems.length; i++) {
          for (let j = i + 1; j < waveItems.length; j++) {
            const aPaths = waveItems[i].owned_paths || [];
            const bPaths = waveItems[j].owned_paths || [];
            for (const pa of aPaths) {
              for (const pb of bPaths) {
                if (pathsOverlap(pa, pb)) {
                  errors.push(
                    `${r}: wave ${wave} collision between '${waveItems[i].id}' (${pa}) and '${waveItems[j].id}' (${pb})`,
                  );
                }
              }
            }
          }
        }
      }

      // 100% AC coverage check when intent.md exists
      for (const ac of intentAcs) {
        if (!coveredAcs.has(ac)) {
          errors.push(
            `${r}: acceptance criterion '${ac}' from intent.md is not mapped to any work item`,
          );
        }
      }
    }
  }

  return { errors, warnings };
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  const { errors, warnings } = lintArtifacts();
  for (const w of warnings) console.warn(`[warn] ${w}`);
  for (const e of errors) console.error(`[error] ${e}`);
  if (errors.length > 0) {
    console.error(`lint:artifacts failed with ${errors.length} error(s).`);
    process.exit(1);
  }
  console.log("lint:artifacts passed.");
}
