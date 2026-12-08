import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { REPO_ROOT, parseFrontmatter, readText, relPath, walkFiles } from "./lib.mjs";

export function lintKb(root = REPO_ROOT) {
  const errors = [];
  const warnings = [];
  const kbDir = path.join(root, "kb");
  if (!fs.existsSync(kbDir)) return { errors, warnings };

  const indexPath = path.join(kbDir, "INDEX.md");
  if (!fs.existsSync(indexPath)) {
    return { errors: ["kb/ exists without kb/INDEX.md"], warnings };
  }

  const indexContent = readText(indexPath);
  const files = walkFiles(kbDir).filter(
    (f) => f.endsWith(".md") && path.basename(f) !== "INDEX.md",
  );

  for (const file of files) {
    const r = relPath(file, root);
    const relFromKb = path.relative(kbDir, file).replace(/\\/g, "/");
    if (!indexContent.includes(relFromKb)) {
      errors.push(`${r}: not registered in kb/INDEX.md`);
    }

    const raw = readText(file);
    const { data, body } = parseFrontmatter(raw);
    if (!data || !data.checked_date) {
      errors.push(`${r}: missing frontmatter 'checked_date' (YYYY-MM-DD)`);
    }
    if (!data || !Array.isArray(data.sources) || data.sources.length === 0) {
      errors.push(`${r}: missing primary-source 'sources' list in frontmatter`);
    }

    const linkRe = /\[[^\]]+\]\(([^)]+)\)/g;
    for (const m of body.matchAll(linkRe)) {
      const target = m[1].split("#")[0].trim();
      if (!target || /^(https?:|mailto:|file:)/i.test(target)) continue;
      const resolved = path.resolve(path.dirname(file), target);
      if (!fs.existsSync(resolved)) {
        errors.push(`${r}: broken internal kb link '${target}'`);
      }
    }
  }

  return { errors, warnings };
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  const { errors, warnings } = lintKb();
  for (const w of warnings) console.warn(`[warn] ${w}`);
  for (const e of errors) console.error(`[error] ${e}`);
  if (errors.length > 0) {
    console.error(`lint:kb failed with ${errors.length} error(s).`);
    process.exit(1);
  }
  console.log("lint:kb passed.");
}
