import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { checkFrontier, getFrontierPhaseMode, resolveFrontierPath } from "../scripts/frontier.mjs";
import { verifyGateReceipt } from "../scripts/gate-receipt.mjs";
import { parseFrontmatter } from "../scripts/lib.mjs";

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

function splitShellSegments(command) {
  const segments = [];
  let start = 0;
  let quote = null;
  for (let i = 0; i < command.length; i++) {
    const ch = command[i];
    if (quote) {
      if (ch === "\\" && quote === '"' && i + 1 < command.length) i++;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
    } else if (ch === "\\" && i + 1 < command.length) {
      i++;
    } else if (ch === ";" || ch === "|" || ch === "\n" || (ch === "&" && command[i + 1] === "&")) {
      segments.push(command.slice(start, i));
      if (ch === "&" && command[i + 1] === "&") i++;
      start = i + 1;
    }
  }
  segments.push(command.slice(start));
  return segments;
}

function safeRealpath(targetPath) {
  const resolved = path.resolve(targetPath);
  if (fs.existsSync(resolved)) {
    return fs.realpathSync(resolved);
  }
  const parent = path.dirname(resolved);
  if (parent === resolved) return resolved;
  return path.join(safeRealpath(parent), path.basename(resolved));
}

function extractWorktreeRootFromPath(candidatePath) {
  if (!candidatePath || typeof candidatePath !== "string") return null;
  const norm = candidatePath.replace(/\\/g, "/");
  const absMatch = norm.match(/^(.*\/\.loop-studio\/worktrees\/[^/]+)(?:\/|$)/);
  if (absMatch) return absMatch[1];
  const relMatch = norm.match(/^(\.loop-studio\/worktrees\/[^/]+)(?:\/|$)/);
  if (relMatch) return relMatch[1];
  return null;
}

function resolveGitCommonRoot(startDir) {
  if (!startDir) return safeRealpath(DEFAULT_REPO_ROOT);
  const norm = startDir.replace(/\\/g, "/");
  const wtIdx = norm.indexOf("/.loop-studio/worktrees/");
  if (wtIdx !== -1) {
    return safeRealpath(norm.slice(0, wtIdx));
  }
  const resolved = safeRealpath(startDir);
  if (fs.existsSync(resolved)) {
    const probe = spawnSync("git", ["rev-parse", "--git-common-dir"], {
      cwd: resolved,
      encoding: "utf8",
    });
    if (probe.status === 0 && probe.stdout.trim()) {
      const rawCommon = probe.stdout.trim();
      const absCommon = path.isAbsolute(rawCommon) ? rawCommon : path.resolve(resolved, rawCommon);
      const realCommon = safeRealpath(absCommon);
      return path.basename(realCommon) === ".git" ? path.dirname(realCommon) : realCommon;
    }
  }
  return resolved;
}

function loadActiveInProgressWorkItems(commonRoot) {
  const epicStateDir = path.join(commonRoot, ".loop-studio", "epic-state");
  if (!fs.existsSync(epicStateDir)) return [];
  const active = [];
  for (const entry of fs.readdirSync(epicStateDir, { withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith(".json")) continue;
    try {
      const doc = JSON.parse(fs.readFileSync(path.join(epicStateDir, entry.name), "utf8"));
      const rawItems = Array.isArray(doc?.work_items)
        ? doc.work_items
        : doc?.work_items && typeof doc.work_items === "object"
          ? Object.values(doc.work_items)
          : [];
      for (const wi of rawItems) {
        if (wi && wi.status === "in_progress") {
          const wt = wi.worktree
            ? safeRealpath(
                path.isAbsolute(wi.worktree) ? wi.worktree : path.resolve(commonRoot, wi.worktree),
              )
            : null;
          active.push({ ...wi, worktree: wt });
        }
      }
    } catch {
      // Ignore unreadable or partially written state files
    }
  }
  return active;
}

function resolveCurrentGitBranch(targetDir, gitDirPath = null) {
  const args = gitDirPath
    ? ["--git-dir", gitDirPath, "rev-parse", "--abbrev-ref", "HEAD"]
    : ["rev-parse", "--abbrev-ref", "HEAD"];
  const cwd = targetDir && fs.existsSync(targetDir) ? targetDir : undefined;
  if (!cwd && !gitDirPath) return "";
  const probe = spawnSync("git", args, {
    cwd,
    encoding: "utf8",
  });
  return probe.status === 0 ? probe.stdout.trim() : "";
}

function parseGitInvocation(tokens) {
  let idx = 0;
  while (idx < tokens.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(tokens[idx])) {
    idx++;
  }
  if (tokens[idx] !== "git") return null;

  let gitCPath = null;
  let gitDirPath = null;
  let gitWorkTree = null;
  let i = idx + 1;
  const twoArgFlags = new Set(["-c", "--namespace"]);
  while (i < tokens.length) {
    const tok = tokens[i];
    if (tok === "-C" && i + 1 < tokens.length) {
      gitCPath = tokens[++i];
      i++;
      continue;
    }
    if (tok.startsWith("-C") && tok.length > 2) {
      gitCPath = tok.slice(2);
      i++;
      continue;
    }
    if (tok === "--git-dir" && i + 1 < tokens.length) {
      gitDirPath = tokens[++i];
      i++;
      continue;
    }
    if (tok.startsWith("--git-dir=")) {
      gitDirPath = tok.slice("--git-dir=".length);
      i++;
      continue;
    }
    if (tok === "--work-tree" && i + 1 < tokens.length) {
      gitWorkTree = tokens[++i];
      i++;
      continue;
    }
    if (tok.startsWith("--work-tree=")) {
      gitWorkTree = tok.slice("--work-tree=".length);
      i++;
      continue;
    }
    if (twoArgFlags.has(tok) && i + 1 < tokens.length) {
      i += 2;
      continue;
    }
    if (tok.startsWith("-")) {
      i++;
      continue;
    }
    return {
      subcmd: tok.toLowerCase(),
      gitCPath,
      gitDirPath,
      gitWorkTree,
      args: tokens.slice(i + 1),
    };
  }
  return null;
}

function extractPushPositionals(args) {
  const valueFlags = new Set(["-o", "--push-option", "--repo", "--receive-pack", "--exec"]);
  const positionals = [];
  for (let i = 0; i < args.length; i++) {
    const tok = args[i];
    if (tok === "--") {
      positionals.push(...args.slice(i + 1));
      break;
    }
    if (valueFlags.has(tok)) {
      i++;
      continue;
    }
    if (tok.startsWith("-")) continue;
    positionals.push(tok);
  }
  return positionals;
}

export function checkShellCommand(command, env = process.env, options = {}) {
  if (!command || typeof command !== "string") {
    return { decision: "allow", reason: "" };
  }

  for (const { re, reason } of DESTRUCTIVE_SHELL_PATTERNS) {
    if (re.test(command)) {
      return { decision: "deny", reason };
    }
  }

  const inlinePhaseMatch = command.match(
    /\bLOOP_PHASE\s*=\s*["']?(intent|design|plan|build|improve)["']?/i,
  );
  const envPhase = (env.LOOP_PHASE || "").toLowerCase();
  const inlinePhase = inlinePhaseMatch ? inlinePhaseMatch[1].toLowerCase() : "";
  const resolvedRepoRoot = safeRealpath(options.repoRoot || DEFAULT_REPO_ROOT);
  const cwd = options.cwd ? safeRealpath(options.cwd) : undefined;
  const commonRoot = resolveGitCommonRoot(cwd || env.LOOP_WORKTREE_ROOT || resolvedRepoRoot);
  const activeInProgress = loadActiveInProgressWorkItems(commonRoot);
  const isBuildContext =
    envPhase === "build" ||
    inlinePhase === "build" ||
    Boolean(extractWorktreeRootFromPath(cwd || "")) ||
    activeInProgress.length > 0;
  const phase = isBuildContext ? "build" : inlinePhase || envPhase;
  const isSpecEpicPhase =
    !isBuildContext && phase !== "improve" && env.LOOP_ALLOW_MAIN_PHASE !== "1";

  if (isBuildContext || isSpecEpicPhase) {
    let effectiveCwd = cwd || null;
    for (const segment of splitShellSegments(command)) {
      const tokens = tokenizeShellSegment(segment);
      if (tokens[0] === "cd" || tokens[0] === "pushd") {
        if (tokens[1] && tokens[1] !== "-") {
          effectiveCwd = safeRealpath(path.resolve(effectiveCwd || resolvedRepoRoot, tokens[1]));
        }
        continue;
      }

      const gitCall = parseGitInvocation(tokens);
      if (!gitCall) continue;

      const { subcmd, gitCPath, gitDirPath, gitWorkTree, args } = gitCall;
      if (
        subcmd !== "commit" &&
        subcmd !== "merge" &&
        subcmd !== "cherry-pick" &&
        subcmd !== "push"
      ) {
        continue;
      }

      const baseDir = effectiveCwd || resolvedRepoRoot;
      const resolvedGitDir = gitDirPath ? safeRealpath(path.resolve(baseDir, gitDirPath)) : null;
      const cdChanged = Boolean(effectiveCwd && effectiveCwd !== cwd);
      const gitTargetDir = gitWorkTree
        ? safeRealpath(path.resolve(baseDir, gitWorkTree))
        : gitCPath
          ? safeRealpath(path.resolve(baseDir, gitCPath))
          : resolvedGitDir
            ? path.basename(resolvedGitDir) === ".git"
              ? path.dirname(resolvedGitDir)
              : resolvedGitDir
            : cdChanged
              ? effectiveCwd
              : env.LOOP_WORKTREE_ROOT
                ? safeRealpath(env.LOOP_WORKTREE_ROOT)
                : effectiveCwd || resolvedRepoRoot;

      if (subcmd === "commit" || subcmd === "merge" || subcmd === "cherry-pick") {
        if (
          isBuildContext &&
          activeInProgress.length > 0 &&
          !extractWorktreeRootFromPath(gitTargetDir) &&
          (!env.LOOP_WORKTREE_ROOT || gitCPath || gitWorkTree || gitDirPath || effectiveCwd !== cwd)
        ) {
          return {
            decision: "deny",
            reason: `Blocked 'git ${subcmd}' outside an assigned worktree while active in_progress Work Items exist in .loop-studio/epic-state/.`,
          };
        }
        const branch = resolveCurrentGitBranch(gitTargetDir, resolvedGitDir);
        if (branch === "main" || branch === "master") {
          if (isBuildContext) {
            return {
              decision: "deny",
              reason: `Blocked 'git ${subcmd}' targeting '${branch}' during 'build'. Commit only on 'wi/*' worktree branches.`,
            };
          }
          return {
            decision: "ask",
            reason: `Targeting '${branch}'${phase ? ` during '${phase}'` : ""}. Standard epic phases (intent, design, plan) belong on 'epic/<epic-id>-<slug>'; confirm if you intentionally want to '${subcmd}' on '${branch}'.`,
          };
        }
      }

      if (subcmd === "push") {
        const positionals = extractPushPositionals(args);
        const refspecs = positionals.slice(1);
        for (const refspec of refspecs) {
          if (refspec.startsWith("+")) {
            return {
              decision: "deny",
              reason:
                "Force-push via '+' refspec prefix is blocked; use normal fast-forward pushes.",
            };
          }
          const dest = (refspec.includes(":") ? refspec.split(":").pop() : refspec).replace(
            /^\+/,
            "",
          );
          if (/^(?:refs\/heads\/)?(main|master)$/i.test(dest)) {
            if (isBuildContext) {
              return {
                decision: "deny",
                reason:
                  "Direct push to `main` is blocked during `build`. Push a `wi/` branch and open a PR.",
              };
            }
            return {
              decision: "ask",
              reason: `Direct push to '${dest}'${phase ? ` during '${phase}'` : ""}. Standard epic phases (intent, design, plan) push to 'epic/<epic-id>-<slug>'; confirm if you intentionally want to push to '${dest}'.`,
            };
          }
        }
        const needsCurrentBranchCheck =
          refspecs.length === 0 ||
          refspecs.some((r) => {
            const dest = (r.includes(":") ? r.split(":").pop() : r).replace(/^\+/, "");
            return dest === "HEAD" || dest === "";
          });
        if (needsCurrentBranchCheck) {
          const branch = resolveCurrentGitBranch(gitTargetDir, resolvedGitDir);
          if (branch === "main" || branch === "master") {
            if (isBuildContext) {
              return {
                decision: "deny",
                reason:
                  "Direct push to `main` is blocked during `build`. Push a `wi/` branch and open a PR.",
              };
            }
            return {
              decision: "ask",
              reason: `Direct push to '${branch}'${phase ? ` during '${phase}'` : ""}. Standard epic phases (intent, design, plan) push to 'epic/<epic-id>-<slug>'; confirm if you intentionally want to push to '${branch}'.`,
            };
          }
        }
      }
    }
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

  // G2: Human checkpoint before starting Round 1 non-build Local Gate lens review
  const isLensReviewCmd =
    /\blens-assemble\.mjs\s+review\b/i.test(command) ||
    (/\bnpm\s+run\s+lens:assemble\b/i.test(command) && /\breview\b/i.test(command));
  if (
    env.LOOP_ALLOW_LOCAL_GATE !== "1" &&
    isLensReviewCmd &&
    /--phase\s+(intent|design|plan|improve)\b/i.test(command) &&
    (!/--round\s+\d+/.test(command) || /--round\s+1\b/.test(command))
  ) {
    return {
      decision: "ask",
      reason: "Starting Local Gate Round 1 lens review. Confirm authoring draft is ready to gate.",
    };
  }

  // G4: Block publishing draft artifacts or stale Local Gate receipts (both node and npm run aliases)
  const isTelemetryPublishCmd =
    /\bticket-telemetry\.mjs\s+(publish|file-issue)\b/i.test(command) ||
    /\bnpm\s+run\s+telemetry:(publish|file-issue)\b/i.test(command);
  if (isTelemetryPublishCmd) {
    const tokens = tokenizeShellSegment(command);
    const readFlag = (name) => {
      for (let i = 0; i < tokens.length; i++) {
        if (tokens[i] === name && tokens[i + 1]) return tokens[i + 1];
        if (tokens[i].startsWith(`${name}=`)) return tokens[i].slice(name.length + 1);
      }
      return null;
    };
    const artifactArg = readFlag("--artifact");
    const phaseArg = readFlag("--phase");
    const targetArg = readFlag("--target");
    if (artifactArg) {
      const resolvedRoot = safeRealpath(options.repoRoot || DEFAULT_REPO_ROOT);
      const artAbs = path.isAbsolute(artifactArg)
        ? artifactArg
        : path.join(resolvedRoot, artifactArg);
      if (fs.existsSync(artAbs)) {
        const { data } = parseFrontmatter(fs.readFileSync(artAbs, "utf8"));
        if (data?.status === "draft") {
          return {
            decision: "deny",
            reason: `Blocked telemetry publish: '${artifactArg}' still has status: draft. Approve and update status: approved first.`,
          };
        }
        if (phaseArg) {
          const check = verifyGateReceipt({
            phase: phaseArg,
            artifactPath: artAbs,
            target: targetArg || null,
            root: resolvedRoot,
          });
          if (!check.ok && check.stale) {
            return {
              decision: "deny",
              reason: check.reason,
            };
          }
        }
      }
    }
    if (env.LOOP_ALLOW_PUBLISH !== "1" && !/--approval-status\s+plan_authorized\b/i.test(command)) {
      return {
        decision: "ask",
        reason:
          "Publishing telemetry or filing GitHub issue. Confirm human local approval is complete.",
      };
    }
  }

  // G4: Human checkpoint before opening a PR
  if (env.LOOP_ALLOW_PUBLISH !== "1" && /\bgh\s+pr\s+create\b/i.test(command)) {
    return {
      decision: "ask",
      reason:
        "Opening Pull Request via 'gh pr create'. Confirm Local Gate is fresh and PR is ready to publish.",
    };
  }

  return { decision: "allow", reason: "" };
}

export function checkFileAccess(
  kind,
  filePath,
  { repoRoot = DEFAULT_REPO_ROOT, env = process.env, cwd } = {},
) {
  if (!filePath || typeof filePath !== "string") return { decision: "allow", reason: "" };

  const resolvedRepoRoot = safeRealpath(repoRoot);
  const resolvedCwd = cwd ? safeRealpath(cwd) : undefined;
  const commonRoot = resolveGitCommonRoot(resolvedRepoRoot);

  const rawRel = normalizeRepoPath(filePath, resolvedRepoRoot);
  if (isSecretPath(rawRel) || isSecretPath(filePath)) {
    return {
      decision: "deny",
      reason: `Blocked ${kind} on secret/credential path '${rawRel || filePath}'.`,
    };
  }

  if (kind === "read") {
    return { decision: "allow", reason: "" };
  }

  // Write/edit checks
  const phase = (env.LOOP_PHASE || "").toLowerCase();
  const tier = (env.LOOP_TIER || "").toLowerCase();

  let activeWorktreeRoot = null;
  if (env.LOOP_WORKTREE_ROOT) {
    activeWorktreeRoot = safeRealpath(env.LOOP_WORKTREE_ROOT);
  } else if (resolvedCwd && extractWorktreeRootFromPath(resolvedCwd)) {
    activeWorktreeRoot = safeRealpath(extractWorktreeRootFromPath(resolvedCwd));
  } else {
    const candidateWt = extractWorktreeRootFromPath(filePath);
    if (candidateWt) {
      activeWorktreeRoot = safeRealpath(
        path.isAbsolute(candidateWt) ? candidateWt : path.resolve(commonRoot, candidateWt),
      );
    }
  }

  const targetAbs = path.isAbsolute(filePath)
    ? safeRealpath(filePath)
    : extractWorktreeRootFromPath(filePath)
      ? safeRealpath(path.resolve(commonRoot, filePath))
      : safeRealpath(path.resolve(resolvedCwd || activeWorktreeRoot || resolvedRepoRoot, filePath));

  const activeInProgress = loadActiveInProgressWorkItems(commonRoot);
  let rel;

  if (activeWorktreeRoot) {
    const relWtToCommon = path.relative(commonRoot, activeWorktreeRoot).replace(/\\/g, "/");
    const relWtToRepo = path.relative(resolvedRepoRoot, activeWorktreeRoot).replace(/\\/g, "/");
    const wtInsideCommon =
      relWtToCommon && !relWtToCommon.startsWith("../") && !path.isAbsolute(relWtToCommon);
    const wtInsideRepo =
      relWtToRepo && !relWtToRepo.startsWith("../") && !path.isAbsolute(relWtToRepo);
    if (!wtInsideCommon && !wtInsideRepo) {
      return {
        decision: "deny",
        reason: `Blocked ${kind} outside repository root ('${filePath}').`,
      };
    }

    const relToWt = path.relative(activeWorktreeRoot, targetAbs).replace(/\\/g, "/");
    if (!relToWt || relToWt.startsWith("../") || path.isAbsolute(relToWt)) {
      return {
        decision: "deny",
        reason: `Blocked ${kind} outside active worktree root '${activeWorktreeRoot}' ('${filePath}').`,
      };
    }
    rel = relToWt;
  } else {
    if (activeInProgress.length > 0 && (phase === "build" || !phase)) {
      return {
        decision: "deny",
        reason: `Blocked ${kind} to main checkout ('${filePath}') while active in_progress Work Items exist in .loop-studio/epic-state/. Write inside an assigned .loop-studio/worktrees/ worktree.`,
      };
    }
    rel = normalizeRepoPath(targetAbs, resolvedRepoRoot);
    if (rel.startsWith("../")) {
      return {
        decision: "deny",
        reason: `Blocked ${kind} outside repository root ('${rel}').`,
      };
    }
  }

  // Worktree / owned-path scope guard during build
  let allowedGlobs = null;
  if (phase === "build" && env.LOOP_OWNED_PATHS) {
    allowedGlobs = env.LOOP_OWNED_PATHS.split(",")
      .map((s) => s.trim())
      .filter(Boolean);
  } else if (activeWorktreeRoot && activeInProgress.length > 0 && (phase === "build" || !phase)) {
    const matchedWi = activeInProgress.find(
      (wi) =>
        wi.worktree &&
        (wi.worktree === activeWorktreeRoot ||
          path.basename(wi.worktree) === path.basename(activeWorktreeRoot)),
    );
    if (matchedWi && Array.isArray(matchedWi.owned_paths) && matchedWi.owned_paths.length > 0) {
      allowedGlobs = matchedWi.owned_paths;
    }
  }

  if (allowedGlobs && allowedGlobs.length > 0) {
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

  // G1: Phase-entry & Exploration Tree guard when creating a new SDLC phase artifact
  const sdlcMatch = rel.match(
    /^docs\/sdlc\/([^/]+)\/(?:(intent|plan)\.md|(work-items)\.json|design\/([^/]+)\.md)$/,
  );
  if (sdlcMatch && !fs.existsSync(targetAbs)) {
    const epicSlug = sdlcMatch[1];
    const docPhase = sdlcMatch[2] || (sdlcMatch[3] ? "plan" : "design");
    const targetId = sdlcMatch[4] || null;
    const epicDir = path.join(resolvedRepoRoot, "docs", "sdlc", epicSlug);
    const intentPath = path.join(epicDir, "intent.md");

    if (docPhase === "design" && fs.existsSync(intentPath)) {
      const { data } = parseFrontmatter(fs.readFileSync(intentPath, "utf8"));
      if (data?.status !== "approved") {
        return {
          decision: "deny",
          reason: `Blocked creating '${rel}': upstream 'docs/sdlc/${epicSlug}/intent.md' is not status: approved.`,
        };
      }
    }

    if (docPhase === "plan" && fs.existsSync(intentPath)) {
      const { data } = parseFrontmatter(fs.readFileSync(intentPath, "utf8"));
      if (data?.status !== "approved") {
        return {
          decision: "deny",
          reason: `Blocked creating '${rel}': upstream 'docs/sdlc/${epicSlug}/intent.md' is not status: approved.`,
        };
      }
      if (Array.isArray(data?.targets)) {
        const missingOrDraft = [];
        for (const t of data.targets) {
          const dPath = path.join(epicDir, "design", `${t}.md`);
          if (!fs.existsSync(dPath)) {
            missingOrDraft.push(`${t} (missing)`);
          } else {
            const { data: dData } = parseFrontmatter(fs.readFileSync(dPath, "utf8"));
            if (dData?.status !== "approved") {
              missingOrDraft.push(`${t} (${dData?.status || "draft"})`);
            }
          }
        }
        if (missingOrDraft.length > 0) {
          return {
            decision: "deny",
            reason: `Blocked creating '${rel}': target design(s) not approved: ${missingOrDraft.join(", ")}.`,
          };
        }
      }
    }

    const frontierMode = getFrontierPhaseMode(docPhase, resolvedRepoRoot);
    if (frontierMode !== "disabled") {
      const ledgerPath = resolveFrontierPath({
        epic: epicSlug,
        phase: docPhase,
        target: targetId,
        root: resolvedRepoRoot,
      });
      if (fs.existsSync(ledgerPath)) {
        const fCheck = checkFrontier(ledgerPath, { phase: docPhase, root: resolvedRepoRoot });
        if (!fCheck.ok) {
          const targetFlag = targetId ? ` --target ${targetId}` : "";
          return {
            decision: "deny",
            reason: `Blocked creating '${rel}': Frontier Exploration incomplete (${fCheck.errors.join("; ")}). Inspect '${normalizeRepoPath(ledgerPath, resolvedRepoRoot)}' via: node harness/scripts/frontier.mjs status --epic ${epicSlug} --phase ${docPhase}${targetFlag}`,
          };
        }
        // Frontier Exploration ledger exists and passed (open_count == 0): allow without redundant ask.
        return { decision: "allow", reason: "" };
      }
      if (env.LOOP_ALLOW_PHASE_CREATE !== "1") {
        return {
          decision: "ask",
          reason: `Creating phase artifact '${rel}'. Confirm Frontier Exploration (GRAPES / grilling / prototype verdict) is complete before Authoring.`,
        };
      }
    }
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
    return checkShellCommand(command, options.env, options);
  }
  if (kind === "read" || kind === "write") {
    return checkFileAccess(kind, filePath, options);
  }
  return { decision: "allow", reason: "" };
}
