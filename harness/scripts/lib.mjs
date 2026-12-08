import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import YAML from "yaml";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(__dirname, "../..");

export function readYaml(filePath) {
  const abs = path.isAbsolute(filePath) ? filePath : path.join(REPO_ROOT, filePath);
  return YAML.parse(fs.readFileSync(abs, "utf8"));
}

export function readText(filePath) {
  const abs = path.isAbsolute(filePath) ? filePath : path.join(REPO_ROOT, filePath);
  return fs.readFileSync(abs, "utf8");
}

export function exists(filePath) {
  const abs = path.isAbsolute(filePath) ? filePath : path.join(REPO_ROOT, filePath);
  return fs.existsSync(abs);
}

export function parseFrontmatter(markdown) {
  const match = markdown.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!match) return { data: null, body: markdown };
  return {
    data: YAML.parse(match[1]),
    body: match[2],
  };
}

export function walkFiles(
  dir,
  { ignoreDirs = new Set(["node_modules", ".git", "dist", "coverage"]) } = {},
) {
  const absDir = path.isAbsolute(dir) ? dir : path.join(REPO_ROOT, dir);
  if (!fs.existsSync(absDir)) return [];
  const results = [];
  for (const entry of fs.readdirSync(absDir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (ignoreDirs.has(entry.name)) continue;
      results.push(...walkFiles(path.join(absDir, entry.name), { ignoreDirs }));
    } else if (entry.isFile()) {
      results.push(path.join(absDir, entry.name));
    }
  }
  return results.sort();
}

export function relPath(absPath, root = REPO_ROOT) {
  return path.relative(root, absPath).replace(/\\/g, "/");
}
