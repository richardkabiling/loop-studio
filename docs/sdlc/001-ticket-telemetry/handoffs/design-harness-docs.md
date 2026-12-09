---
epic_id: "001"
phase: "design"
target: "harness-docs"
next_phase: "plan"
---

# Phase Handoff: Design (`harness-docs`)

## Completed Artifacts

- `docs/sdlc/001-ticket-telemetry/design/harness-docs.md` (`status: approved`, `AC-001`–`AC-004`, `AC-007`)
- Parent Epic Issue: `#3`

## Settled Decisions

- Keep `LOOP.html` standalone, single-file, zero-CDN, accessible (updated SVG `aria-label`s), and strictly Tier 0 verified (`lint:docs-truth`, `lint:secrets`).
- Update Phase 1 (`Intent`) and Phase 3 (`Plan`) visuals to show post-approval Epic/Work Item issue filing.
- Update Section 03 (`#local-gate`) to clearly split offline `.loop-studio/publish-queue/` queueing (auto-flush + failure isolation) from fail-closed secret hygiene (excluded from queue without blocking local approval), pointing to `loop.yaml` and `docs/sdlc/001-ticket-telemetry/adr/ADR-001-github-comment-telemetry-contract.md`.
- Update Distributed Gate flow to show managed PR review evidence alongside local open-PR tracking/reconciliation (`.loop-studio/pending-prs/`) and Issue-first single-count telemetry.

## Deferred Items (Non-Blocking)

- None.

## Next Action

Run `/loop-plan` for Epic `#3` (`001-ticket-telemetry`):
- `node harness/scripts/context-pack.mjs --phase plan --epic 001-ticket-telemetry`
