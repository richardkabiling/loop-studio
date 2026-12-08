import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { REPO_ROOT, parseFrontmatter, readText, relPath } from "./lib.mjs";

const NAME_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const MAX_SKILL_BYTES = 16000;

function collectSkillFiles(root) {
  const roots = [path.join(root, ".agents", "skills"), path.join(root, "skills")];
  const files = [];
  for (const base of roots) {
    if (!fs.existsSync(base)) continue;
    for (const entry of fs.readdirSync(base, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const skillMd = path.join(base, entry.name, "SKILL.md");
      if (fs.existsSync(skillMd)) {
        files.push({
          dirName: entry.name,
          file: skillMd,
          isOwned: base.endsWith("skills") && entry.name.startsWith("loop"),
        });
      }
    }
  }
  return files;
}

export function lintSkills(root = REPO_ROOT) {
  const errors = [];
  const warnings = [];
  const skills = collectSkillFiles(root);

  for (const { dirName, file, isOwned } of skills) {
    const r = relPath(file, root);
    const raw = readText(file);
    let data;
    let body;
    try {
      ({ data, body } = parseFrontmatter(raw));
    } catch (err) {
      errors.push(`${r}: invalid YAML frontmatter (${err.message})`);
      continue;
    }

    if (!data || typeof data !== "object") {
      errors.push(`${r}: missing YAML frontmatter`);
      continue;
    }

    if (typeof data.name !== "string" || !NAME_RE.test(data.name)) {
      errors.push(
        `${r}: frontmatter 'name' must be lowercase-hyphenated (^[a-z0-9-]+$), got '${data.name}'`,
      );
    } else if (data.name !== dirName) {
      errors.push(`${r}: frontmatter name '${data.name}' must match directory name '${dirName}'`);
    }

    if (typeof data.description !== "string" || data.description.trim().length < 10) {
      errors.push(`${r}: frontmatter 'description' must be a concise non-empty string`);
    }

    const bytes = Buffer.byteLength(raw, "utf8");
    if (isOwned && bytes > MAX_SKILL_BYTES) {
      errors.push(
        `${r}: exceeds ${MAX_SKILL_BYTES}-byte skill budget (${bytes} bytes); move bulky prose to references/`,
      );
    }

    // Check relative markdown links in owned loop* skills and product skills/
    if (isOwned || r.startsWith("skills/")) {
      const linkRe = /\[[^\]]+\]\(([^)]+)\)/g;
      for (const m of body.matchAll(linkRe)) {
        const target = m[1].split("#")[0].trim();
        if (!target || /^(https?:|mailto:|file:)/i.test(target)) continue;
        const resolved = path.resolve(path.dirname(file), target);
        if (!fs.existsSync(resolved)) {
          errors.push(`${r}: broken relative link '${target}'`);
        }
      }
    }
  }

  return { errors, warnings };
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  const { errors, warnings } = lintSkills();
  for (const w of warnings) console.warn(`[warn] ${w}`);
  for (const e of errors) console.error(`[error] ${e}`);
  if (errors.length > 0) {
    console.error(`lint:skills failed with ${errors.length} error(s).`);
    process.exit(1);
  }
  console.log("lint:skills passed.");
}
