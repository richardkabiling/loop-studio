# ADR-003: Fast Local Gates — Concurrent Ordered Tier 0, Worktree-Safe Incremental Typecheck & Bounded-Concurrency System-1

- **Status:** Accepted (Epic `#28` — `004-dynamic-dag-build-and-fast-gates`)
- **Date:** 2026-12-10
- **Intent Refs:** `AC-010`

## Context

Under Epic `004`, each Work Item in a dynamic DAG runs its full automated local gate immediately upon completion, and moved-tip serial integrations re-run deterministic Tier 0 and affected Tier 1 verification before pushing. Currently:
- `harness/scripts/run-tier0.mjs` executes all 9 Tier 0 checks sequentially via synchronous subprocesses (`spawnSync`), paying wall-clock sum instead of max across independent linters, Biome, and TypeScript.
- `tsconfig.json` runs cold `tsc --noEmit` without incremental build caching, while placing a default `.tsbuildinfo` at repo root would dirty `git status`, trip Biome, or collide across concurrent Work Item worktrees.
- `harness/scripts/jev-triage.mjs` (`triageFindingsWithJev`) and `harness/scripts/jev-test-guard.mjs` (`checkTestGuardWithJev`) execute independent `@typesafe-ai/sdk` `systemOne` HTTP evaluations serially in `for` loops, adding avoidable network latency on multi-finding reviews and multi-file test diffs.

All accelerations must require zero new runtime/dev dependencies and remain functionally indistinguishable from serial execution in output ordering, failure surfacing, git/linter cleanliness, worktree isolation, and fail-safe fallbacks.

## Decision

1. **Worktree-safe incremental TypeScript caching:**
   - Enable `"incremental": true` and `"tsBuildInfoFile": "./.loop-studio/cache/tsconfig.tsbuildinfo"` in `tsconfig.json`.
   - Because each Work Item worktree under `.loop-studio/worktrees/<epic-id>-<wi-id>` resolves relative `./.loop-studio/cache/` inside its own worktree root, concurrent worktrees maintain independent incremental caches with zero cross-worktree corruption.
   - `.loop-studio/` is already excluded in `.gitignore` and `biome.json` (so caches never dirty `git status` or trip `lint:biome`), and `tsc --noEmit` auto-creates the parent `.loop-studio/cache/` directory when absent. Update `harness/scripts/lint-secrets.mjs`'s non-git fallback ignore list to also skip `.loop-studio` and `.worktrees`.

2. **Concurrent ordered Tier 0 runner (`harness/scripts/run-tier0.mjs`):**
   - Spawn all 9 Tier 0 steps concurrently using Node's asynchronous `child_process.spawn`, capturing each step's `stdout`, `stderr`, exit status, and duration independently in memory.
   - After all steps settle, emit `PASS` / `FAIL` lines and complete failure diagnostics in the exact canonical `STEPS` order (`lint:rubrics` → ... → `typecheck`), exiting non-zero if any step failed.
   - Both local gates (`.githooks/pre-push`, `npm run check:tier0`) and CI (`.github/workflows/ci.yml`) continue invoking the exact same `run-tier0.mjs` entrypoint.

3. **Bounded-concurrency System-1 helper (`harness/scripts/lib.mjs`):**
   - Provide a small zero-dependency `mapWithConcurrency(items, limit, worker)` utility in `harness/scripts/lib.mjs`, configured via `loop.yaml` (`triage_cascade.concurrency: 4` and `system1_guards.test_guard.concurrency: 4`) and overridable via CLI `--concurrency <n>` (clamped to `>= 1`).
   - **`jev-triage.mjs` (`triageFindingsWithJev`):** Evaluates independent per-finding `systemOne` requests with bounded concurrency while recording results, latencies, and trace records strictly in original `workingFindings` index order. On `api_error` (when `!throwOnError`), an atomic abort flag immediately prevents dispatching remaining queued findings, awaits settlement of already in-flight requests, writes partial traces, and preserves the exact 100% System-2 fallback (`settled: []`, `escalated: workingFindings`).
   - **`jev-test-guard.mjs` (`checkTestGuardWithJev`):** Evaluates independent per-test-file `systemOne` requests with bounded concurrency while preserving exact `testChunks` diff order for both `results` and `traceRecords` and retaining independent per-chunk deterministic/manual-review fallback on error or size overflow.

## Alternatives Considered

- **Sharing a single `.tsbuildinfo` across all worktrees via git-common-dir:** Rejected because concurrent worktrees sit on different `wi/*` branches and edits; sharing one cache file causes race corruption and invalid cache thrashing.
- **Streaming interleaved Tier 0 output live as checks finish:** Rejected because interleaved failure logs from 9 parallel processes degrade readability and fail deterministic ordering assertions (`AC-010`).
- **Unbounded `Promise.all` for Jev calls or adding `p-limit`:** Rejected to avoid upstream API burst throttling/rate limits and respect the zero-new-dependency invariant.

## Consequences

- Tier 0 wall-clock duration drops toward the slowest single step while preserving deterministic ordered diagnostics and clean worktree status.
- Repeat `tsc --noEmit` invocations inside a worktree or main checkout reuse `.loop-studio/cache/tsconfig.tsbuildinfo` without collisions.
- Multi-finding Jev triage and multi-file Jev test-guard latencies scale down by up to `4x` with identical result ordering and fail-safe fallback semantics.
