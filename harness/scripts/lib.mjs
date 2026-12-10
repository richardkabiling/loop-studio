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

/**
 * Normalize a `proportionality_notes` value (`string[] | null | undefined`) into a
 * trimmed `string[]` (empty array when null or absent).
 *
 * @param {string[] | null | undefined} notes
 * @returns {string[]}
 */
export function normalizeProportionalityNotes(notes) {
  if (!Array.isArray(notes)) return [];
  return notes.map((item) => String(item).trim()).filter(Boolean);
}

/**
 * Load active proportionality notes across repo (`loop.yaml`), optional phase
 * (`lenses/<phase>/phase-<phase>.yaml`), and optional target (`lenses/target-<target>.yaml`).
 * Each layer is returned as `string[] | null` (`null` when omitted or empty).
 *
 * @param {{ phaseId?: string | null; targetId?: string | null; root?: string }} [opts]
 * @returns {{ repo: string[] | null; phase: string[] | null; target: string[] | null }}
 */
export function loadProportionalityNotes({
  phaseId = null,
  targetId = null,
  root = REPO_ROOT,
} = {}) {
  const loopPath = path.join(root, "loop.yaml");
  const loopCfg = fs.existsSync(loopPath) ? readYaml(loopPath) : {};
  const repoList = normalizeProportionalityNotes(loopCfg.harness?.proportionality_notes);

  let phaseList = [];
  if (phaseId) {
    const phasePath = path.join(root, "lenses", phaseId, `phase-${phaseId}.yaml`);
    if (fs.existsSync(phasePath)) {
      phaseList = normalizeProportionalityNotes(readYaml(phasePath).proportionality_notes);
    }
  }

  let targetList = [];
  if (targetId) {
    const targetPath = path.join(root, "lenses", `target-${targetId}.yaml`);
    if (fs.existsSync(targetPath)) {
      targetList = normalizeProportionalityNotes(readYaml(targetPath).proportionality_notes);
    }
  }

  return {
    repo: repoList.length > 0 ? repoList : null,
    phase: phaseList.length > 0 ? phaseList : null,
    target: targetList.length > 0 ? targetList : null,
  };
}

/**
 * Map `items` through an async `worker(item, index)` with bounded concurrency,
 * clamping `limit >= 1` and preserving exact input index order in the returned array.
 *
 * @template T, R
 * @param {readonly T[]} items
 * @param {number} limit
 * @param {(item: T, index: number) => Promise<R> | R} worker
 * @returns {Promise<R[]>}
 */
export async function mapWithConcurrency(items, limit, worker) {
  if (!Array.isArray(items) || items.length === 0) return [];
  const parsed = Number(limit);
  const concurrency = Math.min(
    items.length,
    Math.max(1, Number.isFinite(parsed) ? Math.floor(parsed) : 1),
  );
  const results = new Array(items.length);
  let nextIndex = 0;

  const runWorker = async () => {
    while (nextIndex < items.length) {
      const idx = nextIndex++;
      results[idx] = await worker(items[idx], idx);
    }
  };

  await Promise.all(Array.from({ length: concurrency }, () => runWorker()));
  return results;
}
