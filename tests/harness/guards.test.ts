import { describe, expect, it } from "vitest";
import { runHookAdapter } from "../../harness/guards/hook-adapter.mjs";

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
});
