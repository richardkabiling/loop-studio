---
epic_id: "001"
phase: "design"
target: "repo-infra"
next_phase: "plan"
---

# Phase Handoff: Design (`repo-infra`)

## Completed Artifacts

- `docs/sdlc/001-ticket-telemetry/design/repo-infra.md` (`status: approved`, `AC-001`–`AC-005`, `AC-008`)
- Parent Epic Issue: `#3`

## Settled Decisions

- Add 4 thin `package.json` script aliases (`telemetry:file-issue`, `telemetry:publish`, `telemetry:evidence`, `telemetry:flush`) delegating to `harness/scripts/ticket-telemetry.mjs`; add zero new dependencies.
- Keep `.github/workflows/ci.yml` unchanged (`permissions: contents: read`; zero new write-token CI bots), retain `.loop-studio/` in `.gitignore`, and add `".loop-studio"` to `biome.json` `files.ignore` so runtime queue/tracker JSON files never break `biome check .`.
- Align `.github/pull_request_template.md` with the managed PR review evidence comment and Issue-first canonical target linking, and update `.github/ISSUE_TEMPLATE/epic.yml` + `work-item.yml` descriptions to reflect post-approval ticket filing.

## Deferred Items (Non-Blocking)

- None.

## Next Action

Run `/loop-plan` for Epic `#3` (`001-ticket-telemetry`):
- `node harness/scripts/context-pack.mjs --phase plan --epic 001-ticket-telemetry`
