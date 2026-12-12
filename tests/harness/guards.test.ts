import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { runHookAdapter } from "../../harness/guards/hook-adapter.mjs";

function initTempWorktreeRepo() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "loop-guards-"));
  const runGit = (args: string[], cwd = tmp) => {
    const res = spawnSync("git", args, { cwd, encoding: "utf8" });
    if (res.status !== 0) {
      throw new Error(`git ${args.join(" ")} failed: ${res.stderr}`);
    }
    return res.stdout.trim();
  };

  runGit(["init", "-b", "main"]);
  runGit(["config", "user.email", "test@example.com"]);
  runGit(["config", "user.name", "Test User"]);
  fs.writeFileSync(path.join(tmp, "README.md"), "# test\n");
  runGit(["add", "README.md"]);
  runGit(["commit", "-m", "init"]);

  const wtA = path.join(tmp, ".loop-studio", "worktrees", "004-WI-1");
  const wtB = path.join(tmp, ".loop-studio", "worktrees", "004-WI-2");
  fs.mkdirSync(path.dirname(wtA), { recursive: true });
  runGit(["worktree", "add", "-b", "wi/31-first", wtA, "main"]);
  runGit(["worktree", "add", "-b", "wi/32-second", wtB, "main"]);

  return {
    repoRoot: fs.realpathSync(tmp),
    wtA: fs.realpathSync(wtA),
    wtB: fs.realpathSync(wtB),
    cleanup: () => fs.rmSync(tmp, { recursive: true, force: true }),
  };
}

describe("harness-runtime deterministic guards across 4 tools", () => {
  it("blocks destructive git commands and ALWAYS exits 0 with JSON deny for agy", () => {
    const res = runHookAdapter("agy", {
      hookEventName: "PreToolUse",
      toolCall: {
        name: "run_command",
        args: { CommandLine: "git push --force origin main" },
      },
    });
    expect(res.exitCode).toBe(0);
    const parsed = JSON.parse(res.stdout);
    expect(parsed.decision).toBe("deny");
    expect(parsed.reason).toContain("force-push");
  });

  it("blocks destructive git commands with exit 2 for claude, cursor, and codex", () => {
    const claude = runHookAdapter("claude", {
      tool_name: "Bash",
      tool_input: { command: "git reset --hard HEAD~1" },
    });
    expect(claude.exitCode).toBe(2);
    expect(claude.stderr).toContain("reset --hard");

    const cursor = runHookAdapter("cursor", {
      command: "git clean -fdx",
    });
    expect(cursor.exitCode).toBe(2);
    expect(JSON.parse(cursor.stdout).permission).toBe("deny");

    const codex = runHookAdapter("codex", {
      tool_name: "Bash",
      tool_input: { command: "git branch -D main" },
    });
    expect(codex.exitCode).toBe(2);
  });

  it("blocks direct push to main during build phase but allows normal wi/ push", () => {
    const blocked = runHookAdapter(
      "claude",
      { tool_name: "Bash", tool_input: { command: "git push origin main" } },
      { env: { LOOP_PHASE: "build" } },
    );
    expect(blocked.exitCode).toBe(2);

    const allowed = runHookAdapter(
      "claude",
      { tool_name: "Bash", tool_input: { command: "git push origin wi/12-schema" } },
      { env: { LOOP_PHASE: "build" } },
    );
    expect(allowed.exitCode).toBe(0);
  });

  it("blocks reading/writing .env files while allowing .env.example", () => {
    const agyDeny = runHookAdapter("agy", {
      hookEventName: "PreToolUse",
      toolCall: { name: "read_file", args: { Path: ".env.local" } },
    });
    expect(agyDeny.exitCode).toBe(0);
    expect(JSON.parse(agyDeny.stdout).decision).toBe("deny");

    const agyAllow = runHookAdapter("agy", {
      hookEventName: "PreToolUse",
      toolCall: { name: "read_file", args: { Path: ".env.example" } },
    });
    expect(agyAllow.exitCode).toBe(0);
    expect(JSON.parse(agyAllow.stdout).decision).toBe("allow");
  });

  it("enforces LOOP_OWNED_PATHS scope during build and standard path floor on routine tier", () => {
    const outOfScope = runHookAdapter(
      "claude",
      { tool_name: "Edit", tool_input: { file_path: "packages/web/index.ts" } },
      { env: { LOOP_PHASE: "build", LOOP_OWNED_PATHS: "packages/schema/**" } },
    );
    expect(outOfScope.exitCode).toBe(2);
    expect(outOfScope.stderr).toContain("outside Work Item owned_paths");

    const pathFloorAsk = runHookAdapter(
      "claude",
      { tool_name: "Edit", tool_input: { file_path: "packages/schema/loop.ts" } },
      { env: { LOOP_PHASE: "build", LOOP_TIER: "routine" } },
    );
    expect(pathFloorAsk.exitCode).toBe(0);
    expect(JSON.parse(pathFloorAsk.stdout).hookSpecificOutput.permissionDecision).toBe("ask");
  });

  it("respects anti-loop stop flags cleanly", () => {
    const agyStop = runHookAdapter("agy", {
      hookEventName: "Stop",
      continuationActive: true,
    });
    expect(agyStop.exitCode).toBe(0);
    expect(agyStop.stdout).toBe("{}");
  });

  it("blocks gh pr merge, gh pr review --approve/-a, and resolveReviewThread across all 4 adapters", () => {
    const blockedCommands = [
      { cmd: "gh pr merge 21 --squash", expectText: "gh pr merge" },
      { cmd: "gh pr review 21 --approve", expectText: "gh pr review --approve" },
      { cmd: "gh pr review 21 -a -b 'lgtm'", expectText: "gh pr review --approve" },
      {
        cmd: "gh api graphql -f query='mutation { resolveReviewThread(input: { threadId: \"T1\" }) { thread { isResolved } } }'",
        expectText: "resolveReviewThread",
      },
    ];

    for (const { cmd, expectText } of blockedCommands) {
      const agy = runHookAdapter("agy", {
        hookEventName: "PreToolUse",
        toolCall: { name: "run_command", args: { CommandLine: cmd } },
      });
      expect(agy.exitCode).toBe(0);
      const agyParsed = JSON.parse(agy.stdout);
      expect(agyParsed.decision).toBe("deny");
      expect(agyParsed.reason).toContain(expectText);

      const claude = runHookAdapter("claude", {
        tool_name: "Bash",
        tool_input: { command: cmd },
      });
      expect(claude.exitCode).toBe(2);
      expect(claude.stderr).toContain(expectText);

      const cursor = runHookAdapter("cursor", { command: cmd });
      expect(cursor.exitCode).toBe(2);
      expect(JSON.parse(cursor.stdout).permission).toBe("deny");

      const codex = runHookAdapter("codex", {
        tool_name: "Bash",
        tool_input: { command: cmd },
      });
      expect(codex.exitCode).toBe(2);
    }
  });

  it("allows legitimate gh read, comment, and reply commands and asks on gh pr create (G4)", () => {
    const allowedCommands = [
      "gh pr view 21 --json state,baseRefName,statusCheckRollup",
      "gh pr comment 21 --body 'evidence update'",
      "gh pr review 21 --comment --body 'human must --approve or -a before merge'",
      "gh api repos/owner/repo/pulls/21/comments -f body='factual reply'",
    ];

    for (const cmd of allowedCommands) {
      const agy = runHookAdapter("agy", {
        hookEventName: "PreToolUse",
        toolCall: { name: "run_command", args: { CommandLine: cmd } },
      });
      expect(agy.exitCode).toBe(0);
      expect(JSON.parse(agy.stdout).decision).toBe("allow");

      const claude = runHookAdapter("claude", {
        tool_name: "Bash",
        tool_input: { command: cmd },
      });
      expect(claude.exitCode).toBe(0);
    }

    // G4: `gh pr create` requires human confirmation (`ask`) unless LOOP_ALLOW_PUBLISH=1
    const prCreateAsk = runHookAdapter("agy", {
      hookEventName: "PreToolUse",
      toolCall: {
        name: "run_command",
        args: { CommandLine: "gh pr create --title 'feat: guard' --body 'ready'" },
      },
    });
    expect(prCreateAsk.exitCode).toBe(0);
    expect(JSON.parse(prCreateAsk.stdout).decision).toBe("ask");
  });

  it("enforces worktree write confinement and relative owned_paths/protected/test evaluation via LOOP_WORKTREE_ROOT", () => {
    const repo = initTempWorktreeRepo();
    try {
      const env = {
        LOOP_PHASE: "build",
        LOOP_WORKTREE_ROOT: repo.wtA,
        LOOP_OWNED_PATHS: "harness/guards/**,tests/harness/**",
        LOOP_TIER: "routine",
        LOOP_PROTECT_TESTS: "1",
      };

      // Write inside worktree matching owned_paths -> allow
      const allowed = runHookAdapter(
        "claude",
        {
          tool_name: "Edit",
          tool_input: { file_path: path.join(repo.wtA, "harness/guards/new.mjs") },
        },
        { repoRoot: repo.repoRoot, env },
      );
      // harness/guards/ is in PROTECTED_PATH_PREFIXES with routine tier -> ask (evaluated relative to worktree!)
      expect(allowed.exitCode).toBe(0);
      expect(JSON.parse(allowed.stdout).hookSpecificOutput.permissionDecision).toBe("ask");

      // Test file inside worktree with LOOP_PROTECT_TESTS=1 -> ask (evaluated relative to worktree!)
      const testAsk = runHookAdapter(
        "claude",
        {
          tool_name: "Edit",
          tool_input: { file_path: path.join(repo.wtA, "tests/harness/foo.test.ts") },
        },
        { repoRoot: repo.repoRoot, env: { ...env, LOOP_TIER: "standard" } },
      );
      expect(testAsk.exitCode).toBe(0);
      expect(JSON.parse(testAsk.stdout).hookSpecificOutput.permissionDecision).toBe("ask");

      // Write to main checkout outside worktree -> deny
      const mainDeny = runHookAdapter(
        "agy",
        {
          hookEventName: "PreToolUse",
          toolCall: {
            name: "edit_file",
            args: { Path: path.join(repo.repoRoot, "harness/guards/policy.mjs") },
          },
        },
        { repoRoot: repo.repoRoot, env },
      );
      expect(mainDeny.exitCode).toBe(0);
      expect(JSON.parse(mainDeny.stdout).decision).toBe("deny");

      // Write to sibling worktree -> deny
      const siblingDeny = runHookAdapter(
        "claude",
        {
          tool_name: "Edit",
          tool_input: { file_path: path.join(repo.wtB, "harness/guards/policy.mjs") },
        },
        { repoRoot: repo.repoRoot, env },
      );
      expect(siblingDeny.exitCode).toBe(2);
    } finally {
      repo.cleanup();
    }
  });

  it("falls back to .loop-studio/worktrees/, cwd, and .loop-studio/epic-state/ when env vars are absent, and fails closed on main checkout", () => {
    const repo = initTempWorktreeRepo();
    try {
      const stateDir = path.join(repo.repoRoot, ".loop-studio", "epic-state");
      fs.mkdirSync(stateDir, { recursive: true });
      fs.writeFileSync(
        path.join(stateDir, "004.json"),
        JSON.stringify({
          epic_id: "004",
          work_items: {
            "WI-1": {
              id: "WI-1",
              status: "in_progress",
              worktree: repo.wtA,
              branch: "wi/31-first",
              owned_paths: ["harness/scripts/epic-build.mjs"],
            },
          },
        }),
      );

      // Fallback via payload path inside .loop-studio/worktrees/004-WI-1/ -> owned_paths enforced
      const inOwned = runHookAdapter(
        "agy",
        {
          hookEventName: "PreToolUse",
          toolCall: {
            name: "edit_file",
            args: { Path: path.join(repo.wtA, "harness/scripts/epic-build.mjs") },
          },
        },
        { repoRoot: repo.repoRoot, env: {} },
      );
      expect(inOwned.exitCode).toBe(0);
      expect(JSON.parse(inOwned.stdout).decision).toBe("allow");

      const outOwned = runHookAdapter(
        "agy",
        {
          hookEventName: "PreToolUse",
          toolCall: {
            name: "edit_file",
            args: { Path: path.join(repo.wtA, "harness/scripts/other.mjs") },
          },
        },
        { repoRoot: repo.repoRoot, env: {} },
      );
      expect(outOwned.exitCode).toBe(0);
      expect(JSON.parse(outOwned.stdout).decision).toBe("deny");

      // Fallback via hook cwd inside wtA: writing to main checkout is denied
      const cwdSiblingDeny = runHookAdapter(
        "claude",
        {
          cwd: repo.wtA,
          tool_name: "Edit",
          tool_input: { file_path: path.join(repo.repoRoot, "README.md") },
        },
        { repoRoot: repo.repoRoot, env: {} },
      );
      expect(cwdSiblingDeny.exitCode).toBe(2);

      // Fail-closed main-checkout protection when LOOP_WORKTREE_ROOT is absent & in_progress WIs exist
      const mainWriteDeny = runHookAdapter(
        "cursor",
        {
          cwd: repo.repoRoot,
          tool_name: "edit_file",
          file_path: path.join(repo.repoRoot, "harness/scripts/epic-build.mjs"),
        },
        { repoRoot: repo.repoRoot, env: {} },
      );
      expect(mainWriteDeny.exitCode).toBe(2);
      expect(JSON.parse(mainWriteDeny.stdout).permission).toBe("deny");

      const mainCommitDeny = runHookAdapter(
        "codex",
        {
          cwd: repo.repoRoot,
          tool_name: "Bash",
          tool_input: { command: "git commit -m 'bad'" },
        },
        { repoRoot: repo.repoRoot, env: {} },
      );
      expect(mainCommitDeny.exitCode).toBe(2);
    } finally {
      repo.cleanup();
    }
  });

  it("blocks git commit, merge, cherry-pick, and unqualified push targeting main during build while permitting wi/* branches", () => {
    const repo = initTempWorktreeRepo();
    try {
      const blockedOnMain = [
        "git commit -m 'direct'",
        "git merge wi/31-first",
        "git cherry-pick abc123",
        "git push",
        "git push origin",
        "LOOP_PHASE=build git commit -m 'inline'",
      ];

      for (const cmd of blockedOnMain) {
        const env = cmd.startsWith("LOOP_PHASE=build") ? {} : { LOOP_PHASE: "build" };
        const agy = runHookAdapter(
          "agy",
          {
            hookEventName: "PreToolUse",
            toolCall: { name: "run_command", args: { CommandLine: cmd } },
          },
          { repoRoot: repo.repoRoot, cwd: repo.repoRoot, env },
        );
        expect(agy.exitCode).toBe(0);
        expect(JSON.parse(agy.stdout).decision).toBe("deny");

        const claude = runHookAdapter(
          "claude",
          { tool_name: "Bash", tool_input: { command: cmd } },
          { repoRoot: repo.repoRoot, cwd: repo.repoRoot, env },
        );
        expect(claude.exitCode).toBe(2);
      }

      // Same commands on wi/* worktree branch (via cwd, LOOP_WORKTREE_ROOT, or git -C) -> allow
      const allowedOnWorktree = [
        { cmd: "git commit -m 'wi commit'", cwd: repo.wtA, env: { LOOP_PHASE: "build" } },
        { cmd: "git merge epic/28-test", cwd: repo.wtA, env: { LOOP_PHASE: "build" } },
        { cmd: "git cherry-pick abc123", cwd: repo.wtA, env: { LOOP_PHASE: "build" } },
        { cmd: "git push", cwd: repo.wtA, env: { LOOP_PHASE: "build" } },
        {
          cmd: `git -C ${repo.wtA} commit -m 'via -C'`,
          cwd: repo.repoRoot,
          env: { LOOP_PHASE: "build" },
        },
        {
          cmd: "git commit -m 'via env'",
          cwd: repo.repoRoot,
          env: { LOOP_PHASE: "build", LOOP_WORKTREE_ROOT: repo.wtA },
        },
      ];

      for (const { cmd, cwd, env } of allowedOnWorktree) {
        const res = runHookAdapter(
          "claude",
          { tool_name: "Bash", tool_input: { command: cmd } },
          { repoRoot: repo.repoRoot, cwd, env },
        );
        expect(res.exitCode).toBe(0);
      }

      // Non-build phase allows commit on main
      const planCommit = runHookAdapter(
        "claude",
        { tool_name: "Bash", tool_input: { command: "git commit -m 'docs(plan): approved'" } },
        { repoRoot: repo.repoRoot, cwd: repo.repoRoot, env: { LOOP_PHASE: "plan" } },
      );
      expect(planCommit.exitCode).toBe(0);

      // Hardened bypasses from inside a wi/* worktree: cd, --git-dir/--work-tree, push flags, :master
      const bypassCommands = [
        `cd ${repo.repoRoot} && git commit -m 'cd bypass'`,
        `git --git-dir=${path.join(repo.repoRoot, ".git")} --work-tree=${repo.repoRoot} commit -m 'flag bypass'`,
        "git --no-pager push -o ci.skip origin main",
        "git push origin wi/31-first:master",
      ];
      for (const cmd of bypassCommands) {
        const res = runHookAdapter(
          "claude",
          { tool_name: "Bash", tool_input: { command: cmd } },
          { repoRoot: repo.repoRoot, cwd: repo.wtA, env: { LOOP_PHASE: "build" } },
        );
        expect(res.exitCode).toBe(2);
      }

      // External path containing /.loop-studio/worktrees/ outside repoRoot is denied
      const externalWt = runHookAdapter(
        "agy",
        {
          hookEventName: "PreToolUse",
          toolCall: {
            name: "edit_file",
            args: { Path: "/tmp/external/.loop-studio/worktrees/004-WI-1/file.txt" },
          },
        },
        { repoRoot: repo.repoRoot, env: {} },
      );
      expect(externalWt.exitCode).toBe(0);
      expect(JSON.parse(externalWt.stdout).decision).toBe("deny");
    } finally {
      repo.cleanup();
    }
  });
});
