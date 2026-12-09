---
epic_id: "004"
phase: "design"
target: "harness-docs"
next_phase: "plan"
---

# Phase Handoff: Design (`harness-docs`)

## Completed Artifacts

- `docs/sdlc/004-dynamic-dag-build-and-fast-gates/design/harness-docs.md` (`status: approved`, `AC-001`–`AC-010`)
- `docs/sdlc/004-dynamic-dag-build-and-fast-gates/adr/ADR-001-epic-dag-state-leasing-and-incremental-integration.md` (`Accepted`)
- `docs/sdlc/004-dynamic-dag-build-and-fast-gates/adr/ADR-002-epic-lifecycle-markers-and-pr-reconciliation.md` (`Accepted`)
- `docs/sdlc/004-dynamic-dag-build-and-fast-gates/adr/ADR-003-fast-local-gates-and-bounded-concurrency.md` (`Accepted`)
- Parent Epic Issue: `#28`

## Settled Decisions

- **Standalone `LOOP.html` synchronization:** Update `#sdlc-loop` (top SVG Build box, `Plan` and `Build` cards), `#local-gate` & `#tier-banner` (concurrent ordered Tier 0, worktree-safe incremental `tsc`, bounded-concurrency Jev, `aria-live` tier descriptions), `#branching-ci` (section description, topology caption, legible inline SVG showing `epic/<num>-<slug>` default + per-WI `wi/*` worktrees vs. `wi/*` → `main` trunk/fast-tier, Distributed Gate & Reconciliation callout with `status:*` labels, `plan_authorized`, overrides anchored to `harness-agents.md`, and concrete operator recovery mapping), `#four-tool` (`builder` `inherit (orchestrator worktree)`, `.loop-studio/epic-state/`, and `main` commit/push blocks), and `#commands` (`build:epic` and `telemetry:status` synced with `package.json` plus fresh-session handoff notes).
- **Accessibility & portability:** Zero external CDN/runtime dependencies, updated SVG `aria-label`s, narrow-viewport legibility in `#branching-ci`, and `npm run lint:docs-truth` compliance.

## Deferred Items (Non-Blocking)

- None (`harness-docs` R2 `--diff` verified clean with `0` findings across all 4 lenses).

## Next Action

- Run **`/loop-plan 28`** once all four target design docs are approved (`node harness/scripts/context-pack.mjs --phase plan --epic 004-dynamic-dag-build-and-fast-gates`).
