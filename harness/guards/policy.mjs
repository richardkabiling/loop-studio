import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_REPO_ROOT = path.resolve(__dirname, "../..");

const DESTRUCTIVE_SHELL_PATTERNS = [
  {
    re: /\bgit\s+push\b[^\n]*(\s--force\b|\s-f\b|\s--force-with-lease\b)/i,
    reason: "Blocked destructive force-push. Use normal branch pushes and PRs.",
  },
  {
    re: /\bgit\s+reset\s+--hard\b/i,
    reason: "Blocked destructive `git reset --hard`.",
  },
  {
    re: /\bgit\s+clean\b[^\n]*\s-[a-z]*f/i,
    reason: "Blocked destructive `git clean -f`.",
  },
  {
    re: /\bgit\s+branch\s+-D\s+(main|master)\b/i,
    reason: "Blocked deleting default branch `main`.",
  },
  {
    re: /\brm\s+-rf\s+(\/|~|\$HOME)\b/i,
    reason: "Blocked destructive root/home deletion.",
  },
];

const SECRET_FILE_PATTERNS = [
  /(^|\/)\.env(\.[^/]+)?$/i,
  /(^|\/)id_(rsa|dsa|ecdsa|ed25519)(\.pub)?$/i,
  /\.(pem|key|p12|pfx)$/i,
];

const PROTECTED_PATH_PREFIXES = [
  "packages/schema/",
  "lenses/",
  "harness/guards/",
  ".github/workflows/",
  "templates/",
];

const TEST_FILE_PATTERN = /(\.(test|spec)\.[cm]?[jt]sx?$|^tests\/)/i;

const HUMAN_AUTHORITY_DENY_REASONS = {
  merge: "Blocked `gh pr merge`: PR merges require explicit human authority.",
  approve: "Blocked `gh pr review --approve`: PR approvals require explicit human authority.",
  resolve:
    "Blocked GraphQL `resolveReviewThread`: PR review thread resolution requires explicit human authority.",
};

function tokenizeShellSegment(segment) {
  const tokens = [];
  let current = "";
  let quote = null;
  for (let i = 0; i < segment.length; i++) {
    const ch = segment[i];
    if (quote) {
      if (ch === "\\" && quote === '"' && i + 1 < segment.length) {
        current += segment[++i];
      } else if (ch === quote) {
        quote = null;
      } else {
        current += ch;
      }
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
    } else if (ch === "\\" && i + 1 < segment.length) {
      current += segment[++i];
    } else if (/\s/.test(ch)) {
      if (current) {
        tokens.push(current);
        current = "";
      }
    } else {
      current += ch;
    }
  }
  if (current) tokens.push(current);
  return tokens;
}

function findUnquotedSegmentEnd(tail) {
  let quote = null;
  for (let i = 0; i < tail.length; i++) {
    const ch = tail[i];
    if (quote) {
      if (ch === "\\" && quote === '"' && i + 1 < tail.length) i++;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
    } else if (ch === "\\" && i + 1 < tail.length) {
      i++;
    } else if (ch === ";" || ch === "|" || ch === "\n" || (ch === "&" && tail[i + 1] === "&")) {
      return i;
    }
  }
  return tail.length;
}

function hasGhPrReviewApprove(command) {
  const valueFlags = new Set(["--body", "-b", "--body-file", "-F", "--repo", "-R"]);
  for (const match of command.matchAll(/\bgh\s+pr\s+review\b/gi)) {
    const tail = command.slice(match.index);
    const segment = tail.slice(0, findUnquotedSegmentEnd(tail));
    const tokens = tokenizeShellSegment(segment);
    for (let i = 3; i < tokens.length; i++) {
      const tok = tokens[i];
      if (valueFlags.has(tok)) {
        i++;
        continue;
      }
      if (/^(--body|--body-file|--repo|-b|-F|-R)=/.test(tok)) {
        continue;
      }
      if (tok === "--approve" || tok.startsWith("--approve=")) {
        return true;
      }
      if (/^-[a-zA-Z]*a[a-zA-Z]*$/.test(tok)) {
        return true;
      }
    }
  }
  return false;
}

export function normalizeRepoPath(filePath, repoRoot = DEFAULT_REPO_ROOT) {
  if (!filePath || typeof filePath !== "string") return "";
  const resolved = path.isAbsolute(filePath) ? path.relative(repoRoot, filePath) : filePath;
  return resolved.replace(/\\/g, "/").replace(/^\.\//, "");
}

export function matchSimpleGlob(pattern, candidate) {
  const normPattern = pattern.replace(/\\/g, "/").replace(/^\.\//, "");
  const normCandidate = candidate.replace(/\\/g, "/").replace(/^\.\//, "");
  const escaped = normPattern
    .replace(/[.+^${}()|[\]\\]/g, "\\$&")
    .replace(/\*\*\//g, "(?:.*/)?")
    .replace(/\*\*/g, ".*")
    .replace(/\*/g, "[^/]*");
  return new RegExp(`^${escaped}$`).test(normCandidate);
}

export function isSecretPath(relPath) {
  if (!relPath) return false;
  if (/(^|\/)\.env\.example$/i.test(relPath)) return false;
  return SECRET_FILE_PATTERNS.some((re) => re.test(relPath));
}

export function checkShellCommand(command, env = process.env) {
  if (!command || typeof command !== "string") {
    return { decision: "allow", reason: "" };
  }

  for (const { re, reason } of DESTRUCTIVE_SHELL_PATTERNS) {
    if (re.test(command)) {
      return { decision: "deny", reason };
    }
  }

  const phase = (env.LOOP_PHASE || "").toLowerCase();
  if (phase === "build" && /\bgit\s+push\b[^\n]*\b(origin\s+)?(HEAD:)?main\b/i.test(command)) {
    return {
      decision: "deny",
      reason: "Direct push to `main` is blocked during `build`. Push a `wi/` branch and open a PR.",
    };
  }

  if (/\bgit\s+add\b[^\n]*\.env\b/i.test(command) && !/\.env\.example/.test(command)) {
    return {
      decision: "deny",
      reason: "Blocked staging `.env` secret file.",
    };
  }

  if (/\bgh\s+pr\s+merge\b/i.test(command)) {
    return { decision: "deny", reason: HUMAN_AUTHORITY_DENY_REASONS.merge };
  }

  if (hasGhPrReviewApprove(command)) {
    return { decision: "deny", reason: HUMAN_AUTHORITY_DENY_REASONS.approve };
  }

  if (/\bgh\s+api\b/i.test(command) && /\bresolveReviewThread\b/.test(command)) {
    return { decision: "deny", reason: HUMAN_AUTHORITY_DENY_REASONS.resolve };
  }

  return { decision: "allow", reason: "" };
}

export function checkFileAccess(
  kind,
  filePath,
  { repoRoot = DEFAULT_REPO_ROOT, env = process.env } = {},
) {
  const rel = normalizeRepoPath(filePath, repoRoot);
  if (!rel) return { decision: "allow", reason: "" };

  if (isSecretPath(rel)) {
    return {
      decision: "deny",
      reason: `Blocked ${kind} on secret/credential path '${rel}'.`,
    };
  }

  if (kind === "read") {
    return { decision: "allow", reason: "" };
  }

  // Write/edit checks
  if (rel.startsWith("../")) {
    return {
      decision: "deny",
      reason: `Blocked ${kind} outside repository root ('${rel}').`,
    };
  }

  const phase = (env.LOOP_PHASE || "").toLowerCase();
  const tier = (env.LOOP_TIER || "").toLowerCase();

  // Worktree / owned-path scope guard during build
  if (phase === "build" && env.LOOP_OWNED_PATHS) {
    const allowedGlobs = env.LOOP_OWNED_PATHS.split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const inOwned = allowedGlobs.some((g) => matchSimpleGlob(g, rel));
    if (!inOwned) {
      return {
        decision: "deny",
        reason: `Path '${rel}' is outside Work Item owned_paths (${allowedGlobs.join(", ")}). Stop and escalate.`,
      };
    }
  }

  // Protected path floor guard
  const isProtected = PROTECTED_PATH_PREFIXES.some((prefix) => rel.startsWith(prefix));
  if (isProtected && (tier === "routine" || tier === "expedited")) {
    return {
      decision: "ask",
      reason: `Path '${rel}' has a 'standard' path floor (current tier: '${tier}'). Confirm tier escalation or explicit override.`,
    };
  }

  // Test integrity guard during build
  if (
    phase === "build" &&
    env.LOOP_PROTECT_TESTS === "1" &&
    env.LOOP_ALLOW_TEST_EDIT !== "1" &&
    TEST_FILE_PATTERN.test(rel)
  ) {
    return {
      decision: "ask",
      reason: `Editing test file '${rel}' while LOOP_PROTECT_TESTS=1. Confirm this is a valid spec update, not weakening assertions.`,
    };
  }

  return { decision: "allow", reason: "" };
}

export function evaluateToolEvent(event, options = {}) {
  const { kind, command, filePath, stopActive } = event;
  if (kind === "stop") {
    if (stopActive) {
      return {
        decision: "allow",
        reason: "Continuation already active; preventing stop-hook loop.",
      };
    }
    return { decision: "allow", reason: "" };
  }
  if (kind === "shell") {
    return checkShellCommand(command, options.env);
  }
  if (kind === "read" || kind === "write") {
    return checkFileAccess(kind, filePath, options);
  }
  return { decision: "allow", reason: "" };
}
