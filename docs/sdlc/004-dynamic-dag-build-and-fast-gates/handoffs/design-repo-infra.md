---
epic_id: "004"
phase: "design"
target: "repo-infra"
next_phase: "plan"
---

# Phase Handoff: Design (`repo-infra`)

## Completed Artifacts

- `docs/sdlc/004-dynamic-dag-build-and-fast-gates/design/repo-infra.md` (`status: approved`, `AC-001`, `AC-002`, `AC-004`, `AC-005`, `AC-007`–`AC-010`)
- `docs/sdlc/004-dynamic-dag-build-and-fast-gates/adr/ADR-001-epic-dag-state-leasing-and-incremental-integration.md` (`Accepted`)
- `docs/sdlc/004-dynamic-dag-build-and-fast-gates/adr/ADR-002-epic-lifecycle-markers-and-pr-reconciliation.md` (`Accepted`)
- `docs/sdlc/004-dynamic-dag-build-and-fast-gates/adr/ADR-003-fast-local-gates-and-bounded-concurrency.md` (`Accepted`)
- Parent Epic Issue: `#28`

## Settled Decisions

- **Incremental TypeScript cache (`tsconfig.json`):** Enable `"incremental": true` and `"tsBuildInfoFile": "./.loop-studio/cache/tsconfig.tsbuildinfo"` so each worktree keeps an isolated cache already ignored by `.gitignore` and `biome.json`.
- **Scripts, hooks, templates & GitHub setup:** Register `build:epic` and `telemetry:status` in `package.json`; add `LOOP_PHASE=build` `main` commit/push blocks to `.githooks/pre-commit` and `.githooks/pre-push`; reorder `.github/ISSUE_TEMPLATE/epic.yml` (`epic` default first); update `.github/pull_request_template.md` (`Closes` vs. `Relates to`); and seed `status:in-progress` / `status:awaiting-epic-pr` in `scripts/setup-github.sh`.
- **CI triggers & filters (`.github/workflows/ci.yml`):** Keep `push` restricted to `[main]` (preventing premature CI runs on incremental `epic/*` pushes) while keeping `pull_request: [main, "epic/**"]`, and expand the `harness` paths filter to cover `tsconfig*.json`, `biome.json`, `vitest.config.ts`, `.gitignore`, `.githooks/**`, and `scripts/**`.

## Deferred Items (Non-Blocking)

- None (`repo-infra` R1 `--full` verified clean with `0` findings across all 3 lenses).

## Next Action

- Run **`/loop-plan 28`** once all four target design docs are approved (`node harness/scripts/context-pack.mjs --phase plan --epic 004-dynamic-dag-build-and-fast-gates`).
