---
epic_id: "001"
phase: "design"
target: "harness-agents"
next_phase: "plan"
---

# Phase Handoff: Design (`harness-agents`)

## Completed Artifacts

- `docs/sdlc/001-ticket-telemetry/design/harness-agents.md` (`status: approved`, `AC-001`–`AC-005`, `AC-007`–`AC-010`)
- Parent Epic Issue: `#3`

## Settled Decisions

- Declarative `telemetry:` config block in `loop.yaml`; concise `AGENTS.md` additions staying well within `<24 KB`; concise updates to `loop`, `loop-intent`, `loop-design`, `loop-plan`, `loop-build`, and `loop-improve` skills within `<16 KB` each; zero vendor-specific telemetry hooks (4-tool parity via canonical CLI).
- Post-approval ticket filing: `loop-intent` and `loop-plan` write `#TBD` during draft writing, display `Telemetry: pending-approval` on the pre-approval stop-gate receipt, and run `file-issue` + `publish` immediately after approval and *before* committing/branching.
- All PR-closing steps (`loop-intent`, `loop-design`, `loop-plan`, `loop-build`, `loop-improve`) invoke `ticket-telemetry.mjs flush` on PR merge/close so open-PR reconciliation handles `MERGED` vs. `CLOSED` safely.
- `loop` router surfaces pending queue items, per-item remote flush failures (with recovery guidance), and tracked `pending-prs`.

## Deferred Items (Non-Blocking)

- None.

## Next Action

Run `/loop-plan` for Epic `#3` (`001-ticket-telemetry`):
- `node harness/scripts/context-pack.mjs --phase plan --epic 001-ticket-telemetry`
