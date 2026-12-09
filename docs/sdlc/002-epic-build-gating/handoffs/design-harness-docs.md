---
epic_id: "002"
phase: "design"
target: "harness-docs"
next_phase: "plan"
---

# Phase Handoff: Design (`harness-docs`)

## Completed Artifacts

- `docs/sdlc/002-epic-build-gating/design/harness-docs.md` (`status: approved`, `AC-001`–`AC-010`)
- Parent Epic Issue: `#10`

## Settled Decisions

- Update standalone `LOOP.html` in place across existing sections (`#h-sdlc-loop`, `#h-branching-ci`, `#h-four-tool`, `#h-commands`) with zero external dependencies or new top-level section bloat.
- Reflect `epic` (`epic/<num>-<slug>`) default vs. opt-in `trunk`, `loop-build <epic>` vs. `loop-build <work item>` vs. fast-tier gating, Work Item lifecycle labels (`status:in-progress`, `status:awaiting-epic-pr`), single-count ticket closure, `main`-commit + `main`-push guards, `.loop-studio/epic-state/`, and concise operator recovery / fresh-session resume callouts.
- Update `.diagram-frame[role="img"][aria-label]` descriptions alongside visible SVG `<text>` nodes, expand `#h-branching-ci` SVG `viewBox` height as needed, and ensure overflowing `.diagram-frame` containers are keyboard-focusable (`tabindex="0"` with visible focus outline) or responsive without horizontal clipping.
- Explicitly cross-check `#h-commands` entries against `package.json` and `AGENTS.md` (since `lint:docs-truth` scans Markdown docs rather than `LOOP.html`).

## Deferred Items (Non-Blocking)

- None (all 4 Jev-settled findings across Rounds 1–2 resolved; Round 2 `--diff` completed with 1 minor fix applied locally).

## Next Action

Run `/loop-plan` for Epic `#10` (`002-epic-build-gating`):
- `node harness/scripts/context-pack.mjs --phase plan --epic 002-epic-build-gating`
