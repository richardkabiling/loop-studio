import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import YAML from "yaml";
import { REPO_ROOT, parseFrontmatter, relPath } from "./lib.mjs";

const POST_APPROVAL_FRONTMATTER_KEYS = new Set(["status", "github_epic", "github_issue"]);

/**
 * Compute a normalized SHA-256 hash of a Markdown artifact, stripping only expected
 * post-approval frontmatter keys (`status`, `github_epic`, `github_issue`) so flipping
 * `status: draft -> approved` or recording the filed issue number does not invalidate
 * a clean Local Gate receipt, while any substantive edit DOES invalidate it.
 *
 * @param {string} content
 * @returns {string}
 */
export function computeNormalizedArtifactHash(content) {
  const text = String(content || "").replace(/\r\n/g, "\n");
  const { data, body } = parseFrontmatter(text);
  let normalized = text;
  if (data && typeof data === "object" && !Array.isArray(data)) {
    const filtered = {};
    for (const key of Object.keys(data).sort()) {
      if (POST_APPROVAL_FRONTMATTER_KEYS.has(key)) continue;
      filtered[key] = data[key];
    }
    normalized = `---\n${YAML.stringify(filtered)}---\n${body}`;
  }
  return crypto.createHash("sha256").update(normalized, "utf8").digest("hex");
}

export function receiptKey({ phase, artifactPath, target = null, root = REPO_ROOT }) {
  const abs = path.isAbsolute(artifactPath) ? artifactPath : path.join(root, artifactPath);
  const rel = relPath(abs, root)
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return [phase, target, rel].filter(Boolean).join("__");
}

export function resolveReceiptPath({ phase, artifactPath, target = null, root = REPO_ROOT }) {
  return path.join(
    root,
    ".loop-studio",
    "gates",
    `${receiptKey({ phase, artifactPath, target, root })}-receipt.json`,
  );
}

/**
 * Write a Local Gate freshness receipt binding the exact normalized SHA-256 of `artifactPath`.
 */
export function writeGateReceipt({
  phase,
  artifactPath,
  target = null,
  round = 1,
  tier0Passed = true,
  tier1Passed = null,
  lensClean = true,
  routeSummary = null,
  root = REPO_ROOT,
}) {
  const abs = path.isAbsolute(artifactPath) ? artifactPath : path.join(root, artifactPath);
  if (!fs.existsSync(abs)) {
    throw new Error(`Cannot write gate receipt: artifact not found (${artifactPath})`);
  }
  const sha256 = computeNormalizedArtifactHash(fs.readFileSync(abs, "utf8"));
  const receiptPath = resolveReceiptPath({ phase, artifactPath: abs, target, root });
  const receipt = {
    schema_version: "1.0",
    phase,
    target: target || null,
    artifact: relPath(abs, root),
    artifact_sha256: sha256,
    round,
    tier0_passed: Boolean(tier0Passed),
    tier1_passed: tier1Passed,
    lens_clean: Boolean(lensClean),
    route_summary: routeSummary,
    recorded_at: new Date().toISOString(),
  };
  fs.mkdirSync(path.dirname(receiptPath), { recursive: true });
  fs.writeFileSync(receiptPath, `${JSON.stringify(receipt, null, 2)}\n`, "utf8");
  return { receiptPath, receipt };
}

/**
 * Verify that `artifactPath` has a fresh, clean Local Gate receipt matching its current SHA-256.
 */
export function verifyGateReceipt({ phase, artifactPath, target = null, root = REPO_ROOT }) {
  const abs = path.isAbsolute(artifactPath) ? artifactPath : path.join(root, artifactPath);
  if (!fs.existsSync(abs)) {
    return { ok: false, reason: `Artifact not found: ${artifactPath}`, receiptPath: null };
  }
  const receiptPath = resolveReceiptPath({ phase, artifactPath: abs, target, root });
  if (!fs.existsSync(receiptPath)) {
    return {
      ok: false,
      stale: false,
      reason: `No Local Gate freshness receipt found for '${relPath(abs, root)}' (run Local Gate first).`,
      receiptPath,
    };
  }
  let receipt;
  try {
    receipt = JSON.parse(fs.readFileSync(receiptPath, "utf8"));
  } catch (err) {
    return {
      ok: false,
      stale: false,
      reason: `Corrupt Local Gate receipt (${err.message}).`,
      receiptPath,
    };
  }
  const currentHash = computeNormalizedArtifactHash(fs.readFileSync(abs, "utf8"));
  if (receipt.artifact_sha256 !== currentHash) {
    return {
      ok: false,
      stale: true,
      expectedSha256: receipt.artifact_sha256,
      actualSha256: currentHash,
      reason: `Local Gate receipt for '${relPath(abs, root)}' is STALE (substantive edits occurred after the last clean lens review). Re-run Local Gate before approving or publishing.`,
      receiptPath,
    };
  }
  if (!receipt.tier0_passed || !receipt.lens_clean) {
    return {
      ok: false,
      stale: false,
      reason: `Local Gate receipt for '${relPath(abs, root)}' is not clean (tier0_passed=${receipt.tier0_passed}, lens_clean=${receipt.lens_clean}).`,
      receiptPath,
    };
  }
  return { ok: true, stale: false, receipt, receiptPath };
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
        "Usage: node harness/scripts/gate-receipt.mjs <write|verify> --phase <p> --artifact <path> [--target <t>]",
        "  write  --phase <p> --artifact <path> [--target <t>] [--round <n>]",
        "  verify --phase <p> --artifact <path> [--target <t>]",
      ].join("\n"),
    );
    process.exit(0);
  }

  try {
    if (cmd === "write") {
      const res = writeGateReceipt({
        phase: args.phase,
        artifactPath: args.artifact,
        target: args.target,
        round: Number(args.round || 1),
      });
      console.log(JSON.stringify(res, null, 2));
    } else if (cmd === "verify") {
      const res = verifyGateReceipt({
        phase: args.phase,
        artifactPath: args.artifact,
        target: args.target,
      });
      console.log(JSON.stringify(res, null, 2));
      if (!res.ok) process.exit(1);
    } else {
      console.error(`Unknown command: ${cmd}`);
      process.exit(1);
    }
  } catch (err) {
    console.error(`[gate-receipt] ${err.message}`);
    process.exit(1);
  }
}
