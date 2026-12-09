import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  formatMainSyncDoctorCheck,
  formatTelemetryDoctorCheck,
  formatWorktreeDoctorCheck,
} from "../../harness/scripts/doctor.mjs";
import { HYGIENE_EXIT_CODE } from "../../harness/scripts/telemetry-hygiene.mjs";
import {
  checkOffWorkItemChecklists,
  fileIssue,
  flushQueue,
  getTelemetryQueueStatus,
  issueKeyMarkerFor,
  publishEvidence,
  publishTelemetry,
  reconcileClosedPr,
  reconcileMergedPr,
  resolveSharedStateDirs,
} from "../../harness/scripts/ticket-telemetry.mjs";

const tmpDirs: string[] = [];

function git(cwd: string, args: string[]) {
  const res = spawnSync("git", args, { cwd, encoding: "utf8" });
  if (res.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${res.stderr}`);
  return res.stdout.trim();
}

function makeTempGitRepo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "loop-queue-"));
  tmpDirs.push(dir);
  git(dir, ["init", "-b", "main"]);
  git(dir, ["config", "user.email", "dev@example.com"]);
  git(dir, ["config", "user.name", "Dev"]);
  fs.writeFileSync(path.join(dir, "loop.yaml"), "harness:\n  repo: richardkabiling/loop-studio\n");
  fs.mkdirSync(path.join(dir, "docs/sdlc/001-demo"), { recursive: true });
  fs.writeFileSync(
    path.join(dir, "docs/sdlc/001-demo/intent.md"),
    '---\nepic_id: "001"\nslug: "demo"\ngithub_epic: "#TBD"\nstatus: approved\n---\n# Intent\n',
  );
  fs.writeFileSync(
    path.join(dir, "docs/sdlc/001-demo/plan.md"),
    '---\nepic_id: "001"\nslug: "demo"\ngithub_epic: "#3"\nstatus: approved\n---\n# Plan\n',
  );
  fs.writeFileSync(
    path.join(dir, "docs/sdlc/001-demo/work-items.json"),
    JSON.stringify({ work_items: [{ id: "WI-1", github_issue: "#TBD" }] }, null, 2),
  );
  git(dir, ["add", "."]);
  git(dir, ["commit", "-m", "init"]);
  return dir;
}

afterEach(() => {
  while (tmpDirs.length > 0) {
    const dir = tmpDirs.pop();
    if (dir && fs.existsSync(dir)) fs.rmSync(dir, { recursive: true, force: true });
  }
});

interface MockState {
  issues: Array<{ number: number; title: string; body: string; url: string }>;
  comments: Map<number, Array<{ id: number; body: string; html_url: string }>>;
  prs: Map<
    number,
    {
      state: string;
      baseRefName?: string;
      mergedAt?: string;
      mergeCommit?: { oid: string };
      headRefOid?: string;
      url?: string;
    }
  >;
  failIssues?: Set<number>;
  offline?: boolean;
}

function createGhMock(init: Partial<MockState> = {}) {
  const state: MockState = {
    issues: init.issues || [],
    comments: init.comments || new Map(),
    prs: init.prs || new Map(),
    failIssues: init.failIssues || new Set(),
    offline: Boolean(init.offline),
  };
  let nextIssue = 50;
  let nextComment = 200;
  const calls: string[][] = [];

  const runner = (args: string[], opts: { input?: string } = {}) => {
    calls.push(args);
    if (state.offline) return { status: 1, stdout: "", stderr: "network offline" };

    if (args[0] === "issue" && args[1] === "list") {
      const searchIdx = args.indexOf("--search");
      const query = searchIdx >= 0 ? args[searchIdx + 1] || "" : "";
      const hits = state.issues.filter((i) => i.body.includes(query));
      return { status: 0, stdout: JSON.stringify(hits), stderr: "" };
    }
    if (args[0] === "issue" && args[1] === "view") {
      const num = Number(args[2]);
      if (state.failIssues?.has(num)) {
        return { status: 1, stdout: "", stderr: `404 issue #${num}` };
      }
      const found = state.issues.find((i) => i.number === num);
      if (!found) return { status: 1, stdout: "", stderr: `issue #${num} not found` };
      return { status: 0, stdout: JSON.stringify({ body: found.body }), stderr: "" };
    }
    if (args[0] === "issue" && args[1] === "edit") {
      const num = Number(args[2]);
      const bodyIdx = args.indexOf("--body");
      const found = state.issues.find((i) => i.number === num);
      if (!found) return { status: 1, stdout: "", stderr: `issue #${num} not found` };
      if (bodyIdx >= 0) found.body = args[bodyIdx + 1] || "";
      return { status: 0, stdout: found.url, stderr: "" };
    }
    if (args[0] === "issue" && args[1] === "create") {
      const titleIdx = args.indexOf("--title");
      const num = ++nextIssue;
      const url = `https://github.com/richardkabiling/loop-studio/issues/${num}`;
      state.issues.push({
        number: num,
        title: args[titleIdx + 1] || "",
        body: opts.input || "",
        url,
      });
      return { status: 0, stdout: `${url}\n`, stderr: "" };
    }
    if (args[0] === "pr" && args[1] === "view") {
      const prNum = Number(args[2]);
      const pr = state.prs.get(prNum);
      if (!pr) return { status: 1, stdout: "", stderr: `PR #${prNum} not found` };
      return { status: 0, stdout: JSON.stringify(pr), stderr: "" };
    }
    if (args[0] === "api") {
      const methodIdx = args.indexOf("--method");
      const method = methodIdx >= 0 ? args[methodIdx + 1] : "GET";
      const ep = args.find((a) => a.startsWith("repos/")) || "";
      if (method === "GET") {
        const m = ep.match(/issues\/(\d+)\/comments$/);
        const num = Number(m?.[1]);
        if (state.failIssues?.has(num))
          return { status: 1, stdout: "", stderr: `404 issue #${num}` };
        return { status: 0, stdout: JSON.stringify([state.comments.get(num) || []]), stderr: "" };
      }
      if (method === "POST") {
        const m = ep.match(/issues\/(\d+)\/comments$/);
        const num = Number(m?.[1]);
        if (state.failIssues?.has(num))
          return { status: 1, stdout: "", stderr: `403 issue #${num}` };
        const id = ++nextComment;
        const created = {
          id,
          body: JSON.parse(opts.input || "{}").body,
          html_url: `https://gh/${num}#${id}`,
        };
        const list = state.comments.get(num) || [];
        list.push(created);
        state.comments.set(num, list);
        return { status: 0, stdout: JSON.stringify(created), stderr: "" };
      }
      if (method === "PATCH") {
        const m = ep.match(/comments\/(\d+)$/);
        const cid = Number(m?.[1]);
        for (const list of state.comments.values()) {
          const hit = list.find((c) => c.id === cid);
          if (hit) {
            hit.body = JSON.parse(opts.input || "{}").body;
            return { status: 0, stdout: JSON.stringify(hit), stderr: "" };
          }
        }
      }
    }
    return { status: 1, stdout: "", stderr: `unhandled: ${args.join(" ")}` };
  };

  return { runner, state, calls };
}

describe("worktree-safe queue, file-issue, flush, PR reconciliation & doctor status (WI-2)", () => {
  it("enforces docs/sdlc containment, approval guards, hygiene exclusion, idempotent issue-key reuse & #TBD patching", () => {
    const repo = makeTempGitRepo();
    const mock = createGhMock();

    // Path & symlink containment outside docs/sdlc/
    expect(() =>
      fileIssue(
        { root: repo, kind: "epic", artifactPath: "loop.yaml", key: "epic:001", title: "Bad" },
        { ghRunner: mock.runner },
      ),
    ).toThrow(/docs\/sdlc/i);

    const extDir = fs.mkdtempSync(path.join(os.tmpdir(), "loop-ext-"));
    tmpDirs.push(extDir);
    const extFile = path.join(extDir, "intent.md");
    fs.writeFileSync(extFile, "---\nstatus: approved\n---\n");
    fs.symlinkSync(extFile, path.join(repo, "docs/sdlc/001-demo/ext-link.md"));
    expect(() =>
      fileIssue(
        {
          root: repo,
          kind: "epic",
          artifactPath: "docs/sdlc/001-demo/ext-link.md",
          key: "epic:001",
          title: "Symlink",
        },
        { ghRunner: mock.runner },
      ),
    ).toThrow(/symlink escapes/i);

    // Draft rejection for epic & work-item
    fs.writeFileSync(
      path.join(repo, "docs/sdlc/001-demo/draft.md"),
      '---\ngithub_epic: "#TBD"\nstatus: draft\n---\n',
    );
    expect(() =>
      fileIssue(
        {
          root: repo,
          kind: "epic",
          artifactPath: "docs/sdlc/001-demo/draft.md",
          key: "epic:draft",
          title: "Draft",
        },
        { ghRunner: mock.runner },
      ),
    ).toThrow(/before approval/i);

    // Hygiene violation fails closed (exit 3) with zero GitHub or queue writes
    const fakeSecret = ["ghp", "B1c2D3e4F5g6H7i8J9k0L1m2N3o4P5q6R7s8"].join("_");
    const blocked = fileIssue(
      {
        root: repo,
        kind: "epic",
        artifactPath: "docs/sdlc/001-demo/intent.md",
        key: "epic:001",
        title: "Epic 001",
        body: `secret ${fakeSecret}`,
      },
      { ghRunner: mock.runner },
    );
    expect(blocked.status).toBe("hygiene_blocked");
    expect(blocked.exitCode).toBe(HYGIENE_EXIT_CODE);
    expect(getTelemetryQueueStatus(repo).pendingCount).toBe(0);

    // Missing --body-file fails explicitly instead of silently posting an empty body
    expect(() =>
      fileIssue(
        {
          root: repo,
          kind: "epic",
          artifactPath: "docs/sdlc/001-demo/intent.md",
          key: "epic:missing-body",
          title: "Missing Body",
          bodyFile: path.join(repo, "does-not-exist.md"),
        },
        { ghRunner: mock.runner },
      ),
    ).toThrow(/--body-file/i);

    // Online create + #TBD patch, then idempotent issue-key reuse on retry
    const created = fileIssue(
      {
        root: repo,
        kind: "epic",
        artifactPath: "docs/sdlc/001-demo/intent.md",
        key: "epic:001",
        title: "Epic 001",
        body: "Body",
        labels: ["type:epic"],
      },
      { ghRunner: mock.runner },
    );
    expect(created.status).toBe("created");
    expect(created.issueNumber).toBe(51);
    expect(fs.readFileSync(path.join(repo, "docs/sdlc/001-demo/intent.md"), "utf8")).toContain(
      'github_epic: "#51"',
    );
    expect(mock.state.issues[0]?.body).toContain(issueKeyMarkerFor("epic:001"));

    const reused = fileIssue(
      {
        root: repo,
        kind: "epic",
        artifactPath: "docs/sdlc/001-demo/intent.md",
        key: "epic:001",
        title: "Epic 001",
        body: "Body",
      },
      { ghRunner: mock.runner },
    );
    expect(reused.status).toBe("reused");
    expect(reused.issueNumber).toBe(51);
    expect(mock.state.issues.length).toBe(1);

    // Work-item filing patches work-items.json #TBD
    const wiCreated = fileIssue(
      {
        root: repo,
        kind: "work-item",
        artifactPath: "docs/sdlc/001-demo/work-items.json",
        key: "wi:001-WI-1",
        workItemId: "WI-1",
        title: "WI-1",
        body: "Work item",
      },
      { ghRunner: mock.runner },
    );
    expect(wiCreated.status).toBe("created");
    const wiJson = JSON.parse(
      fs.readFileSync(path.join(repo, "docs/sdlc/001-demo/work-items.json"), "utf8"),
    );
    expect(wiJson.work_items[0].github_issue).toBe("#52");
  });

  it("shares git-common-dir queue across worktrees, preserves items on worktree removal & completes patch_pending lifecycle", () => {
    const repo = makeTempGitRepo();
    const wtDir = path.join(os.tmpdir(), `loop-wt-${Date.now()}`);
    tmpDirs.push(wtDir);
    git(repo, ["worktree", "add", "-b", "wi/4-demo", wtDir, "main"]);

    expect(resolveSharedStateDirs(wtDir).queueDir).toBe(resolveSharedStateDirs(repo).queueDir);

    // Offline on main: queue create-issue + dependent publish-telemetry
    const mock = createGhMock({ offline: true });
    const qIssue = fileIssue(
      {
        root: repo,
        kind: "epic",
        artifactPath: "docs/sdlc/001-demo/intent.md",
        key: "epic:001",
        title: "Epic 001",
        body: "Deferred epic",
      },
      { ghRunner: mock.runner },
    );
    expect(qIssue.status).toBe("queued");

    const qTel = publishTelemetry(
      {
        root: repo,
        phase: "intent",
        gate: "local",
        tier: "standard",
        targetKey: "epic:001",
        artifactPath: "docs/sdlc/001-demo/intent.md",
      },
      { ghRunner: mock.runner },
    );
    expect(qTel.status).toBe("queued");

    // Back online in linked worktree: flush creates issue remotely, flushes dependent telemetry immediately,
    // and leaves create-issue in stage: patch_pending without mutating wi/* worktree
    mock.state.offline = false;
    const wtFlush = flushQueue({ root: wtDir }, { ghRunner: mock.runner });
    expect(wtFlush.created.length).toBe(1);
    expect(wtFlush.flushed.length).toBe(1);
    expect(wtFlush.pendingPlaceholderPatches.length).toBe(1);
    expect(mock.state.comments.get(51)?.length).toBe(1);
    expect(fs.readFileSync(path.join(wtDir, "docs/sdlc/001-demo/intent.md"), "utf8")).toContain(
      'github_epic: "#TBD"',
    );

    // Delete worktree — queued patch_pending survives in shared git-common-dir
    git(repo, ["worktree", "remove", "--force", wtDir]);
    expect(getTelemetryQueueStatus(repo).patchPendingCount).toBe(1);

    // Flush back on main: patches #TBD WITHOUT any new gh issue create/list calls and clears queue
    const callsBefore = mock.calls.length;
    const mainFlush = flushQueue({ root: repo }, { ghRunner: mock.runner });
    expect(mainFlush.patched.length).toBe(1);
    expect(mock.calls.length).toBe(callsBefore);
    expect(fs.readFileSync(path.join(repo, "docs/sdlc/001-demo/intent.md"), "utf8")).toContain(
      'github_epic: "#51"',
    );
    expect(getTelemetryQueueStatus(repo).pendingCount).toBe(0);
  });

  it("serializes flush with .flush.lock, recovers stale PID/TTL locks, binds ticketless branch:* PRs & reconciles MERGED/CLOSED/OPEN PRs", () => {
    const repo = makeTempGitRepo();
    const stateDirs = resolveSharedStateDirs(repo);
    const mock = createGhMock();

    // Active lock (current PID, fresh timestamp): opportunistic skips, explicit reports locked
    fs.mkdirSync(stateDirs.queueDir, { recursive: true });
    fs.writeFileSync(
      stateDirs.flushLockPath,
      JSON.stringify({
        pid: process.pid,
        token: "active",
        acquired_at: new Date().toISOString(),
        ttl_ms: 60000,
      }),
    );
    expect(flushQueue({ root: repo, opportunistic: true }, { ghRunner: mock.runner }).status).toBe(
      "noop",
    );
    // Queue one pre-PR ticketless build telemetry record on branch:fix/fast
    const queuedLocal = publishTelemetry(
      {
        root: repo,
        phase: "build",
        gate: "local",
        tier: "routine",
        branch: "fix/fast",
        commitSha: "aaa",
      },
      { ghRunner: mock.runner },
    );
    expect(queuedLocal.status).toBe("queued");
    expect(flushQueue({ root: repo, opportunistic: true }, { ghRunner: mock.runner }).status).toBe(
      "skipped_locked",
    );
    expect(flushQueue({ root: repo, opportunistic: false }, { ghRunner: mock.runner }).status).toBe(
      "locked",
    );

    // Stale lock (dead PID + expired TTL) recovers automatically
    fs.writeFileSync(
      stateDirs.flushLockPath,
      JSON.stringify({
        pid: 999999,
        token: "stale",
        acquired_at: "2020-01-01T00:00:00.000Z",
        ttl_ms: 1000,
      }),
    );

    // Opening PR #70 via evidence registers pending-prs + binds branch:fix/fast -> pr #70 & flushes local telemetry onto PR #70
    const ev = publishEvidence(
      {
        root: repo,
        prNumber: 70,
        branch: "fix/fast",
        phase: "build",
        tier: "routine",
        acVerifications: [{ acId: "AC-005", verification: "pass" }],
      },
      { ghRunner: mock.runner },
    );
    expect(ev.status).toBe("published");
    expect(mock.state.comments.get(70)?.length).toBe(2); // 1 PR evidence + 1 flushed local telemetry

    // Also register PR #71 (will be CLOSED unmerged) with an unsent queued distributed record, and PR #72 (OPEN)
    publishEvidence(
      {
        root: repo,
        prNumber: 71,
        canonicalIssue: 4,
        phase: "build",
        tier: "standard",
        noFlush: true,
      },
      { ghRunner: mock.runner },
    );
    publishEvidence(
      {
        root: repo,
        prNumber: 72,
        canonicalIssue: 4,
        phase: "build",
        tier: "standard",
        noFlush: true,
      },
      { ghRunner: mock.runner },
    );
    // Queue an unsent distributed record for PR #71 and one broken item targeting failing issue #999
    mock.state.offline = true;
    publishTelemetry(
      {
        root: repo,
        phase: "build",
        gate: "distributed",
        tier: "standard",
        issueNumber: 4,
        prNumber: 71,
      },
      { ghRunner: mock.runner },
    );
    publishTelemetry(
      {
        root: repo,
        phase: "build",
        gate: "local",
        tier: "standard",
        issueNumber: 999,
        commitSha: "bbb",
      },
      { ghRunner: mock.runner },
    );
    mock.state.offline = false;
    mock.state.failIssues?.add(999);
    // Also register spec/* PR #73 (phase: design, no --artifact) -> reconciles MERGED cleanly onto Issue #3
    publishEvidence(
      {
        root: repo,
        prNumber: 73,
        canonicalIssue: 3,
        phase: "design",
        tier: "standard",
        noFlush: true,
      },
      { ghRunner: mock.runner },
    );
    mock.state.prs.set(70, {
      state: "MERGED",
      mergedAt: "2026-12-09T14:00:00Z",
      mergeCommit: { oid: "m70" },
    });
    mock.state.prs.set(71, { state: "CLOSED" });
    mock.state.prs.set(72, { state: "OPEN" });
    mock.state.prs.set(73, {
      state: "MERGED",
      mergedAt: "2026-12-09T14:05:00Z",
      mergeCommit: { oid: "m73" },
    });

    const flushed = flushQueue({ root: repo }, { ghRunner: mock.runner });
    expect(flushed.reconciledMerged.map((r: { prNumber: number }) => r.prNumber)).toEqual([70, 73]);
    expect(mock.state.comments.get(3)?.length).toBe(1);
    expect(flushed.reconciledClosed.map((r: { prNumber: number }) => r.prNumber)).toEqual([71]);
    expect(flushed.failed.length).toBe(1); // issue #999 isolated without blocking PR #70 or #71!
    // PR #70 received its distributed-gate record (3rd comment on PR #70); PR #71 distributed record discarded
    expect(mock.state.comments.get(70)?.length).toBe(3);
    expect(mock.state.comments.get(4)).toBeUndefined();

    // Doctor check is always non-blocking (ok: true) and reports pending/failed/pending PR counts
    const doc = formatTelemetryDoctorCheck(repo);
    expect(doc.ok).toBe(true);
    expect(doc.detail).toContain("pending queue: 1");
    expect(doc.detail).toContain("failed: 1");
    expect(doc.detail).toContain("pending PRs: 1");

    // Deferred publish when online opportunistically flushes queued prerequisite create-issue + delivers immediately
    const repo2 = makeTempGitRepo();
    const mock2 = createGhMock();
    expect(
      fileIssue(
        {
          root: repo2,
          kind: "epic",
          artifactPath: "docs/sdlc/001-demo/intent.md",
          key: "epic:001",
          title: "Epic 001",
          body: "Queued epic",
          queueOnly: true,
        },
        { ghRunner: mock2.runner },
      ).status,
    ).toBe("queued");
    const deliveredNow = publishTelemetry(
      {
        root: repo2,
        phase: "intent",
        gate: "local",
        tier: "standard",
        targetKey: "epic:001",
        artifactPath: "docs/sdlc/001-demo/intent.md",
      },
      { ghRunner: mock2.runner },
    );
    expect(deliveredNow.status).toBe("published");
    expect(mock2.state.comments.get(51)?.length).toBe(1);
    expect(getTelemetryQueueStatus(repo2).pendingCount).toBe(0);
  });

  it("reconciles MERGED PRs by baseRefName/pr_scope (main vs epic/*) and cleans up unmerged CLOSED PRs while preserving local telemetry", () => {
    const repo = makeTempGitRepo();
    const stateDirs = resolveSharedStateDirs(repo);
    const mock = createGhMock();

    // 1. PR #80 targeting epic/003-demo -> MERGED must NOT emit distributed milestone on Issue #4
    publishEvidence(
      {
        root: repo,
        prNumber: 80,
        canonicalIssue: 4,
        phase: "build",
        tier: "standard",
        noFlush: true,
      },
      { ghRunner: mock.runner },
    );
    // 2. PR #81 with Epic 002 pr_scope: "wi-to-epic" -> MERGED must NOT emit distributed milestone on Issue #5
    publishEvidence(
      {
        root: repo,
        prNumber: 81,
        canonicalIssue: 5,
        phase: "build",
        tier: "standard",
        prScope: "wi-to-epic",
        noFlush: true,
      },
      { ghRunner: mock.runner },
    );
    // 3. PR #82 targeting main -> MERGED emits gate: "distributed" on Issue #6
    publishEvidence(
      {
        root: repo,
        prNumber: 82,
        canonicalIssue: 6,
        phase: "build",
        tier: "standard",
        noFlush: true,
      },
      { ghRunner: mock.runner },
    );

    mock.state.prs.set(80, {
      state: "MERGED",
      baseRefName: "epic/003-demo",
      mergedAt: "2026-12-09T15:00:00Z",
      mergeCommit: { oid: "e80" },
    });
    mock.state.prs.set(81, {
      state: "MERGED",
      baseRefName: "epic/003-demo",
      mergedAt: "2026-12-09T15:01:00Z",
      mergeCommit: { oid: "e81" },
    });
    mock.state.prs.set(82, {
      state: "MERGED",
      baseRefName: "main",
      mergedAt: "2026-12-09T15:02:00Z",
      mergeCommit: { oid: "m82" },
    });

    const flushed = flushQueue({ root: repo }, { ghRunner: mock.runner });
    expect(flushed.reconciledMerged.map((r: { prNumber: number }) => r.prNumber)).toEqual([
      80, 81, 82,
    ]);
    expect(mock.state.comments.get(4)).toBeUndefined();
    expect(mock.state.comments.get(5)).toBeUndefined();
    expect(mock.state.comments.get(6)?.length).toBe(1);
    expect(mock.state.comments.get(6)?.[0]?.body).toContain('"gate": "distributed"');
    expect(getTelemetryQueueStatus(repo).pendingPrCount).toBe(0);

    // 4. Direct reconcileMergedPr entrypoint (for pr-listen.mjs):
    //    - epic/* updates PR evidence when distributedSummary provided, removes pending-pr, no issue comment
    //    - main emits gate: "distributed" with distributed_gate summary
    const distSummary = {
      findings_collected: 2,
      dispositions: { fix: 1, verify: 0, escalate: 0, defer: 1, drop: 0 },
      cycles_used: { ci_retries: 0, review_cycles: 1, total_pushes: 1 },
      open_items: 0,
      deferred_items: 1,
      exit_reason: "merged",
    };

    publishEvidence(
      {
        root: repo,
        prNumber: 83,
        canonicalIssue: 7,
        phase: "build",
        tier: "standard",
        noFlush: true,
      },
      { ghRunner: mock.runner },
    );
    const epicDirect = reconcileMergedPr(
      {
        root: repo,
        prNumber: 83,
        prInfo: {
          state: "MERGED",
          baseRefName: "epic/003-demo",
          mergedAt: "2026-12-09T15:05:00Z",
          mergeCommit: { oid: "e83" },
        },
        distributedSummary: distSummary,
      },
      { ghRunner: mock.runner },
    );
    expect(epicDirect.status).toBe("reconciled");
    expect(epicDirect.scope).toBe("epic");
    expect(mock.state.comments.get(7)).toBeUndefined();
    expect(mock.state.comments.get(83)?.at(-1)?.body).toContain("### Distributed Gate Listening");
    expect(fs.existsSync(path.join(stateDirs.pendingPrsDir, "pr-83.json"))).toBe(false);

    publishEvidence(
      {
        root: repo,
        prNumber: 84,
        canonicalIssue: 8,
        phase: "build",
        tier: "standard",
        noFlush: true,
      },
      { ghRunner: mock.runner },
    );
    const mainDirect = reconcileMergedPr(
      {
        root: repo,
        prNumber: 84,
        prInfo: {
          state: "MERGED",
          baseRefName: "main",
          mergedAt: "2026-12-09T15:06:00Z",
          mergeCommit: { oid: "m84" },
        },
        distributedSummary: distSummary,
      },
      { ghRunner: mock.runner },
    );
    expect(mainDirect.status).toBe("reconciled");
    expect(mainDirect.scope).toBe("main");
    expect(mock.state.comments.get(8)?.length).toBe(1);
    expect(mock.state.comments.get(8)?.[0]?.body).toContain('"distributed_gate"');
    expect(fs.existsSync(path.join(stateDirs.pendingPrsDir, "pr-84.json"))).toBe(false);

    // 5. Direct reconcileClosedPr cleans up pending-pr & unsent distributed queue items while preserving local telemetry
    publishEvidence(
      {
        root: repo,
        prNumber: 85,
        canonicalIssue: 9,
        phase: "build",
        tier: "standard",
        noFlush: true,
      },
      { ghRunner: mock.runner },
    );
    mock.state.offline = true;
    publishTelemetry(
      {
        root: repo,
        phase: "build",
        gate: "local",
        tier: "standard",
        issueNumber: 9,
        prNumber: 85,
        commitSha: "loc85",
      },
      { ghRunner: mock.runner },
    );
    publishTelemetry(
      {
        root: repo,
        phase: "build",
        gate: "distributed",
        tier: "standard",
        issueNumber: 9,
        prNumber: 85,
        commitSha: "dist85",
      },
      { ghRunner: mock.runner },
    );
    mock.state.offline = false;

    const closedDirect = reconcileClosedPr({ root: repo, prNumber: 85 });
    expect(closedDirect.status).toBe("reconciled");
    if (closedDirect.status !== "reconciled" || !("removedPendingPr" in closedDirect)) {
      throw new Error("Expected reconciled closedDirect result");
    }
    expect(closedDirect.removedPendingPr).toBe(true);
    expect(closedDirect.removedQueueItems).toBe(1);
    // Local telemetry item remains queued and flushes cleanly onto Issue #9
    const afterCloseFlush = flushQueue({ root: repo }, { ghRunner: mock.runner });
    expect(afterCloseFlush.flushed.length).toBe(1);
    expect(mock.state.comments.get(9)?.[0]?.body).toContain('"gate": "local"');

    // 6. Direct reconciliation preserves pending-pr tracker if epic/* evidence publish fails
    publishEvidence(
      {
        root: repo,
        prNumber: 87,
        canonicalIssue: 10,
        phase: "build",
        tier: "standard",
        noFlush: true,
      },
      { ghRunner: mock.runner },
    );
    mock.state.prs.set(87, { state: "MERGED", baseRefName: "epic/003-demo" });
    mock.state.failIssues?.add(87);
    expect(() =>
      reconcileMergedPr(
        {
          root: repo,
          prNumber: 87,
          prInfo: { state: "MERGED", baseRefName: "epic/003-demo" },
          distributedSummary: {
            findings_collected: 1,
            dispositions: { fix: 1, verify: 0, escalate: 0, defer: 0, drop: 0 },
            cycles_used: { ci_retries: 0, review_cycles: 1, total_pushes: 1 },
            open_items: 0,
            deferred_items: 0,
            exit_reason: "merged",
          },
        },
        { ghRunner: mock.runner },
      ),
    ).toThrow(/Distributed evidence publish returned status/);
    expect(fs.existsSync(path.join(stateDirs.pendingPrsDir, "pr-87.json"))).toBe(true);
    mock.state.failIssues?.delete(87);

    // 7. Direct reconciliation entrypoints respect active .flush.lock
    fs.mkdirSync(stateDirs.queueDir, { recursive: true });
    fs.writeFileSync(
      stateDirs.flushLockPath,
      JSON.stringify({
        pid: process.pid,
        token: "active",
        acquired_at: new Date().toISOString(),
        ttl_ms: 60000,
      }),
    );
    expect(reconcileMergedPr({ root: repo, prNumber: 86 }, { ghRunner: mock.runner }).status).toBe(
      "locked",
    );
    expect(reconcileClosedPr({ root: repo, prNumber: 86 }).status).toBe("locked");
  });

  it("checks off Work Item ### Tasks checklists on main build merges and surfaces worktree/main-sync doctor checks", () => {
    const repo = makeTempGitRepo();
    fs.writeFileSync(
      path.join(repo, "docs/sdlc/001-demo/work-items.json"),
      JSON.stringify(
        {
          work_items: [
            { id: "WI-1", github_issue: "#18" },
            { id: "WI-2", github_issue: "#19" },
          ],
        },
        null,
        2,
      ),
    );
    const mock = createGhMock({
      issues: [
        {
          number: 18,
          title: "[WI] One",
          url: "https://gh/18",
          body: "### Tasks\n- [ ] Task A\n- [ ] Task B\n\n### Notes\n- [ ] Keep unchecked outside Tasks\n",
        },
        {
          number: 19,
          title: "[WI] Two",
          url: "https://gh/19",
          body: "### Tasks\n- [ ] Task C\n",
        },
      ],
    });

    // epic/* merge does NOT check off Work Item checklists
    publishEvidence(
      {
        root: repo,
        prNumber: 90,
        canonicalIssue: 18,
        epicId: "001",
        slug: "demo",
        phase: "build",
        workItemId: "WI-1",
        tier: "standard",
        noFlush: true,
      },
      { ghRunner: mock.runner },
    );
    reconcileMergedPr(
      {
        root: repo,
        prNumber: 90,
        prInfo: { state: "MERGED", baseRefName: "epic/001-demo" },
      },
      { ghRunner: mock.runner },
    );
    expect(mock.state.issues[0]?.body).toContain("- [ ] Task A");

    // Consolidated Epic PR merge on main checks off all WIs from work-items.json
    // and stays non-fatal when one issue fails gh issue view
    mock.state.failIssues?.add(19);
    publishEvidence(
      {
        root: repo,
        prNumber: 91,
        canonicalIssue: 3,
        epicId: "001",
        slug: "demo",
        phase: "build",
        tier: "standard",
        noFlush: true,
      },
      { ghRunner: mock.runner },
    );
    const epicMergeRes = reconcileMergedPr(
      {
        root: repo,
        prNumber: 91,
        prInfo: {
          state: "MERGED",
          baseRefName: "main",
          mergedAt: "2026-12-09T16:00:00Z",
          mergeCommit: { oid: "m91" },
        },
      },
      { ghRunner: mock.runner },
    );
    expect(epicMergeRes.checkedOffIssues).toEqual([18]);
    expect(mock.state.issues[0]?.body).toContain("- [x] Task A");
    expect(mock.state.issues[0]?.body).toContain("- [x] Task B");
    expect(mock.state.issues[0]?.body).toContain("- [ ] Keep unchecked outside Tasks");
    expect(mock.state.issues[1]?.body).toContain("- [ ] Task C");

    mock.state.failIssues?.delete(19);
    expect(
      checkOffWorkItemChecklists(
        { root: repo, repo: "richardkabiling/loop-studio", targetIssue: 19, workItemId: "WI-2" },
        { ghRunner: mock.runner },
      ),
    ).toEqual([19]);
    expect(mock.state.issues[1]?.body).toContain("- [x] Task C");

    // doctor.mjs worktree hygiene & local main vs origin/main checks
    const staleDir = path.join(repo, ".loop-studio", "worktrees", "wi-stale");
    fs.mkdirSync(staleDir, { recursive: true });
    expect(formatWorktreeDoctorCheck(repo).ok).toBe(false);
    expect(formatWorktreeDoctorCheck(repo).detail).toContain("wi-stale");
    fs.rmSync(staleDir, { recursive: true, force: true });
    expect(formatWorktreeDoctorCheck(repo).ok).toBe(true);

    const aheadRunner = (args: string[]) => {
      if (args[0] === "rev-list") return { status: 0, stdout: "3\n", stderr: "" };
      return { status: 0, stdout: "ok\n", stderr: "" };
    };
    const syncWarn = formatMainSyncDoctorCheck(repo, { gitRunner: aheadRunner });
    expect(syncWarn.ok).toBe(false);
    expect(syncWarn.detail).toContain("3 unpushed local commit(s)");

    const inSyncRunner = (args: string[]) => {
      if (args[0] === "rev-list") return { status: 0, stdout: "0\n", stderr: "" };
      return { status: 0, stdout: "ok\n", stderr: "" };
    };
    expect(formatMainSyncDoctorCheck(repo, { gitRunner: inSyncRunner }).ok).toBe(true);
  });
});
