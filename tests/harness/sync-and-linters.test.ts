import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { buildContextPack } from "../../harness/scripts/context-pack.mjs";
import { readYaml } from "../../harness/scripts/lib.mjs";
import { lintArtifacts } from "../../harness/scripts/lint-artifacts.mjs";
import { lintDocsTruth } from "../../harness/scripts/lint-docs-truth.mjs";
import { lintSecrets } from "../../harness/scripts/lint-secrets.mjs";
import { lintSkills } from "../../harness/scripts/lint-skills.mjs";
import { buildDesiredOutputs, syncHarness } from "../../harness/sync/sync.mjs";

describe("four-tool sync, linters, context-pack, and repo-infra", () => {
  it("compiles native adapters for agy (swarm), claude, cursor, and codex with 7-tier model routing and turn caps", () => {
    const outputs = buildDesiredOutputs();
    expect(outputs.has(".agents/hooks.json")).toBe(true);
    expect(outputs.has("harness/generated/agy-swarm.json")).toBe(true);
    expect(outputs.has("harness/generated/agy-subagents.json")).toBe(false);
    expect(outputs.has(".claude/settings.json")).toBe(true);
    expect(outputs.has(".claude/agents/lens-reviewer.md")).toBe(true);
    expect(outputs.has(".cursor/hooks.json")).toBe(true);
    expect(outputs.has(".cursor/agents/lens-reviewer.md")).toBe(true);
    expect(outputs.has(".codex/hooks.json")).toBe(true);
    expect(outputs.has(".codex/config.toml")).toBe(true);
    expect(outputs.has(".codex/rules/default.rules")).toBe(true);
    expect(outputs.has(".codex/agents/lens-reviewer.toml")).toBe(true);

    const claudeReviewer = outputs.get(".claude/agents/lens-reviewer.md") || "";
    expect(claudeReviewer).toContain("model: sonnet");
    expect(claudeReviewer).toContain("effort: medium");
    expect(claudeReviewer).toContain("maxTurns: 8");
    expect(claudeReviewer).toContain("tools: Read, Grep, Glob");

    const claudeJudge = outputs.get(".claude/agents/triage-judge.md") || "";
    expect(claudeJudge).toContain("model: sonnet");
    expect(claudeJudge).toContain("effort: high");
    expect(claudeJudge).toContain("maxTurns: 6");

    const claudeResearcher = outputs.get(".claude/agents/researcher.md") || "";
    expect(claudeResearcher).toContain("model: opus");
    expect(claudeResearcher).toContain("effort: medium");

    const claudeExplorer = outputs.get(".claude/agents/explorer.md") || "";
    expect(claudeExplorer).toContain("model: sonnet");
    expect(claudeExplorer).toContain("effort: low");

    const agyManifest = JSON.parse(outputs.get("harness/generated/agy-swarm.json") || "{}");
    expect(agyManifest.mode).toBe("swarm");
    expect(agyManifest.subagent_max_depth).toBe(1);
    expect(agyManifest.parallel_worktrees_max).toBe(7);
    expect(agyManifest.parallel_readonly_agents_max).toBe(7);
    expect(agyManifest.orchestrator.model).toBe("gemini-pro-orchestrator-neon");
    expect(agyManifest.agents["lens-reviewer"].model).toBe("gemini-4-hydrogen-medium");
    expect(agyManifest.agents["lens-reviewer"].maxTurns).toBe(8);
    expect(agyManifest.agents["lens-reviewer"].maxExplorationTurns).toBe(3);
    expect(agyManifest.agents["lens-reviewer"].readOnly).toBe(true);
    expect(agyManifest.agents["lens-reviewer"].killAfterRound).toBe(true);
    expect(agyManifest.agents["triage-judge"].model).toBe("gemini-4-hydrogen-high");
    expect(agyManifest.agents["triage-judge"].maxTurns).toBe(6);
    expect(agyManifest.agents["triage-judge"].maxExplorationTurns).toBe(2);
    expect(agyManifest.agents["triage-judge"].killAfterRound).toBe(true);
    expect(agyManifest.agents.researcher.model).toBe("gemini-4-neon-medium");
    expect(agyManifest.agents.explorer.model).toBe("gemini-4-hydrogen-low");
    expect(agyManifest.agents.builder.model).toBe("gemini-4-hydrogen-medium");
    expect(agyManifest.agents.builder.readOnly).toBe(false);
    expect(agyManifest.agents.builder.workspace).toBe("inherit");

    const claudeBuilder = outputs.get(".claude/agents/builder.md") || "";
    expect(claudeBuilder).not.toContain("isolation: worktree");

    const codexConfig = outputs.get(".codex/config.toml") || "";
    expect(codexConfig).toContain("max_threads = 7");
    expect(codexConfig).toContain("max_depth = 1");

    const codexReviewer = outputs.get(".codex/agents/lens-reviewer.toml") || "";
    expect(codexReviewer).toContain('model = "gpt-5.3-codex"');
    expect(codexReviewer).toContain('model_reasoning_effort = "medium"');
    expect(codexReviewer).toContain("at most 3 exploration turns");

    const codexJudge = outputs.get(".codex/agents/triage-judge.toml") || "";
    expect(codexJudge).toContain('model = "gpt-5.3-codex"');
    expect(codexJudge).toContain('model_reasoning_effort = "high"');
    expect(codexJudge).toContain("at most 2 exploration turns");

    const cursorReviewer = outputs.get(".cursor/agents/lens-reviewer.md") || "";
    expect(cursorReviewer).toContain("model: fast");
    expect(cursorReviewer).toContain(
      "Stay within 8 total turns (at most 3 exploration turns outside supplied artifacts and anchors) and nesting depth <= 1",
    );
  });

  it("verifies zero sync drift and passes skill, docs-truth, and secret linters", () => {
    const syncRes = syncHarness({ check: true });
    expect(syncRes.errors).toEqual([]);
    expect(syncRes.drift).toEqual([]);

    expect(lintSkills().errors).toEqual([]);
    expect(lintDocsTruth().errors).toEqual([]);
    expect(lintSecrets().errors).toEqual([]);
  });

  it("validates dynamic DAGs, epic_branch format, non-empty owned_paths[], AC coverage, and retires mandatory wave barriers", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "loop-artifacts-"));
    try {
      fs.writeFileSync(
        path.join(tmp, "loop.yaml"),
        "caps:\n  parallel_worktrees_max: 2\ntargets:\n  - id: schema\n  - id: server\n",
      );
      const epicDir = path.join(tmp, "docs", "sdlc", "001-test");
      fs.mkdirSync(epicDir, { recursive: true });
      fs.writeFileSync(
        path.join(epicDir, "intent.md"),
        "---\ntargets: [schema]\n---\n- **AC-001:** Must validate.\n- **AC-002:** Must serve.\n",
      );
      fs.writeFileSync(
        path.join(epicDir, "work-items.json"),
        JSON.stringify({
          branch_mode: "epic",
          epic_branch: "invalid-branch-name",
          work_items: [
            {
              id: "WI-1",
              target: "schema",
              wave: 1,
              depends_on: ["WI-2"],
              owned_paths: ["packages/schema/**"],
              ac_ids: ["AC-001"],
            },
            {
              id: "WI-2",
              target: "server",
              wave: 1,
              depends_on: ["WI-1"],
              owned_paths: ["packages/schema/src/**"],
              ac_ids: [],
            },
            {
              id: "WI-3",
              target: "server",
              wave: 1,
              depends_on: [],
              owned_paths: [],
              ac_ids: [],
            },
          ],
        }),
      );

      const res = lintArtifacts(tmp);
      expect(res.errors.some((e) => e.includes("cycle"))).toBe(true);
      expect(res.errors.some((e) => e.includes("epic_branch"))).toBe(true);
      expect(res.errors.some((e) => e.includes("owned_paths"))).toBe(true);
      expect(res.errors.some((e) => e.includes("AC-002"))).toBe(true);
      // Mandatory wave barriers retired: no wave collision or wave worktree cap errors
      expect(res.errors.some((e) => e.includes("wave 1 collision"))).toBe(false);
      expect(res.errors.some((e) => e.includes("parallel_worktrees_max"))).toBe(false);

      // Valid dynamic DAG with omitted wave on WI-1 and optional legacy numeric wave on WI-2/WI-3
      fs.writeFileSync(
        path.join(epicDir, "work-items.json"),
        JSON.stringify({
          branch_mode: "epic",
          epic_branch: "epic/42-dynamic-dag",
          work_items: [
            {
              id: "WI-1",
              target: "schema",
              depends_on: [],
              owned_paths: ["packages/schema/**"],
              ac_ids: ["AC-001"],
            },
            {
              id: "WI-2",
              target: "server",
              wave: 1,
              depends_on: ["WI-1"],
              owned_paths: ["packages/schema/src/**"],
              ac_ids: ["AC-002"],
            },
            {
              id: "WI-3",
              target: "server",
              wave: 1,
              depends_on: [],
              owned_paths: ["packages/server/other.ts"],
              ac_ids: [],
            },
          ],
        }),
      );
      expect(lintArtifacts(tmp).errors).toEqual([]);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("builds minimal context pack with token budget estimate", () => {
    const pack = buildContextPack({ phase: "design", target: "server" });
    expect(pack.recommendedSessionTier).toBe("reasoning");
    expect(pack.files.map((f) => f.path)).toContain("AGENTS.md");
    expect(pack.files.map((f) => f.path)).toContain("lenses/target-server.yaml");
    expect(pack.approxTokens).toBeGreaterThan(0);
  });

  it("validates GitHub CI workflow and issue templates parse cleanly", () => {
    const ci = readYaml(".github/workflows/ci.yml");
    expect(ci.jobs.tier0).toBeDefined();
    expect(ci.jobs.tier1).toBeDefined();

    const loop = readYaml("loop.yaml");
    const loopTargetIds = loop.targets.map((t: { id: string }) => t.id);
    const epic = readYaml(".github/ISSUE_TEMPLATE/epic.yml");
    expect(epic.name).toBe("Epic");
    expect(epic.description).toContain("post-intent");
    const wi = readYaml(".github/ISSUE_TEMPLATE/work-item.yml");
    expect(wi.description).toContain("post-plan");
    const targetField = wi.body.find((b: { id: string }) => b.id === "target");
    expect(targetField.attributes.options).toEqual(loopTargetIds);

    const pkg = JSON.parse(fs.readFileSync("package.json", "utf8"));
    for (const script of [
      "telemetry:file-issue",
      "telemetry:publish",
      "telemetry:evidence",
      "telemetry:flush",
    ]) {
      expect(pkg.scripts[script]).toContain("harness/scripts/ticket-telemetry.mjs");
    }
    const biome = JSON.parse(fs.readFileSync("biome.json", "utf8"));
    expect(biome.files.ignore).toContain(".loop-studio");
    expect(fs.readFileSync(".gitignore", "utf8")).toContain(".loop-studio/");

    // loop.yaml telemetry block and canonical skill post-approval/telemetry contract (WI-4)
    expect(loop.telemetry).toMatchObject({
      schema_version: "1.0",
      canonical_precedence: "issue_first",
      queue_dir: ".loop-studio/publish-queue",
      pending_prs_dir: ".loop-studio/pending-prs",
      max_telemetry_comment_bytes: 16384,
      max_evidence_comment_bytes: 24576,
    });
    expect(loop.telemetry.ticket_filing_policy).toEqual({
      epic_after_intent_approval: true,
      work_items_after_plan_approval: true,
    });
    expect(fs.readFileSync(".agents/skills/loop-intent/SKILL.md", "utf8")).toContain(
      "telemetry:file-issue",
    );
    expect(fs.readFileSync(".agents/skills/loop-plan/SKILL.md", "utf8")).toContain(
      "telemetry:file-issue",
    );
    for (const skill of ["loop-intent", "loop-design", "loop-plan", "loop-build", "loop-improve"]) {
      const content = fs.readFileSync(`.agents/skills/${skill}/SKILL.md`, "utf8");
      expect(content).toContain("telemetry:publish");
      expect(content).toContain("telemetry:evidence");
      expect(content).toContain("telemetry:flush");
      expect(content).toContain("pr-listen.mjs");
      expect(content).toContain("## 1. Frontier Exploration");
      expect(content).toContain("## 2. Authoring");
    }
    const loopSkill = fs.readFileSync(".agents/skills/loop/SKILL.md", "utf8");
    expect(loopSkill).toContain(".loop-studio/pr-listener/");
    expect(loopSkill).toContain(".loop-studio/epic-state/");

    const loopPlanSkill = fs.readFileSync(".agents/skills/loop-plan/SKILL.md", "utf8");
    expect(loopPlanSkill).toContain("branch_mode: epic");
    expect(loopPlanSkill).toContain("depends_on");

    const loopBuildSkill = fs.readFileSync(".agents/skills/loop-build/SKILL.md", "utf8");
    expect(loopBuildSkill).toContain("epic-build.mjs");
    expect(loopBuildSkill).toContain("telemetry:status");
    expect(loopBuildSkill).toContain("--approve-per-wi");
    expect(loopBuildSkill).toContain("--pr-per-wi");
    expect(loopBuildSkill).toContain("--auto-open-epic-pr");
    expect(loopBuildSkill).toContain("LOOP_PHASE=build");

    expect(loop.planning.branching).toMatchObject({
      default_mode: "epic",
      opt_in_trunk_branch: true,
    });
    expect(loop.planning.build_gating).toMatchObject({
      epic_auto_local_gate: true,
      work_item_manual_gate: true,
      consolidated_epic_pr_pause: true,
      incremental_epic_push: true,
      overrides: {
        approve_per_wi: "--approve-per-wi",
        pr_per_wi: "--pr-per-wi",
        auto_open_epic_pr: "--auto-open-epic-pr",
      },
    });
    expect(loop.telemetry.epic_state_dir).toBe(".loop-studio/epic-state");
    expect(loop.telemetry.status_labels).toEqual({
      in_progress: "status:in-progress",
      awaiting_epic_pr: "status:awaiting-epic-pr",
    });
    expect(loop.triage_cascade.concurrency).toBe(4);
    expect(loop.system1_guards.test_guard.concurrency).toBe(4);

    // loop.yaml canonical frontier_exploration spine, GRAPES catalog, and gates.distributed caps (Epic 003 WI-6)
    expect(loop.frontier_exploration?.mnemonic).toBe("GRAPES");
    expect(Object.keys(loop.frontier_exploration?.activities || {}).sort()).toEqual([
      "assess",
      "explore",
      "grill",
      "prototype",
      "research",
      "scout",
    ]);
    expect(loop.frontier_exploration?.activities?.prototype?.ephemeral_in_non_build).toBe(true);
    for (const phaseName of ["intent", "design", "plan", "build", "improve"]) {
      const stepKeys = Object.keys(loop.phases[phaseName].steps);
      expect(stepKeys).toEqual([
        "frontier_exploration",
        "authoring",
        "local_gate",
        "distributed_gate",
      ]);
    }
    for (const fastTier of ["routine", "expedited", "emergency"]) {
      expect(loop.change_tiers[fastTier].frontier_exploration_override).toBe("optional");
      expect(loop.change_tiers[fastTier].grill_override).toBeUndefined();
    }
    expect(loop.gates.distributed).toMatchObject({
      ci: { fix_attempts_per_check: 2, stop_on_repeat_failure: 2 },
      pr_review: { human_controlled: true, max_autonomous_cycles: 2, stop_on_repeat_failure: 2 },
      max_total_fix_pushes: 3,
      listen: { max_wait_seconds: 900, poll_interval_seconds: 30, settle_grace_seconds: 45 },
    });
  });

  it("allows local .env when gitignored but blocks unignored .env files", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "loop-secrets-"));
    try {
      fs.writeFileSync(path.join(tmp, ".env"), "DUMMY=1\n");
      expect(lintSecrets(tmp).errors.length).toBeGreaterThan(0);

      fs.writeFileSync(path.join(tmp, ".gitignore"), ".env\n.env.*\n");
      expect(lintSecrets(tmp).errors).toEqual([]);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("validates LOOP.html npm run citations against package.json while honoring --if-present", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "loop-docs-truth-"));
    try {
      fs.writeFileSync(
        path.join(tmp, "package.json"),
        JSON.stringify({ scripts: { "check:tier0": "echo ok", "test:tier1": "echo ok" } }),
      );
      fs.writeFileSync(
        path.join(tmp, "LOOP.html"),
        [
          "<code>npm run check:tier0</code>",
          "<code>npm run test:evals --if-present</code>",
          "<code>npm --if-present run test:e2e</code>",
        ].join("\n"),
      );
      expect(lintDocsTruth(tmp).errors).toEqual([]);

      fs.writeFileSync(
        path.join(tmp, "LOOP.html"),
        ["<code>npm run check:tier0</code>", "<code>npm run missing:script</code>"].join("\n"),
      );
      const res = lintDocsTruth(tmp);
      expect(res.errors.some((e) => e.includes("LOOP.html") && e.includes("missing:script"))).toBe(
        true,
      );
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
