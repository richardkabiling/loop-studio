import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { REPO_ROOT, loadProportionalityNotes, readYaml } from "./lib.mjs";

/**
 * @param {{
 *   phase: string;
 *   epic?: string | null;
 *   target?: string | null;
 *   workItemId?: string | null;
 *   root?: string;
 * }} opts
 */
export function buildContextPack({
  phase,
  epic = null,
  target = null,
  workItemId = null,
  root = REPO_ROOT,
}) {
  const loop = readYaml(path.join(root, "loop.yaml"));
  const files = new Set(["AGENTS.md", "loop.yaml"]);

  if (epic) {
    const epicBase = `docs/sdlc/${epic}`;
    if (fs.existsSync(path.join(root, epicBase, "intent.md"))) {
      files.add(`${epicBase}/intent.md`);
    }
    if (phase === "design" && target) {
      files.add(`lenses/target-${target}.yaml`);
      const designFile = `${epicBase}/design/${target}.md`;
      if (fs.existsSync(path.join(root, designFile))) files.add(designFile);
    }
    if (phase === "plan") {
      const designDir = path.join(root, epicBase, "design");
      if (fs.existsSync(designDir)) {
        for (const f of fs.readdirSync(designDir).sort()) {
          if (f.endsWith(".md")) files.add(`${epicBase}/design/${f}`);
        }
      }
      if (fs.existsSync(path.join(root, epicBase, "plan.md"))) {
        files.add(`${epicBase}/plan.md`);
      }
      if (fs.existsSync(path.join(root, epicBase, "work-items.json"))) {
        files.add(`${epicBase}/work-items.json`);
      }
    }
    if (phase === "build") {
      if (target) {
        files.add(`lenses/target-${target}.yaml`);
        const designFile = `${epicBase}/design/${target}.md`;
        if (fs.existsSync(path.join(root, designFile))) files.add(designFile);
      }
      const wiPath = path.join(root, epicBase, "work-items.json");
      if (fs.existsSync(wiPath) && workItemId) {
        const manifest = JSON.parse(fs.readFileSync(wiPath, "utf8"));
        const wi = (manifest.work_items || []).find((w) => w.id === workItemId);
        if (wi) {
          for (const p of wi.owned_paths || []) {
            if (!p.includes("*") && fs.existsSync(path.join(root, p))) {
              files.add(p);
            }
          }
        }
      }
    }
  } else if (target) {
    const tPath = `lenses/target-${target}.yaml`;
    if (fs.existsSync(path.join(root, tPath))) files.add(tPath);
  }

  const phaseRubric = `lenses/${phase}/phase-${phase}.yaml`;
  if (fs.existsSync(path.join(root, phaseRubric))) {
    files.add(phaseRubric);
  }

  const entries = [...files]
    .filter((f) => fs.existsSync(path.join(root, f)))
    .map((f) => {
      const bytes = fs.statSync(path.join(root, f)).size;
      return { path: f, bytes, approxTokens: Math.ceil(bytes / 4) };
    });

  const totalBytes = entries.reduce((sum, e) => sum + e.bytes, 0);
  const phaseCfg = loop.phases?.[phase] || {};
  const targetCfg = target ? (loop.targets || []).find((t) => t.id === target) : null;
  const proportionality = loadProportionalityNotes({ phaseId: phase, targetId: target, root });

  return {
    phase,
    recommendedSessionTier: phaseCfg.recommended_session_tier || "reasoning",
    target: targetCfg || null,
    proportionality,
    subagentReturnMaxTokens: loop.context_packs?.subagent_output_max_tokens ?? 2000,
    files: entries,
    totalBytes,
    approxTokens: Math.ceil(totalBytes / 4),
  };
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  const argv = process.argv.slice(2);
  if (argv.includes("--help") || argv.length === 0) {
    console.log(
      "Usage: node harness/scripts/context-pack.mjs --phase <intent|design|plan|build|improve> [--epic <slug>] [--target <id>] [--wi <id>]",
    );
    process.exit(0);
  }
  const get = (flag) => {
    const i = argv.indexOf(flag);
    return i !== -1 ? argv[i + 1] : null;
  };
  const pack = buildContextPack({
    phase: get("--phase") || "intent",
    epic: get("--epic"),
    target: get("--target"),
    workItemId: get("--wi"),
  });
  console.log(JSON.stringify(pack, null, 2));
}
