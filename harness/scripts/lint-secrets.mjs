import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { REPO_ROOT, relPath, walkFiles } from "./lib.mjs";

const SECRET_PATTERNS = [
  { name: "Private key header", re: /-----BEGIN (RSA |EC |DSA |OPENSSH )?PRIVATE KEY-----/ },
  { name: "GitHub token", re: /\bgh[pousr]_[A-Za-z0-9_]{30,}\b/ },
  { name: "AWS access key", re: /\bAKIA[0-9A-Z]{16}\b/ },
  {
    name: "Generic API key assignment",
    re: /\b(OPENAI|ANTHROPIC|GEMINI|TYPESAFE)_API_KEY\s*=\s*["']?[A-Za-z0-9_-]{20,}/,
  },
];

const IGNORE_DIRS = new Set([
  "node_modules",
  ".git",
  "dist",
  "coverage",
  ".claude",
  ".cursor",
  ".codex",
  "fixtures",
]);

function gitTrackedFiles(root) {
  const probe = spawnSync("git", ["rev-parse", "--is-inside-work-tree"], {
    cwd: root,
    encoding: "utf8",
  });
  if (probe.status !== 0 || probe.stdout.trim() !== "true") return null;

  const ls = spawnSync("git", ["ls-files", "-z"], { cwd: root, encoding: "utf8" });
  if (ls.status !== 0) return null;
  return ls.stdout
    .split("\0")
    .filter(Boolean)
    .map((rel) => path.join(root, rel))
    .filter((abs) => fs.existsSync(abs) && fs.statSync(abs).isFile());
}

function gitignoreCoversEnv(root) {
  const giPath = path.join(root, ".gitignore");
  if (!fs.existsSync(giPath)) return false;
  const lines = fs
    .readFileSync(giPath, "utf8")
    .split(/\r?\n/)
    .map((l) => l.trim());
  return lines.includes(".env");
}

export function lintSecrets(root = REPO_ROOT) {
  const errors = [];
  const warnings = [];
  const tracked = gitTrackedFiles(root);
  const envIgnored = gitignoreCoversEnv(root);
  const files = tracked ?? walkFiles(root, { ignoreDirs: IGNORE_DIRS });

  for (const file of files) {
    const r = relPath(file, root);
    const base = path.basename(file);
    const isEnv = /^\.env(\..+)?$/i.test(base) && base !== ".env.example";

    if (isEnv) {
      // Never read local .env files. In git repos, any tracked/staged .env is an error.
      // Before git init, allow a local .env only when .gitignore explicitly ignores .env.
      if (tracked !== null || !envIgnored) {
        errors.push(`${r}: forbidden tracked/unignored .env file found in repository`);
      }
      continue;
    }

    if (/\.(pem|key|p12|pfx)$/i.test(base)) {
      errors.push(`${r}: forbidden private key/certificate file found in repository`);
      continue;
    }

    const stat = fs.statSync(file);
    if (stat.size > 512 * 1024) continue;
    const content = fs.readFileSync(file, "utf8");
    if (content.includes("lint-secrets-ignore")) continue;

    for (const { name, re } of SECRET_PATTERNS) {
      if (re.test(content)) {
        errors.push(`${r}: potential secret detected (${name})`);
      }
    }
  }

  return { errors, warnings };
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  const { errors, warnings } = lintSecrets();
  for (const w of warnings) console.warn(`[warn] ${w}`);
  for (const e of errors) console.error(`[error] ${e}`);
  if (errors.length > 0) {
    console.error(`lint:secrets failed with ${errors.length} error(s).`);
    process.exit(1);
  }
  console.log("lint:secrets passed.");
}
