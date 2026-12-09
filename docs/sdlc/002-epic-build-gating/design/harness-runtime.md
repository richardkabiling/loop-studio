---
epic_id: "002"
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
status: superseded
---

# Design: Harness Deterministic Runtime (`harness-runtime`)

## Intent Traceability

| AC ID | How This Target Satisfies It |
| :--- | :--- |
| `AC-001` | Introduces a cohesive deterministic state CLI (`harness/scripts/epic-build-state.mjs`) managing shared git-common-dir `.loop-studio/epic-state/<epic-id>.json`, computing remaining runnable wave Work Items from immutable `work-items.json`, and recording local squash-integrated commits onto `epic/<num>-<slug>`. |
| `AC-002` | Tracks rework superseding (`built_local` -> `in_progress`), computes transitive downstream dependents from `work-items.json`'s `depends_on[]` DAG to mark them `reverify_needed`, records re-verification passes/reopenings, aggregates compact consolidated Epic Loop Receipt & Epic PR evidence roll-ups, and enforces readiness before opening the consolidated Epic PR. |
| `AC-003` | Supports `pr_open` Work Item states and `pr_scope` tracking (`wi-to-epic`, `wi-to-main`) so wave-blocking and final-wave human PR merge gates resolve cleanly on `telemetry:flush` and `epic-build-state.mjs next`. |
| `AC-004` | Supports single-Work-Item transitions (`in_progress`, `rejected`/`rework`, `built_local`, `pr_open`) in `epic-build-state.mjs` and `ticket-telemetry.mjs` so `loop-build <work item>` shares identical state and telemetry invariants with `loop-build <epic>`. |
| `AC-005` | `epic-build-state.mjs` and `ticket-telemetry.mjs evidence` enforce parent-branch and PR base-branch consistency against `work-items.json` (`branch_mode: epic` -> `epic/<num>-<slug>` default; opt-in `trunk` -> `main`), paired with `lint-artifacts.mjs` validation of `branch_mode` and `epic_branch` naming format (`epic/<num>-<slug>`). |
| `AC-006` | Persists `halted` state (with halt reason and preserved worktree path) while keeping already-passed siblings `built_local` on `epic/<num>-<slug>`, and records non-blocking semantic guard `warn` summaries per Work Item for consolidated receipt visibility without halting progression. |
| `AC-007` | Extends `harness/scripts/ticket-telemetry.mjs` and `harness/scripts/telemetry-hygiene.mjs` with: (a) offline-queueable `status` label transitions (`status:in-progress`, `status:awaiting-epic-pr`, `clear`), (b) additive `approval.status: "plan_authorized"` guarded fail-closed by `plan.md` `status: approved`, and (c) `pr_scope`-aware open-PR reconciliation preventing premature closure/double-counting on `wi-to-epic` PRs while finalizing Epic closure and distributed milestones on `epic-to-main` and final `trunk` `wi-to-main` merges. |
| `AC-008` | Fail-closed `PreApprovalError` in `ticket-telemetry.mjs` rejects `plan_authorized` on `routine`, `expedited`, and `emergency` tiers; existing `jev-tier-check.mjs`, `jev-proportionality-guard.mjs`, `jev-test-guard.mjs`, and `policy.mjs` path-floor checks remain intact without weakening. |
| `AC-009` | Hardens `harness/guards/policy.mjs` (compiled to all four tools via `harness/sync/sync.mjs`) to deny direct `git commit`, `git merge`, and `git cherry-pick` when `LOOP_PHASE=build` on `main`, and deny direct pushes targeting `main` during `build` or from `wi/*`/`epic/*` branches. |
| `AC-010` | Uses only Node 24 stdlib, existing devDependencies (`ajv`, `yaml`), local git-common-dir JSON files, and `gh` CLI—zero hosted services or tool-specific runtime forks across `agy`, Claude Code, Cursor, and Codex. |

## Proportionality & Scope

- **In scope:**
  - **One new cohesive runtime module:** `harness/scripts/epic-build-state.mjs` owning `.loop-studio/epic-state/<epic-id>.json` lifecycle, atomic locked writes, wave/dependency scheduling, rework downstream DAG invalidation, and consolidated Epic receipt/evidence roll-up generation.
  - **Targeted extensions to `harness/scripts/ticket-telemetry.mjs` & `harness/scripts/telemetry-hygiene.mjs`:** `status` subcommand + coalesced `issue-status` queue item, additive `"plan_authorized"` approval status with fail-closed `plan.md` approval check, and `pr_scope`-aware `evidence` + `flush` reconciliation.
  - **Targeted validation alignment in `harness/scripts/lint-artifacts.mjs`:** preserve existing `branch_mode` (`epic` | `trunk`) checks and validate `epic_branch` naming (`epic/<num>-<slug>`) when `branch_mode === "epic"`.
  - **Targeted hardening to `harness/guards/policy.mjs` (and `hook-adapter.mjs` branch context pass-through):** block direct commits/merges/cherry-picks and unqualified pushes on `main` during `LOOP_PHASE=build`, inspect `-C <dir>` targets and chained branch switches to `main`, and block direct `main` pushes from `wi/*`/`epic/*`.
  - **Read-only status surfacing in `harness/scripts/doctor.mjs`:** report active in-flight / halted epic build state count alongside telemetry queue and pending PRs (informational, non-blocking).
  - **Re-syncing compiled adapters via `harness/sync/sync.mjs`:** recompile `builder` (`workspace: inherit` from `harness-agents`) and updated guards so `.agents/hooks.json`, `.claude/`, `.cursor/`, `.codex/`, and `harness/generated/` stay zero-drift and preserve unmerged `wi/*` worktrees uniformly across all four tools.
- **Explicitly out of scope:**
  - Replacing `loop-build` agent orchestration with an autonomous shell loop runner or daemon (the active coding agent invokes these small deterministic CLIs at each step).
  - Modifying `jev-triage.mjs`, `jev-tier-check.mjs`, `jev-proportionality-guard.mjs`, `jev-test-guard.mjs`, or lens rubrics.
  - Adding any new npm dependencies or database/storage engines.

## Interfaces, Contracts & Boundaries

### 1. Epic Build State Seam (`harness/scripts/epic-build-state.mjs`)
Deep module with a small, composable CLI surface operating on shared git-common-dir `.loop-studio/epic-state/<epic-id>.json` (atomic temp-file + rename writes under per-epic lock with PID + TTL stale-lock recovery):

- **`init --epic <slug-or-manifest>`:** Initializes state from immutable `docs/sdlc/<epic>/work-items.json` if absent (validating `branch_mode` and required `epic_branch` format when `epic`), optionally reconciling already-integrated Work Items from `epic/<num>-<slug>` commit trailers (`(<WI-id>, ...)`), and returns the current state summary without mutating `work-items.json`.
- **`next --epic <slug>`:** Computes the next runnable wave slice of incomplete Work Items (`pending`, stale/interrupted `in_progress`, or resumed `halted`—including preserved `worktree` / `branch` metadata for clean crash or halt resumption) whose `depends_on[]` are satisfied (`built_local` or `merged`), plus any `reverify_needed` items and whether the epic is blocked on open `pr_open` Work Item PRs or ready for the consolidated Epic gate.
- **`transition --epic <slug> --wi <WI-id> --status <state>`:** Atomically transitions a Work Item across the canonical state enum (`pending | in_progress | built_local | pr_open | halted | reverify_needed | merged`) with optional metadata (`--commit <sha>`, `--branch <name>`, `--worktree <path>`, `--pr <num>`, `--reason <text>`, `--summary-json <path>` capturing local-gate checks, lens rounds/dispositions, guard `warn`s, and deferred items). Also exported as a library function so `ticket-telemetry.mjs flush` routes all epic-state updates through the exact same per-epic lock.
  - **Rework DAG invalidation invariant:** Transitioning a previously `built_local` Work Item back to `in_progress` automatically walks transitive downstream dependents in `work-items.json` (`depends_on[]`) and marks every already-integrated (`built_local`) downstream Work Item `reverify_needed`, returning the ordered list of downstream Work Items and their `verify_command`s to re-run after re-integration.
  - **Re-verification outcome:** Marking a `reverify_needed` item `verified` restores it to `built_local`; marking it `reopen` transitions it back to `in_progress` with its failure reason and blocks the consolidated Epic gate until remediated.
- **`receipt --epic <slug> [--format markdown|evidence-json]`:** Generates the compact per-Work-Item roll-up (WI ID, target, linked Issue `#`, local-gate / re-verify status, lens rounds/dispositions, aggregated guard `warn`s, deferred items, AC verification map) and asserts epic readiness (`ready: true` only when every Work Item is `built_local` on `epic` mode or `merged` on `trunk` mode with zero `halted`, `pr_open`, or `reverify_needed` items).

### 2. Ticket Telemetry & Lifecycle Extensions (`ticket-telemetry.mjs` & `telemetry-hygiene.mjs`)
Extends Epic 001 contracts (see [ADR-002](../adr/ADR-002-epic-lifecycle-markers-and-pr-reconciliation.md)) while preserving full backward compatibility with `schema_version: "1.0"`:

- **`status` subcommand (`ticket-telemetry.mjs status`):**
  - Inputs: `--state <in_progress|awaiting_epic_pr|clear>`, concrete `--issue <num>` or symbolic `--target-key <wi:...>`, optional `--plan-artifact <docs/sdlc/.../plan.md>`, `--tier <tier>`, `--dry-run`.
  - **Fail-closed plan-approval check:** On `standard` builds, requires sibling `plan.md` with `status: approved` before applying or queueing autonomous status markers (exit `2` `PreApprovalError` otherwise).
  - Online: ensures label exists (`status:in-progress`, `status:awaiting-epic-pr`), applies the desired label and removes the opposite label via `gh` CLI (or removes both on `clear`).
  - Offline / deferred target: enqueues a coalesced `issue-status` operation in shared `.loop-studio/publish-queue/` (superseding any older queued `issue-status` item for the same issue/targetKey) and exits `0` with `{ status: "queued", queueId }`.

- **`publish` subcommand extensions:**
  - Accepts `--approval-status <approved|approved_with_pr|plan_authorized|merged|pr_opened>`.
  - **Fail-closed authority boundary:** Rejects `--approval-status plan_authorized` (exit `2` `PreApprovalError`) unless `phase === "build"`, `tier === "standard"`, and a validated in-repo `docs/sdlc/.../plan.md` has frontmatter `status: approved`. Never allows `plan_authorized` on `routine`, `expedited`, `emergency`, or non-`build` phases.
  - Supports consolidated Epic `gate: "local"` telemetry on the Parent Epic Issue (`phase: "build"`, `workItemId: null`, `epicId` set) symmetrical with `gate: "distributed"` on Epic PR merge.

- **`evidence` & `flush` `pr_scope` reconciliation & branch-targeting validation:**
  - `evidence` accepts `--pr-scope <wi-to-epic|epic-to-main|wi-to-main|spec-to-main>`, `--base <branch>`, optional `--linked-wi-issues <n,n,...>` (for `epic-to-main`), `--parent-epic-issue <num>`, and `--manifest <docs/sdlc/.../work-items.json>` (for `trunk` `wi-to-main`), persisting them in `.loop-studio/pending-prs/pr-<N>.json`. (Defaults cleanly to existing Epic 001 behavior when `--pr-scope` is omitted.)
  - **PR base-branch consistency validation (`AC-005`):** When `--pr-scope` and `--base` (and optional `--manifest`) are supplied, `evidence` rejects mismatches fail-closed (e.g., `wi-to-epic` must target `epic/*` matching manifest `epic_branch`; `epic-to-main` and `wi-to-main` must target `main`; `wi-to-main` on a `branch_mode: epic` manifest is rejected).
  - **Cross-module lock discipline:** `flush` acquires `.flush.lock` for queue/PR processing and delegates **all** `.loop-studio/epic-state/<epic-id>.json` mutations through `epic-build-state.mjs`'s exported transition function (strict lock acquisition order: `.flush.lock` -> per-epic lock; `epic-build-state.mjs` never acquires `.flush.lock`), eliminating concurrent read-modify-write races and deadlocks between `flush` and parallel worktrees.
  - `flush` processing order under existing `.flush.lock`:
    1. `create-issue` (unchanged from Epic 001).
    2. `issue-status` (coalesced per target; resolves symbolic keys via `.resolved-refs.json`).
    3. `pending-prs` reconciliation via `gh pr view` (every delegated `epic-build-state.mjs` transition is idempotent when the Work Item is already in the target state, and the pending-PR tracker file is **always removed last**, only after all remote/label/state mutations succeed):
       - `wi-to-epic` + `MERGED`: delegate `pr_open` -> `built_local` transition to `epic-build-state.mjs` (under per-epic lock), keep WI issue open with `status:awaiting-epic-pr`, emit **no** `gate: "distributed"` telemetry, then remove tracker.
       - `epic-to-main` + `MERGED`: publish single Epic `gate: "distributed"` milestone on Parent Epic Issue, clear `status:awaiting-epic-pr` on linked WI issues, delegate `merged` transitions for epic WIs to `epic-build-state.mjs`, then remove tracker.
       - `wi-to-main` + `MERGED`: publish WI `gate: "distributed"` milestone on canonical target, clear status labels on WI issue, delegate `merged` transition to `epic-build-state.mjs`; if linked to a `trunk` epic whose `work-items.json` WIs are now all `merged`, close `parent_epic_issue` and publish the single Parent Epic `gate: "distributed"` completion milestone, then remove tracker.
       - `spec-to-main` + `MERGED`: unchanged from Epic 001 (publish `gate: "distributed"` on Epic issue, then remove tracker).
       - Any scope + `CLOSED` (unmerged): for `wi-to-epic` and `wi-to-main` PRs, first delegate a transition in `epic-build-state.mjs` moving the Work Item from `pr_open` back to `in_progress` with the unmerged-close reason and preserved branch/worktree metadata (and revert `status:awaiting-epic-pr` -> `status:in-progress` on `wi-to-epic` so the ticket matches its unmerged state); then discard any unsent queued `gate: "distributed"` entry for that PR and remove the tracker last—without closing issues or recording completion telemetry.
    4. `publish-telemetry` (unchanged chronological delivery with hygiene re-validation).

### 3. `main`-Protection Guard Hardening (`harness/guards/policy.mjs` & `hook-adapter.mjs`)
- Keep `checkShellCommand(command, env, options)` pure and unit-testable by accepting optional `{ currentBranch, targetBranches }` (populated by `hook-adapter.mjs` via lightweight branch lookup for the hook working directory and any explicit `git -C <dir>` path only when a command matches mutating git verbs).
- **Deny rules added:**
  - When `LOOP_PHASE=build` and `currentBranch === "main"` (or a `git -C <dir>` target directory resolves to `main`), deny **any** `git commit`, `git merge`, `git cherry-pick`, or `git push` (including unqualified `git push` / `git push origin` without an explicit refspec) with actionable guidance to build in a `wi/*` worktree and integrate onto `epic/<num>-<slug>` (or open a PR).
  - When `LOOP_PHASE=build`, deny compound shell commands that switch to `main` (`git checkout main` / `git switch main`) followed by a mutating git command (`commit`, `merge`, `cherry-pick`, `push`) in the same invocation.
  - Continue denying explicit `git push ... main` / `HEAD:main` during `LOOP_PHASE=build` (updating message to reference `wi/*` or `epic/*` branches + PR) **and** deny explicit `git push ... HEAD:main` / `origin main` whenever `currentBranch` starts with `wi/` or `epic/` regardless of `LOOP_PHASE`.
- **Agy fail-closed compatibility:** Preserve exact tool-native deny semantics in `hook-adapter.mjs` (specifically `agy` exit-0 JSON deny response, Claude/Cursor/Codex adapter formats).

### 4. Manifest Validation (`harness/scripts/lint-artifacts.mjs`)
- Retain existing `work-items.json` validation (`branch_mode ∈ ["trunk", "epic"]`, required `epic_branch` when `epic`) and additionally verify `epic_branch` matches `epic/<num>-<slug>` whenever `branch_mode === "epic"`.

## Failure Modes, Safety & Recovery

| Failure Mode | System Behavior & Recovery |
| :--- | :--- |
| **Parallel worktree concurrent state writes** | `.loop-studio/epic-state/<epic-id>.json` resolves via `git rev-parse --git-common-dir` and serializes mutations under a per-epic lock with PID + TTL stale-lock recovery + atomic temp-file rename; worktree cleanup never loses epic state. |
| **Mid-epic crash or safety halt during parallel wave** | Passed sibling Work Items remain committed on `epic/<num>-<slug>` with `built_local` status; halted and unfinished siblings stay unmerged in their `wi/*` worktrees with worktree paths recorded in epic state for immediate inspection and clean `next` resume. |
| **Merge conflict during local squash integration onto `epic/*`** | Orchestrator aborts the squash merge cleanly on `epic/<num>-<slug>` (leaving `epic/*` clean at its last good commit), marks the conflicting WI `halted` with conflict reason, and preserves the `wi/*` worktree intact for human conflict resolution. |
| **Unauthorized autonomous telemetry / status mutation** | Fail-closed exit `2` (`PreApprovalError`) whenever `plan_authorized` or autonomous `status` runs without an in-repo approved `plan.md`, or on any fast-tier / non-`build` phase. |
| **Offline GitHub during status transitions or rework** | `issue-status` operations enqueue atomically and coalesce per target; local epic execution proceeds unblocked and reconciles cleanly when `flush` runs online. |
| **Out-of-band PR merge in GitHub web UI** | `flush` queries `gh pr view` on tracked `pending-prs`, handling `wi-to-epic` unblock, `epic-to-main` finalization, and final `trunk` `wi-to-main` Epic closure identically to CLI merges. |
| **Accidental direct `git commit` on `main` during `build`** | Blocked deterministically across all four tools by `policy.mjs` (with `agy` exit-0 JSON deny) and backed up by `.githooks/pre-commit`. |

## Hard-to-Reverse Decisions (ADRs)

- [ADR-001: Shared Epic Build State, Squash Local Integration & Rework Re-Verification](../adr/ADR-001-epic-build-state-and-local-integration.md)
- [ADR-002: Work Item Lifecycle Labels, Plan-Authorized Telemetry & Single-Count Epic PR Reconciliation](../adr/ADR-002-epic-lifecycle-markers-and-pr-reconciliation.md)

## Verification Strategy (Tier 0–3)

- **Tier 0 (`check:tier0`):**
  - `lint:biome`, `typecheck`, `harness:check`, and `lint:secrets` verify formatting, types, four-tool adapter sync, and secret hygiene.
- **Tier 1 (`vitest run tests/harness`):**
  - New contract & unit test suite (`tests/harness/epic-build-state.test.ts`) using temporary git/worktree repos (no network, no custom mock framework) verifying: shared git-common-dir state persistence, wave scheduling (`next`) including interrupted `in_progress` and `halted` resumption, halt preservation, rework transitive downstream DAG `reverify_needed` invalidation & reopen, consolidated receipt/evidence roll-up readiness checks, and fresh-clone init reconciliation.
  - Extended `tests/harness/ticket-telemetry-contract.test.ts` & `tests/harness/ticket-telemetry-queue.test.ts` (stubbed `gh` runner) verifying: `status` label toggling & offline coalescing, `approval.status: "plan_authorized"` schema validation + fail-closed `PreApprovalError` on missing/draft `plan.md` and fast tiers, `evidence` `pr_scope` vs. `--base` / manifest `branch_mode` consistency rejection, delegated idempotent per-epic-lock updates from `flush` (removing `pending-prs` trackers only after state transitions succeed), `wi-to-epic` merge suppression (no closure, no `distributed` telemetry, state -> `built_local`), `epic-to-main` single-count Epic `distributed` milestone + label cleanup, `trunk` final-WI Parent Epic auto-closure, and unmerged `CLOSED` PR cleanup (including `pr_open` -> `in_progress` recovery for `wi-to-epic`/`wi-to-main` PRs).
  - Extended `tests/harness/guards.test.ts` verifying `policy.mjs` blocks `git commit`, `git merge`, `git cherry-pick`, unqualified `git push`, `-C <main-dir>` mutations, and chained `checkout main && commit` on `main` when `LOOP_PHASE=build`, plus `git push ... main` from `wi/*`/`epic/*`, while permitting non-build `main` commits (e.g., `intent`/`design`/`plan` approval).
  - Extended `tests/harness/sync-and-linters.test.ts` verifying `lint-artifacts.mjs` rejects malformed `epic_branch` names when `branch_mode === "epic"`.
- **Tier 2 / 3 (if applicable):** Not applicable (`harness-runtime` is deterministic local Node automation fully verified at Tier 0/1).
