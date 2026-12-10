---
epic_id: "004"
slug: "dynamic-dag-build-and-fast-gates"
github_epic: "#28"
intent_ref: "./intent.md"
branch_mode: epic # trunk | epic
epic_branch: "epic/28-dynamic-dag-build-and-fast-gates"
status: approved
---

# Plan: Epic-Level Dynamic DAG Build, Incremental Pushing, Work-Item Gating & Fast Local Gates

## Branching & Sequencing Strategy

- **Branch mode:** `epic` (`epic/28-dynamic-dag-build-and-fast-gates`), aligned with Epic 004 `AC-005` (quiet `epic` default for `standard` epics) and coupled cross-target harness changes (`epic-build.mjs`, `ticket-telemetry.mjs`, `package.json` scripts, `loop.yaml`/skills/adapters, and `LOOP.html`) integrating serially and landing onto `main` via one consolidated Epic Pull Request.
- **Machine-readable manifest:** [work-items.json](./work-items.json)
- **Design & ADR anchors:**
  - [design/harness-runtime.md](./design/harness-runtime.md)
  - [design/harness-agents.md](./design/harness-agents.md)
  - [design/harness-docs.md](./design/harness-docs.md)
  - [design/repo-infra.md](./design/repo-infra.md)
  - [ADR-001: Epic DAG State, Path Leasing, Single-Layer Worktrees & Incremental Integration](./adr/ADR-001-epic-dag-state-leasing-and-incremental-integration.md)
  - [ADR-002: Epic Lifecycle Markers, Plan-Authorized Telemetry & PR Reconciliation](./adr/ADR-002-epic-lifecycle-markers-and-pr-reconciliation.md)
  - [ADR-003: Fast Local Gates — Concurrent Ordered Tier 0, Worktree-Safe Incremental Typecheck & Bounded-Concurrency System-1](./adr/ADR-003-fast-local-gates-and-bounded-concurrency.md)
- **Proportionality & slicing rationale:**
  - **7 Work Items across 5 topological waves** (max wave concurrency = `3`, well within `parallel_worktrees_max: 7`).
  - `harness-runtime` splits into 4 cohesive seams with disjoint `owned_paths[]`: `WI-1` (deep DAG orchestrator `epic-build.mjs`), `WI-2` (fast local gates: concurrent ordered `run-tier0.mjs`, `mapWithConcurrency` + Jev bounded concurrency, `lint-secrets.mjs` ignores), `WI-3` (worktree-aware `policy.mjs`/`hook-adapter.mjs` guards + dynamic DAG `lint-artifacts.mjs`), and `WI-4` (`ticket-telemetry.mjs` lifecycle `status`, `plan_authorized`, `pr_scope` reconciliation, `pr-listen.mjs` alignment, and `doctor.mjs` epic-state surfacing).
  - The remaining 3 targets (`repo-infra`, `harness-agents`, `harness-docs`) stay at **1 Work Item each** (`WI-5`, `WI-6`, `WI-7`) rather than micro-slicing individual config or doc edits.
  - Static `wave` numbers are retained for backward compatibility with existing `lint-artifacts.mjs` until `WI-3` lands, while `depends_on[]` + `owned_paths[]` define the true dynamic DAG (under dynamic scheduling, `WI-4` unblocks immediately once `WI-1` lands without waiting for `WI-2`/`WI-3`, and `WI-5` does not wait on `WI-3`).
- **Ticket filing policy:** GitHub Work Item child issues (`#31`–`#37`) were filed via `npm run telemetry:file-issue` after human local gate approval of this plan.

## AC Coverage Matrix

| AC ID | Work Item(s) | Verification |
| :--- | :--- | :--- |
| `AC-001` | `WI-1`, `WI-5`, `WI-6`, `WI-7` | `npx vitest run tests/harness/epic-build.test.ts` (dynamic DAG `next`, `owned_paths[]` leasing, single-layer worktrees off `epic/*`, serial squash `integrate`, moved-tip re-verification, incremental push), `npx vitest run tests/harness/repo-infra.test.ts` (`build:epic` script + `ci.yml` `push: [main]`), `npm run harness:check` + `npm run lint:skills`, and `npm run lint:docs-truth` (`LOOP.html`) |
| `AC-002` | `WI-1`, `WI-4`, `WI-5`, `WI-6`, `WI-7` | `npx vitest run tests/harness/epic-build.test.ts` (`receipt` roll-up, rework superseding `built_local` → `in_progress`, forward-only integration, transitive `reverify_needed`), `npx vitest run tests/harness/ticket-telemetry-queue.test.ts` (`epic-to-main` reconciliation), `npx vitest run tests/harness/repo-infra.test.ts` (`.github/pull_request_template.md`), `npm run lint:skills` (`loop-build`, `loop-receipt.md`), and `LOOP.html` inspection |
| `AC-003` | `WI-1`, `WI-4`, `WI-6`, `WI-7` | `npx vitest run tests/harness/epic-build.test.ts` (`next`/`claim` overrides & opt-in `trunk` + unmerged-PR blocking), `npx vitest run tests/harness/ticket-telemetry-queue.test.ts` & `pr-listen.test.ts` (`wi-to-epic` / `wi-to-main` reconciliation), `npx vitest run tests/harness/sync-and-linters.test.ts` (`loop.yaml` `build_gating` + `loop-build` overrides), and `LOOP.html` inspection |
| `AC-004` | `WI-1`, `WI-4`, `WI-5`, `WI-6`, `WI-7` | `npx vitest run tests/harness/epic-build.test.ts` (`requires_manual_approval` gating, `Approve` serial push vs. `--skip-push` / `trunk` PR-only rejection), `npx vitest run tests/harness/ticket-telemetry-contract.test.ts` (`wi-to-epic` vs. `wi-to-main` `--base` checks), `npx vitest run tests/harness/repo-infra.test.ts` (`.githooks/` + PR template), `npm run lint:skills`, and `LOOP.html` inspection |
| `AC-005` | `WI-3`, `WI-4`, `WI-5`, `WI-6`, `WI-7` | `npx vitest run tests/harness/sync-and-linters.test.ts` (`lintArtifacts` `branch_mode`/`epic_branch` + `loop.yaml` `default_mode: epic`), `npx vitest run tests/harness/ticket-telemetry-contract.test.ts` (`evidence` `--base` validation), `npx vitest run tests/harness/repo-infra.test.ts` (`.github/ISSUE_TEMPLATE/epic.yml` default ordering), `npm run lint:skills` (`loop-plan`, `harness/templates/plan.md`), and `LOOP.html` inspection |
| `AC-006` | `WI-1`, `WI-3`, `WI-6`, `WI-7` | `npx vitest run tests/harness/epic-build.test.ts` (`halted` freeze, preserved worktrees, in-place resume, `owned_paths[]` diff rejection, `guard_warnings`), `npx vitest run tests/harness/guards.test.ts` (worktree path boundary & fail-closed main-checkout protection), `npm run lint:skills` (`loop-build` halt/resume UX), and `LOOP.html` inspection |
| `AC-007` | `WI-4`, `WI-5`, `WI-6`, `WI-7` | `npx vitest run tests/harness/ticket-telemetry-contract.test.ts` & `ticket-telemetry-queue.test.ts` (`status` label toggling/coalescing, fail-closed `plan_authorized`, `wi-to-epic`/`epic-to-main`/`wi-to-main` + out-of-order `trunk` epic closure), `npx vitest run tests/harness/repo-infra.test.ts` (`telemetry:status` script & `setup-github.sh` labels), `npm run lint:skills`, and `LOOP.html` inspection |
| `AC-008` | `WI-3`, `WI-4`, `WI-5`, `WI-6`, `WI-7` | `npx vitest run tests/harness/guards.test.ts` (`PROTECTED_PATH_PREFIXES` `ask` on `routine`/`expedited`), `npx vitest run tests/harness/ticket-telemetry-contract.test.ts` (`plan_authorized` rejection on fast tiers & `wi-to-main`), `npx vitest run tests/harness/repo-infra.test.ts` (`ci.yml` fast-tier PR checks), `npm run lint:skills` (`loop-build`), and `LOOP.html` inspection |
| `AC-009` | `WI-1`, `WI-3`, `WI-4`, `WI-5`, `WI-6`, `WI-7` | `npx vitest run tests/harness/guards.test.ts` (`main` shell commit/merge/cherry-pick/push denies during `build` + human-authority denies across 4 tools), `npx vitest run tests/harness/epic-build.test.ts` (`trunk` local integration block, forward-only rework, no force-push), `npx vitest run tests/harness/repo-infra.test.ts` (`.githooks/pre-commit` & `pre-push`), `npm run check:tier0`, and `LOOP.html` inspection |
| `AC-010` | `WI-1`, `WI-2`, `WI-3`, `WI-4`, `WI-5`, `WI-6`, `WI-7` | `npx vitest run tests/harness/fast-gates.test.ts`, `jev-triage.test.ts`, `jev-guards.test.ts` (concurrent ordered `run-tier0.mjs`, `mapWithConcurrency`, Jev ordering & `api_error`/fallback parity, `lint-secrets.mjs` ignores), `npx vitest run tests/harness/repo-infra.test.ts` (`tsconfig.json` per-worktree `.loop-studio/cache/tsconfig.tsbuildinfo` + clean `git status`), `npx vitest run tests/harness/sync-and-linters.test.ts` (`builder` `workspace: "inherit"` in `agy-swarm.json` & no `isolation: worktree` in `.claude/agents/builder.md`), and `npm run check:tier0` |

## Execution Waves (Disjoint Owned Paths per Wave)

### Wave 1
- **WI-1 — Deep Epic DAG Build Orchestrator (`epic-build.mjs`)** (`target: harness-runtime`, GitHub Issue `#31`)
  - **Depends on:** none
  - **Design ref:** [design/harness-runtime.md](./design/harness-runtime.md), [ADR-001](./adr/ADR-001-epic-dag-state-leasing-and-incremental-integration.md)
  - **Owned paths:** `harness/scripts/epic-build.mjs`, `tests/harness/epic-build.test.ts`
  - **ACs:** `AC-001`, `AC-002`, `AC-003`, `AC-004`, `AC-006`, `AC-009`, `AC-010`
  - **Tasks:**
    - [ ] Implement `harness/scripts/epic-build.mjs` (CLI + exported lock-safe library functions) managing git-common-dir `.loop-studio/epic-state/<epic-id>.json` and `.loop-studio/worktrees/` directly via `git rev-parse --git-common-dir` (avoiding circular imports with `ticket-telemetry.mjs`), using atomic temp-file + rename writes and per-epic PID+TTL link locks (supporting `.flush.lock` -> per-epic lock order) without mutating `work-items.json`.
    - [ ] Implement `init` (fail-closed exit `2` unless sibling `plan.md` has `status: approved`, prune orphaned detached integration worktrees, seed/reconcile per-WI state from `work-items.json`, `epic/<num>-<slug>` commit trailers `(<WI-id>, #<wi-num>)`, and GitHub state, check `origin/epic/<num>-<slug>` ancestry parity to clear reconciled `diverged` halts, report resumeable halted/in-flight worktrees) and `next` (dynamic DAG scheduling from `depends_on[]`, exclusive runtime `owned_paths[]` lease exclusion against `in_progress`/`pr_open`/`halted`, freeze on any `halted` WI or `push_status === "diverged"`, `caps.parallel_worktrees_max` cap, `reverify_needed` selection, and `--pr-per-wi` / opt-in `trunk` unmerged-PR blocking).
    - [ ] Implement `claim` (fail-closed plan approval or explicit interactive WI build, `requires_manual_approval` flag, exclusive `owned_paths[]` lease acquisition, single-layer `.loop-studio/worktrees/<epic-id>-<wi-id>` creation off latest parent tip or in-place reuse of preserved halted/in-progress worktrees, `--reset` checking both `git status --porcelain` and unintegrated `wi/*` commits ahead of `base_sha`/parent tip, recording `base_sha`) and `transition` (status + gate summary updates, lease release, rework superseding `built_local -> in_progress` with transitive `depends_on[]` downstream `reverify_needed` propagation).
    - [ ] Implement fail-closed `integrate` (verify `branch_mode === "epic"`, no active `halted`/`diverged` state—halting sibling WI with preserved worktree if epic halted—recorded passed local gate, approved `plan.md`, explicit WI approval when `requires_manual_approval` is true, clean `git status --porcelain`, `git diff --name-only <base_sha>...HEAD` strictly inside `owned_paths[]`, and `epic/<num>-<slug>` not checked out elsewhere; prune orphaned integration worktrees; squash-commit `<type>(<target>): <title> (<WI-id>, #<wi-num>)` in a fresh detached integration worktree; on moved `epic/*` tip run `npm run check:tier0` + deduplicated affected `verify_command`/target `tier1` checks inside the detached worktree before advancing `epic/<num>-<slug>`; run `git push origin epic/<num>-<slug>` unless `--skip-push`, classifying `pushed`, fail-open offline/unauth `push_pending`, or halt-inducing non-fast-forward `diverged`) and `receipt` (`--format markdown|evidence-json` roll-up).
    - [ ] Add Tier 1 Vitest suite `tests/harness/epic-build.test.ts` using temporary git/worktree repos and local bare remote covering DAG eligibility, lease serialization, worktree claim/reuse/`--reset`, owned-path diff rejection, squash integration + moved-tip re-verification, offline vs. diverged push classification, rework superseding + transitive `reverify_needed`, and `receipt` output.
  - **Verify:** `npm run check:tier0 && npx vitest run tests/harness`

- **WI-2 — Fast Local Gates (Concurrent Ordered Tier 0, Bounded-Concurrency Jev & Secret-Linter Ignores)** (`target: harness-runtime`, GitHub Issue `#32`)
  - **Depends on:** none
  - **Design ref:** [design/harness-runtime.md](./design/harness-runtime.md), [ADR-003](./adr/ADR-003-fast-local-gates-and-bounded-concurrency.md)
  - **Owned paths:** `harness/scripts/run-tier0.mjs`, `harness/scripts/lib.mjs`, `harness/scripts/jev-triage.mjs`, `harness/scripts/jev-test-guard.mjs`, `harness/scripts/lint-secrets.mjs`, `tests/harness/jev-triage.test.ts`, `tests/harness/jev-guards.test.ts`, `tests/harness/fast-gates.test.ts`
  - **ACs:** `AC-010`
  - **Tasks:**
    - [ ] Update `harness/scripts/run-tier0.mjs` to spawn all 9 Tier 0 steps concurrently via async `child_process.spawn`, buffer `stdout`/`stderr`/status/duration independently, emit `PASS`/`FAIL` lines and complete failure diagnostics in exact canonical `STEPS` order, and exit non-zero if any step fails.
    - [ ] Add zero-dependency `mapWithConcurrency(items, limit, worker)` (preserving exact input index order and clamping `limit >= 1`) to `harness/scripts/lib.mjs`.
    - [ ] Wire `mapWithConcurrency` into `harness/scripts/jev-triage.mjs` (`triageFindingsWithJev`, reading `triage_cascade.concurrency` with fallback `4` + `--concurrency <n>` CLI override, preserving exact `workingFindings` order for `records`/`latencies`/`settled`/`escalated`, and preserving atomic `api_error` abort: stop dispatching new work, await in-flight settlement, write partial traces, escalate 100% to System-2) and `harness/scripts/jev-test-guard.mjs` (`checkTestGuardWithJev`, reading `system1_guards.test_guard.concurrency` with fallback `4` + `--concurrency <n>`, preserving exact `testChunks` diff order and independent per-chunk deterministic/manual-review fallback).
    - [ ] Update `harness/scripts/lint-secrets.mjs` non-git fallback `IGNORE_DIRS` to skip `.loop-studio` and `.worktrees`.
    - [ ] Extend `tests/harness/jev-triage.test.ts` and `tests/harness/jev-guards.test.ts` for bounded concurrency ordering & error/fallback parity, and add `tests/harness/fast-gates.test.ts` covering `run-tier0.mjs` ordered concurrent output/failure surfacing, `mapWithConcurrency`, and `lint-secrets.mjs` non-git `.loop-studio`/`.worktrees` ignores.
  - **Verify:** `npm run check:tier0 && npx vitest run tests/harness`

- **WI-3 — Worktree-Aware Guards, `main` Build Blocks & Dynamic DAG Artifact Linter** (`target: harness-runtime`, GitHub Issue `#33`)
  - **Depends on:** none
  - **Design ref:** [design/harness-runtime.md](./design/harness-runtime.md), [ADR-001](./adr/ADR-001-epic-dag-state-leasing-and-incremental-integration.md)
  - **Owned paths:** `harness/guards/policy.mjs`, `harness/guards/hook-adapter.mjs`, `harness/scripts/lint-artifacts.mjs`, `tests/harness/guards.test.ts`, `tests/harness/sync-and-linters.test.ts`
  - **ACs:** `AC-005`, `AC-006`, `AC-008`, `AC-009`, `AC-010`
  - **Tasks:**
    - [ ] Extend `harness/guards/policy.mjs` and `harness/guards/hook-adapter.mjs` to resolve active worktree root, `owned_paths[]`, and branch from `LOOP_WORKTREE_ROOT`/`LOOP_OWNED_PATHS`/`LOOP_PHASE` env vars when present, with deterministic four-tool fallback to `.loop-studio/worktrees/<dir>/` payload paths, hook `cwd` / `git -C <dir>`, and active `in_progress` entries in git-common-dir `.loop-studio/epic-state/`.
    - [ ] Enforce worktree write confinement (`deny` writes outside active worktree root; fail closed on writes to main checkout outside `.loop-studio/worktrees/` and on shell `git commit`/`git merge`/`git cherry-pick` outside an assigned worktree when active `in_progress` WIs exist in `.loop-studio/epic-state/` during `build`), evaluate `LOOP_OWNED_PATHS`/state-derived `owned_paths[]`, `PROTECTED_PATH_PREFIXES` (`ask` on `routine`/`expedited`), and `TEST_FILE_PATTERN` relative to worktree root, and deny `git commit`, `git merge`, `git cherry-pick`, and unqualified `git push` targeting `main` during `build` (permitting `wi/*` commits and preserving `agy` exit-0 JSON deny and existing human-authority PR denies).
    - [ ] Update `harness/scripts/lint-artifacts.mjs` to retire mandatory `wave` count and per-wave disjoint `owned_paths` checks (retaining optional numeric `wave` compatibility) while enforcing `branch_mode` in `["epic", "trunk"]`, `epic_branch` format `epic/<num>-<slug>` when `epic`, non-empty `owned_paths[]` per WI, valid acyclic `depends_on[]`, valid `target`, and 100% `intent.md` AC coverage.
    - [ ] Extend `tests/harness/guards.test.ts` covering worktree boundary isolation, env + `.loop-studio/epic-state/`/`cwd` fallback, fail-closed main-checkout protection, `main` build mutation blocks vs. `wi/*` allowances, and four-tool adapter deny formats; update `tests/harness/sync-and-linters.test.ts` `lintArtifacts` assertions for retired mandatory wave barriers, optional legacy `wave` compatibility, `epic_branch` format, and non-empty `owned_paths[]` validation (valid spec change per ADR-001).
  - **Verify:** `npm run check:tier0 && npx vitest run tests/harness`

### Wave 2
- **WI-4 — Epic Lifecycle Markers (`status`), `plan_authorized` Telemetry, `pr_scope` Reconciliation & `doctor.mjs` State** (`target: harness-runtime`, GitHub Issue `#34`)
  - **Depends on:** `WI-1`
  - **Design ref:** [design/harness-runtime.md](./design/harness-runtime.md), [ADR-002](./adr/ADR-002-epic-lifecycle-markers-and-pr-reconciliation.md)
  - **Owned paths:** `harness/scripts/telemetry-hygiene.mjs`, `harness/scripts/ticket-telemetry.mjs`, `harness/scripts/pr-listen.mjs`, `harness/scripts/doctor.mjs`, `tests/harness/ticket-telemetry-contract.test.ts`, `tests/harness/ticket-telemetry-queue.test.ts`, `tests/harness/pr-listen.test.ts`
  - **ACs:** `AC-002`, `AC-003`, `AC-004`, `AC-005`, `AC-007`, `AC-008`, `AC-009`, `AC-010`
  - **Tasks:**
    - [ ] Extend `TELEMETRY_SCHEMA_V1` (`schema_version: "1.0"`) in `harness/scripts/telemetry-hygiene.mjs` additively with `"plan_authorized"` in `approval.status` and ensure fail-closed exit-`3` secret/path/dump hygiene covers `status`, `publish`, and `evidence`.
    - [ ] Add `status` subcommand (`--issue`, `--state <in_progress|awaiting_epic_pr|clear>`, `--plan`, `--approval-status plan_authorized`) to `harness/scripts/ticket-telemetry.mjs` managing mutually exclusive `status:in-progress` and `status:awaiting-epic-pr` labels (auto-created idempotently if absent) with coalesced offline `issue-status` queueing; enforce fail-closed exit-`2` (`PreApprovalError`) on `publish` and `status` for `plan_authorized` unless `phase === "build"`, `tier === "standard"`, and sibling `plan.md` has `status: approved`.
    - [ ] Extend `ticket-telemetry.mjs` `evidence` with `--pr-scope <wi-to-epic|epic-to-main|wi-to-main|spec-to-main>`, `--base` validation against branch mode, `linked_work_item_issues[]`, `parent_epic_issue`, `manifest_path`, and consolidated `epic-to-main` receipt roll-up; update `flush` (queue order: `create-issue` -> coalesced `issue-status` -> `pending-prs` -> `publish-telemetry`) and shared reconciliation helpers delegating epic-state updates through `epic-build.mjs` under strict `.flush.lock` -> per-epic lock order (`wi-to-epic` non-closure, `epic-to-main` single-count Epic completion, `wi-to-main` + order-independent opt-in `trunk` Parent Epic closure on final WI merge, and unmerged `CLOSED` recovery removing tracker last); align `harness/scripts/pr-listen.mjs` `MERGED`/`CLOSED` reconciliation calls.
    - [ ] Extend `harness/scripts/doctor.mjs` to surface `.loop-studio/epic-state/*.json` summary (active, `halted`, `reverify_needed`, `push_pending`, `diverged` warnings) alongside existing queue, pending-PR, and listener diagnostics.
    - [ ] Extend `tests/harness/ticket-telemetry-contract.test.ts`, `tests/harness/ticket-telemetry-queue.test.ts`, and `tests/harness/pr-listen.test.ts` covering `status` label toggling/coalescing, `plan_authorized` pre-approval/hygiene guards, `evidence` `--pr-scope`/`--base` validation, all `pr_scope` `MERGED`/`CLOSED` reconciliation paths (including out-of-order `trunk` epic closure), and `doctor.mjs` epic-state output.
  - **Verify:** `npm run check:tier0 && npx vitest run tests/harness`

### Wave 3
- **WI-5 — Incremental `tsc` Cache, `package.json` Scripts, `.githooks/` Guards, CI Filters, Templates & Label Setup** (`target: repo-infra`, GitHub Issue `#35`)
  - **Depends on:** `WI-1`, `WI-2`, `WI-4`
  - **Design ref:** [design/repo-infra.md](./design/repo-infra.md), [ADR-001](./adr/ADR-001-epic-dag-state-leasing-and-incremental-integration.md), [ADR-002](./adr/ADR-002-epic-lifecycle-markers-and-pr-reconciliation.md), [ADR-003](./adr/ADR-003-fast-local-gates-and-bounded-concurrency.md)
  - **Owned paths:** `tsconfig.json`, `package.json`, `.githooks/pre-commit`, `.githooks/pre-push`, `.github/workflows/ci.yml`, `.github/ISSUE_TEMPLATE/epic.yml`, `.github/pull_request_template.md`, `scripts/setup-github.sh`, `tests/harness/repo-infra.test.ts`
  - **ACs:** `AC-001`, `AC-002`, `AC-004`, `AC-005`, `AC-007`, `AC-008`, `AC-009`, `AC-010`
  - **Tasks:**
    - [ ] Enable `"incremental": true` and `"tsBuildInfoFile": "./.loop-studio/cache/tsconfig.tsbuildinfo"` in `tsconfig.json` (confirming clean `git status` and zero Biome/linter noise on consecutive `npm run typecheck` runs) and register `"build:epic"` (`node harness/scripts/epic-build.mjs`) and `"telemetry:status"` (`node harness/scripts/ticket-telemetry.mjs status`) in `package.json` with zero added npm dependencies.
    - [ ] Harden `.githooks/pre-commit` (reject direct commits/merges/cherry-picks on `main` when `LOOP_PHASE=build`, detached-HEAD safe) and `.githooks/pre-push` (inspect stdin refspecs and reject pushes targeting `refs/heads/main` when `LOOP_PHASE=build` while allowing `epic/*` and `wi/*` pushes after `npm run check:tier0`).
    - [ ] Update `.github/workflows/ci.yml` to keep `pull_request: branches: [main, "epic/**"]`, `push: branches: [main]`, and `permissions: contents: read`, while expanding `dorny/paths-filter`'s `harness` filter to include `tsconfig*.json`, `biome.json`, `vitest.config.ts`, `.gitignore`, `.githooks/**`, and `scripts/**`.
    - [ ] Update `.github/ISSUE_TEMPLATE/epic.yml` (order `epic (default)` ahead of `trunk (opt-in)`), `.github/pull_request_template.md` (`Closes #<epic>, Closes #<wi>...` for `epic-to-main`, `Closes #<wi>` for `wi-to-main`, `Relates to #<wi>` for `wi-to-epic`), and `scripts/setup-github.sh` (idempotently seed `status:in-progress` and `status:awaiting-epic-pr` labels).
    - [ ] Add Tier 1 Vitest contract tests in `tests/harness/repo-infra.test.ts` verifying `package.json` script registration, `tsconfig.json` incremental cache path isolation, `.githooks/` `main`-branch block behavior, `ci.yml` triggers/paths-filter coverage, `epic.yml` default ordering, `pull_request_template.md` linking guidance, and `setup-github.sh` status labels.
  - **Verify:** `npm run check:tier0 && npm run typecheck && npx vitest run tests/harness`

### Wave 4
- **WI-6 — Canonical `loop.yaml`, `AGENTS.md`, Skills, `builder.md` (`workspace: inherit`), Templates & 4-Tool Sync** (`target: harness-agents`, GitHub Issue `#36`)
  - **Depends on:** `WI-3`, `WI-5`
  - **Design ref:** [design/harness-agents.md](./design/harness-agents.md), [ADR-001](./adr/ADR-001-epic-dag-state-leasing-and-incremental-integration.md), [ADR-002](./adr/ADR-002-epic-lifecycle-markers-and-pr-reconciliation.md), [ADR-003](./adr/ADR-003-fast-local-gates-and-bounded-concurrency.md)
  - **Owned paths:** `loop.yaml`, `AGENTS.md`, `.agents/skills/loop/SKILL.md`, `.agents/skills/loop-plan/SKILL.md`, `.agents/skills/loop-build/SKILL.md`, `harness/agents/builder.md`, `harness/templates/plan.md`, `harness/templates/loop-receipt.md`, `tests/harness/sync-and-linters.test.ts`, `.agents/hooks.json`, `.claude/**`, `.cursor/**`, `.codex/**`, `harness/generated/**`
  - **ACs:** `AC-001`, `AC-002`, `AC-003`, `AC-004`, `AC-005`, `AC-006`, `AC-007`, `AC-008`, `AC-009`, `AC-010`
  - **Tasks:**
    - [ ] Update `loop.yaml`: set `planning.branching.default_mode: epic` (preserving `opt_in_trunk_branch: true`), add `planning.build_gating` defaults and overrides (`--approve-per-wi`, `--pr-per-wi`, `--auto-open-epic-pr`), align `phases.build.artifact`, add `telemetry.epic_state_dir` and `telemetry.status_labels`, and set `triage_cascade.concurrency: 4` and `system1_guards.test_guard.concurrency: 4`.
    - [ ] Concisely update `AGENTS.md` (strictly `< 24,000` bytes) for implicit `epic` branching on `standard` epics vs. `trunk` on independent/fast-tier WIs, dynamic DAG + path leasing + incremental `epic/*` push, single-layer orchestrator worktrees, fast local gates, and Key Commands (`build:epic` via `harness/scripts/epic-build.mjs`, `telemetry:status` via `harness/scripts/ticket-telemetry.mjs status`).
    - [ ] Update `.agents/skills/loop-plan/SKILL.md` (quiet `epic` default without grilling branch mode unless `trunk` requested; DAG `depends_on[]` + `owned_paths[]` replacing mandatory wave barriers), `.agents/skills/loop/SKILL.md` (routing `loop-build <epic>` / `<work item>` and inspecting `.loop-studio/epic-state/`), and `.agents/skills/loop-build/SKILL.md` (unified Epic DAG mode, overrides `--approve-per-wi`/`--pr-per-wi`/`--auto-open-epic-pr` + blocking-PR pause/resume UX, always-gated WI mode + post-rework `reverify_needed` handoff, fast-tier `trunk` mode, immediate safety halt & `diverged`/offline `push_pending` recovery UX, inline `LOOP_PHASE=build`, and single-layer `builder` dispatch; each skill `< 16,000` bytes).
    - [ ] Update `harness/agents/builder.md` (`workspace: inherit`, explicit single-layer orchestrator worktree & `owned_paths[]` rules), `harness/templates/plan.md` (`branch_mode: epic` default, `## Dependency Graph & Owned Paths`), and `harness/templates/loop-receipt.md` (consolidated Epic Roll-Up table, push state, guard warnings, unambiguous Approve/Reject prompt).
    - [ ] Run `npm run harness:sync` and `npm run harness:check` (confirming `harness/generated/agy-swarm.json` emits `builder.workspace: "inherit"` and `.claude/agents/builder.md` omits `isolation: worktree` with zero four-tool drift), and update `tests/harness/sync-and-linters.test.ts` (updating `builder.workspace` assertion to `"inherit"` per ADR-001 spec change and adding contract checks for `loop.yaml`, `.claude/agents/builder.md`, and updated skills).
  - **Verify:** `npm run check:tier0 && npx vitest run tests/harness`

### Wave 5
- **WI-7 — `LOOP.html` Visual Infographic Dynamic DAG, Branching, Fast Local Gates & Recovery Updates** (`target: harness-docs`, GitHub Issue `#37`)
  - **Depends on:** `WI-6`
  - **Design ref:** [design/harness-docs.md](./design/harness-docs.md)
  - **Owned paths:** `LOOP.html`
  - **ACs:** `AC-001`, `AC-002`, `AC-003`, `AC-004`, `AC-005`, `AC-006`, `AC-007`, `AC-008`, `AC-009`, `AC-010`
  - **Tasks:**
    - [ ] Update standalone zero-dependency `LOOP.html` across `#sdlc-loop` (top SVG Build box + `aria-label`, `Plan` and `Build` cards), `#local-gate` & `#tier-banner` (concurrent ordered Tier 0, worktree-safe incremental `tsc`, bounded-concurrency Jev, `aria-live` tier descriptions), `#branching-ci` (section description, topology caption, legible narrow-viewport-safe inline SVG showing `epic/<num>-<slug> (default)` + per-WI `wi/*` worktrees vs. `wi/* -> main`, Distributed Gate & Reconciliation callout with `status:*` labels, `plan_authorized`, overrides anchored to `harness-agents.md`, and concrete operator recovery steps for mid-DAG halts, `diverged` pushes, offline end-of-epic PR pauses, and consolidated receipt rejection), `#four-tool` (`builder` `inherit (orchestrator worktree)`, `.loop-studio/epic-state/`, `main` commit/push blocks), and `#commands` (`build:epic` and `telemetry:status` synced with `package.json` plus fresh-session handoff notes).
    - [ ] Preserve offline self-containment (zero external URLs/CDNs), accessible SVG `role="img"` / `aria-label` / `tabindex="0"` frames, WCAG contrast, and print styles; perform manual browser visual/keyboard/print spot-check during `build` verification.
  - **Verify:** `npm run check:tier0 && npx vitest run tests/harness/sync-and-linters.test.ts`
