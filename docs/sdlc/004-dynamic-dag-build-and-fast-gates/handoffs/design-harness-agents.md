---
epic_id: "004"
phase: "design"
target: "harness-agents"
next_phase: "plan"
---

# Phase Handoff: Design (`harness-agents`)

## Completed Artifacts

- `docs/sdlc/004-dynamic-dag-build-and-fast-gates/design/harness-agents.md` (`status: approved`, `AC-001`–`AC-010`)
- `docs/sdlc/004-dynamic-dag-build-and-fast-gates/adr/ADR-001-epic-dag-state-leasing-and-incremental-integration.md` (`Accepted`)
- `docs/sdlc/004-dynamic-dag-build-and-fast-gates/adr/ADR-002-epic-lifecycle-markers-and-pr-reconciliation.md` (`Accepted`)
- `docs/sdlc/004-dynamic-dag-build-and-fast-gates/adr/ADR-003-fast-local-gates-and-bounded-concurrency.md` (`Accepted`)
- Parent Epic Issue: `#28`

## Settled Decisions

- **`loop.yaml`:** Quiet implicit `planning.branching.default_mode: epic` (preserving `opt_in_trunk_branch: true`), `planning.build_gating` defaults and overrides (`--approve-per-wi`, `--pr-per-wi`, `--auto-open-epic-pr`), `telemetry.epic_state_dir` & `status_labels`, `triage_cascade.concurrency: 4`, `system1_guards.test_guard.concurrency: 4`, and `phases.build` alignment.
- **`loop-plan` & `harness/templates/plan.md`:** Quietly default `standard` epics to `epic` branch mode without grilling branch mode unless `trunk` is requested; replace mandatory wave barriers with DAG `depends_on[]` + `owned_paths[]` + `verify_command`.
- **`loop-build`, `loop`, `builder.md`, `loop-receipt.md` & `AGENTS.md`:** Unify Epic mode (`status:in-progress` at `claim`, `plan_authorized` + `status:awaiting-epic-pr` strictly after `integrate`), Work-Item mode (manual gate, `Approve` onto `epic/*` vs. `Approve with PR` vs. `trunk` PR-only, halted worktree reuse, post-rework `reverify_needed` handoff cues), overrides (`--pr-per-wi` blocking-PR pause & fresh-session resume UX), recovery UX for `diverged` and offline `push_pending`, `builder.md` `workspace: inherit` with best-effort env hints + deterministic `git diff` backstops, and `<24 KB` `AGENTS.md` / `<16 KB` skill budgets.

## Deferred Items (Non-Blocking)

- None (`harness-agents` R2 `--diff` verified clean with `0` findings across all 4 lenses).

## Next Action

- Run **`/loop-plan 28`** once all four target design docs are approved (`node harness/scripts/context-pack.mjs --phase plan --epic 004-dynamic-dag-build-and-fast-gates`).
