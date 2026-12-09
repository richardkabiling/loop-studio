---
epic_id: "004"
phase: "design"
target: "harness-runtime"
next_phase: "plan"
---

# Phase Handoff: Design (`harness-runtime`)

## Completed Artifacts

- `docs/sdlc/004-dynamic-dag-build-and-fast-gates/design/harness-runtime.md` (`status: approved`, `AC-001`–`AC-010`)
- `docs/sdlc/004-dynamic-dag-build-and-fast-gates/adr/ADR-001-epic-dag-state-leasing-and-incremental-integration.md` (`Accepted`)
- `docs/sdlc/004-dynamic-dag-build-and-fast-gates/adr/ADR-002-epic-lifecycle-markers-and-pr-reconciliation.md` (`Accepted`)
- `docs/sdlc/004-dynamic-dag-build-and-fast-gates/adr/ADR-003-fast-local-gates-and-bounded-concurrency.md` (`Accepted`)
- Parent Epic Issue: `#28`

## Settled Decisions

- **Deep orchestration seam (`harness/scripts/epic-build.mjs`):** Owns `.loop-studio/epic-state/<epic-id>.json` (atomic writes, per-epic PID+TTL lock, strict `.flush.lock` → per-epic lock order), dynamic DAG `next` + exclusive `owned_paths[]` leasing, single-layer `.loop-studio/worktrees/` `claim` (`requires_manual_approval`, `--reset` checking uncommitted edits and unintegrated `wi/*` commits), fail-closed `integrate` (`branch_mode === "epic"`, passed local gate, `plan.md` `status: approved` + WI approval when required, no active `halted`/`diverged`, clean WI worktree + `owned_paths[]` diff check, detached integration worktree squash + moved-tip Tier 0 + deduplicated affected Tier 1 re-verify before advancing `epic/*`, incremental push classifying `offline_or_unauth` vs. `diverged`), rework `transition` (`reverify_needed` propagation), and `receipt` roll-up.
- **Lifecycle markers & PR reconciliation (`ticket-telemetry.mjs` + `pr-listen.mjs`):** Adds `status` (`status:in-progress` / `status:awaiting-epic-pr` / `clear` with coalesced queue ops), `plan_authorized` approval status (fail-closed exit `2` unless `plan.md` `status: approved`), and `pr_scope` reconciliation (`wi-to-epic`, `epic-to-main`, `wi-to-main` closing opt-in `trunk` Parent Epics on final WI merge).
- **Single-layer worktrees & four-tool guards (`sync.mjs`, `policy.mjs`, `hook-adapter.mjs`):** `builder` uses `workspace: inherit`; guards resolve worktree/branch context via env vars or deterministic `.loop-studio/epic-state/` + `cwd` / `-C` fallback (failing closed on main-checkout mutations while active `in_progress` WIs exist during `build`).
- **Artifact validation & fast local gates:** `lint-artifacts.mjs` retires mandatory `wave` barriers while preserving legacy read compatibility; `lint-secrets.mjs` non-git fallback skips `.loop-studio` and `.worktrees`; `run-tier0.mjs` runs 9 Tier 0 steps concurrently with canonical ordered output; `lib.mjs` `mapWithConcurrency` accelerates `jev-triage.mjs` and `jev-test-guard.mjs` with exact input order and preserved fallbacks; `doctor.mjs` surfaces `epic-state`.

## Deferred Items (Non-Blocking)

- None (`harness-runtime` R1–R4 fixes applied, including Round 4 `claim --reset` unintegrated-commit guard).

## Next Action

- Run **`/loop-plan 28`** once all four target design docs are approved (`node harness/scripts/context-pack.mjs --phase plan --epic 004-dynamic-dag-build-and-fast-gates`).
