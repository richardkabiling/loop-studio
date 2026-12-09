---
epic_id: "004"
target: "harness-runtime"
intent_ref: "../intent.md"
ac_ids:
  - AC-001
  - AC-002
  - AC-003
  - AC-004
  - AC-005
  - AC-006
  - AC-007
  - AC-008
  - AC-009
  - AC-010
status: approved
---

# Design: Harness Deterministic Runtime & Four-Tool Sync (`harness-runtime`)

## Intent Traceability

| AC ID | How This Target Satisfies It |
| :--- | :--- |
| `AC-001` | `harness/scripts/epic-build.mjs` schedules incomplete Work Items dynamically from `depends_on[]` with exclusive runtime `owned_paths[]` leases, creates single-layer worktrees off latest `epic/<num>-<slug>`, runs moved-tip deterministic re-verification (`npm run check:tier0` + deduplicated affected Tier 1), integrates serially via squash commit, and auto-pushes `epic/<num>-<slug>` with offline warn-and-continue vs. divergence halt. |
| `AC-002` | `epic-build.mjs` aggregates the consolidated Epic Loop Receipt and PR evidence summary, supports rework superseding (`built_local` → `in_progress`) with forward-only `epic/*` integration, marks transitive `depends_on[]` dependents `reverify_needed`, and verifies downstream dependents before re-presenting the receipt. |
| `AC-003` | `epic-build.mjs next` and `claim` support gating/PR overrides and opt-in `trunk` epics with dynamic DAG + lease scheduling, holding dependent or lease-overlapping Work Items until unmerged PRs land via `ticket-telemetry.mjs` / `pr-listen.mjs` reconciliation. |
| `AC-004` | `epic-build.mjs` and `ticket-telemetry.mjs` support single-Work-Item gating (`loop-build <work item>`): rejected WIs stay unmerged in their preserved worktree with `status:in-progress` and no completion telemetry; `Approve` integrates serially + auto-pushes `epic/*`; `Approve with PR` targets `epic/<num>-<slug>`; `trunk` mode disallows PR-less local integration onto `main`. |
| `AC-005` | `harness/scripts/lint-artifacts.mjs` enforces `branch_mode` (`epic` default for standard epics, optional `trunk` opt-in), `epic_branch` (`epic/<num>-<slug>`), acyclic `depends_on[]`, non-empty `owned_paths[]`, and 100% AC coverage while treating legacy `wave` as optional; `ticket-telemetry.mjs evidence` validates `--base` against the declared branch mode. |
| `AC-006` | On retry exhaustion, `escalate`, Round 5+ gate, semantic guard `block`, integration conflict, moved-tip re-verify failure, divergence, or owned-path violation, `epic-build.mjs` transitions the WI to `halted`, freezes new `next`/`claim` dispatches, preserves integrated `epic/*` commits, and reuses preserved halted/in-flight worktrees in place on resume. |
| `AC-007` | `ticket-telemetry.mjs` adds `status` (`status:in-progress`, `status:awaiting-epic-pr`, `clear` with coalesced offline queueing), `"plan_authorized"` approval status (fail-closed exit `2` unless `plan.md` is `approved`), and `pr_scope` reconciliation (`wi-to-epic`, `epic-to-main`, `wi-to-main`) closing opt-in `trunk` Parent Epics on final WI merge. |
| `AC-008` | `policy.mjs` retains `PROTECTED_PATH_PREFIXES` (`ask` on `routine`/`expedited`), `ticket-telemetry.mjs` enforces `wi-to-main` PR tracking for fast-tier builds, and `epic-build.mjs` stays scoped to manifest-backed epics without bypassing fast-tier manual approvals or PR gates. |
| `AC-009` | `policy.mjs`, `hook-adapter.mjs`, and `epic-build.mjs` enforce no direct `main` commits/merges/pushes during `build`, no force-push or history rewrites, plan-authorized pre-PR `epic/*` pushes only after local gate pass, and human-only PR merge/approval/thread resolution. |
| `AC-010` | `sync.mjs` compiles `builder` (`workspace: inherit`) with zero stacked isolation in `agy-swarm.json` and `.claude/agents/builder.md`; `policy.mjs` normalizes `.loop-studio/worktrees/` paths via `LOOP_WORKTREE_ROOT`; `run-tier0.mjs` executes Tier 0 checks concurrently in deterministic output order; `lib.mjs` provides bounded concurrency for `jev-triage.mjs` and `jev-test-guard.mjs`; `lint-secrets.mjs` non-git fallback ignores `.loop-studio` and `.worktrees`. |

## Proportionality & Scope

- **In scope:**
  - Deep deterministic runtime module `harness/scripts/epic-build.mjs` (`init`, `next`, `claim`, `transition`, `integrate`, `receipt`) managing git-common-dir `.loop-studio/epic-state/<epic-id>.json`.
  - Lifecycle markers, `plan_authorized` validation, and `pr_scope` reconciliation in `harness/scripts/ticket-telemetry.mjs` and `harness/scripts/pr-listen.mjs`.
  - Dynamic DAG validation updates in `harness/scripts/lint-artifacts.mjs` (retiring mandatory static wave barriers while remaining read-compatible with legacy `wave` fields) and non-git ignore updates in `harness/scripts/lint-secrets.mjs`.
  - Single-layer worktree compilation in `harness/sync/sync.mjs` (and regenerated `harness/generated/agy-swarm.json` / `.claude/agents/builder.md`), plus worktree-aware path isolation and `main` commit/push guards in `harness/guards/policy.mjs` and `harness/guards/hook-adapter.mjs`.
  - Fast local gates: concurrent ordered `harness/scripts/run-tier0.mjs`, bounded-concurrency `mapWithConcurrency` helper in `harness/scripts/lib.mjs` wired into `jev-triage.mjs` and `jev-test-guard.mjs`, and epic-state / push-status surfacing in `harness/scripts/doctor.mjs`.
- **Explicitly out of scope:**
  - External databases, daemon processes, hosted webhooks, or new npm runtime/dev packages (zero added dependencies; Node 24 stdlib + `git` + `gh` CLI only).
  - Re-inventing or loosening `harness/guards/policy.mjs` human-authority denies (`gh pr merge`, `gh pr review --approve`, `resolveReviewThread`) or `agy` exit-0 JSON deny behavior.
  - Changing `jev-tier-check.mjs` or `jev-proportionality-guard.mjs` request counts (both already make a single `systemOne` call per invocation).

## Interfaces, Contracts & Boundaries

### 1. Deep Epic Orchestration Seam (`harness/scripts/epic-build.mjs`)

Concentrates all mutable epic scheduling, leasing, worktree ownership, integration, and push mechanics behind six subcommands (also exported as library functions for `ticket-telemetry.mjs` lock-safe reconciliation):

- **Shared State & Locking:** Stores `.loop-studio/epic-state/<epic-id>.json` under git-common-dir (`resolveSharedStateDirs`). Uses atomic temp-file + rename writes and per-epic link-lock with PID liveness + TTL stale-lock recovery. When coordinating with telemetry flush, strict lock order is `.flush.lock` → per-epic lock.
- **`init --epic <slug-or-manifest>`:** Enforces fail-closed plan authorization (exits `2` unless sibling `plan.md` has `status: approved`), prunes any orphaned isolated integration worktrees left by interrupted runs, seeds per-WI state (`pending | in_progress | built_local | pr_open | halted | reverify_needed | merged`) from immutable `work-items.json` without modifying the manifest, reconciles already-landed commits on `epic/<num>-<slug>` (via `(<WI-id>, #<wi-num>)` trailers) and open/merged GitHub state on fresh clones, checks remote `origin/epic/<num>-<slug>` ancestry parity to clear `push_status: "diverged"` (and its `halted` block) once the maintainer has reconciled local and remote `epic/<num>-<slug>`, and reports resumeable halted/in-flight worktrees.
- **`next --epic <slug>`:** Evaluates `work-items.json` as a dynamic DAG:
  - Filters out halted/blocked states; if any WI is `halted` or `push_status === "diverged"`, returns `halted: true` with empty dispatchable list.
  - Selects `pending` (or `reverify_needed` during re-verify pass) WIs whose `depends_on[]` are all `built_local` or `merged`, whose `owned_paths[]` prefix/glob set does not intersect any currently active lease (`in_progress`, `pr_open`, or preserved `halted` worktree), and capped by remaining `caps.parallel_worktrees_max` slots (7).
- **`claim --epic <slug> --wi <WI-id> [--manual-approval] [--reset]`:** Enforces fail-closed plan approval (`plan.md` `status: approved`, or explicit interactive `loop-build <work item>` invocation), records `requires_manual_approval` (`true` for `loop-build <work item>` or `--approve-per-wi` builds), acquires exclusive `owned_paths[]` lease in state, creates `.loop-studio/worktrees/<epic-id>-<wi-id>` on `wi/<issue-num>-<slug>` branched from latest parent tip (`epic/<num>-<slug>` or `main`)—or reuses an existing preserved halted/in-progress worktree in place (`--reset` checks both `git status --porcelain` for uncommitted/untracked changes and unintegrated commits on `wi/<issue-num>-<slug>` ahead of `base_sha` / the parent branch tip, surfacing and blocking reset unless explicitly confirmed)—records `base_sha`, and transitions status to `in_progress`.
- **`transition --epic <slug> --wi <WI-id> --status <state>`:** Updates WI status, records gate summary (`checks`, `lens_rounds`, `dispositions`, `guard_warnings`, `deferred`), releases leases when leaving active execution (`built_local`, `merged`, `pending`), and on rework superseding (`built_local` → `in_progress`) traverses transitive `depends_on[]` dependents to mark integrated downstream WIs `reverify_needed`.
- **`integrate --epic <slug> --wi <WI-id> [--skip-push]`:** Under per-epic lock:
  1. Fails closed (exit `2`) unless `branch_mode === "epic"` (rejecting PR-less local integration on `trunk` epics), the epic has no `push_status === "diverged"` or active `halted` Work Item (if halted/diverged, transitions this sibling WI to `halted` without touching `epic/<num>-<slug>` and preserves its `wi/*` worktree untouched), the Work Item has a recorded passed local gate in epic state, sibling `plan.md` has `status: approved` (or explicit interactive WI build applies), **and**—whenever `requires_manual_approval` is true—explicit recorded human Work-Item approval is present in epic state.
  2. Verifies the WI worktree has no uncommitted tracked or untracked changes (`git status --porcelain` clean—blocking/halting if uncommitted edits remain) and verifies `git diff --name-only <base_sha>...HEAD` lies strictly inside the WI's declared `owned_paths[]` (halting on out-of-scope edits).
  3. Checks `git worktree list --porcelain` to verify `epic/<num>-<slug>` is not checked out in an active or dirty working tree elsewhere (failing safely into `halted` with recovery instructions if checked out in another working tree), and checks whether `epic/<num>-<slug>` tip advanced since `base_sha`.
  4. Cleans any orphaned integration worktree, then performs single-commit squash integration (`<type>(<target>): <title> (<WI-id>, #<wi-num>)`) in a fresh isolated/detached integration worktree against the latest `epic/<num>-<slug>` tip, leaving `epic/<num>-<slug>` and the main checkout completely untouched if a merge conflict occurs (marking `halted` and preserving the `wi/*` worktree).
  5. If `epic/<num>-<slug>` moved while the WI was in flight, runs `npm run check:tier0` plus the deduplicated union of `verify_command` and `loop.yaml` target `tier1` commands inside that isolated integration worktree before advancing `epic/<num>-<slug>` (failing into `halted` without advancing `epic/*` or pushing; skipping lens re-review unless conflict/failure).
  6. Advances the `epic/<num>-<slug>` ref only after integration and any moved-tip deterministic re-verification succeed (and cleans up the detached integration worktree), then—unless `--skip-push` (`loop-build <work item>` **Approve with PR** or `trunk` mode)—runs `git push origin epic/<num>-<slug>`:
     - Success: marks `push_status: "pushed"` and clears any prior `push_pending` flags.
     - Offline/unauthenticated error: logs warning, sets `push_status: "push_pending"`, and succeeds (fail-open).
     - Non-fast-forward remote divergence error: transitions state to `halted` (`push_status: "diverged"`), freezing new dispatches until reconciled.
- **`receipt --epic <slug> [--format markdown|evidence-json]`:** Aggregates per-WI status, integrated SHAs, local-gate metrics, guard `warn`s, `push_status`, `reverify_needed` items, and deferred items for the consolidated Epic Loop Receipt and `epic-to-main` PR evidence.

### 2. Lifecycle Markers, Plan-Authorized Telemetry & Reconciliation (`ticket-telemetry.mjs`, `pr-listen.mjs`)

- **`ticket-telemetry.mjs status`:** Adds `--issue <num-or-ref> --state <in_progress|awaiting_epic_pr|clear> [--plan <path>] [--approval-status plan_authorized]`. Manages mutually exclusive GitHub labels (`status:in-progress` and `status:awaiting-epic-pr`, auto-created idempotently if absent) and coalesces offline/symbolic ops in `.loop-studio/publish-queue/`.
- **`plan_authorized` Gate:** `TELEMETRY_SCHEMA_V1` (`schema_version: "1.0"`) adds `"plan_authorized"` to `approval.status`. `publish` and `status` fail closed (exit `2`) unless `phase === "build"`, `tier === "standard"`, and sibling `plan.md` has `status: approved`. Exit `3` hygiene runs on `status`, `publish`, and `evidence`.
- **`pr_scope` & Reconciliation:** `evidence` accepts `--pr-scope <wi-to-epic|epic-to-main|wi-to-main|spec-to-main>` and validates `--base` against branch mode. Both `ticket-telemetry.mjs flush` and `pr-listen.mjs` route `MERGED` / `CLOSED` PRs through shared scope-aware reconciliation under `.flush.lock` → per-epic lock:
  - `wi-to-epic` (`Relates to #<wi>`): `MERGED` transitions `pr_open → built_local`, sets `status:awaiting-epic-pr`, keeps tickets open, emits no `gate: "distributed"`.
  - `epic-to-main` (`Closes #<epic>, Closes #<wi-1>, ...`): `MERGED` clears `status:awaiting-epic-pr`, transitions manifest WIs to `merged`, checks off WI checklists, emits single Parent Epic `gate: "distributed"`.
  - `wi-to-main` (`Closes #<wi>`): `MERGED` clears labels, transitions WI to `merged`, checks off tasks, emits WI `gate: "distributed"`, and—for opt-in `trunk` epics when all manifest WIs reach `merged`—closes `parent_epic_issue` via `gh issue close` and emits Parent Epic `gate: "distributed"`.
  - Unmerged `CLOSED`: reverts `pr_open → in_progress` (and `status:in-progress` on `wi-to-epic`), strips unsent `distributed` queue items, preserves `local` telemetry, and removes tracker last.

### 3. Single-Layer Worktrees & Worktree-Aware Guards (`sync.mjs`, `policy.mjs`, `hook-adapter.mjs`)

- **`sync.mjs`:** Continues compiling `agent.workspace === "worktree"` to `isolation: worktree` (Claude Code) and `workspace: "share"` (`agy-swarm.json`). Because `harness/agents/builder.md` sets `workspace: inherit`, `sync.mjs` emits zero stacked isolation for `builder` across all four tools.
- **`policy.mjs` & `hook-adapter.mjs`:**
  - **Four-tool context propagation & fallback:** Honor `LOOP_WORKTREE_ROOT`, `LOOP_OWNED_PATHS`, and `LOOP_PHASE` env vars when injected (e.g., inline `LOOP_PHASE=build` on shell commands); when per-worker env vars are absent across `agy` swarm, Claude Code, Cursor, or Codex file/shell hooks, `hook-adapter.mjs` / `policy.mjs` resolves the active worktree boundary and git branch deterministically from tool payload paths (`.loop-studio/worktrees/<dir>/` prefix extraction), hook `cwd` / `git -C <dir>` target directory, and active `in_progress` Work Item entries in git-common-dir `.loop-studio/epic-state/`.
  - **Worktree & owned-path isolation:** When an active worktree context resolves (via `LOOP_WORKTREE_ROOT`, payload `.loop-studio/worktrees/<dir>/`, or `cwd` inside a worktree), writes outside that worktree root (including to the main checkout or sibling worktrees) return `deny`; `LOOP_OWNED_PATHS` (or state-derived `owned_paths[]` for that worktree), `PROTECTED_PATH_PREFIXES`, and `TEST_FILE_PATTERN` evaluate against worktree-relative paths. Furthermore, when `LOOP_WORKTREE_ROOT` is absent while `.loop-studio/epic-state/` has active `in_progress` Work Items during `build`, `policy.mjs` fails closed (`deny`) on writes targeting the main checkout outside `.loop-studio/worktrees/` (and on shell `git commit` / `git merge` / `git cherry-pick` executed without an assigned worktree `cwd` or `-C <dir>`), paired with `epic-build.mjs integrate`'s deterministic `git diff --name-only` backstop.
  - **Branch-aware `main` shell guard:** Extend `checkShellCommand` when `LOOP_PHASE=build` (or when active `epic-state` / worktree `build` context resolves) to resolve the target branch from `LOOP_WORKTREE_ROOT` / hook `cwd` / `-C <dir>` and deny `git commit`, `git merge`, `git cherry-pick`, and unqualified `git push` targeting `main`, while permitting commits on `wi/*` worktree branches (and preserving `agy` exit-0 JSON deny stdout format in `hook-adapter.mjs`). Complements `.githooks/pre-commit` and `.githooks/pre-push` (`repo-infra`).

### 4. Artifact Linting & Fast Local Gates (`lint-artifacts.mjs`, `lint-secrets.mjs`, `run-tier0.mjs`, `lib.mjs`, `jev-triage.mjs`, `jev-test-guard.mjs`, `doctor.mjs`)

- **`lint-artifacts.mjs`:** Retires mandatory `wave` count and per-wave disjoint `owned_paths` checks (retaining optional numeric `wave` compatibility); validates `branch_mode ∈ ["epic", "trunk"]`, `epic_branch` format `epic/<num>-<slug>` when `epic`, non-empty `owned_paths[]` per WI, valid acyclic `depends_on[]`, valid `target`, and 100% `intent.md` AC coverage.
- **`lint-secrets.mjs`:** Adds `.loop-studio` and `.worktrees` to non-git fallback `IGNORE_DIRS` so local caches and active worktree directories are never mis-scanned outside git.
- **`run-tier0.mjs`:** Spawns all 9 Tier 0 steps concurrently via async `child_process.spawn`, buffers per-step `stdout`/`stderr`/duration, prints results and full diagnostics in canonical `STEPS` order, and fails non-zero if any step fails.
- **`lib.mjs` + Jev Bounded Concurrency:** Adds `mapWithConcurrency(items, limit, worker)` (default `4` from `loop.yaml`, `--concurrency` override). `jev-triage.mjs` (`triageFindingsWithJev`) runs per-finding `systemOne` calls concurrently, outputs `records`/`latencies`/`settled`/`escalated` strictly in `workingFindings` order, and on `api_error` stops dispatching new work, waits for in-flight calls to settle, and escalates 100% to System-2. `jev-test-guard.mjs` (`checkTestGuardWithJev`) evaluates `testChunks` concurrently in exact diff order with independent per-chunk deterministic/manual-review fallback.
- **`doctor.mjs`:** Surfaces `.loop-studio/epic-state/*.json` summary (including `halted`, `reverify_needed`, and `push_pending` warnings) alongside existing worktree hygiene and queue diagnostics.

## Failure Modes, Safety & Recovery

- **Double isolation / stranded edits:** Eliminated by `workspace: inherit` on `builder` + orchestrator-owned `.loop-studio/worktrees/` + `LOOP_WORKTREE_ROOT` write confinement.
- **Concurrent state corruption / lock deadlock:** Prevented by atomic write-rename, PID+TTL link locks, and strict `.flush.lock` → per-epic lock acquisition order.
- **Unresolved safety boundaries:** Retry exhaustion, `escalate`, Round 5+, guard `block`, merge conflict, moved-tip re-verify failure, divergence, or owned-path violation immediately halts new dispatches while preserving integrated `epic/*` commits and all halted/unfinished worktrees for in-place reuse.
- **Remote push resilience:** Offline/unauth incremental pushes fail open (`push_pending`) and retry on next integration or Epic PR open; non-fast-forward divergence halts immediately without force-pushing or stacking local-only commits.
- **Fast-gate correctness parity:** Parallel Tier 0 buffers and prints in exact canonical order with zero dropped failures; per-worktree `tsconfig.tsbuildinfo` prevents cross-worktree cache races; bounded Jev concurrency preserves exact input order and fail-safe System-2 / regex fallbacks.

## Hard-to-Reverse Decisions (ADRs)

- [ADR-001: Epic DAG State, Path Leasing, Single-Layer Worktrees & Incremental Integration](../adr/ADR-001-epic-dag-state-leasing-and-incremental-integration.md)
- [ADR-002: Epic Lifecycle Markers, Plan-Authorized Telemetry & PR Reconciliation](../adr/ADR-002-epic-lifecycle-markers-and-pr-reconciliation.md)
- [ADR-003: Fast Local Gates — Concurrent Ordered Tier 0, Worktree-Safe Incremental Typecheck & Bounded-Concurrency System-1](../adr/ADR-003-fast-local-gates-and-bounded-concurrency.md)

## Verification Strategy (Tier 0–3)

- **Tier 0:** `npm run harness:check`, `npm run lint:biome`, `npm run lint:artifacts`, `npm run lint:secrets`, and `npm run typecheck` (all executed via `npm run check:tier0`).
- **Tier 1:** Vitest suite (`vitest run tests/harness`) covering:
  - `epic-build.mjs`: DAG eligibility, path-lease serialization, worktree claim/reuse, owned-path git-diff rejection, squash integration + moved-tip re-verification, offline vs. diverged push classification, rework superseding + transitive `reverify_needed`.
  - `ticket-telemetry.mjs` & `pr-listen.mjs`: `status` label coalescing, `plan_authorized` pre-approval/hygiene guards, `wi-to-epic` / `epic-to-main` / `wi-to-main` reconciliation (including out-of-order `trunk` epic closure).
  - `policy.mjs` & `hook-adapter.mjs`: worktree path boundary (`LOOP_WORKTREE_ROOT` + `.loop-studio/worktrees/`), `main` commit/push blocks in `build`, `agy` exit-0 JSON deny.
  - `run-tier0.mjs`, `lint-artifacts.mjs`, `lint-secrets.mjs`, `jev-triage.mjs`, `jev-test-guard.mjs`: ordered concurrent Tier 0 output/failure surfacing, legacy `wave` compatibility + DAG checks, bounded Jev concurrency ordering & `api_error` abort/fallback parity.
- **Tier 2 / 3 (if applicable):** None required for internal runtime scripts beyond Tier 0/1 deterministic contracts (`tier3_evals_auto_run: false`).
