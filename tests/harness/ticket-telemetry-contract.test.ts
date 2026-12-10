import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { lintSecrets } from "../../harness/scripts/lint-secrets.mjs";
import {
  CANONICAL_SECRET_PATTERNS,
  HYGIENE_EXIT_CODE,
  TELEMETRY_SCHEMA_V1,
  scanPayloadForHygiene,
  validateTelemetryRecord,
} from "../../harness/scripts/telemetry-hygiene.mjs";
import {
  PR_EVIDENCE_MARKER,
  PreApprovalError,
  buildMilestoneId,
  loadTelemetryConfig,
  publishEvidence,
  publishTelemetry,
  resolveCanonicalTarget,
  telemetryMarkerFor,
  updateIssueStatus,
} from "../../harness/scripts/ticket-telemetry.mjs";

const tmpDirs: string[] = [];

function makeTempRepo(loopYaml = "harness:\n  repo: richardkabiling/loop-studio\n"): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "loop-telemetry-"));
  tmpDirs.push(dir);
  fs.writeFileSync(path.join(dir, "loop.yaml"), loopYaml, "utf8");
  return dir;
}

function writeJson(dir: string, name: string, data: unknown): string {
  const filePath = path.join(dir, name);
  fs.writeFileSync(filePath, JSON.stringify(data), "utf8");
  return filePath;
}

function writeArtifact(dir: string, rel: string, status: string, body = "# Doc\n"): string {
  const filePath = path.join(dir, rel);
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(
    filePath,
    `---\nepic_id: '001'\nslug: 'demo'\ngithub_epic: '#3'\nstatus: ${status}\n---\n${body}`,
    "utf8",
  );
  return rel;
}

afterEach(() => {
  while (tmpDirs.length > 0) {
    const dir = tmpDirs.pop();
    if (dir && fs.existsSync(dir)) fs.rmSync(dir, { recursive: true, force: true });
  }
});

function createStubGhRunner() {
  const calls: Array<{ args: string[]; input?: string }> = [];
  const commentsByIssue = new Map<number, Array<{ id: number; body: string; html_url: string }>>();
  let nextId = 100;

  const runner = (args: string[], opts: { input?: string } = {}) => {
    calls.push({ args, ...(opts.input !== undefined ? { input: opts.input } : {}) });
    const methodIdx = args.indexOf("--method");
    const method = methodIdx >= 0 ? args[methodIdx + 1] : "GET";
    const endpoint = args.find((a) => a.startsWith("repos/")) || "";

    if (method === "GET") {
      const m = endpoint.match(/^repos\/[^/]+\/[^/]+\/issues\/(\d+)\/comments$/);
      if (!m) return { status: 1, stdout: "", stderr: `unknown GET ${endpoint}` };
      const list = commentsByIssue.get(Number(m[1])) || [];
      const pages = list.length > 1 ? [list.slice(0, 1), list.slice(1)] : [list];
      return { status: 0, stdout: JSON.stringify(pages), stderr: "" };
    }
    if (method === "POST") {
      const m = endpoint.match(/^repos\/[^/]+\/[^/]+\/issues\/(\d+)\/comments$/);
      if (!m) return { status: 1, stdout: "", stderr: `unknown POST ${endpoint}` };
      const num = Number(m[1]);
      const id = ++nextId;
      const created = {
        id,
        body: JSON.parse(opts.input || "{}").body,
        html_url: `https://github.com/richardkabiling/loop-studio/issues/${num}#issuecomment-${id}`,
      };
      const list = commentsByIssue.get(num) || [];
      list.push(created);
      commentsByIssue.set(num, list);
      return { status: 0, stdout: JSON.stringify(created), stderr: "" };
    }
    if (method === "PATCH") {
      const m = endpoint.match(/^repos\/[^/]+\/[^/]+\/issues\/comments\/(\d+)$/);
      if (!m) return { status: 1, stdout: "", stderr: `unknown PATCH ${endpoint}` };
      const commentId = Number(m[1]);
      const nextBody = JSON.parse(opts.input || "{}").body;
      for (const list of commentsByIssue.values()) {
        const hit = list.find((c) => c.id === commentId);
        if (hit) {
          hit.body = nextBody;
          return { status: 0, stdout: JSON.stringify(hit), stderr: "" };
        }
      }
      return { status: 1, stdout: "", stderr: `comment ${commentId} not found` };
    }
    return { status: 1, stdout: "", stderr: `unsupported ${method}` };
  };

  return { runner, calls, commentsByIssue };
}

describe("telemetry-hygiene & JSON v1 schema contract (AC-010, AC-011)", () => {
  it("shares canonical secret patterns with lint:secrets and blocks secrets without echoing values", () => {
    expect(CANONICAL_SECRET_PATTERNS.length).toBeGreaterThanOrEqual(4);
    expect(HYGIENE_EXIT_CODE).toBe(3);

    const fakeGh = ["ghp", "A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8"].join("_");
    const fakeJwt = [
      "Bearer",
      "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.sig1234567890",
    ].join(" ");
    const fakeAws = ["AKIA", "0123456789ABCDEF"].join("");
    const fakePem = ["-----BEGIN", "PRIVATE KEY-----"].join(" ");
    const fakeEnv = ["GITHUB_TOKEN=", "x9Y8z7W6v5U4t3S2r1Q0"].join("");

    const res = scanPayloadForHygiene({
      note: `leaked ${fakeGh}`,
      nested: { auth: fakeJwt, aws: fakeAws, pem: fakePem, env: fakeEnv },
    });

    expect(res.ok).toBe(false);
    expect(res.violations.length).toBeGreaterThanOrEqual(5);
    const out = JSON.stringify(res.violations);
    for (const secret of [fakeGh, fakeAws, "eyJhbGciOiJIUzI1NiJ9", "x9Y8z7W6v5U4t3S2r1Q0"]) {
      expect(out).not.toContain(secret);
    }
    expect(res.violations.map((v: { field: string }) => v.field)).toEqual(
      expect.arrayContaining(["note", "nested.aws", "nested.env"]),
    );

    const tmp = makeTempRepo();
    fs.writeFileSync(path.join(tmp, "sample.txt"), `token=${fakeGh}\n`, "utf8");
    expect(lintSecrets(tmp).errors.some((e: string) => e.includes("GitHub token"))).toBe(true);
  });

  it("blocks machine-local user paths, raw diffs, JSONL trace dumps, and byte-cap breaches", () => {
    const pathRes = scanPayloadForHygiene({
      links: { artifact_path: ["", "home", "alice", "repo", "intent.md"].join("/") },
      deferred_items: [
        ["", "Users", "bob", "work", "file.ts"].join("/"),
        ["C:", "Users", "carol", "repo", "file.ts"].join("\\"),
      ],
    });
    expect(pathRes.ok).toBe(false);
    expect(pathRes.violations.some((v: { rule: string }) => v.rule.includes("user_path"))).toBe(
      true,
    );

    const diffRes = scanPayloadForHygiene({
      summary: "diff --git a/foo.ts b/foo.ts\n@@ -1,3 +1,4 @@\n+added",
    });
    expect(diffRes.ok).toBe(false);
    expect(diffRes.violations.some((v: { rule: string }) => v.rule.includes("raw_diff"))).toBe(
      true,
    );

    const jsonl = [1, 2, 3]
      .map((n) => `{"timestamp":"2026-12-09T00:00:0${n}Z","latencyMs":120,"answers":{"a":${n}}}`)
      .join("\n");
    const traceRes = scanPayloadForHygiene({ raw: jsonl });
    expect(traceRes.ok).toBe(false);
    expect(traceRes.violations.some((v: { rule: string }) => v.rule.includes("jsonl_trace"))).toBe(
      true,
    );

    const sizeRes = scanPayloadForHygiene(
      { ok: true },
      { renderedMarkdown: "x".repeat(500), maxBytes: 256 },
    );
    expect(sizeRes.ok).toBe(false);
    expect(
      sizeRes.violations.some((v: { rule: string }) => v.rule === "max_comment_bytes_exceeded"),
    ).toBe(true);
  });

  it("validates JSON v1 telemetry schema with required correlation IDs", () => {
    expect(TELEMETRY_SCHEMA_V1.properties.schema_version.const).toBe("1.0");
    const valid = {
      schema_version: "1.0",
      milestone_id: "epic-001:build:WI-1:local:a1b2c3d4",
      timestamp: "2026-12-09T12:00:00.000Z",
      epic_id: "001",
      slug: "ticket-telemetry",
      phase: "build",
      gate: "local",
      tier: "standard",
      target: "harness-runtime",
      work_item_id: "WI-1",
      canonical_target: { kind: "issue", number: 4 },
      links: {
        artifact_path: "docs/sdlc/001-ticket-telemetry/plan.md",
        pr_number: 12,
        commit_sha: "abc1234",
      },
      environment: {
        tool: "agy",
        models: { session: "m", reviewers: ["r"], triage: "jev-latest" },
      },
      deterministic_checks: { status: "pass", commands: ["npm run check:tier0"], retries: 0 },
      lens_review: { rounds_used: 1, lenses: ["l1"], reviewer_models: ["r"], findings_total: 1 },
      triage: {
        mode: "primary",
        jev_model: "jev-latest",
        jev_settled: 1,
        sys2_judged: 0,
        avg_latency_ms: 300,
        warnings: 0,
        fallback_reason: null,
        dispositions: { fix: 1, verify: 0, escalate: 0, defer: 0, drop: 0 },
      },
      system1_guards: {
        tier_check: "n/a",
        proportionality_guard: "n/a",
        test_guard: {
          verdict: "allow",
          model: "jev-latest",
          latency_ms: 210,
          fallback_reason: null,
        },
      },
      timing_and_usage: {
        duration_ms: null,
        input_tokens: null,
        output_tokens: null,
        unavailable_reason: "not_exposed_by_host_tool",
      },
      deferred_items: [],
      approval: { status: "approved", gate: "local", timestamp: "2026-12-09T12:00:00.000Z" },
    };

    expect(validateTelemetryRecord(valid)).toEqual({ ok: true, errors: [] });
    expect(validateTelemetryRecord({ ...valid, distributed_gate: null })).toEqual({
      ok: true,
      errors: [],
    });
    const distGate = {
      findings_collected: 3,
      dispositions: { fix: 2, verify: 0, escalate: 0, defer: 1, drop: 0 },
      cycles_used: { ci_retries: 1, review_cycles: 1, total_pushes: 2 },
      open_items: 0,
      deferred_items: 1,
      exit_reason: "merged",
    };
    expect(
      validateTelemetryRecord({ ...valid, gate: "distributed", distributed_gate: distGate }),
    ).toEqual({ ok: true, errors: [] });
    expect(
      validateTelemetryRecord({
        ...valid,
        distributed_gate: { ...distGate, extra_field: true },
      }).ok,
    ).toBe(false);
    expect(
      validateTelemetryRecord({
        ...valid,
        distributed_gate: { findings_collected: 1 },
      }).ok,
    ).toBe(false);

    const distHygiene = scanPayloadForHygiene({
      ...valid,
      distributed_gate: {
        ...distGate,
        exit_reason: `leaked ${["ghp", "A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8"].join("_")}`,
      },
    });
    expect(distHygiene.ok).toBe(false);
    expect(distHygiene.exitCode).toBe(HYGIENE_EXIT_CODE);

    expect(validateTelemetryRecord({ ...valid, schema_version: "2.0", milestone_id: "" }).ok).toBe(
      false,
    );
  });
});

describe("ticket-telemetry config, routing, ingestion, publish & evidence (AC-001..AC-003, AC-005, AC-006, AC-009..AC-011)", () => {
  it("loads loop.yaml telemetry defaults/overrides and enforces canonical routing precedence", () => {
    const tmp = makeTempRepo("harness:\n  repo: owner/demo\n");
    const defaults = loadTelemetryConfig(tmp);
    expect(defaults.max_telemetry_comment_bytes).toBe(16384);
    expect(defaults.max_evidence_comment_bytes).toBe(24576);
    expect(defaults.queue_dir).toBe(".loop-studio/publish-queue");
    expect(defaults.pending_prs_dir).toBe(".loop-studio/pending-prs");

    fs.writeFileSync(
      path.join(tmp, "loop.yaml"),
      "telemetry:\n  max_telemetry_comment_bytes: 8192\n  max_evidence_comment_bytes: 12000\n",
    );
    expect(loadTelemetryConfig(tmp).max_telemetry_comment_bytes).toBe(8192);

    // Issue-first precedence (even with PR), PR fallback, standalone improve skip
    expect(
      resolveCanonicalTarget({ phase: "design", issueNumber: 3, prNumber: 14 }).target,
    ).toEqual({ kind: "issue", number: 3 });
    expect(
      resolveCanonicalTarget({ phase: "build", issueNumber: null, prNumber: 19 }).target,
    ).toEqual({ kind: "pr", number: 19 });
    expect(resolveCanonicalTarget({ phase: "improve", issueNumber: null, prNumber: null })).toEqual(
      { status: "skipped", reason: "standalone_improve", target: null },
    );
  });

  it("ingests gate JSON fixtures with 3-state encoding, handles System-2 fallback, and rejects malformed JSON or drafts", () => {
    const tmp = makeTempRepo();
    const approvedRel = writeArtifact(tmp, "docs/sdlc/001-demo/intent.md", "approved");
    const draftRel = writeArtifact(tmp, "docs/sdlc/001-demo/draft.md", "draft");
    const jevPath = writeJson(tmp, "jev.json", {
      mode: "primary",
      model: "jev-latest",
      avgLatencyMs: 280,
      warningCount: 1,
      fallbackReason: null,
      settled: [
        { id: "F-1", disposition: "fix" },
        { id: "F-2", disposition: "defer" },
      ],
      escalated: [],
    });
    const routePath = writeJson(tmp, "route.json", {
      summary: {
        total: 2,
        jevSettled: 2,
        sys2Judged: 0,
        jevModel: "jev-latest",
        jevAvgLatencyMs: 280,
        fallbackReason: null,
        byDisposition: { fix: 1, defer: 1 },
      },
      judgments: [],
    });
    const testGuardPath = writeJson(tmp, "test-guard.json", {
      verdict: "allow",
      filesChecked: 1,
      model: "jev-latest",
      avgLatencyMs: 190,
      fallbackReason: null,
      results: [],
    });
    const tierCheckPath = writeJson(tmp, "tier.json", {
      verdict: "allow",
      matchedFloors: [],
      pStandard: 0.1,
      model: "jev-latest",
      latencyMs: 140,
      fallbackReason: null,
    });
    const propGuardPath = writeJson(tmp, "prop.json", {
      verdict: "warn",
      structuralSummary: { files: 1 },
      deterministicSignals: [],
      model: "jev-latest",
      latencyMs: 220,
      fallbackReason: null,
    });
    const sys2RoutePath = writeJson(tmp, "sys2.json", {
      summary: {
        total: 2,
        jevSettled: 0,
        sys2Judged: 2,
        jevModel: null,
        jevAvgLatencyMs: 0,
        fallbackReason: "missing_api_key",
        byDisposition: { fix: 1, drop: 1 },
      },
    });
    const checksPath = writeJson(tmp, "checks.json", {
      status: "pass",
      commands: ["npm run check:tier0"],
      retries: 0,
    });

    const { runner, calls } = createStubGhRunner();

    // Standard build: tier_check & proportionality_guard = "n/a", test_guard ingested, timing = null
    const std = publishTelemetry(
      {
        root: tmp,
        epicId: "001",
        slug: "demo",
        phase: "build",
        gate: "local",
        tier: "standard",
        target: "harness-runtime",
        workItemId: "WI-1",
        issueNumber: 4,
        prNumber: 22,
        commitSha: "deadbeef",
        artifactPath: approvedRel,
        tool: "agy",
        roundsUsed: 1,
        jevResultPath: jevPath,
        routeResultPath: routePath,
        guardResultPaths: [testGuardPath],
        checksJsonPath: checksPath,
        dryRun: true,
      },
      { ghRunner: runner },
    );
    const stdRec = std.record;
    if (!stdRec || typeof stdRec.triage !== "object" || !stdRec.triage) {
      throw new Error("Expected standard record");
    }
    expect(stdRec.canonical_target).toEqual({ kind: "issue", number: 4 });
    expect(stdRec.links.pr_number).toBe(22);
    expect(stdRec.system1_guards.tier_check).toBe("n/a");
    expect(stdRec.system1_guards.proportionality_guard).toBe("n/a");
    expect(stdRec.system1_guards.test_guard.verdict).toBe("allow");
    expect(stdRec.triage.dispositions).toEqual({
      fix: 1,
      verify: 0,
      escalate: 0,
      defer: 1,
      drop: 0,
    });
    expect(stdRec.timing_and_usage.duration_ms).toBeNull();
    expect(stdRec.timing_and_usage.unavailable_reason).toBe("not_exposed_by_host_tool");

    // Routine build: ingests tier-check + proportionality-guard + System-2 fallback route, sanitizes "--"
    const rtn = publishTelemetry(
      {
        root: tmp,
        phase: "build",
        gate: "local",
        tier: "routine",
        branch: "fix/foo--bar",
        prNumber: 88,
        rev: "r1--2",
        routeResultPath: sys2RoutePath,
        guardResultPaths: [tierCheckPath, propGuardPath],
        dryRun: true,
      },
      { ghRunner: runner },
    );
    const rtnRec = rtn.record;
    if (!rtnRec || typeof rtnRec.triage !== "object" || !rtnRec.triage) {
      throw new Error("Expected routine record");
    }
    expect(rtnRec.milestone_id).not.toContain("--");
    expect(rtnRec.system1_guards.tier_check.verdict).toBe("allow");
    expect(rtnRec.system1_guards.proportionality_guard.verdict).toBe("warn");
    expect(rtnRec.triage.sys2_judged).toBe(2);
    expect(rtnRec.triage.fallback_reason).toBe("missing_api_key");

    // Draft, missing, non-existent, frontmatter-less, traversal, symlink-escape artifacts & malformed JSON fail closed
    expect(() =>
      publishTelemetry(
        { root: tmp, phase: "intent", gate: "local", tier: "standard", artifactPath: draftRel },
        { ghRunner: runner },
      ),
    ).toThrow(/draft|approved/i);
    expect(() =>
      publishTelemetry(
        { root: tmp, phase: "intent", gate: "local", tier: "standard", issueNumber: 3 },
        { ghRunner: runner },
      ),
    ).toThrow(/without an approved --artifact/i);
    expect(() =>
      publishTelemetry(
        {
          root: tmp,
          phase: "plan",
          gate: "local",
          tier: "standard",
          issueNumber: 3,
          artifactPath: "docs/sdlc/001-demo/missing.md",
        },
        { ghRunner: runner },
      ),
    ).toThrow(/does not exist/i);
    const noFmRel = "docs/sdlc/001-demo/no-fm.md";
    fs.writeFileSync(path.join(tmp, noFmRel), "# No frontmatter\n", "utf8");
    expect(() =>
      publishTelemetry(
        {
          root: tmp,
          phase: "design",
          gate: "local",
          tier: "standard",
          issueNumber: 3,
          artifactPath: noFmRel,
        },
        { ghRunner: runner },
      ),
    ).toThrow(/missing YAML frontmatter/i);

    const outsideDir = makeTempRepo();
    const outsideFile = path.join(outsideDir, "secret.md");
    fs.writeFileSync(outsideFile, "---\nstatus: approved\n---\n# External\n", "utf8");
    const symlinkRel = "docs/sdlc/001-demo/escape-link.md";
    fs.symlinkSync(outsideFile, path.join(tmp, symlinkRel));
    expect(() =>
      publishTelemetry(
        {
          root: tmp,
          phase: "intent",
          gate: "local",
          tier: "standard",
          issueNumber: 3,
          artifactPath: "../outside.md",
        },
        { ghRunner: runner },
      ),
    ).toThrow(/escapes repository root/i);
    expect(() =>
      publishTelemetry(
        {
          root: tmp,
          phase: "intent",
          gate: "local",
          tier: "standard",
          issueNumber: 3,
          artifactPath: symlinkRel,
        },
        { ghRunner: runner },
      ),
    ).toThrow(/symlink escapes repository root/i);

    const badJson = path.join(tmp, "bad.json");
    fs.writeFileSync(badJson, "{bad");
    expect(() =>
      publishTelemetry(
        {
          root: tmp,
          phase: "build",
          gate: "local",
          tier: "standard",
          issueNumber: 4,
          jevResultPath: badJson,
        },
        { ghRunner: runner },
      ),
    ).toThrow(/Invalid JSON/i);
    expect(calls.length).toBe(0);
  });

  it("upserts telemetry comments idempotently on retry, appends on revision/gate change, and skips standalone improve", () => {
    const tmp = makeTempRepo();
    const rel = writeArtifact(tmp, "docs/sdlc/001-demo/intent.md", "approved", "# v1\n");
    const { runner, calls, commentsByIssue } = createStubGhRunner();

    const first = publishTelemetry(
      {
        root: tmp,
        phase: "intent",
        gate: "local",
        tier: "standard",
        artifactPath: rel,
        commitSha: "111",
      },
      { ghRunner: runner },
    );
    if (!first.record) throw new Error("Expected first.record");
    expect(first.action).toBe("created");
    expect(commentsByIssue.get(3)?.[0]?.body).toContain(
      telemetryMarkerFor(first.record.milestone_id),
    );
    expect(commentsByIssue.get(3)?.[0]?.body).toContain(
      "<summary>Structured Telemetry (JSON v1)</summary>",
    );

    // Retry same state -> PATCH in place
    const retry = publishTelemetry(
      {
        root: tmp,
        phase: "intent",
        gate: "local",
        tier: "standard",
        artifactPath: rel,
        commitSha: "111",
      },
      { ghRunner: runner },
    );
    expect(retry.action).toBe("updated");
    expect(commentsByIssue.get(3)?.length).toBe(1);

    // Revised artifact -> POST 2nd chronological comment
    writeArtifact(tmp, "docs/sdlc/001-demo/intent.md", "approved", "# v2\n");
    const revised = publishTelemetry(
      {
        root: tmp,
        phase: "intent",
        gate: "local",
        tier: "standard",
        artifactPath: rel,
        commitSha: "222",
      },
      { ghRunner: runner },
    );
    expect(revised.action).toBe("created");
    expect(revised.record?.milestone_id).not.toBe(first.record.milestone_id);
    expect(commentsByIssue.get(3)?.length).toBe(2);

    // Distributed gate for spec PR -> POST 3rd comment on Issue #3
    const dist = publishTelemetry(
      {
        root: tmp,
        phase: "intent",
        gate: "distributed",
        tier: "standard",
        prNumber: 10,
        artifactPath: rel,
      },
      { ghRunner: runner },
    );
    if (!dist.record) throw new Error("Expected dist.record");
    expect(dist.action).toBe("created");
    expect(dist.record.milestone_id).toBe(
      buildMilestoneId({ epicId: "001", phase: "intent", gate: "distributed", prNumber: 10 }),
    );
    expect(dist.record.lens_review).toBe("n/a");
    expect(commentsByIssue.get(3)?.length).toBe(3);

    // Standalone improve skips cleanly with zero additional gh calls
    const countBefore = calls.length;
    expect(
      publishTelemetry(
        { root: tmp, phase: "improve", gate: "local", tier: "routine" },
        { ghRunner: runner },
      ),
    ).toEqual({ status: "skipped", reason: "standalone_improve" });
    expect(calls.length).toBe(countBefore);
  });

  it("upserts managed PR review evidence without telemetry markers and blocks hygiene violations", () => {
    const tmp = makeTempRepo();
    const { runner, calls, commentsByIssue } = createStubGhRunner();

    const first = publishEvidence(
      {
        root: tmp,
        prNumber: 42,
        canonicalIssue: 4,
        acVerifications: [{ acId: "AC-001", verification: "vitest | pass" }],
        deterministicChecks: ["npm run check:tier0 (pass)"],
        guardOutcomes: ["jev-test-guard: allow"],
        lensSummary: "Round 1 clean",
        deferredItems: [],
        proofRefs: ["Not applicable"],
      },
      { ghRunner: runner },
    );
    const body = commentsByIssue.get(42)?.[0]?.body || "";
    expect(first.action).toBe("created");
    expect(body.startsWith(PR_EVIDENCE_MARKER)).toBe(true);
    expect(body).toContain("Canonical Telemetry Issue:** #4");
    expect(body).toContain("vitest \\| pass");
    expect(body).not.toContain("<!-- loop-studio:telemetry");
    expect(body).not.toContain("Structured Telemetry (JSON v1)");

    const second = publishEvidence(
      { root: tmp, prNumber: 42, canonicalIssue: 4, lensSummary: "Round 2 clean" },
      { ghRunner: runner },
    );
    expect(second.action).toBe("updated");
    expect(commentsByIssue.get(42)?.length).toBe(1);

    const beforeBlock = calls.length;
    const fakeSecret = ["ghp", "Z9y8X7w6V5u4T3s2R1q0P9o8N7m6L5k4J3i2"].join("_");
    const blocked = publishEvidence(
      { root: tmp, prNumber: 42, acVerifications: [{ acId: "AC-010", verification: fakeSecret }] },
      { ghRunner: runner },
    );
    expect(blocked.status).toBe("hygiene_blocked");
    expect(blocked.exitCode).toBe(HYGIENE_EXIT_CODE);
    expect(JSON.stringify(blocked.violations)).not.toContain(fakeSecret);
    expect(calls.length).toBe(beforeBlock);
  });

  it("handles CLI exit code 3 on hygiene failure and clean --dry-run for publish & evidence", () => {
    const fakeSecret = ["AKIA", "9999888877776666"].join("");
    const badCli = spawnSync(
      process.execPath,
      [
        "harness/scripts/ticket-telemetry.mjs",
        "publish",
        "--phase",
        "build",
        "--gate",
        "local",
        "--tier",
        "routine",
        "--pr",
        "77",
        "--deferred",
        `leak ${fakeSecret}`,
        "--dry-run",
      ],
      { encoding: "utf8" },
    );
    expect(badCli.status).toBe(HYGIENE_EXIT_CODE);
    expect(badCli.stderr).not.toContain(fakeSecret);

    const goodPub = spawnSync(
      process.execPath,
      [
        "harness/scripts/ticket-telemetry.mjs",
        "publish",
        "--phase",
        "build",
        "--gate",
        "local",
        "--tier",
        "routine",
        "--pr",
        "77",
        "--commit",
        "abc1234",
        "--dry-run",
      ],
      { encoding: "utf8" },
    );
    expect(goodPub.status).toBe(0);
    const pubJson = JSON.parse(goodPub.stdout);
    expect(pubJson.record.schema_version).toBe("1.0");
    expect(pubJson.record.system1_guards.tier_check).toBeNull();

    const goodEv = spawnSync(
      process.execPath,
      [
        "harness/scripts/ticket-telemetry.mjs",
        "evidence",
        "--pr",
        "77",
        "--ac",
        "AC-002=verified",
        "--dry-run",
      ],
      { encoding: "utf8" },
    );
    expect(goodEv.status).toBe(0);
    expect(JSON.parse(goodEv.stdout).body).toContain(PR_EVIDENCE_MARKER);
  });

  it("supports optional distributed_gate summary on publish and ### Distributed Gate Listening on evidence within 24,576-byte cap", () => {
    const tmp = makeTempRepo();
    const { runner, commentsByIssue } = createStubGhRunner();
    const summaryPath = writeJson(tmp, "dist-summary.json", {
      findings_collected: 4,
      dispositions: { fix: 2, verify: 1, escalate: 0, defer: 1, drop: 0 },
      cycles_used: { ci_retries: 1, review_cycles: 1, total_pushes: 2 },
      open_items: 0,
      deferred_items: 1,
      exit_reason: "merged",
    });

    const pub = publishTelemetry(
      {
        root: tmp,
        phase: "build",
        gate: "distributed",
        tier: "standard",
        issueNumber: 4,
        prNumber: 88,
        commitSha: "deadbeef",
        distributedSummaryPath: summaryPath,
      },
      { ghRunner: runner },
    );
    expect(pub.status).toBe("published");
    expect(pub.record?.distributed_gate).toEqual({
      findings_collected: 4,
      dispositions: { fix: 2, verify: 1, escalate: 0, defer: 1, drop: 0 },
      cycles_used: { ci_retries: 1, review_cycles: 1, total_pushes: 2 },
      open_items: 0,
      deferred_items: 1,
      exit_reason: "merged",
    });
    expect(commentsByIssue.get(4)?.[0]?.body).toContain("Distributed Gate");

    const ev = publishEvidence(
      {
        root: tmp,
        prNumber: 88,
        canonicalIssue: 4,
        distributedSummaryPath: summaryPath,
      },
      { ghRunner: runner },
    );
    expect(ev.status).toBe("published");
    expect(ev.body).toContain(PR_EVIDENCE_MARKER);
    expect(ev.body).toContain("### Distributed Gate Listening");
    expect(ev.body).toContain("merged");
    expect(ev.body).not.toContain("<!-- loop-studio:telemetry");

    // Oversized distributed summary fails closed with exit code 3
    const oversized = publishEvidence(
      {
        root: tmp,
        prNumber: 88,
        distributedSummary: {
          findings_collected: 1,
          dispositions: { fix: 0, verify: 0, escalate: 0, defer: 1, drop: 0 },
          cycles_used: { ci_retries: 0, review_cycles: 0, total_pushes: 0 },
          open_items: 0,
          deferred_items: ["x".repeat(25000)],
          exit_reason: "merged",
        },
      },
      { ghRunner: runner },
    );
    expect(oversized.status).toBe("hygiene_blocked");
    expect(oversized.exitCode).toBe(HYGIENE_EXIT_CODE);

    // CLI --distributed-summary works for both publish and evidence
    const cliPub = spawnSync(
      process.execPath,
      [
        "harness/scripts/ticket-telemetry.mjs",
        "publish",
        "--phase",
        "build",
        "--gate",
        "distributed",
        "--tier",
        "standard",
        "--pr",
        "88",
        "--distributed-summary",
        summaryPath,
        "--dry-run",
      ],
      { encoding: "utf8" },
    );
    expect(cliPub.status).toBe(0);
    expect(JSON.parse(cliPub.stdout).record.distributed_gate.exit_reason).toBe("merged");

    const cliEv = spawnSync(
      process.execPath,
      [
        "harness/scripts/ticket-telemetry.mjs",
        "evidence",
        "--pr",
        "88",
        "--distributed-summary",
        summaryPath,
        "--dry-run",
      ],
      { encoding: "utf8" },
    );
    expect(cliEv.status).toBe(0);
    expect(JSON.parse(cliEv.stdout).body).toContain("### Distributed Gate Listening");
  });

  it("supports plan_authorized in TELEMETRY_SCHEMA_V1 and enforces fail-closed exit-2/exit-3 guards on publish & status", () => {
    expect(TELEMETRY_SCHEMA_V1.properties.schema_version.const).toBe("1.0");
    expect(TELEMETRY_SCHEMA_V1.properties.approval.properties.status.enum).toContain(
      "plan_authorized",
    );

    const tmp = makeTempRepo();
    const runner = () => ({ status: 0, stdout: "[]", stderr: "" });
    const epicDir = path.join(tmp, "docs", "sdlc", "004-demo");
    fs.mkdirSync(epicDir, { recursive: true });
    const planPath = path.join(epicDir, "plan.md");
    fs.writeFileSync(planPath, "---\nepic_id: '004'\nstatus: draft\n---\n# Plan\n", "utf8");

    expect(() =>
      publishTelemetry(
        {
          root: tmp,
          phase: "build",
          gate: "local",
          tier: "standard",
          issueNumber: 34,
          approvalStatus: "plan_authorized",
          planPath: "docs/sdlc/004-demo/plan.md",
          dryRun: true,
        },
        { ghRunner: runner },
      ),
    ).toThrow(PreApprovalError);

    expect(() =>
      updateIssueStatus(
        {
          root: tmp,
          issueNumber: 34,
          state: "in_progress",
          approvalStatus: "plan_authorized",
          planPath: "docs/sdlc/004-demo/plan.md",
          dryRun: true,
        },
        { ghRunner: runner },
      ),
    ).toThrow(PreApprovalError);

    fs.writeFileSync(planPath, "---\nepic_id: '004'\nstatus: approved\n---\n# Plan\n", "utf8");

    expect(() =>
      publishTelemetry(
        {
          root: tmp,
          phase: "plan",
          gate: "local",
          tier: "standard",
          issueNumber: 34,
          artifactPath: "docs/sdlc/004-demo/plan.md",
          approvalStatus: "plan_authorized",
          dryRun: true,
        },
        { ghRunner: runner },
      ),
    ).toThrow(PreApprovalError);

    expect(() =>
      updateIssueStatus(
        {
          root: tmp,
          issueNumber: 34,
          state: "in_progress",
          tier: "routine",
          approvalStatus: "plan_authorized",
          planPath: "docs/sdlc/004-demo/plan.md",
          dryRun: true,
        },
        { ghRunner: runner },
      ),
    ).toThrow(PreApprovalError);

    const pubOk = publishTelemetry(
      {
        root: tmp,
        phase: "build",
        gate: "local",
        tier: "standard",
        epicId: "004",
        slug: "demo",
        workItemId: "WI-4",
        issueNumber: 34,
        approvalStatus: "plan_authorized",
        planPath: "docs/sdlc/004-demo/plan.md",
        dryRun: true,
      },
      { ghRunner: runner },
    );
    expect(pubOk.status).toBe("dry_run");
    expect(pubOk.record?.approval.status).toBe("plan_authorized");

    const statusOk = updateIssueStatus(
      {
        root: tmp,
        issueNumber: 34,
        state: "in_progress",
        approvalStatus: "plan_authorized",
        planPath: "docs/sdlc/004-demo/plan.md",
        dryRun: true,
      },
      { ghRunner: runner },
    );
    expect(statusOk.status).toBe("dry_run");
    expect(statusOk.addedLabels).toEqual(["status:in-progress"]);

    const statusLeaky = updateIssueStatus(
      {
        root: tmp,
        issueNumber: 34,
        state: "in_progress",
        note: "leaked /home/alice/secret/file.txt",
        dryRun: true,
      },
      { ghRunner: runner },
    );
    expect(statusLeaky.status).toBe("hygiene_blocked");
    expect(statusLeaky.exitCode).toBe(HYGIENE_EXIT_CODE);
  });

  it("validates --pr-scope and --base against branch_mode and rolls up epic-to-main receipt evidence", () => {
    const tmp = makeTempRepo();
    const runner = () => ({ status: 0, stdout: "[]", stderr: "" });
    const epicDir = path.join(tmp, "docs", "sdlc", "004-demo");
    fs.mkdirSync(epicDir, { recursive: true });
    fs.writeFileSync(
      path.join(epicDir, "work-items.json"),
      JSON.stringify({
        epic_id: "004",
        slug: "demo",
        github_epic: "#28",
        branch_mode: "epic",
        epic_branch: "epic/28-demo",
        work_items: [
          {
            id: "WI-1",
            title: "First",
            target: "harness-runtime",
            github_issue: "#31",
            depends_on: [],
            ac_ids: ["AC-001"],
            owned_paths: ["a.ts"],
          },
        ],
      }),
      "utf8",
    );

    expect(() =>
      publishEvidence({
        root: tmp,
        prNumber: 101,
        epicId: "004",
        slug: "demo",
        prScope: "wi-to-main",
        baseBranch: "main",
        dryRun: true,
      }),
    ).toThrow(/wi-to-main.*invalid for epic branch_mode/);

    expect(() =>
      publishEvidence({
        root: tmp,
        prNumber: 101,
        epicId: "004",
        slug: "demo",
        prScope: "wi-to-epic",
        baseBranch: "main",
        dryRun: true,
      }),
    ).toThrow(/Invalid --base 'main'/);

    expect(() =>
      publishEvidence({
        root: tmp,
        prNumber: 101,
        epicId: "004",
        slug: "demo",
        prScope: "epic-to-main",
        baseBranch: "epic/28-demo",
        dryRun: true,
      }),
    ).toThrow(/expected 'main'/);

    const stateDir = path.join(tmp, ".loop-studio", "epic-state");
    fs.mkdirSync(stateDir, { recursive: true });
    fs.writeFileSync(
      path.join(stateDir, "004.json"),
      JSON.stringify({
        epic_id: "004",
        slug: "demo",
        github_epic: "#28",
        branch_mode: "epic",
        epic_branch: "epic/28-demo",
        push_status: "pushed",
        halted: false,
        halt_reason: null,
        leases: {},
        work_items: {
          "WI-1": {
            id: "WI-1",
            title: "First",
            target: "harness-runtime",
            github_issue: "#31",
            status: "built_local",
            branch: "wi/31-first",
            integrated_sha: "abcdef123456",
            pr_number: null,
            gate_passed: true,
            gate_summary: { guard_warnings: ["minor style note"], deferred: [] },
            halt_reason: null,
          },
        },
      }),
      "utf8",
    );

    const ev = publishEvidence(
      {
        root: tmp,
        prNumber: 102,
        epicId: "004",
        slug: "demo",
        prScope: "epic-to-main",
        baseBranch: "main",
        noFlush: true,
      },
      { ghRunner: runner },
    );
    expect(ev.status).toBe("published");
    expect(ev.body).toContain("### Epic Work Item Roll-Up");
    expect(ev.body).toContain("WI-1");
    expect(ev.body).toContain("abcdef12");
    expect(ev.body).toContain("minor style note");

    const tracker = JSON.parse(
      fs.readFileSync(path.join(tmp, ".loop-studio", "pending-prs", "pr-102.json"), "utf8"),
    );
    expect(tracker.pr_scope).toBe("epic-to-main");
    expect(tracker.base_branch).toBe("main");
    expect(tracker.parent_epic_issue).toBe(28);
    expect(tracker.linked_work_item_issues).toEqual([31]);
    expect(tracker.manifest_path).toBe("docs/sdlc/004-demo/work-items.json");
  });
});
