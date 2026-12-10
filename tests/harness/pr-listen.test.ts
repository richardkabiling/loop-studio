import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { formatPrListenerDoctorCheck } from "../../harness/scripts/doctor.mjs";
import { readEpicState } from "../../harness/scripts/epic-build.mjs";
import {
  DEFAULT_DISTRIBUTED_GATE_CONFIG,
  NON_DROP_GUARD_EXIT_CODE,
  listenPr,
  loadDistributedGateConfig,
  loadPrListenerState,
  markAddressed,
  replyToPrItem,
  resolvePrListenerPaths,
} from "../../harness/scripts/pr-listen.mjs";
import { HYGIENE_EXIT_CODE } from "../../harness/scripts/telemetry-hygiene.mjs";
import {
  publishEvidence,
  resolveSharedStateDirs,
} from "../../harness/scripts/ticket-telemetry.mjs";

const tmpDirs: string[] = [];

function git(cwd: string, args: string[]) {
  const res = spawnSync("git", args, { cwd, encoding: "utf8" });
  if (res.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${res.stderr}`);
  return res.stdout.trim();
}

function makeTempGitRepo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "loop-pr-listen-"));
  tmpDirs.push(dir);
  git(dir, ["init", "-b", "main"]);
  git(dir, ["config", "user.email", "dev@example.com"]);
  git(dir, ["config", "user.name", "Dev"]);
  fs.writeFileSync(
    path.join(dir, "loop.yaml"),
    [
      "harness:",
      "  repo: richardkabiling/loop-studio",
      "gates:",
      "  distributed:",
      "    ci:",
      "      fix_attempts_per_check: 2",
      "      stop_on_repeat_failure: 2",
      "",
    ].join("\n"),
  );
  git(dir, ["add", "."]);
  git(dir, ["commit", "-m", "init"]);
  return dir;
}

function createVirtualClock(initialMs = 1_700_000_000_000) {
  let nowMs = initialMs;
  const sleeps: number[] = [];
  return {
    now: () => nowMs,
    sleep: async (ms: number) => {
      sleeps.push(ms);
      nowMs += ms;
    },
    advance: (ms: number) => {
      nowMs += ms;
    },
    sleeps,
  };
}

afterEach(() => {
  while (tmpDirs.length > 0) {
    const dir = tmpDirs.pop();
    if (dir && fs.existsSync(dir)) fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("pr-listen config, state & CLI (AC-004, AC-010)", () => {
  it("loads loop.yaml gates.distributed with ADR-002 fallback defaults", () => {
    const dir = makeTempGitRepo();
    const clock = createVirtualClock();
    const cfg = loadDistributedGateConfig(dir);
    expect(cfg.max_wait_seconds).toBe(DEFAULT_DISTRIBUTED_GATE_CONFIG.max_wait_seconds);
    expect(cfg.poll_interval_seconds).toBe(DEFAULT_DISTRIBUTED_GATE_CONFIG.poll_interval_seconds);
    expect(cfg.settle_grace_seconds).toBe(DEFAULT_DISTRIBUTED_GATE_CONFIG.settle_grace_seconds);
    expect(cfg.ci.fix_attempts_per_check).toBe(2);
    expect(cfg.pr_review.max_autonomous_cycles).toBe(2);
    expect(cfg.max_total_fix_pushes).toBe(3);
  });

  it("prints --help cleanly with exit code 0", () => {
    const res = spawnSync("node", ["harness/scripts/pr-listen.mjs", "--help"], {
      encoding: "utf8",
    });
    expect(res.status).toBe(0);
    expect(res.stdout).toContain("listen");
    expect(res.stdout).toContain("mark-addressed");
    expect(res.stdout).toContain("reply");
  });

  it("recovers stale PID lock and surfaces active listeners in doctor.mjs", async () => {
    const dir = makeTempGitRepo();
    const { lockPath } = resolvePrListenerPaths(dir, 77);
    if (!lockPath) throw new Error("Expected lockPath");
    fs.mkdirSync(path.dirname(lockPath), { recursive: true });
    fs.writeFileSync(
      lockPath,
      JSON.stringify({
        pid: 999999,
        token: "stale",
        acquired_at: new Date(0).toISOString(),
        ttl_ms: 1000,
      }),
    );

    const res = markAddressed({
      root: dir,
      prNumber: 77,
      items: [{ item_id: "ci:lint", source_kind: "ci", disposition: "fix" }],
    });
    expect(res.status).toBe("recorded");
    const doctorCheck = formatPrListenerDoctorCheck(dir);
    expect(doctorCheck.ok).toBe(true);
    expect(doctorCheck.detail).toContain("1 active listener(s)");
  });
});

describe("pr-listen listen precedence, CI settling & ready_to_merge (AC-003, AC-004, AC-008)", () => {
  it("filters self-comments, emits normalized external PR review findings, and re-surfaces edited comments", async () => {
    const dir = makeTempGitRepo();
    const clock = createVirtualClock();
    let commentUpdatedAt = "2026-12-09T10:00:00Z";
    let commentBody = "Please handle null edge case.";

    const ghRunner = (args: string[]) => {
      if (args[0] === "pr" && args[1] === "view") {
        return {
          status: 0,
          stderr: "",
          stdout: JSON.stringify({
            state: "OPEN",
            baseRefName: "main",
            headRefOid: "sha-1",
            url: "https://github.com/richardkabiling/loop-studio/pull/42",
            statusCheckRollup: [
              { __typename: "CheckRun", name: "tier0", status: "COMPLETED", conclusion: "SUCCESS" },
            ],
            reviews: [],
            comments: [
              {
                id: "IC_self_ev",
                body: "Evidence\n<!-- loop-studio:pr-evidence v1 -->",
                updatedAt: "2026-12-09T09:00:00Z",
              },
              {
                id: "IC_self_tel",
                body: "Telemetry\n<!-- loop-studio:telemetry v1 id:1 -->",
                updatedAt: "2026-12-09T09:01:00Z",
              },
            ],
          }),
        };
      }
      if (args[0] === "api" && args[1] === "graphql") {
        return {
          status: 0,
          stderr: "",
          stdout: JSON.stringify({
            data: {
              repository: {
                pullRequest: {
                  reviewThreads: {
                    nodes: [
                      {
                        id: "PRRT_1",
                        isResolved: false,
                        path: "harness/scripts/pr-listen.mjs",
                        line: 42,
                        comments: {
                          nodes: [
                            {
                              id: "PRRC_1",
                              databaseId: 101,
                              body: commentBody,
                              updatedAt: commentUpdatedAt,
                              url: "https://github.com/richardkabiling/loop-studio/pull/42#discussion_r101",
                              author: { login: "reviewer1" },
                            },
                            {
                              id: "PRRC_self",
                              databaseId: 102,
                              body: "Fixed in abc.\n\n<!-- loop-studio:pr-reply item:review_comment:101 -->",
                              updatedAt: "2026-12-09T10:05:00Z",
                              author: { login: "dev" },
                            },
                          ],
                        },
                      },
                    ],
                  },
                },
              },
            },
          }),
        };
      }
      throw new Error(`Unexpected gh args: ${args.join(" ")}`);
    };

    const res1 = await listenPr(
      { root: dir, prNumber: 42, phase: "build", target: "harness-runtime", timeoutSeconds: 60 },
      { ghRunner, now: clock.now, sleep: clock.sleep },
    );

    expect(res1.status).toBe("findings");
    expect(res1.source_kind).toBe("review");
    expect(res1.findings).toHaveLength(1);
    expect(res1.findings[0]).toMatchObject({
      id: "review_comment:101",
      lens: "distributed-pr-review",
      source_gate: "distributed",
      source_kind: "review_comment",
      actor_type: "external",
      external_id: "101",
      updated_at: "2026-12-09T10:00:00Z",
      thread_id: "PRRT_1",
    });

    // Mark addressed with (item_id, updated_at)
    markAddressed({
      root: dir,
      prNumber: 42,
      items: [
        {
          item_id: "review_comment:101",
          updated_at: "2026-12-09T10:00:00Z",
          source_kind: "review_comment",
          disposition: "fix",
        },
      ],
    });

    // Same updatedAt -> ignored, enters ready_to_merge on --once when graceSeconds=0
    const res2 = await listenPr(
      { root: dir, prNumber: 42, graceSeconds: 0, once: true },
      { ghRunner, now: clock.now, sleep: clock.sleep },
    );
    expect(res2.status).toBe("ready_to_merge");
    expect(res2.ready_to_merge).toBe(true);

    // Comment edited -> updatedAt changes -> re-surfaces immediately even without --phase/--target
    commentUpdatedAt = "2026-12-09T10:20:00Z";
    commentBody = "Actually also check undefined.";
    const res3 = await listenPr(
      { root: dir, prNumber: 42, timeoutSeconds: 60 },
      { ghRunner, now: clock.now, sleep: clock.sleep },
    );
    expect(res3.status).toBe("findings");
    expect(res3.findings).toHaveLength(1);
    expect(res3.findings[0].updated_at).toBe("2026-12-09T10:20:00Z");
  });

  it("waits for sibling in-flight CI checks to settle before exiting with consolidated CI batch", async () => {
    const dir = makeTempGitRepo();
    const clock = createVirtualClock();
    let pollCount = 0;

    const ghRunner = (args: string[]) => {
      if (args[0] === "pr" && args[1] === "view") {
        pollCount += 1;
        const rollup =
          pollCount === 1
            ? [
                {
                  __typename: "CheckRun",
                  name: "tier0",
                  status: "COMPLETED",
                  conclusion: "FAILURE",
                  detailsUrl: "https://ci/1",
                },
                { __typename: "CheckRun", name: "tier1", status: "IN_PROGRESS", conclusion: null },
              ]
            : [
                {
                  __typename: "CheckRun",
                  name: "tier0",
                  status: "COMPLETED",
                  conclusion: "FAILURE",
                  detailsUrl: "https://ci/1",
                },
                {
                  __typename: "CheckRun",
                  name: "tier1",
                  status: "COMPLETED",
                  conclusion: "TIMED_OUT",
                  detailsUrl: "https://ci/2",
                },
              ];
        return {
          status: 0,
          stderr: "",
          stdout: JSON.stringify({
            state: "OPEN",
            baseRefName: "main",
            headRefOid: "sha-ci",
            statusCheckRollup: rollup,
            reviews: [],
            comments: [],
          }),
        };
      }
      return {
        status: 0,
        stderr: "",
        stdout: JSON.stringify({
          data: { repository: { pullRequest: { reviewThreads: { nodes: [] } } } },
        }),
      };
    };

    const res = await listenPr(
      { root: dir, prNumber: 43, timeoutSeconds: 120, pollIntervalSeconds: 30 },
      { ghRunner, now: clock.now, sleep: clock.sleep },
    );
    expect(pollCount).toBe(2);
    expect(res.status).toBe("findings");
    expect(res.source_kind).toBe("ci");
    expect(res.findings).toHaveLength(2);
    expect(res.findings.map((f: { check_name?: string }) => f.check_name)).toEqual([
      "tier0",
      "tier1",
    ]);
  });

  it("announces ready_to_merge once per SHA after settle_grace_seconds and continues waiting until timeout", async () => {
    const dir = makeTempGitRepo();
    const clock = createVirtualClock();
    const events: Array<{ type: string; pr_number: number; head_sha?: string }> = [];

    const ghRunner = (args: string[]) => {
      if (args[0] === "pr" && args[1] === "view") {
        return {
          status: 0,
          stderr: "",
          stdout: JSON.stringify({
            state: "OPEN",
            baseRefName: "main",
            headRefOid: "sha-green",
            statusCheckRollup: [
              { __typename: "CheckRun", name: "tier0", status: "COMPLETED", conclusion: "SUCCESS" },
            ],
            reviews: [],
            comments: [],
          }),
        };
      }
      return {
        status: 0,
        stderr: "",
        stdout: JSON.stringify({
          data: { repository: { pullRequest: { reviewThreads: { nodes: [] } } } },
        }),
      };
    };

    const res = await listenPr(
      {
        root: dir,
        prNumber: 44,
        phase: "build",
        target: "harness-runtime",
        timeoutSeconds: 90,
        pollIntervalSeconds: 30,
        graceSeconds: 45,
      },
      { ghRunner, now: clock.now, sleep: clock.sleep, onEvent: (e) => events.push(e) },
    );

    expect(events).toHaveLength(1);
    expect(events[0]).toEqual({ type: "ready_to_merge", pr_number: 44, head_sha: "sha-green" });
    expect(res.status).toBe("timeout");
    expect(res.ready_to_merge).toBe(true);
    expect(res.announced_ready_sha).toBe("sha-green");
    expect(res.phase).toBe("build");
    expect(res.target).toBe("harness-runtime");
    expect(res.resume_command).toBe("node harness/scripts/pr-listen.mjs listen --pr 44");
  });

  it("exits gracefully (0) with offline_or_rate_limited status and resume command", async () => {
    const dir = makeTempGitRepo();
    const clock = createVirtualClock();

    const ghRunner = () => ({
      status: 1,
      stdout: "",
      stderr: "error connecting to api.github.com: ENOTFOUND",
    });

    const res = await listenPr(
      { root: dir, prNumber: 45, phase: "build", timeoutSeconds: 60 },
      { ghRunner, now: clock.now, sleep: clock.sleep },
    );
    expect(res.status).toBe("offline_or_rate_limited");
    expect(res.resume_command).toBe("node harness/scripts/pr-listen.mjs listen --pr 45");
    expect(loadPrListenerState(dir, 45)?.last_status).toBe("offline_or_rate_limited");
  });

  it("reconciles MERGED PRs for epic/* vs main and CLOSED PRs while removing listener state", async () => {
    const dir = makeTempGitRepo();
    const clock = createVirtualClock();
    const { stateDirs } = (() => ({ stateDirs: resolveSharedStateDirs(dir) }))();
    fs.mkdirSync(stateDirs.pendingPrsDir, { recursive: true });
    fs.mkdirSync(stateDirs.queueDir, { recursive: true });

    // 1. epic/* merge -> scope: "epic", no ticket close/distributed milestone
    fs.writeFileSync(
      path.join(stateDirs.pendingPrsDir, "pr-50.json"),
      JSON.stringify({
        pr_number: 50,
        repo: "richardkabiling/loop-studio",
        pr_scope: "wi-to-epic",
      }),
    );
    const epicGh = (args: string[]) => {
      if (args[0] === "pr" && args[1] === "view") {
        return {
          status: 0,
          stderr: "",
          stdout: JSON.stringify({
            state: "MERGED",
            baseRefName: "epic/11-frontier-authoring-loop",
            headRefOid: "sha-epic",
            mergedAt: "2026-12-09T12:00:00Z",
            mergeCommit: { oid: "merge-epic" },
          }),
        };
      }
      if (args[0] === "api" && args[1]?.includes("/comments") && !args.includes("POST")) {
        return { status: 0, stderr: "", stdout: "[]" };
      }
      if (args[0] === "api" && args.includes("POST")) {
        return {
          status: 0,
          stderr: "",
          stdout: JSON.stringify({ id: 700, html_url: "https://gh/700" }),
        };
      }
      return { status: 0, stderr: "", stdout: "{}" };
    };
    const epicRes = await listenPr(
      { root: dir, prNumber: 50 },
      { ghRunner: epicGh, now: clock.now, sleep: clock.sleep },
    );
    expect(epicRes.status).toBe("merged");
    expect(epicRes.scope).toBe("epic");
    expect(loadPrListenerState(dir, 50)).toBeNull();

    // 2. main merge -> scope: "main", publishes distributed milestone
    fs.writeFileSync(
      path.join(stateDirs.pendingPrsDir, "pr-51.json"),
      JSON.stringify({
        pr_number: 51,
        repo: "richardkabiling/loop-studio",
        epic_id: "003",
        slug: "frontier",
        phase: "build",
        canonical_target: { kind: "issue", number: 22 },
      }),
    );
    const postedBodies: string[] = [];
    const mainGh = (args: string[], opts?: { input?: string }) => {
      if (args[0] === "pr" && args[1] === "view") {
        return {
          status: 0,
          stderr: "",
          stdout: JSON.stringify({
            state: "MERGED",
            baseRefName: "main",
            headRefOid: "sha-main",
            mergedAt: "2026-12-09T12:10:00Z",
            mergeCommit: { oid: "merge-main" },
          }),
        };
      }
      if (args[0] === "api" && args[1]?.includes("/issues/22/comments") && !args.includes("POST")) {
        return { status: 0, stderr: "", stdout: "[]" };
      }
      if (args[0] === "api" && args.includes("POST")) {
        const parsed = JSON.parse(opts?.input || "{}");
        postedBodies.push(parsed.body);
        return {
          status: 0,
          stderr: "",
          stdout: JSON.stringify({ id: 777, html_url: "https://gh/777" }),
        };
      }
      return { status: 0, stderr: "", stdout: "{}" };
    };
    const mainRes = await listenPr(
      { root: dir, prNumber: 51 },
      { ghRunner: mainGh, now: clock.now, sleep: clock.sleep },
    );
    expect(mainRes.status).toBe("merged");
    expect(mainRes.scope).toBe("main");
    expect(postedBodies).toHaveLength(1);
    expect(postedBodies[0]).toContain('"gate": "distributed"');
    expect(loadPrListenerState(dir, 51)).toBeNull();

    // 3. CLOSED PR -> cleans up pending PR + unsent distributed queue, preserves local telemetry
    fs.writeFileSync(
      path.join(stateDirs.pendingPrsDir, "pr-52.json"),
      JSON.stringify({ pr_number: 52, repo: "richardkabiling/loop-studio" }),
    );
    fs.writeFileSync(
      path.join(stateDirs.queueDir, "001-local.json"),
      JSON.stringify({
        type: "publish-telemetry",
        record: { gate: "local", links: { pr_number: 52 } },
      }),
    );
    fs.writeFileSync(
      path.join(stateDirs.queueDir, "002-dist.json"),
      JSON.stringify({
        type: "publish-telemetry",
        record: { gate: "distributed", links: { pr_number: 52 } },
      }),
    );
    const closedGh = () => ({
      status: 0,
      stderr: "",
      stdout: JSON.stringify({ state: "CLOSED", baseRefName: "main", headRefOid: "sha-closed" }),
    });
    const closedRes = await listenPr(
      { root: dir, prNumber: 52 },
      { ghRunner: closedGh, now: clock.now, sleep: clock.sleep },
    );
    expect(closedRes.status).toBe("closed");
    expect(fs.existsSync(path.join(stateDirs.queueDir, "001-local.json"))).toBe(true);
    expect(fs.existsSync(path.join(stateDirs.queueDir, "002-dist.json"))).toBe(false);
    expect(loadPrListenerState(dir, 52)).toBeNull();
  });
});

describe("pr-listen mark-addressed & reply guards (AC-003, AC-005, AC-006, AC-007)", () => {
  it("enforces fail-closed non-drop (exit 2) on external PR review items without mutating state", () => {
    const dir = makeTempGitRepo();
    let caught: { exitCode?: number } | null = null;
    try {
      markAddressed({
        root: dir,
        prNumber: 60,
        items: [
          { item_id: "review_comment:101", source_kind: "review_comment", disposition: "drop" },
        ],
      });
    } catch (err) {
      caught = err as { exitCode?: number };
    }
    expect(caught).not.toBeNull();
    expect(caught?.exitCode).toBe(NON_DROP_GUARD_EXIT_CODE);
    expect(loadPrListenerState(dir, 60)).toBeNull();
  });

  it("supports zero-cycle drop/defer continuation, per-commit idempotency, and hard-stop caps", () => {
    const dir = makeTempGitRepo();

    // Defer-only without --push-commit -> 0 cycles/pushes
    const deferRes = markAddressed({
      root: dir,
      prNumber: 61,
      items: [{ item_id: "review_comment:1", source_kind: "review_comment", disposition: "defer" }],
    });
    expect(deferRes.cycles_used.total_pushes).toBe(0);
    expect(deferRes.caps_exceeded).toBe(false);

    // Push 1
    const p1 = markAddressed({
      root: dir,
      prNumber: 61,
      pushCommit: "commit-aaa",
      cycleKind: "ci",
      items: [
        {
          item_id: "ci:lint",
          source_kind: "ci",
          check_name: "lint",
          failure_signature: "ci:lint:FAILURE",
          disposition: "fix",
        },
      ],
    });
    expect(p1.cycles_used.total_pushes).toBe(1);
    expect(p1.caps_exceeded).toBe(false);

    // Retry same pushCommit -> strictly idempotent
    const p1Retry = markAddressed({
      root: dir,
      prNumber: 61,
      pushCommit: "commit-aaa",
      cycleKind: "ci",
      items: [
        {
          item_id: "ci:lint",
          source_kind: "ci",
          check_name: "lint",
          failure_signature: "ci:lint:FAILURE",
          disposition: "fix",
        },
      ],
    });
    expect(p1Retry.idempotent_replay).toBe(true);
    expect(p1Retry.cycles_used.total_pushes).toBe(1);

    // Push 2 with identical failure signature -> trips stop_on_repeat_failure (2)
    const p2 = markAddressed({
      root: dir,
      prNumber: 61,
      pushCommit: "commit-bbb",
      cycleKind: "ci",
      items: [
        {
          item_id: "ci:lint",
          source_kind: "ci",
          check_name: "lint",
          failure_signature: "ci:lint:FAILURE",
          disposition: "fix",
        },
      ],
    });
    expect(p2.caps_exceeded).toBe(true);
    expect(p2.hard_stop_reason).toContain("stop_on_repeat_failure");
  });

  it("enforces telemetry-hygiene exit 3 on reply and ensures retry idempotency without resolving threads", () => {
    const dir = makeTempGitRepo();
    let ghCalls = 0;

    // 1. Hygiene failure (secret / local path)
    let caught: { exitCode?: number } | null = null;
    try {
      replyToPrItem(
        {
          root: dir,
          prNumber: 62,
          threadId: "PRRT_99",
          itemId: "review_comment:99",
          body: `See /home/alice/secret-project/file.ts with token ${"ghp_"}${"1234567890abcdef1234567890abcdef1234"}`,
        },
        {
          ghRunner: () => {
            ghCalls += 1;
            return { status: 0, stdout: "{}", stderr: "" };
          },
        },
      );
    } catch (err) {
      caught = err as { exitCode?: number };
    }
    expect(caught?.exitCode).toBe(HYGIENE_EXIT_CODE);
    expect(ghCalls).toBe(0);

    // 2. Clean reply -> posts once, never calls resolveReviewThread
    const calls: string[][] = [];
    const ghRunner = (args: string[]) => {
      calls.push(args);
      const joined = args.join(" ");
      expect(joined).not.toContain("resolveReviewThread");
      if (joined.includes("node(id: $id)")) {
        return {
          status: 0,
          stderr: "",
          stdout: JSON.stringify({ data: { node: { comments: { nodes: [] } } } }),
        };
      }
      if (joined.includes("addPullRequestReviewThreadReply")) {
        return {
          status: 0,
          stderr: "",
          stdout: JSON.stringify({
            data: {
              addPullRequestReviewThreadReply: { comment: { id: "PRRC_rep1", databaseId: 501 } },
            },
          }),
        };
      }
      throw new Error(`Unexpected gh args: ${joined}`);
    };

    const r1 = replyToPrItem(
      {
        root: dir,
        prNumber: 62,
        threadId: "PRRT_99",
        itemId: "review_comment:99",
        body: "Addressed in commit abc1234.",
      },
      { ghRunner },
    );
    expect(r1.status).toBe("replied");
    expect(r1.reply_id).toBe("501");
    // GraphQL reply must use -f (raw-field), never -F (prevents @file local expansion)
    const mutationCall = calls.find((a) =>
      a.some((x) => x.includes("addPullRequestReviewThreadReply")),
    );
    expect(mutationCall).toBeDefined();
    expect(mutationCall?.includes("-F")).toBe(false);

    // 3. Retry -> idempotent from local state (zero gh calls)
    const beforeCalls = calls.length;
    const r2 = replyToPrItem(
      {
        root: dir,
        prNumber: 62,
        threadId: "PRRT_99",
        itemId: "review_comment:99",
        body: "Addressed in commit abc1234.",
      },
      { ghRunner },
    );
    expect(r2.status).toBe("already_replied");
    expect(r2.idempotent).toBe(true);
    expect(calls.length).toBe(beforeCalls);

    // 4. Remote marker backfill when local state is fresh
    const r3 = replyToPrItem(
      {
        root: dir,
        prNumber: 63,
        threadId: "PRRT_100",
        itemId: "review_comment:100",
        body: "Handled.",
      },
      {
        ghRunner: () => ({
          status: 0,
          stderr: "",
          stdout: JSON.stringify({
            data: {
              node: {
                comments: {
                  nodes: [
                    {
                      id: "PRRC_existing",
                      databaseId: 888,
                      body: "Handled.\n\n<!-- loop-studio:pr-reply item:review_comment:100 -->",
                    },
                  ],
                },
              },
            },
          }),
        }),
      },
    );
    expect(r3.status).toBe("already_replied");
    expect(r3.backfilled).toBe(true);
    expect(r3.reply_id).toBe("888");
  });

  it("reconciles wi-to-epic MERGED and unmerged CLOSED PRs with epic state and status labels via listenPr", async () => {
    const dir = makeTempGitRepo();
    const clock = createVirtualClock();
    const epicDir = path.join(dir, "docs", "sdlc", "004-listen");
    fs.mkdirSync(epicDir, { recursive: true });
    const manifestPath = "docs/sdlc/004-listen/work-items.json";
    fs.writeFileSync(
      path.join(dir, manifestPath),
      JSON.stringify({
        epic_id: "004",
        slug: "listen",
        github_epic: "#28",
        branch_mode: "epic",
        epic_branch: "epic/28-listen",
        work_items: [
          {
            id: "WI-1",
            title: "One",
            target: "harness-runtime",
            github_issue: "#31",
            depends_on: [],
            ac_ids: ["AC-007"],
            owned_paths: ["a.ts"],
          },
          {
            id: "WI-2",
            title: "Two",
            target: "harness-runtime",
            github_issue: "#32",
            depends_on: [],
            ac_ids: ["AC-007"],
            owned_paths: ["b.ts"],
          },
        ],
      }),
      "utf8",
    );

    const stateDir = path.join(dir, ".loop-studio", "epic-state");
    fs.mkdirSync(stateDir, { recursive: true });
    fs.writeFileSync(
      path.join(stateDir, "004.json"),
      JSON.stringify({
        epic_id: "004",
        slug: "listen",
        github_epic: "#28",
        branch_mode: "epic",
        epic_branch: "epic/28-listen",
        push_status: "pushed",
        halted: false,
        leases: { "WI-1": ["a.ts"], "WI-2": ["b.ts"] },
        work_items: {
          "WI-1": {
            id: "WI-1",
            title: "One",
            target: "harness-runtime",
            github_issue: "#31",
            status: "pr_open",
            owned_paths: ["a.ts"],
            pr_number: 71,
          },
          "WI-2": {
            id: "WI-2",
            title: "Two",
            target: "harness-runtime",
            github_issue: "#32",
            status: "pr_open",
            owned_paths: ["b.ts"],
            pr_number: 72,
          },
        },
      }),
      "utf8",
    );

    const labelCalls: string[][] = [];
    const makeRunner = (prState: "MERGED" | "CLOSED", prNumber: number) => (args: string[]) => {
      if (args[0] === "label" && args[1] === "create") return { status: 0, stdout: "", stderr: "" };
      if (args[0] === "issue" && args[1] === "edit") {
        labelCalls.push(args);
        return { status: 0, stdout: "", stderr: "" };
      }
      if (args[0] === "issue" && args[1] === "comment") {
        return {
          status: 0,
          stdout: "https://github.com/richardkabiling/loop-studio/issues/1#issuecomment-1\n",
          stderr: "",
        };
      }
      if (args[0] === "pr" && args[1] === "view") {
        return {
          status: 0,
          stderr: "",
          stdout: JSON.stringify({
            state: prState,
            baseRefName: "epic/28-listen",
            headRefName: `wi/${prNumber}`,
            headRefOid: "sha1",
            mergedAt: prState === "MERGED" ? "2026-12-10T04:00:00Z" : null,
            mergeCommit: prState === "MERGED" ? { oid: "m71" } : null,
            url: `https://github.com/richardkabiling/loop-studio/pull/${prNumber}`,
          }),
        };
      }
      if (args[0] === "api" && args[1] === "graphql") {
        return {
          status: 0,
          stderr: "",
          stdout: JSON.stringify({
            data: { repository: { pullRequest: { reviewThreads: { nodes: [] } } } },
          }),
        };
      }
      return { status: 0, stdout: "[]", stderr: "" };
    };

    const mergeRunner = makeRunner("MERGED", 71);
    publishEvidence(
      {
        root: dir,
        prNumber: 71,
        canonicalIssue: 31,
        epicId: "004",
        slug: "listen",
        workItemId: "WI-1",
        prScope: "wi-to-epic",
        baseBranch: "epic/28-listen",
        manifestPath,
        noFlush: true,
      },
      { ghRunner: mergeRunner },
    );

    const mergeRes = await listenPr(
      { root: dir, prNumber: 71, repo: "richardkabiling/loop-studio" },
      { ghRunner: mergeRunner, now: clock.now, sleep: clock.sleep },
    );
    expect(mergeRes.status).toBe("merged");
    expect(mergeRes.scope).toBe("epic");
    expect(readEpicState(dir, "004")?.work_items["WI-1"].status).toBe("built_local");
    expect(labelCalls.some((a) => a[2] === "31" && a.includes("status:awaiting-epic-pr"))).toBe(
      true,
    );

    const closeRunner = makeRunner("CLOSED", 72);
    publishEvidence(
      {
        root: dir,
        prNumber: 72,
        canonicalIssue: 32,
        epicId: "004",
        slug: "listen",
        workItemId: "WI-2",
        prScope: "wi-to-epic",
        baseBranch: "epic/28-listen",
        manifestPath,
        noFlush: true,
      },
      { ghRunner: closeRunner },
    );

    const closeRes = await listenPr(
      { root: dir, prNumber: 72, repo: "richardkabiling/loop-studio" },
      { ghRunner: closeRunner, now: clock.now, sleep: clock.sleep },
    );
    expect(closeRes.status).toBe("closed");
    expect(readEpicState(dir, "004")?.work_items["WI-2"].status).toBe("in_progress");
    expect(labelCalls.some((a) => a[2] === "32" && a.includes("status:in-progress"))).toBe(true);
    const stateDirs = resolveSharedStateDirs(dir);
    expect(fs.existsSync(path.join(stateDirs.pendingPrsDir, "pr-72.json"))).toBe(false);
  });
});
