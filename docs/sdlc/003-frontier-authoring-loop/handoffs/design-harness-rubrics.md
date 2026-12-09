---
epic_id: "003"
phase: "design"
target: "harness-rubrics"
next_phase: "plan"
---

# Phase Handoff: Design (`harness-rubrics`)

## Completed Artifacts

- `docs/sdlc/003-frontier-authoring-loop/design/harness-rubrics.md` (`status: approved`, covers `AC-001`, `AC-002`, `AC-003`, `AC-009`)
- `docs/sdlc/003-frontier-authoring-loop/adr/ADR-001-unified-gate-to-frontier-pipeline.md`
- GitHub Parent Epic Issue `#11` (`type:epic`, `tier:standard`)

## Settled Decisions

- Preserve all axis IDs (`validity`, `severity`, `deferrability`, `resolution`), value keys (`fix_here`, `verify_or_spike`, `escalate_upstream`, etc.), `routing_rules`, and `lenses/lens-review.schema.yaml` unchanged; add zero new lenses.
- Align prose only in `lenses/triage.yaml` (`dispositions[].action`) and `lenses/axis-resolution.yaml` (`purpose`, `values[].description`) to Frontier Exploration (`GRAPES`), Authoring, and the canonical `human PR review findings/comments` non-drop invariant (`AC-003`/`AC-005`), cross-referencing ADR-002 for runtime conservative deferral.

## Deferred Items (Non-Blocking)

- None (Round 1 deduped 2->1 major finding and resolved it; Round 2 `--diff` verified clean with 0 findings across all 3 lenses).

## Next Action

- Run **`/loop-plan`** for Epic `003-frontier-authoring-loop` (`#11`) once all five target designs are approved: `node harness/scripts/context-pack.mjs --phase plan --epic 003-frontier-authoring-loop`.
