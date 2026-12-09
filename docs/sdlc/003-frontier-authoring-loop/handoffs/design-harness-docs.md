---
epic_id: "003"
phase: "design"
target: "harness-docs"
next_phase: "plan"
---

# Phase Handoff: Design (`harness-docs`)

## Completed Artifacts

- `docs/sdlc/003-frontier-authoring-loop/design/harness-docs.md` (`status: approved`, covers `AC-001`–`AC-004`, `AC-009`, `AC-010`)
- GitHub Parent Epic Issue `#11` (`type:epic`, `tier:standard`)

## Settled Decisions

- Update standalone zero-dependency offline `LOOP.html` in place for the `Frontier Exploration -> Authoring -> Local Gate -> Distributed Gate` spine, `GRAPES` reference strip, symmetric Local/Distributed Gate frontier loop-back, bounded post-publish listening + pause/error operator recovery actions, runnable resume command card (`node harness/scripts/pr-listen.mjs listen --pr <N>`) alongside `--help`, and sync pre-existing factual drifts vs. `loop.yaml` (1 default / 4 max rounds, 7 worktrees, max 5 findings, proportionality guard).
- Strengthen offline accessibility: darken `--ink-faint` to >= 4.5:1 WCAG AA contrast, add command-specific `aria-label` + `aria-live="polite"` + text-selection fallback on copy buttons for `file://`, and ensure narrow-viewport `.diagram-frame` containers avoid clipping or support keyboard scrolling (`tabindex="0"`).

## Deferred Items (Non-Blocking)

- None (Round 1 surfaced 4 minor findings, all applied locally; exited without Round 2 per `gates.local.lens_review` round policy).

## Next Action

- Run **`/loop-plan`** for Epic `003-frontier-authoring-loop` (`#11`) once all five target designs are approved: `node harness/scripts/context-pack.mjs --phase plan --epic 003-frontier-authoring-loop`.
