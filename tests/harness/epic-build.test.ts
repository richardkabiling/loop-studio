import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  PreApprovalError,
  buildEpicReceipt,
  claimWorkItem,
  initEpic,
  integrateWorkItem,
  nextWorkItems,
  readEpicState,
  resolveEpicStatePaths,
  transitionWorkItem,
} from "../../harness/scripts/epic-build.mjs";

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir && fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

function git(cwd: string, args: string[]): string {
  return execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
}

function createTempEpicRepo({
  planStatus = "approved",
  branchMode = "epic",
  withRemote = true,
  workItems = null,
}: {
  planStatus?: string;
  branchMode?: "epic" | "trunk";
  withRemote?: boolean;
  workItems?: Array<Record<string, unknown>> | null;
} = {}) {
  const baseDir = fs.mkdtempSync(path.join(os.tmpdir(), "epic-build-test-"));
  tempDirs.push(baseDir);

  const remoteDir = path.join(baseDir, "remote.git");
  const repoDir = path.join(baseDir, "repo");
  fs.mkdirSync(repoDir, { recursive: true });

  if (withRemote) {
    execFileSync("git", ["init", "--bare", remoteDir], { encoding: "utf8" });
  }

  git(repoDir, ["init", "-b", "main"]);
  git(repoDir, ["config", "user.name", "Test Maintainer"]);
  git(repoDir, ["config", "user.email", "test@example.com"]);

  if (withRemote) {
    git(repoDir, ["remote", "add", "origin", remoteDir]);
  }

  fs.writeFileSync(
    path.join(repoDir, "loop.yaml"),
    `schema_version: "1.0"
caps:
  parallel_worktrees_max: 7
targets:
  - id: harness-runtime
    paths: ["harness/**"]
    tier1: "echo tier1-harness"
  - id: schema
    paths: ["packages/schema/**"]
    tier1: "echo tier1-schema"
`,
    "utf8",
  );
  fs.mkdirSync(path.join(repoDir, "packages/schema"), { recursive: true });
  fs.mkdirSync(path.join(repoDir, "packages/engine"), { recursive: true });
  fs.writeFileSync(path.join(repoDir, "packages/schema/index.ts"), "export const a = 1;\n", "utf8");
  fs.writeFileSync(path.join(repoDir, "packages/engine/index.ts"), "export const b = 1;\n", "utf8");

  const epicDir = path.join(repoDir, "docs/sdlc/004-test-epic");
  fs.mkdirSync(epicDir, { recursive: true });

  fs.writeFileSync(
    path.join(epicDir, "plan.md"),
    `---\nepic_id: "004"\nslug: "test-epic"\nstatus: ${planStatus}\n---\n\n# Plan\n`,
    "utf8",
  );

  const defaultWorkItems = workItems ?? [
    {
      id: "WI-1",
      title: "Schema foundation",
      target: "schema",
      github_issue: "#31",
      depends_on: [],
      ac_ids: ["AC-001"],
      owned_paths: ["packages/schema/**"],
      verify_command: "echo verify-wi1",
    },
    {
      id: "WI-2",
      title: "Shared schema extension",
      target: "schema",
      github_issue: "#32",
      depends_on: [],
      ac_ids: ["AC-001"],
      owned_paths: ["packages/schema/index.ts"],
      verify_command: "echo verify-wi2",
    },
    {
      id: "WI-3",
      title: "Engine consumer",
      target: "harness-runtime",
      github_issue: "#33",
      depends_on: ["WI-1"],
      ac_ids: ["AC-002"],
      owned_paths: ["packages/engine/**"],
      verify_command: "echo verify-wi3",
    },
  ];

  const manifest = {
    epic_id: "004",
    slug: "test-epic",
    github_epic: "#28",
    branch_mode: branchMode,
    epic_branch: "epic/28-test-epic",
    work_items: defaultWorkItems,
  };
  fs.writeFileSync(
    path.join(epicDir, "work-items.json"),
    `${JSON.stringify(manifest, null, 2)}\n`,
    "utf8",
  );

  git(repoDir, ["add", "."]);
  git(repoDir, ["commit", "-m", "chore: initial repo"]);
  if (withRemote) {
    git(repoDir, ["push", "-u", "origin", "main"]);
  }

  return { baseDir, remoteDir, repoDir, epicDir, manifest };
}

describe("epic-build orchestrator (WI-1)", () => {
  it("fails closed with exit code 2 on init when plan.md is not approved", () => {
    const { repoDir } = createTempEpicRepo({ planStatus: "draft" });
    expect(() => initEpic({ root: repoDir, epic: "004-test-epic" })).toThrowError(PreApprovalError);
    try {
      initEpic({ root: repoDir, epic: "004-test-epic" });
    } catch (err) {
      expect((err as PreApprovalError).exitCode).toBe(2);
    }
  });

  it("enforces dynamic DAG eligibility, exclusive owned_paths leases, and parallel_worktrees_max cap", () => {
    const { repoDir } = createTempEpicRepo();
    initEpic({ root: repoDir, epic: "004-test-epic" });

    // WI-1 and WI-2 have overlapping owned_paths (packages/schema/** vs packages/schema/index.ts);
    // WI-3 depends on WI-1. So next() only dispatches WI-1 initially.
    const first = nextWorkItems({ root: repoDir, epic: "004-test-epic" });
    expect(first.halted).toBe(false);
    expect(first.dispatchable.map((w: { id: string }) => w.id)).toEqual(["WI-1"]);

    // Claim WI-1 -> acquires lease on packages/schema/**
    const claimed1 = claimWorkItem({ root: repoDir, epic: "004-test-epic", wi: "WI-1" });
    expect(claimed1.status).toBe("in_progress");
    expect(fs.existsSync(claimed1.worktree)).toBe(true);

    // Attempting to claim overlapping WI-2 while WI-1 holds lease fails
    expect(() => claimWorkItem({ root: repoDir, epic: "004-test-epic", wi: "WI-2" })).toThrow(
      /lease conflict/i,
    );

    // WI-1 completes -> releases lease and unblocks WI-2 and WI-3
    transitionWorkItem({
      root: repoDir,
      epic: "004-test-epic",
      wi: "WI-1",
      status: "built_local",
      gatePassed: true,
      gateSummary: { passed: true, checks: ["tier0", "tier1"], lens_rounds: 1 },
    });

    const after = nextWorkItems({ root: repoDir, epic: "004-test-epic" });
    expect(after.dispatchable.map((w: { id: string }) => w.id)).toEqual(["WI-2", "WI-3"]);
  });

  it("reuses preserved worktrees in place and blocks --reset when dirty or unintegrated commits exist", () => {
    const { repoDir } = createTempEpicRepo();
    initEpic({ root: repoDir, epic: "004-test-epic" });

    const claimed = claimWorkItem({ root: repoDir, epic: "004-test-epic", wi: "WI-1" });
    fs.writeFileSync(
      path.join(claimed.worktree, "packages/schema/index.ts"),
      "export const a = 42;\n",
      "utf8",
    );

    // Re-claiming without --reset reuses preserved worktree in place
    const reused = claimWorkItem({ root: repoDir, epic: "004-test-epic", wi: "WI-1" });
    expect(reused.reused).toBe(true);
    expect(
      fs.readFileSync(path.join(reused.worktree, "packages/schema/index.ts"), "utf8"),
    ).toContain("42");

    // --reset without --confirm-reset blocks when dirty
    expect(() =>
      claimWorkItem({ root: repoDir, epic: "004-test-epic", wi: "WI-1", reset: true }),
    ).toThrow(/uncommitted|unintegrated/i);

    // Commit the change -> still blocks --reset without --confirm-reset due to unintegrated commits
    git(claimed.worktree, ["add", "packages/schema/index.ts"]);
    git(claimed.worktree, ["commit", "-m", "wip: local commit"]);
    expect(() =>
      claimWorkItem({ root: repoDir, epic: "004-test-epic", wi: "WI-1", reset: true }),
    ).toThrow(/unintegrated/i);

    // --reset with --confirm-reset recreates clean worktree
    const resetRes = claimWorkItem({
      root: repoDir,
      epic: "004-test-epic",
      wi: "WI-1",
      reset: true,
      confirmReset: true,
    });
    expect(resetRes.reused).toBe(false);
    expect(git(resetRes.worktree, ["status", "--porcelain"])).toBe("");
    expect(
      fs.readFileSync(path.join(resetRes.worktree, "packages/schema/index.ts"), "utf8"),
    ).toContain("export const a = 1;");
  });

  it("rejects out-of-scope owned_paths edits on integrate and halts while preserving worktree", () => {
    const { repoDir } = createTempEpicRepo();
    initEpic({ root: repoDir, epic: "004-test-epic" });

    const claimed = claimWorkItem({ root: repoDir, epic: "004-test-epic", wi: "WI-1" });
    fs.writeFileSync(
      path.join(claimed.worktree, "packages/engine/index.ts"),
      "export const b = 99;\n",
      "utf8",
    );
    git(claimed.worktree, ["add", "packages/engine/index.ts"]);
    git(claimed.worktree, ["commit", "-m", "feat: out of scope"]);

    transitionWorkItem({
      root: repoDir,
      epic: "004-test-epic",
      wi: "WI-1",
      status: "in_progress",
      gatePassed: true,
      gateSummary: { passed: true },
    });

    expect(() => integrateWorkItem({ root: repoDir, epic: "004-test-epic", wi: "WI-1" })).toThrow(
      /owned_paths/i,
    );

    const state = readEpicState(repoDir, "004");
    expect(state.halted).toBe(true);
    expect(state.work_items["WI-1"].status).toBe("halted");
    expect(state.work_items["WI-1"].halt_reason).toBe("owned_path_violation");
    expect(fs.existsSync(claimed.worktree)).toBe(true);
    expect(nextWorkItems({ root: repoDir, epic: "004-test-epic" }).halted).toBe(true);
  });

  it("performs serial squash integration, moved-tip re-verification, and incremental push", () => {
    const { repoDir: r2, remoteDir: rem2 } = createTempEpicRepo({
      workItems: [
        {
          id: "WI-A",
          title: "Schema change",
          target: "schema",
          github_issue: "#41",
          depends_on: [],
          ac_ids: ["AC-001"],
          owned_paths: ["packages/schema/**"],
          verify_command: "echo verify-wia",
        },
        {
          id: "WI-B",
          title: "Engine change",
          target: "harness-runtime",
          github_issue: "#42",
          depends_on: [],
          ac_ids: ["AC-001"],
          owned_paths: ["packages/engine/**"],
          verify_command: "echo verify-wib",
        },
      ],
    });

    initEpic({ root: r2, epic: "004-test-epic" });
    const claimA = claimWorkItem({ root: r2, epic: "004-test-epic", wi: "WI-A" });
    const claimB = claimWorkItem({ root: r2, epic: "004-test-epic", wi: "WI-B" });

    fs.writeFileSync(
      path.join(claimA.worktree, "packages/schema/index.ts"),
      "export const a = 10;\n",
      "utf8",
    );
    git(claimA.worktree, ["add", "packages/schema/index.ts"]);
    git(claimA.worktree, ["commit", "-m", "feat(schema): update a"]);
    transitionWorkItem({
      root: r2,
      epic: "004-test-epic",
      wi: "WI-A",
      status: "in_progress",
      gatePassed: true,
      gateSummary: { passed: true },
    });

    const intA = integrateWorkItem({
      root: r2,
      epic: "004-test-epic",
      wi: "WI-A",
      runVerifyCommand: () => ({ status: 0, stdout: "ok", stderr: "" }),
    });
    expect(intA.status).toBe("built_local");
    expect(intA.push_status).toBe("pushed");
    expect(intA.moved_tip_reverified).toBe(false);

    // Now WI-B integrates after epic/* tip moved -> triggers moved-tip re-verification
    fs.writeFileSync(
      path.join(claimB.worktree, "packages/engine/index.ts"),
      "export const b = 20;\n",
      "utf8",
    );
    git(claimB.worktree, ["add", "packages/engine/index.ts"]);
    git(claimB.worktree, ["commit", "-m", "feat(engine): update b"]);
    transitionWorkItem({
      root: r2,
      epic: "004-test-epic",
      wi: "WI-B",
      status: "in_progress",
      gatePassed: true,
      gateSummary: { passed: true },
    });

    const ranCommands: string[] = [];
    const intB = integrateWorkItem({
      root: r2,
      epic: "004-test-epic",
      wi: "WI-B",
      runVerifyCommand: (cmd: string) => {
        ranCommands.push(cmd);
        return { status: 0, stdout: "ok", stderr: "" };
      },
    });
    expect(intB.status).toBe("built_local");
    expect(intB.moved_tip_reverified).toBe(true);
    expect(ranCommands).toContain("npm run check:tier0");
    expect(ranCommands).toContain("echo verify-wib");
    expect(ranCommands).toContain("echo verify-wia");

    const remoteLog = git(rem2, ["log", "epic/28-test-epic", "--oneline"]);
    expect(remoteLog).toContain("(WI-A, #41)");
    expect(remoteLog).toContain("(WI-B, #42)");
  });

  it("classifies offline push as fail-open push_pending and non-fast-forward as halted diverged", () => {
    const { repoDir } = createTempEpicRepo();
    initEpic({ root: repoDir, epic: "004-test-epic" });

    const claim1 = claimWorkItem({ root: repoDir, epic: "004-test-epic", wi: "WI-1" });
    fs.writeFileSync(
      path.join(claim1.worktree, "packages/schema/index.ts"),
      "export const a = 7;\n",
      "utf8",
    );
    git(claim1.worktree, ["add", "packages/schema/index.ts"]);
    git(claim1.worktree, ["commit", "-m", "feat: offline test"]);
    transitionWorkItem({
      root: repoDir,
      epic: "004-test-epic",
      wi: "WI-1",
      status: "in_progress",
      gatePassed: true,
      gateSummary: { passed: true },
    });

    const offlineRes = integrateWorkItem({
      root: repoDir,
      epic: "004-test-epic",
      wi: "WI-1",
      pushRunner: () => ({
        status: 128,
        stdout: "",
        stderr:
          "fatal: unable to access 'https://github.com/...': Could not resolve host: github.com",
      }),
    });
    expect(offlineRes.status).toBe("built_local");
    expect(offlineRes.push_status).toBe("push_pending");
    expect(readEpicState(repoDir, "004").halted).toBe(false);

    const claim3 = claimWorkItem({ root: repoDir, epic: "004-test-epic", wi: "WI-3" });
    fs.writeFileSync(
      path.join(claim3.worktree, "packages/engine/index.ts"),
      "export const b = 7;\n",
      "utf8",
    );
    git(claim3.worktree, ["add", "packages/engine/index.ts"]);
    git(claim3.worktree, ["commit", "-m", "feat: diverged test"]);
    transitionWorkItem({
      root: repoDir,
      epic: "004-test-epic",
      wi: "WI-3",
      status: "in_progress",
      gatePassed: true,
      gateSummary: { passed: true },
    });

    expect(() =>
      integrateWorkItem({
        root: repoDir,
        epic: "004-test-epic",
        wi: "WI-3",
        runVerifyCommand: () => ({ status: 0, stdout: "ok", stderr: "" }),
        pushRunner: () => ({
          status: 1,
          stdout: "",
          stderr: "! [rejected] epic/28-test-epic -> epic/28-test-epic (non-fast-forward)",
        }),
      }),
    ).toThrow(/diverged/i);

    const state = readEpicState(repoDir, "004");
    expect(state.push_status).toBe("diverged");
    expect(state.halted).toBe(true);
    expect(nextWorkItems({ root: repoDir, epic: "004-test-epic" }).halted).toBe(true);
  });

  it("handles rework superseding (built_local -> in_progress) with transitive reverify_needed and builds receipt", () => {
    const { repoDir } = createTempEpicRepo();
    initEpic({ root: repoDir, epic: "004-test-epic" });

    transitionWorkItem({
      root: repoDir,
      epic: "004-test-epic",
      wi: "WI-1",
      status: "built_local",
      gatePassed: true,
      gateSummary: { passed: true, guard_warnings: ["minor style note"], deferred: ["cleanup"] },
    });
    transitionWorkItem({
      root: repoDir,
      epic: "004-test-epic",
      wi: "WI-3",
      status: "built_local",
      gatePassed: true,
      gateSummary: { passed: true },
    });

    const supersede = transitionWorkItem({
      root: repoDir,
      epic: "004-test-epic",
      wi: "WI-1",
      status: "in_progress",
    });
    expect(supersede.reverify_needed_ids).toEqual(["WI-3"]);
    expect(readEpicState(repoDir, "004").work_items["WI-3"].status).toBe("reverify_needed");

    const receiptJson = buildEpicReceipt({
      root: repoDir,
      epic: "004-test-epic",
      format: "evidence-json",
    });
    expect(receiptJson.reverify_needed).toEqual(["WI-3"]);
    expect(receiptJson.guard_warnings).toContain("WI-1: minor style note");
    expect(receiptJson.deferred).toContain("WI-1: cleanup");

    const receiptMd = buildEpicReceipt({
      root: repoDir,
      epic: "004-test-epic",
      format: "markdown",
    }) as { markdown: string };
    expect(receiptMd.markdown).toContain("## Epic Loop Receipt");
    expect(receiptMd.markdown).toContain("WI-1");
    expect(receiptMd.markdown).toContain("reverify_needed");
  });

  it("rejects PR-less local integration on trunk epics and enforces requires_manual_approval", () => {
    const { repoDir: trunkRepo } = createTempEpicRepo({ branchMode: "trunk" });
    initEpic({ root: trunkRepo, epic: "004-test-epic" });
    const c1 = claimWorkItem({ root: trunkRepo, epic: "004-test-epic", wi: "WI-1" });
    transitionWorkItem({
      root: trunkRepo,
      epic: "004-test-epic",
      wi: "WI-1",
      status: "in_progress",
      gatePassed: true,
    });
    expect(c1.branch).toMatch(/^wi\//);
    expect(() => integrateWorkItem({ root: trunkRepo, epic: "004-test-epic", wi: "WI-1" })).toThrow(
      /trunk/i,
    );

    const { repoDir: epicRepo } = createTempEpicRepo({ branchMode: "epic" });
    initEpic({ root: epicRepo, epic: "004-test-epic" });
    claimWorkItem({
      root: epicRepo,
      epic: "004-test-epic",
      wi: "WI-1",
      manualApproval: true,
    });
    transitionWorkItem({
      root: epicRepo,
      epic: "004-test-epic",
      wi: "WI-1",
      status: "in_progress",
      gatePassed: true,
    });
    expect(() => integrateWorkItem({ root: epicRepo, epic: "004-test-epic", wi: "WI-1" })).toThrow(
      /human approval/i,
    );
  });

  it("shares epic-state under git-common-dir across worktrees", () => {
    const { repoDir } = createTempEpicRepo();
    initEpic({ root: repoDir, epic: "004-test-epic" });
    const claimed = claimWorkItem({ root: repoDir, epic: "004-test-epic", wi: "WI-1" });

    const fromMain = resolveEpicStatePaths(repoDir, "004");
    const fromWt = resolveEpicStatePaths(claimed.worktree, "004");
    expect(fromWt.statePath).toBe(fromMain.statePath);
  });

  it("reconciles landed commits on init and clears diverged halt once remote ancestry matches", () => {
    const { repoDir, remoteDir } = createTempEpicRepo();
    git(repoDir, ["checkout", "-b", "epic/28-test-epic"]);
    fs.writeFileSync(
      path.join(repoDir, "packages/schema/index.ts"),
      "export const a = 5;\n",
      "utf8",
    );
    git(repoDir, ["add", "packages/schema/index.ts"]);
    git(repoDir, ["commit", "-m", "feat(schema): Schema foundation (WI-1, #31)"]);
    git(repoDir, ["push", "-u", "origin", "epic/28-test-epic"]);
    git(repoDir, ["checkout", "main"]);
    expect(remoteDir).toBeTruthy();

    const initRes = initEpic({ root: repoDir, epic: "004-test-epic" });
    expect(initRes.reconciled_from_git).toEqual(["WI-1"]);
    expect(readEpicState(repoDir, "004").work_items["WI-1"].status).toBe("built_local");

    // Simulate diverged state where origin/epic/* is already an ancestor of local epic/*
    const st = readEpicState(repoDir, "004");
    st.push_status = "diverged";
    st.halted = true;
    st.halt_reason = "remote_diverged";
    fs.writeFileSync(
      String(resolveEpicStatePaths(repoDir, "004").statePath),
      JSON.stringify(st, null, 2),
    );

    const cleared = initEpic({ root: repoDir, epic: "004-test-epic" });
    expect(cleared.halted).toBe(false);
    expect(cleared.push_status).toBe("pushed");
  });

  it("halts on merge conflict without advancing epic branch and supports CLI exit codes", () => {
    const { repoDir } = createTempEpicRepo({
      workItems: [
        {
          id: "WI-1",
          title: "First edit",
          target: "schema",
          github_issue: "#31",
          depends_on: [],
          ac_ids: ["AC-001"],
          owned_paths: ["packages/schema/**"],
          verify_command: "echo ok",
        },
        {
          id: "WI-2",
          title: "Conflicting edit",
          target: "schema",
          github_issue: "#32",
          depends_on: [],
          ac_ids: ["AC-001"],
          owned_paths: ["packages/engine/**"],
          verify_command: "echo ok",
        },
      ],
    });
    initEpic({ root: repoDir, epic: "004-test-epic" });
    const c1 = claimWorkItem({ root: repoDir, epic: "004-test-epic", wi: "WI-1" });
    const c2 = claimWorkItem({ root: repoDir, epic: "004-test-epic", wi: "WI-2" });

    fs.writeFileSync(
      path.join(c1.worktree, "packages/schema/index.ts"),
      "export const a = 100;\n",
      "utf8",
    );
    git(c1.worktree, ["add", "packages/schema/index.ts"]);
    git(c1.worktree, ["commit", "-m", "feat: c1"]);
    transitionWorkItem({
      root: repoDir,
      epic: "004-test-epic",
      wi: "WI-1",
      status: "in_progress",
      gatePassed: true,
    });
    integrateWorkItem({ root: repoDir, epic: "004-test-epic", wi: "WI-1", skipPush: true });
    const epicTipBefore = git(repoDir, ["rev-parse", "epic/28-test-epic"]);

    // Force WI-2 to modify packages/schema/index.ts while temporarily owning it in state, to trigger merge conflict
    const st = readEpicState(repoDir, "004");
    st.work_items["WI-2"].owned_paths = ["packages/schema/**"];
    fs.writeFileSync(
      String(resolveEpicStatePaths(repoDir, "004").statePath),
      JSON.stringify(st, null, 2),
    );
    fs.writeFileSync(
      path.join(c2.worktree, "packages/schema/index.ts"),
      "export const a = 200;\n",
      "utf8",
    );
    git(c2.worktree, ["add", "packages/schema/index.ts"]);
    git(c2.worktree, ["commit", "-m", "feat: c2 conflict"]);
    transitionWorkItem({
      root: repoDir,
      epic: "004-test-epic",
      wi: "WI-2",
      status: "in_progress",
      gatePassed: true,
    });

    expect(() =>
      integrateWorkItem({ root: repoDir, epic: "004-test-epic", wi: "WI-2", skipPush: true }),
    ).toThrow(/merge conflict/i);
    expect(git(repoDir, ["rev-parse", "epic/28-test-epic"])).toBe(epicTipBefore);
    expect(readEpicState(repoDir, "004").work_items["WI-2"].halt_reason).toBe("merge_conflict");

    // CLI check
    const cliOut = execFileSync(
      "node",
      [
        path.resolve("harness/scripts/epic-build.mjs"),
        "receipt",
        "--root",
        repoDir,
        "--epic",
        "004-test-epic",
        "--format",
        "markdown",
      ],
      { encoding: "utf8" },
    );
    expect(cliOut).toContain("## Epic Loop Receipt");
  });

  it("persists built_local before pushRunner and reconciles interrupted in_progress WIs on init (F-1)", () => {
    const { repoDir } = createTempEpicRepo();
    initEpic({ root: repoDir, epic: "004-test-epic" });
    const claim1 = claimWorkItem({ root: repoDir, epic: "004-test-epic", wi: "WI-1" });
    fs.writeFileSync(
      path.join(claim1.worktree, "packages/schema/index.ts"),
      "export const a = 11;\n",
      "utf8",
    );
    git(claim1.worktree, ["add", "packages/schema/index.ts"]);
    git(claim1.worktree, ["commit", "-m", "feat: f1"]);
    transitionWorkItem({
      root: repoDir,
      epic: "004-test-epic",
      wi: "WI-1",
      status: "in_progress",
      gatePassed: true,
    });

    let stateDuringPush: ReturnType<typeof readEpicState> | null = null;
    integrateWorkItem({
      root: repoDir,
      epic: "004-test-epic",
      wi: "WI-1",
      pushRunner: () => {
        stateDuringPush = readEpicState(repoDir, "004");
        return { status: 0, stdout: "", stderr: "" };
      },
    });
    expect(stateDuringPush?.work_items["WI-1"].status).toBe("built_local");
    expect(stateDuringPush?.leases["WI-1"]).toBeUndefined();
    expect(stateDuringPush?.push_status).toBe("push_pending");

    // Simulate interrupted in_progress WI whose commit already landed on epic/*
    const st = readEpicState(repoDir, "004");
    st.work_items["WI-1"].status = "in_progress";
    st.leases["WI-1"] = ["packages/schema/**"];
    fs.writeFileSync(
      String(resolveEpicStatePaths(repoDir, "004").statePath),
      JSON.stringify(st, null, 2),
    );

    const rec = initEpic({ root: repoDir, epic: "004-test-epic" });
    expect(rec.reconciled_from_git).toContain("WI-1");
    expect(readEpicState(repoDir, "004").work_items["WI-1"].status).toBe("built_local");
    expect(readEpicState(repoDir, "004").leases["WI-1"]).toBeUndefined();
  });

  it("handles --reset when worktree dir is missing and preserves base_sha on attach (F-2)", () => {
    const { repoDir } = createTempEpicRepo();
    initEpic({ root: repoDir, epic: "004-test-epic" });
    const c1 = claimWorkItem({ root: repoDir, epic: "004-test-epic", wi: "WI-1" });
    const origBase = c1.base_sha;
    fs.writeFileSync(
      path.join(c1.worktree, "packages/schema/index.ts"),
      "export const a = 77;\n",
      "utf8",
    );
    git(c1.worktree, ["add", "packages/schema/index.ts"]);
    git(c1.worktree, ["commit", "-m", "feat: unintegrated"]);

    // Remove worktree directory without deleting branch wi/31-...
    git(repoDir, ["worktree", "remove", "--force", c1.worktree]);

    // --reset without --confirm-reset still blocks due to unintegrated commit on branch
    expect(() =>
      claimWorkItem({ root: repoDir, epic: "004-test-epic", wi: "WI-1", reset: true }),
    ).toThrow(/unintegrated/i);

    // Advance epic/* tip; attaching existing branch without reset preserves base_sha
    const st = readEpicState(repoDir, "004");
    st.work_items["WI-1"].base_sha = null;
    fs.writeFileSync(
      String(resolveEpicStatePaths(repoDir, "004").statePath),
      JSON.stringify(st, null, 2),
    );

    const reattached = claimWorkItem({ root: repoDir, epic: "004-test-epic", wi: "WI-1" });
    expect(reattached.base_sha).toBe(origBase);
  });

  it("enforces human_approved on integrate --interactive-wi and rework/merged rules on claim (F-3, F-4)", () => {
    const { repoDir } = createTempEpicRepo({ planStatus: "draft" });
    fs.writeFileSync(
      path.join(repoDir, "docs/sdlc/004-test-epic/plan.md"),
      '---\nepic_id: "004"\nslug: "test-epic"\nstatus: approved\n---\n',
      "utf8",
    );
    initEpic({ root: repoDir, epic: "004-test-epic" });
    const c1 = claimWorkItem({ root: repoDir, epic: "004-test-epic", wi: "WI-1" });
    fs.writeFileSync(
      path.join(c1.worktree, "packages/schema/index.ts"),
      "export const a = 88;\n",
      "utf8",
    );
    git(c1.worktree, ["add", "packages/schema/index.ts"]);
    git(c1.worktree, ["commit", "-m", "feat: f3"]);
    transitionWorkItem({
      root: repoDir,
      epic: "004-test-epic",
      wi: "WI-1",
      status: "in_progress",
      gatePassed: true,
    });

    // Revert plan to draft and call integrate with interactiveWi=true but human_approved=false -> must fail closed
    fs.writeFileSync(
      path.join(repoDir, "docs/sdlc/004-test-epic/plan.md"),
      '---\nepic_id: "004"\nslug: "test-epic"\nstatus: draft\n---\n',
      "utf8",
    );
    expect(() =>
      integrateWorkItem({ root: repoDir, epic: "004-test-epic", wi: "WI-1", interactiveWi: true }),
    ).toThrowError(PreApprovalError);

    // Restore approved plan, mark WI-1 and WI-3 built_local, then claim WI-1 directly (F-4)
    fs.writeFileSync(
      path.join(repoDir, "docs/sdlc/004-test-epic/plan.md"),
      '---\nepic_id: "004"\nslug: "test-epic"\nstatus: approved\n---\n',
      "utf8",
    );
    transitionWorkItem({
      root: repoDir,
      epic: "004-test-epic",
      wi: "WI-1",
      status: "built_local",
      gatePassed: true,
      humanApproved: true,
    });
    transitionWorkItem({
      root: repoDir,
      epic: "004-test-epic",
      wi: "WI-3",
      status: "built_local",
      gatePassed: true,
    });

    claimWorkItem({ root: repoDir, epic: "004-test-epic", wi: "WI-1" });
    const stAfterClaim = readEpicState(repoDir, "004");
    expect(stAfterClaim.work_items["WI-1"].rework_count).toBe(1);
    expect(stAfterClaim.work_items["WI-1"].gate_passed).toBe(false);
    expect(stAfterClaim.work_items["WI-1"].human_approved).toBe(false);
    expect(stAfterClaim.work_items["WI-3"].status).toBe("reverify_needed");

    // Reject claiming merged WI
    transitionWorkItem({ root: repoDir, epic: "004-test-epic", wi: "WI-1", status: "merged" });
    expect(() => claimWorkItem({ root: repoDir, epic: "004-test-epic", wi: "WI-1" })).toThrow(
      /merged/i,
    );
  });
});
