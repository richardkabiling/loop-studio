---
epic_id: "002"
phase: "design"
target: "harness-agents"
next_phase: "plan"
---

# Phase Handoff: Design (`harness-agents`)

## Completed Artifacts

- `docs/sdlc/002-epic-build-gating/design/harness-agents.md` (`status: approved`, `AC-001`–`AC-010`)
- `docs/sdlc/002-epic-build-gating/adr/ADR-001-epic-build-state-and-local-integration.md` (`Accepted`)
- `docs/sdlc/002-epic-build-gating/adr/ADR-002-epic-lifecycle-markers-and-pr-reconciliation.md` (`Accepted`)
- Parent Epic Issue: `#10`

## Settled Decisions

- Flip standard-epic default `branch_mode` from `trunk` to `epic` (`opt_in_trunk_branch: true`) across `loop.yaml` (`planning.branching`, `planning.build_gating`, aligned `phases.build`, `telemetry.epic_state_dir` / `status_labels`), `AGENTS.md`, `loop-plan/SKILL.md`, `harness/templates/plan.md`, and `loop/SKILL.md`.
- Keep one unified `loop-build` skill supporting `<epic>`, `<work item>`, and fast tiers with explicit overrides (`--approve-per-wi`, `--pr-per-wi`, `--auto-open-epic-pr` or natural-language equivalents), upfront gating profile printout, and startup `plan.md` `status: approved` pre-flight.
- Portable four-tool worktree ownership: `loop-build` explicitly creates and owns `git worktree` checkouts (`wi/<num>-<slug>` off `epic/<num>-<slug>` or `main`), while `harness/agents/builder.md` uses `workspace: inherit` and scopes returns to Tier 0/1 checks, changed files, and AC summary.
- Inline `LOOP_PHASE=build` on every build git command (`commit`, `merge`, `cherry-pick`, `push`) across `loop-build/SKILL.md` and `AGENTS.md`.
- Full safety hard-stop, rework + downstream DAG re-verification, branch-aware `loop-build <work item>` approval prompts, opt-in `trunk` post-final-wave exit/handoff, `--approve-per-wi` reject semantics, `gates.distributed.ci` retry cap, and exit `2`/`3` + offline push/PR clean recovery contracts settled.

## Deferred Items (Non-Blocking)

- None (all 13 Jev-settled findings across Rounds 1–2 resolved; Round 3 `--diff` verified clean with 0 findings).

## Next Action

Run `/loop-plan` for Epic `#10` (`002-epic-build-gating`):
- `node harness/scripts/context-pack.mjs --phase plan --epic 002-epic-build-gating`
