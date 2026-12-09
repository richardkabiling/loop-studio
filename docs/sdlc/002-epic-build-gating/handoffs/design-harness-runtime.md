---
epic_id: "002"
phase: "design"
target: "harness-runtime"
next_phase: "plan"
---

# Phase Handoff: Design (`harness-runtime`)

## Completed Artifacts

- `docs/sdlc/002-epic-build-gating/design/harness-runtime.md` (`status: approved`, `AC-001`–`AC-010`)
- `docs/sdlc/002-epic-build-gating/adr/ADR-001-epic-build-state-and-local-integration.md` (`Accepted`)
- `docs/sdlc/002-epic-build-gating/adr/ADR-002-epic-lifecycle-markers-and-pr-reconciliation.md` (`Accepted`)
- Parent Epic Issue: `#10`

## Settled Decisions

- Add cohesive CLI `harness/scripts/epic-build-state.mjs` (`init`, `next`, `transition`, `receipt`) managing shared git-common-dir `.loop-studio/epic-state/<epic-id>.json` under per-epic lock + atomic temp-file writes, keeping committed `work-items.json` immutable.
- `next` schedules `pending`, stale/interrupted `in_progress`, and resumed `halted` WIs (preserving worktree/branch metadata); reworking a `built_local` WI transitively marks downstream `depends_on[]` dependents `reverify_needed`; `receipt` generates compact per-WI roll-ups and asserts epic readiness.
- Extend `ticket-telemetry.mjs` & `telemetry-hygiene.mjs` with offline-queueable coalesced `status` labels (`status:in-progress`, `status:awaiting-epic-pr`, `clear`), additive `approval.status: "plan_authorized"` within `schema_version: "1.0"` guarded fail-closed by approved `plan.md` (rejected on fast tiers and non-`build` phases), `evidence` `pr_scope` + `--base` / manifest consistency checks, and `flush` reconciliation delegating all epic-state mutations through `epic-build-state.mjs` (strict `.flush.lock` -> per-epic lock order, removing trackers strictly last, idempotent transitions, and `pr_open` -> `in_progress` recovery on unmerged `CLOSED` WI PRs).
- Harden `harness/guards/policy.mjs` + `hook-adapter.mjs` to deny `git commit`, `git merge`, `git cherry-pick`, unqualified `git push`, `-C <main-dir>` mutations, and chained `checkout/switch main` mutations during `LOOP_PHASE=build`, plus direct `main` pushes from `wi/*`/`epic/*`.
- Validate `epic_branch` format (`epic/<num>-<slug>`) in `lint-artifacts.mjs`, surface active epic state in `doctor.mjs`, and re-sync 4-tool adapters via `harness/sync/sync.mjs`.

## Deferred Items (Non-Blocking)

- None (all 6 Jev-settled findings across Rounds 1–2 resolved; Round 3 `--diff` verified clean with 0 findings).

## Next Action

Run `/loop-plan` for Epic `#10` (`002-epic-build-gating`):
- `node harness/scripts/context-pack.mjs --phase plan --epic 002-epic-build-gating`
