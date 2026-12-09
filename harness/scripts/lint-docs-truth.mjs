import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { REPO_ROOT, readText, relPath, walkFiles } from "./lib.mjs";

function stripCodeFences(md) {
  return md.replace(/```[\s\S]*?```/g, "");
}

export function lintDocsTruth(root = REPO_ROOT) {
  const errors = [];
  const warnings = [];

  const pkgPath = path.join(root, "package.json");
  const scripts = fs.existsSync(pkgPath)
    ? new Set(Object.keys(JSON.parse(readText(pkgPath)).scripts || {}))
    : new Set();

  const docFiles = [];
  for (const top of ["README.md", "CONTRIBUTING.md", "AGENTS.md"]) {
    const abs = path.join(root, top);
    if (fs.existsSync(abs)) docFiles.push(abs);
  }
  const docsDir = path.join(root, "docs");
  if (fs.existsSync(docsDir)) {
    docFiles.push(...walkFiles(docsDir).filter((f) => f.endsWith(".md")));
  }

  for (const file of docFiles) {
    const r = relPath(file, root);
    const body = stripCodeFences(readText(file));

    // Check relative markdown links
    const linkRe = /\[[^\]]+\]\(([^)]+)\)/g;
    for (const m of body.matchAll(linkRe)) {
      const target = m[1].split("#")[0].trim();
      if (!target || /^(https?:|mailto:|file:)/i.test(target)) continue;
      if (target.includes("<") || target.includes(">")) continue; // template placeholder
      const resolved = path.resolve(path.dirname(file), target);
      if (!fs.existsSync(resolved)) {
        errors.push(`${r}: broken relative link '${target}'`);
      }
    }

    // Check cited `npm run <script>` commands exist in package.json
    const npmRe = /`npm run ([a-zA-Z0-9:_-]+)`/g;
    for (const m of body.matchAll(npmRe)) {
      const name = m[1];
      if (scripts.size > 0 && !scripts.has(name)) {
        errors.push(`${r}: cites 'npm run ${name}' which is not defined in package.json`);
      }
    }
  }

  const loopHtmlPath = path.join(root, "LOOP.html");
  if (fs.existsSync(loopHtmlPath)) {
    const html = readText(loopHtmlPath);
    const htmlNpmRe =
      /\bnpm(?:\s+(--if-present))?\s+run\s+([a-zA-Z0-9:_-]+)(?:\s+(--if-present))?/g;
    for (const m of html.matchAll(htmlNpmRe)) {
      if (m[1] === "--if-present" || m[3] === "--if-present") continue;
      const name = m[2];
      if (scripts.size > 0 && !scripts.has(name)) {
        errors.push(`LOOP.html: cites 'npm run ${name}' which is not defined in package.json`);
      }
    }
  }

  return { errors, warnings };
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  const { errors, warnings } = lintDocsTruth();
  for (const w of warnings) console.warn(`[warn] ${w}`);
  for (const e of errors) console.error(`[error] ${e}`);
  if (errors.length > 0) {
    console.error(`lint:docs-truth failed with ${errors.length} error(s).`);
    process.exit(1);
  }
  console.log("lint:docs-truth passed.");
}
