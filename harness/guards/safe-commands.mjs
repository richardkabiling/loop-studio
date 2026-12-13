/**
 * Canonical safe loop command allowlist & deny patterns shared across 4-tool
 * adapters (`agy` PreToolUse permissionOverrides, `.claude/settings.json`,
 * `.cursor/cli.json`, `.cursor/permissions.json`, `.codex/rules/default.rules`).
 *
 * Intentionally EXCLUDES human-gated or remote-mutating commands:
 * `lens-assemble.mjs review`, `telemetry:publish`, `telemetry:file-issue`,
 * `gh pr create`, and `git push`.
 */

const SHELL_CHAIN_RE = /[;&|`<>]|\$\(|\n|\r/;

export const SAFE_LOOP_COMMAND_SPECS = [
  { prefix: "npm run check:", glob: "npm run check:*", cursorShell: "Shell(npm run check:*)" },
  { prefix: "npm run test:", glob: "npm run test:*", cursorShell: "Shell(npm run test:*)" },
  { prefix: "npm run lint:", glob: "npm run lint:*", cursorShell: "Shell(npm run lint:*)" },
  {
    prefix: "npm run harness:",
    glob: "npm run harness:*",
    cursorShell: "Shell(npm run harness:*)",
  },
  { prefix: "npm run format", glob: "npm run format*", cursorShell: "Shell(npm run format*)" },
  {
    prefix: "npm run typecheck",
    glob: "npm run typecheck*",
    cursorShell: "Shell(npm run typecheck*)",
  },
  {
    prefix: "npm run frontier",
    glob: "npm run frontier*",
    cursorShell: "Shell(npm run frontier*)",
  },
  { prefix: "npm run jev:", glob: "npm run jev:*", cursorShell: "Shell(npm run jev:*)" },
  {
    prefix: "npm run context:pack",
    glob: "npm run context:pack*",
    cursorShell: "Shell(npm run context:pack*)",
  },
  {
    prefix: "npm run telemetry:status",
    glob: "npm run telemetry:status*",
    cursorShell: "Shell(npm run telemetry:status*)",
  },
  {
    prefix: "npm run telemetry:flush",
    glob: "npm run telemetry:flush*",
    cursorShell: "Shell(npm run telemetry:flush*)",
  },
  {
    prefix: "npm run telemetry:evidence",
    glob: "npm run telemetry:evidence*",
    cursorShell: "Shell(npm run telemetry:evidence*)",
  },
  {
    prefix: "npm run build:epic",
    glob: "npm run build:epic*",
    cursorShell: "Shell(npm run build:epic*)",
  },
  {
    prefix: "node harness/scripts/context-pack.mjs",
    glob: "node harness/scripts/context-pack.mjs*",
    cursorShell: "Shell(node harness/scripts/context-pack.mjs*)",
  },
  {
    prefix: "node harness/scripts/frontier.mjs",
    glob: "node harness/scripts/frontier.mjs*",
    cursorShell: "Shell(node harness/scripts/frontier.mjs*)",
  },
  {
    prefix: "node harness/scripts/gate-receipt.mjs",
    glob: "node harness/scripts/gate-receipt.mjs*",
    cursorShell: "Shell(node harness/scripts/gate-receipt.mjs*)",
  },
  {
    prefix: "node harness/scripts/jev-",
    glob: "node harness/scripts/jev-*.mjs*",
    cursorShell: "Shell(node harness/scripts/jev-*.mjs*)",
  },
  {
    prefix: "node harness/scripts/lens-assemble.mjs route",
    glob: "node harness/scripts/lens-assemble.mjs route*",
    cursorShell: "Shell(node harness/scripts/lens-assemble.mjs route*)",
  },
  {
    prefix: "node harness/scripts/lens-assemble.mjs judge",
    glob: "node harness/scripts/lens-assemble.mjs judge*",
    cursorShell: "Shell(node harness/scripts/lens-assemble.mjs judge*)",
  },
  {
    prefix: "node harness/scripts/pr-listen.mjs",
    glob: "node harness/scripts/pr-listen.mjs*",
    cursorShell: "Shell(node harness/scripts/pr-listen.mjs*)",
  },
  {
    prefix: "node harness/scripts/epic-build.mjs",
    glob: "node harness/scripts/epic-build.mjs*",
    cursorShell: "Shell(node harness/scripts/epic-build.mjs*)",
  },
  { prefix: "git status", glob: "git status*", cursorShell: "Shell(git status*)" },
  { prefix: "git diff", glob: "git diff*", cursorShell: "Shell(git diff*)" },
  { prefix: "git log", glob: "git log*", cursorShell: "Shell(git log*)" },
  { prefix: "gh issue list", glob: "gh issue list*", cursorShell: "Shell(gh issue list*)" },
  { prefix: "gh pr view", glob: "gh pr view*", cursorShell: "Shell(gh pr view*)" },
  { prefix: "gh pr checks", glob: "gh pr checks*", cursorShell: "Shell(gh pr checks*)" },
];

export const CLAUDE_DENY_RULES = [
  "Read(./.env)",
  "Read(./.env.*)",
  "Read(**/*.pem)",
  "Read(**/*.key)",
  "Edit(./.env)",
  "Edit(./.env.*)",
  "Bash(git push --force*)",
  "Bash(git push -f *)",
  "Bash(git reset --hard*)",
  "Bash(git clean -fd*)",
  "Bash(git branch -D main*)",
  "Bash(git branch -D master*)",
  "Bash(gh pr merge*)",
  "Bash(gh pr review *--approve*)",
  "Bash(gh pr review *-a*)",
];

export const CURSOR_CLI_DENY_RULES = [
  "Read(.env)",
  "Read(.env.*)",
  "Read(**/*.pem)",
  "Read(**/*.key)",
  "Write(.env)",
  "Write(.env.*)",
  "Shell(git push --force*)",
  "Shell(git push -f *)",
  "Shell(git reset --hard*)",
  "Shell(git clean -fd*)",
  "Shell(git branch -D main*)",
  "Shell(git branch -D master*)",
  "Shell(gh pr merge*)",
  "Shell(gh pr review *--approve*)",
  "Shell(gh pr review *-a*)",
];

export const CODEX_BLOCK_RULES = [
  {
    pattern: ["git", "push", "--force"],
    justification: "Destructive force-push is forbidden; use normal PR branches.",
    match: ["git push --force origin main"],
    not_match: ["git push origin wi/1-demo"],
  },
  {
    pattern: ["git", "push", "-f"],
    justification: "Destructive force-push (-f) is forbidden; use normal PR branches.",
    match: ["git push -f origin main"],
    not_match: ["git push origin wi/1-demo"],
  },
  {
    pattern: ["git", "reset", "--hard"],
    justification: "Destructive git reset --hard is forbidden.",
    match: ["git reset --hard HEAD~1"],
    not_match: ["git status"],
  },
  {
    pattern: ["git", "clean", "-f"],
    justification: "Destructive git clean -f is forbidden.",
    match: ["git clean -fd"],
    not_match: ["git status"],
  },
  {
    pattern: ["git", "branch", "-D", "main"],
    justification: "Deleting default branch main is forbidden.",
    match: ["git branch -D main"],
    not_match: ["git branch -d improve/demo"],
  },
  {
    pattern: ["git", "branch", "-D", "master"],
    justification: "Deleting default branch master is forbidden.",
    match: ["git branch -D master"],
    not_match: ["git branch -d improve/demo"],
  },
  {
    pattern: ["gh", "pr", "merge"],
    justification: "PR merges require explicit human authority.",
    match: ["gh pr merge 40"],
    not_match: ["gh pr view 40"],
  },
  {
    pattern: ["gh", "pr", "review", "--approve"],
    justification: "PR approvals require explicit human authority.",
    match: ["gh pr review --approve 40"],
    not_match: ["gh pr review --comment 40"],
  },
  {
    pattern: ["gh", "pr", "review", "-a"],
    justification: "PR approvals (-a) require explicit human authority.",
    match: ["gh pr review -a 40"],
    not_match: ["gh pr review --comment 40"],
  },
];

export const CODEX_ALLOW_RULES = [
  { pattern: ["npm", "run", "check:tier0"], justification: "Safe deterministic Tier 0 suite." },
  {
    pattern: ["npm", "run", "check:gate-freshness"],
    justification: "Safe SHA-256 freshness check.",
  },
  { pattern: ["npm", "run", "test:tier1"], justification: "Safe Tier 1 Vitest suite." },
  { pattern: ["npm", "run", "lint:rubrics"], justification: "Safe rubric linter." },
  { pattern: ["npm", "run", "lint:skills"], justification: "Safe skill linter." },
  { pattern: ["npm", "run", "lint:artifacts"], justification: "Safe artifact linter." },
  { pattern: ["npm", "run", "lint:kb"], justification: "Safe KB linter." },
  { pattern: ["npm", "run", "lint:docs-truth"], justification: "Safe docs-truth linter." },
  { pattern: ["npm", "run", "lint:secrets"], justification: "Safe secret linter." },
  { pattern: ["npm", "run", "lint:biome"], justification: "Safe Biome check." },
  { pattern: ["npm", "run", "format"], justification: "Safe Biome formatter." },
  { pattern: ["npm", "run", "typecheck"], justification: "Safe TypeScript typecheck." },
  { pattern: ["npm", "run", "harness:check"], justification: "Safe four-tool drift check." },
  { pattern: ["npm", "run", "harness:sync"], justification: "Safe four-tool adapter sync." },
  { pattern: ["npm", "run", "harness:doctor"], justification: "Safe preflight doctor." },
  { pattern: ["npm", "run", "frontier"], justification: "Safe Exploration Tree CLI." },
  { pattern: ["npm", "run", "jev:frontier"], justification: "Safe System-1 frontier router." },
  { pattern: ["npm", "run", "context:pack"], justification: "Safe context-pack builder." },
  { pattern: ["npm", "run", "telemetry:status"], justification: "Safe WI status marker." },
  { pattern: ["npm", "run", "telemetry:flush"], justification: "Safe telemetry queue flush." },
  { pattern: ["npm", "run", "telemetry:evidence"], justification: "Safe PR evidence upsert." },
  { pattern: ["npm", "run", "build:epic"], justification: "Safe epic DAG orchestrator." },
  {
    pattern: ["node", "harness/scripts/context-pack.mjs"],
    justification: "Safe context-pack CLI.",
  },
  {
    pattern: ["node", "harness/scripts/frontier.mjs"],
    justification: "Safe Exploration Tree CLI.",
  },
  {
    pattern: ["node", "harness/scripts/gate-receipt.mjs"],
    justification: "Safe gate receipt CLI.",
  },
  {
    pattern: ["node", "harness/scripts/jev-frontier.mjs"],
    justification: "Safe Jev frontier CLI.",
  },
  { pattern: ["node", "harness/scripts/jev-triage.mjs"], justification: "Safe Jev triage CLI." },
  {
    pattern: ["node", "harness/scripts/jev-tier-check.mjs"],
    justification: "Safe Jev tier-check CLI.",
  },
  {
    pattern: ["node", "harness/scripts/jev-proportionality-guard.mjs"],
    justification: "Safe Jev proportionality-guard CLI.",
  },
  {
    pattern: ["node", "harness/scripts/jev-test-guard.mjs"],
    justification: "Safe Jev test-guard CLI.",
  },
  {
    pattern: ["node", "harness/scripts/lens-assemble.mjs", "route"],
    justification: "Safe lens router.",
  },
  {
    pattern: ["node", "harness/scripts/lens-assemble.mjs", "judge"],
    justification: "Safe judge assembler.",
  },
  { pattern: ["node", "harness/scripts/pr-listen.mjs"], justification: "Safe PR listener CLI." },
  { pattern: ["node", "harness/scripts/epic-build.mjs"], justification: "Safe epic-build CLI." },
  { pattern: ["git", "status"], justification: "Read-only git status." },
  { pattern: ["git", "diff"], justification: "Read-only git diff." },
  { pattern: ["git", "log"], justification: "Read-only git log." },
  { pattern: ["gh", "issue", "list"], justification: "Read-only GitHub issue list." },
  { pattern: ["gh", "pr", "view"], justification: "Read-only GitHub PR view." },
  { pattern: ["gh", "pr", "checks"], justification: "Read-only GitHub PR checks." },
];

/**
 * Returns true strictly when `command` is a single, unchained command matching
 * one of the canonical safe loop command prefixes.
 */
export function isSafeLoopCommand(command) {
  if (!command || typeof command !== "string") return false;
  const trimmed = command.trim();
  if (!trimmed || SHELL_CHAIN_RE.test(trimmed)) return false;

  for (const { prefix } of SAFE_LOOP_COMMAND_SPECS) {
    if (prefix.endsWith(":") || prefix.endsWith("-")) {
      if (trimmed.startsWith(prefix)) return true;
    } else if (trimmed === prefix || trimmed.startsWith(`${prefix} `)) {
      return true;
    }
  }
  return false;
}
