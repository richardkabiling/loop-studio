---
epic_id: "002"
phase: "design"
target: "repo-infra"
next_phase: "plan"
---

# Phase Handoff: Design (`repo-infra`)

## Completed Artifacts

- `docs/sdlc/002-epic-build-gating/design/repo-infra.md` (`status: approved`, `AC-002`, `AC-005`, `AC-007`, `AC-009`, `AC-010`)
- Parent Epic Issue: `#10`

## Settled Decisions

- Flip `.github/ISSUE_TEMPLATE/epic.yml` `branch_mode` dropdown default to `epic` first and `trunk` second.
- Clarify `.github/pull_request_template.md` `Closes / Links` guidance across `epic/*` -> `main` (`Closes #<epic>, Closes #<wi-1>, ...`), `wi/*` -> `epic/*` (`Relates to #<wi>`, never `Closes`), and `wi/*` -> `main` (`Closes #<wi>` or canonical PR fallback).
- Seed `status:in-progress` and `status:awaiting-epic-pr` labels in `scripts/setup-github.sh`.
- Add `telemetry:status` and `build:state` script aliases to `package.json`.
- Harden `.githooks/pre-commit` (`LOOP_PHASE=build` + `HEAD = main` block) and `.githooks/pre-push` (`LOOP_PHASE=build` inspecting both local `HEAD = main` and Git `pre-push` stdin remote refs targeting `refs/heads/main`).
- Keep `.github/workflows/ci.yml` (`contents: read`, already covering `[main, "epic/**"]`), `.gitignore`, and `biome.json` unchanged.

## Deferred Items (Non-Blocking)

- None (1 Jev-settled Round 1 finding resolved; Round 2 `--diff` verified clean with 0 findings).

## Next Action

Run `/loop-plan` for Epic `#10` (`002-epic-build-gating`):
- `node harness/scripts/context-pack.mjs --phase plan --epic 002-epic-build-gating`
