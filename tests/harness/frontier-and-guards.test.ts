import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { runHookAdapter } from "../../harness/guards/hook-adapter.mjs";
import { checkFileAccess, checkShellCommand } from "../../harness/guards/policy.mjs";
import { isSafeLoopCommand } from "../../harness/guards/safe-commands.mjs";
import {
  addChildNode,
  checkFrontier,
  decomposeNode,
  getActiveFrontier,
  getFrontierPhaseMode,
  ingestGateFindings,
  initFrontier,
  loadFrontier,
  logNodeResult,
  renderFrontierMarkdown,
  settleNode,
} from "../../harness/scripts/frontier.mjs";
import {
  computeNormalizedArtifactHash,
  verifyGateReceipt,
  writeGateReceipt,
} from "../../harness/scripts/gate-receipt.mjs";
import {
  judgeFrontierNode,
  placeFrontierItem,
  routeFrontierNode,
} from "../../harness/scripts/jev-frontier.mjs";

const tempDirs: string[] = [];

function makeTempRepo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "loop-frontier-test-"));
  tempDirs.push(dir);
  // Copy minimal loop.yaml + lenses/ needed for frontier tests
  fs.copyFileSync("loop.yaml", path.join(dir, "loop.yaml"));
  fs.cpSync("lenses", path.join(dir, "lenses"), { recursive: true });
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir && fs.existsSync(dir)) fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("Exploration Tree (frontier.mjs), Jev frontier routers, freshness receipts, and G0-G4 guards", () => {
  it("supports generic frontier_exploration: disabled for build (pre-settled immediately)", () => {
    const repo = makeTempRepo();
    expect(getFrontierPhaseMode("build", repo)).toBe("disabled");
    expect(getFrontierPhaseMode("design", repo)).toBe("required");
    expect(getFrontierPhaseMode("plan", repo)).toBe("optional");

    const { filePath, tree } = initFrontier({
      epic: "005-test",
      phase: "build",
      question: "Build WI-1",
      seedResult: "Approved plan.md WI-1",
      seedActor: "upstream",
      root: repo,
    });
    expect(tree.nodes["FR-1"].status).toBe("settled");
    expect(getActiveFrontier(tree)).toHaveLength(0);
    expect(checkFrontier(filePath, { phase: "build", root: repo }).ok).toBe(true);
  });

  it("enforces Exploration Tree lifecycle, G0 invariants, decomposition, after[] ordering, and gate re-entry", () => {
    const repo = makeTempRepo();
    fs.mkdirSync(path.join(repo, "research"), { recursive: true });
    fs.writeFileSync(path.join(repo, "research", "schema.md"), "# Research\n", "utf8");

    const { filePath } = initFrontier({
      epic: "005-test",
      phase: "design",
      target: "schema",
      question: "Design schema contract",
      seedResult: "Intent AC-001..AC-002",
      seedActor: "upstream",
      root: repo,
    });

    // Cannot settle without evidence or human confirmation
    expect(() =>
      settleNode(filePath, {
        nodeId: "FR-1",
        summary: "Guessed",
        confirmedBy: "agent",
        root: repo,
      }),
    ).toThrow(/G0 violation/);

    // Non-build prototype outside .loop-studio/scratch/ is rejected
    expect(() =>
      logNodeResult(filePath, {
        nodeId: "FR-1",
        step: "prototype",
        result: "Built demo",
        evidence: ["docs/prototype.html"],
        root: repo,
      }),
    ).toThrow(/\.loop-studio\/scratch\//);

    // Log research + decompose into 2 children where FR-1.2 waits on FR-1.1
    logNodeResult(filePath, {
      nodeId: "FR-1",
      step: "research",
      result: "Compiled schema research",
      evidence: ["research/schema.md"],
      root: repo,
    });
    const { children } = decomposeNode(filePath, {
      nodeId: "FR-1",
      children: [
        { question: "Zod v4 vs Ajv2020?" },
        { question: "Custom kind syntax?", after: ["FR-1.1"] },
      ],
    });
    expect(children.map((c) => c.id)).toEqual(["FR-1.1", "FR-1.2"]);

    // Only FR-1.1 is active while FR-1.2 waits in after[]
    expect(getActiveFrontier(loadFrontier(filePath)).map((n) => n.id)).toEqual(["FR-1.1"]);

    // Settle FR-1.1 with human grill answer -> unlocks FR-1.2
    logNodeResult(filePath, {
      nodeId: "FR-1.1",
      step: "grill",
      actor: "human",
      result: "Use Zod v4",
      root: repo,
    });
    settleNode(filePath, {
      nodeId: "FR-1.1",
      summary: "Zod v4",
      confirmedBy: "human",
      requiresHuman: true,
      root: repo,
    });
    expect(getActiveFrontier(loadFrontier(filePath)).map((n) => n.id)).toEqual(["FR-1.2"]);

    // Settle FR-1.2 -> tree complete -> render markdown table
    logNodeResult(filePath, {
      nodeId: "FR-1.2",
      step: "grill",
      actor: "human",
      result: "Use kind: custom",
      root: repo,
    });
    settleNode(filePath, {
      nodeId: "FR-1.2",
      summary: "kind: custom",
      confirmedBy: "human",
      requiresHuman: true,
      root: repo,
    });
    expect(checkFrontier(filePath, { phase: "design", root: repo }).ok).toBe(true);
    const rendered = renderFrontierMarkdown(filePath);
    expect(rendered).toContain("## Settled Decisions (Exploration Tree Log)");
    expect(rendered).toContain("FR-1.1");
    expect(rendered).toContain("FR-1.2");

    // Gate re-entry attaches FR-1.G1 and re-opens the tree
    const added = ingestGateFindings(filePath, {
      epic: "005-test",
      phase: "design",
      target: "schema",
      origin: "local_gate",
      findings: [{ id: "F-2", disposition: "escalate", issue: "Move bridge schemas to server?" }],
      root: repo,
    });
    expect(added[0]?.id).toBe("FR-1.G1");
    expect(checkFrontier(filePath, { phase: "design", root: repo }).ok).toBe(false);
  });

  it("enforces Jev #1 fail-closed evidence_grounded (<0.70), Jev #2 ungrounded grill redirect, and Jev #3 dive threshold", async () => {
    const repo = makeTempRepo();
    const { filePath } = initFrontier({
      epic: "005-test",
      phase: "design",
      target: "schema",
      question: "Design schema",
      seedResult: "Intent ACs",
      seedActor: "upstream",
      root: repo,
    });
    logNodeResult(filePath, {
      nodeId: "FR-1",
      step: "assess",
      result: "Compared Zod vs Ajv",
      root: repo,
    });

    // Mock Jev #1 returning settledChoice=settled but weak evidence_grounded=0.55 -> fail-closed unsettled
    const mockJudgeClient = {
      async systemOne() {
        return {
          settled_choice: {
            probabilities: {
              settled: 0.85,
              unsettled: 0.1,
              defer_downstream: 0.03,
              out_of_scope: 0.02,
            },
          },
          evidence_grounded: { probability: 0.55 },
          requires_human_decision: { probability: 0.2 },
          needs_decomposition: { probability: 0.1 },
        };
      },
    };
    const judged = await judgeFrontierNode(loadFrontier(filePath), "FR-1", {
      root: repo,
      client: mockJudgeClient,
    });
    expect(judged.verdict).toBe("unsettled");
    expect((judged.overrides || []).join(" ")).toContain("fail-closed");

    // Mock Jev #2 returning grill but grounded_for_grill=0.45 -> diverted to scout
    const mockRouteClient = {
      async systemOne() {
        return {
          grapes_choice: {
            probabilities: {
              grill: 0.8,
              assess: 0.1,
              scout: 0.05,
              explore: 0.03,
              research: 0.01,
              prototype: 0.01,
            },
          },
          grounded_for_grill: { probability: 0.45 },
        };
      },
    };
    const routed = await routeFrontierNode(loadFrontier(filePath), "FR-1", {
      root: repo,
      client: mockRouteClient,
    });
    expect(routed.diverted).toBe(true);
    expect(routed.route).toBe("scout");

    // Mock Jev #3 place: only dives when belongs>=0.70 AND child>=0.65 AND margin>=0.20
    decomposeNode(filePath, {
      nodeId: "FR-1",
      children: [{ question: "Schema stack" }, { question: "Waiver policy" }],
    });
    const weakMarginClient = {
      async systemOne() {
        return {
          belongs_under_child: { probability: 0.8 },
          target_child: { probabilities: { "FR-1.1": 0.55, "FR-1.2": 0.45 } },
        };
      },
    };
    const stayAtRoot = await placeFrontierItem(loadFrontier(filePath), "Cross-cutting concern", {
      root: repo,
      client: weakMarginClient,
    });
    expect(stayAtRoot.parentId).toBe("FR-1");

    const strongDiveClient = {
      async systemOne() {
        return {
          belongs_under_child: { probability: 0.9 },
          target_child: { probabilities: { "FR-1.1": 0.1, "FR-1.2": 0.9 } },
        };
      },
    };
    const dived = await placeFrontierItem(loadFrontier(filePath), "HumanWaiver expires_at format", {
      root: repo,
      client: strongDiveClient,
    });
    expect(dived.parentId).toBe("FR-1.2");
  });

  it("tracks normalized SHA-256 freshness receipts (ignoring status/github_epic flip, catching substantive edits)", () => {
    const repo = makeTempRepo();
    const intentFile = path.join(repo, "docs", "sdlc", "005-test", "intent.md");
    fs.mkdirSync(path.dirname(intentFile), { recursive: true });
    fs.writeFileSync(
      intentFile,
      "---\nepic_id: '005'\nstatus: draft\ngithub_epic: '#TBD'\n---\n# Intent\n- **AC-001:** Original.\n",
      "utf8",
    );

    writeGateReceipt({ phase: "intent", artifactPath: intentFile, round: 1, root: repo });
    expect(verifyGateReceipt({ phase: "intent", artifactPath: intentFile, root: repo }).ok).toBe(
      true,
    );

    // Flipping status: approved & github_epic: '#39' keeps receipt FRESH
    fs.writeFileSync(
      intentFile,
      "---\nepic_id: '005'\nstatus: approved\ngithub_epic: '#39'\n---\n# Intent\n- **AC-001:** Original.\n",
      "utf8",
    );
    expect(verifyGateReceipt({ phase: "intent", artifactPath: intentFile, root: repo }).ok).toBe(
      true,
    );

    // Substantive body edit makes receipt STALE
    fs.writeFileSync(
      intentFile,
      "---\nepic_id: '005'\nstatus: approved\ngithub_epic: '#39'\n---\n# Intent\n- **AC-001:** Original.\n- **AC-002:** Unreviewed addition.\n",
      "utf8",
    );
    const stale = verifyGateReceipt({ phase: "intent", artifactPath: intentFile, root: repo });
    expect(stale.ok).toBe(false);
    expect(stale.stale).toBe(true);
    expect(computeNormalizedArtifactHash("a")).not.toBe(computeNormalizedArtifactHash("b"));
  });

  it("enforces G1 (upstream approved & open frontier), G2 (Round 1 lens review ask), and G4 (draft/stale publish deny) in policy.mjs", () => {
    const repo = makeTempRepo();
    const epicDir = path.join(repo, "docs", "sdlc", "005-test");
    fs.mkdirSync(path.join(epicDir, "design"), { recursive: true });
    const intentFile = path.join(epicDir, "intent.md");
    fs.writeFileSync(
      intentFile,
      "---\nepic_id: '005'\ntargets: ['schema']\nstatus: draft\n---\n# Intent\n",
      "utf8",
    );

    // G1: creating design/schema.md while intent.md is draft -> DENY
    const denyDesign = checkFileAccess("write", "docs/sdlc/005-test/design/schema.md", {
      repoRoot: repo,
      env: {},
    });
    expect(denyDesign.decision).toBe("deny");

    // Approve intent.md -> creating design/schema.md with open frontier -> DENY
    fs.writeFileSync(
      intentFile,
      "---\nepic_id: '005'\ntargets: ['schema']\nstatus: approved\n---\n# Intent\n",
      "utf8",
    );
    const { filePath } = initFrontier({
      epic: "005-test",
      phase: "design",
      target: "schema",
      question: "Schema",
      seedResult: "Seed",
      root: repo,
    });
    const denyOpen = checkFileAccess("write", "docs/sdlc/005-test/design/schema.md", {
      repoRoot: repo,
      env: {},
    });
    expect(denyOpen.decision).toBe("deny");

    // Settle frontier -> creating design/schema.md -> ALLOW (no redundant ask once settled)
    logNodeResult(filePath, {
      nodeId: "FR-1",
      step: "grill",
      actor: "human",
      result: "Done",
      root: repo,
    });
    settleNode(filePath, { nodeId: "FR-1", summary: "Done", confirmedBy: "human", root: repo });
    const allowDesign = checkFileAccess("write", "docs/sdlc/005-test/design/schema.md", {
      repoRoot: repo,
      env: {},
    });
    expect(allowDesign.decision).toBe("allow");

    // G1 without any frontier ledger for a different target -> ASK
    const askNoLedger = checkFileAccess("write", "docs/sdlc/005-test/design/kb.md", {
      repoRoot: repo,
      env: {},
    });
    expect(askNoLedger.decision).toBe("ask");

    // G1: creating plan.md before design/schema.md exists -> DENY
    const denyPlan = checkFileAccess("write", "docs/sdlc/005-test/plan.md", {
      repoRoot: repo,
      env: {},
    });
    expect(denyPlan.decision).toBe("deny");

    // G2: Round 1 lens-assemble review -> ASK
    const askGate = checkShellCommand(
      "node harness/scripts/lens-assemble.mjs review --phase design --target schema --artifact docs/sdlc/005-test/design/schema.md --round 1",
      {},
      { repoRoot: repo },
    );
    expect(askGate.decision).toBe("ask");

    // G4: telemetry:publish on stale receipt -> DENY (both node and npm run forms)
    writeGateReceipt({ phase: "intent", artifactPath: intentFile, round: 1, root: repo });
    fs.appendFileSync(intentFile, "\n- **AC-099:** Sneaky post-gate edit.\n", "utf8");
    const denyStalePublish = checkShellCommand(
      "node harness/scripts/ticket-telemetry.mjs publish --phase intent --artifact docs/sdlc/005-test/intent.md",
      {},
      { repoRoot: repo },
    );
    expect(denyStalePublish.decision).toBe("deny");

    const denyNpmPublish = checkShellCommand(
      'npm run telemetry:publish -- --phase "intent" --artifact "docs/sdlc/005-test/intent.md"',
      {},
      { repoRoot: repo },
    );
    expect(denyNpmPublish.decision).toBe("deny");

    // G2 via npm run lens:assemble -- review -> ASK
    const askNpmReview = checkShellCommand(
      "npm run lens:assemble -- review --phase design --target schema --artifact docs/sdlc/005-test/design/schema.md --round 1",
      {},
      { repoRoot: repo },
    );
    expect(askNpmReview.decision).toBe("ask");

    // G4 via npm run telemetry:publish on fresh approved artifact -> ASK (unless plan_authorized)
    writeGateReceipt({ phase: "intent", artifactPath: intentFile, round: 2, root: repo });
    const askNpmPublish = checkShellCommand(
      "npm run telemetry:publish -- --phase intent --artifact docs/sdlc/005-test/intent.md",
      {},
      { repoRoot: repo },
    );
    expect(askNpmPublish.decision).toBe("ask");

    const allowPlanAuthorized = checkShellCommand(
      "npm run telemetry:publish -- --phase build --target schema --gate local --tier standard --issue 41 --approval-status plan_authorized",
      {},
      { repoRoot: repo },
    );
    expect(allowPlanAuthorized.decision).toBe("allow");

    // Verify synced four-tool permission files cover safe loop allowlists & human-authority denies
    const claudeSettings = JSON.parse(fs.readFileSync(".claude/settings.json", "utf8"));
    expect(claudeSettings.permissions.allow).toContain("Bash(npm run check:*)");
    expect(claudeSettings.permissions.deny).toContain("Bash(gh pr merge*)");
    const codexRules = fs.readFileSync(".codex/rules/default.rules", "utf8");
    expect(codexRules).toContain('pattern = ["gh", "pr", "merge"]');
    expect(codexRules).toContain('pattern = ["npm", "run", "check:tier0"]');
    const cursorCli = JSON.parse(fs.readFileSync(".cursor/cli.json", "utf8"));
    expect(cursorCli.permissions.allow).toContain("Shell(npm run check:*)");
    expect(cursorCli.permissions.allow).toContain(
      "Shell(node harness/scripts/lens-assemble.mjs judge*)",
    );
    expect(cursorCli.permissions.deny).toContain("Shell(gh pr merge*)");
    const cursorPerms = JSON.parse(fs.readFileSync(".cursor/permissions.json", "utf8"));
    expect(cursorPerms.terminalAllowlist).toContain("npm run check:");
    expect(cursorPerms.terminalAllowlist).toContain("node harness/scripts/lens-assemble.mjs judge");
  });

  it("emits agy permissionOverrides for unchained safe loop commands only and asks on main commits/pushes during intent/design/plan", () => {
    expect(isSafeLoopCommand("node harness/scripts/lens-assemble.mjs judge --phase design")).toBe(
      true,
    );
    expect(isSafeLoopCommand("npm run lint:artifacts && rm -rf /")).toBe(false);
    expect(isSafeLoopCommand("node harness/scripts/lens-assemble.mjs review --phase design")).toBe(
      false,
    );

    const safeAgy = runHookAdapter("agy", {
      hookEventName: "PreToolUse",
      toolCall: {
        name: "run_command",
        args: { CommandLine: "node harness/scripts/lens-assemble.mjs judge --phase design" },
      },
    });
    expect(JSON.parse(safeAgy.stdout)).toEqual({
      decision: "allow",
      permissionOverrides: ["command(node harness/scripts/lens-assemble.mjs judge --phase design)"],
    });

    const chainedAgy = runHookAdapter("agy", {
      hookEventName: "PreToolUse",
      toolCall: {
        name: "run_command",
        args: { CommandLine: "npm run lint:artifacts && git status" },
      },
    });
    expect(JSON.parse(chainedAgy.stdout)).toEqual({ decision: "allow" });

    // Initialize a temp git repo on main to verify intent/design/plan ASK vs build DENY
    const gitRepo = makeTempRepo();
    execFileSync("git", ["init", "-b", "main"], { cwd: gitRepo });
    execFileSync("git", ["config", "user.email", "test@example.com"], { cwd: gitRepo });
    execFileSync("git", ["config", "user.name", "Test"], { cwd: gitRepo });
    fs.writeFileSync(path.join(gitRepo, "README.md"), "# test\n", "utf8");
    execFileSync("git", ["add", "README.md"], { cwd: gitRepo });
    execFileSync("git", ["commit", "-m", "init"], { cwd: gitRepo });

    for (const p of ["intent", "design", "plan"]) {
      const commitAsk = checkShellCommand(
        `LOOP_PHASE=${p} git commit -m "test"`,
        {},
        { repoRoot: gitRepo, cwd: gitRepo },
      );
      expect(commitAsk.decision).toBe("ask");

      const pushAsk = checkShellCommand(
        `LOOP_PHASE=${p} git push origin main`,
        {},
        { repoRoot: gitRepo, cwd: gitRepo },
      );
      expect(pushAsk.decision).toBe("ask");
    }

    const buildDeny = checkShellCommand(
      'LOOP_PHASE=build git commit -m "test"',
      {},
      { repoRoot: gitRepo, cwd: gitRepo },
    );
    expect(buildDeny.decision).toBe("deny");

    // Inline LOOP_PHASE=improve cannot downgrade an active env LOOP_PHASE=build context (LSI-1)
    const buildNoDowngrade = checkShellCommand(
      'LOOP_PHASE=improve git commit -m "sneaky"',
      { LOOP_PHASE: "build" },
      { repoRoot: gitRepo, cwd: gitRepo },
    );
    expect(buildNoDowngrade.decision).toBe("deny");

    // Unset LOOP_PHASE on main still returns ASK, and '+' force-push refspec returns DENY (LSI-1/LSI-2)
    const unsetPhaseMainAsk = checkShellCommand(
      'git commit -m "unset phase"',
      {},
      { repoRoot: gitRepo, cwd: gitRepo },
    );
    expect(unsetPhaseMainAsk.decision).toBe("ask");

    const plusForcePushDeny = checkShellCommand(
      "git push origin +main",
      {},
      { repoRoot: gitRepo, cwd: gitRepo },
    );
    expect(plusForcePushDeny.decision).toBe("deny");

    // Committing on epic/005-demo during intent is allowed
    execFileSync("git", ["checkout", "-b", "epic/005-demo"], { cwd: gitRepo });
    const epicAllow = checkShellCommand(
      'LOOP_PHASE=intent git commit -m "intent"',
      {},
      { repoRoot: gitRepo, cwd: gitRepo },
    );
    expect(epicAllow.decision).toBe("allow");
  });
});
