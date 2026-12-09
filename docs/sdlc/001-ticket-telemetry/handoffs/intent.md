---
epic_id: "001"
phase: "intent"
target: "harness-runtime,harness-agents,harness-docs,repo-infra"
next_phase: "design"
---

# Phase Handoff: Intent

## Completed Artifacts

- `docs/sdlc/001-ticket-telemetry/intent.md` (`status: approved`, `AC-001`–`AC-011`)
- GitHub Parent Epic Issue `#3` (`type:epic`, `tier:standard`): `https://github.com/richardkabiling/loop-studio/issues/3`

## Settled Decisions

- **GitHub-only, publish-only scope:** Persist compact, human-scannable and machine-parseable metadata, aggregate gate/review/triage/guard metrics, and Loop Receipts to GitHub via `gh`. Downstream analytics/querying/`loop-improve` ingestion, external trackers, hosted DBs/SaaS, raw trace dumps, and historical backfill are out of scope.
- **Ticket filing timing (`AC-004`, `AC-007`, `AC-008`):** For `standard` epics, file Parent Epic Issues only after `intent` local gate approval and Work Item child issues only after `plan` local gate approval (never during unapproved drafts). On offline/unauthenticated approvals, queue deferred issue creations and dependent telemetry records locally and execute/flush in chronological dependency order automatically at the next opportunity (plus on-demand flush).
- **Single-count Issue-first canonical target (`AC-003`, `AC-005`):** Publish machine-counted telemetry exclusively to the linked GitHub Issue whenever one exists (Epic Issue for `intent`/`design`/`plan`, including `spec/*` PRs; Work Item Issue for `build` and linked `improve`), falling back to the PR only when no linked Issue exists (e.g., ticketless fast-tier builds or issue-less `improve` PRs). Standalone issue-less `improve` notes skip remote publish.
- **PR review evidence (`AC-002`):** Always surface compact, verifiable PR review evidence directly on Pull Requests (AC-to-verification mapping, deterministic check & System-1 guard outcomes, resolved lens findings + deferred items, applicable runtime/visual proof) without duplicating machine-counted telemetry.
- **Distributed gate completion (`AC-001`):** Completes upon PR merge after required CI checks and human review. PRs closed without merge emit no completed distributed-gate milestone and discard unsent queued distributed-gate records while preserving prior local-gate records.
- **Chronological trail & idempotency (`AC-006`):** Preserve chronological milestones across phases/revisions while making retries of the same milestone idempotent.
- **Partial metrics & 4-tool parity (`AC-009`):** Work identically across `agy`, Claude Code, Cursor, and Codex; distinguish *not applicable* vs. *unavailable* without fabricating values or failing on missing optional fields.
- **Fail-closed secret safety (`AC-010`) & versioned correlation (`AC-011`):** Hard-block publishing of any record or PR evidence tripping secret detection or containing prohibited local paths/raw dumps, withhold blocked payloads from auto-flush until remediated (without blocking local authoring/local approval, while preventing violating evidence from reaching PRs), and include format version + stable correlation IDs on every published record.

## Deferred Items (Non-Blocking)

- None (all 4 deduped Round 1 findings resolved and verified clean in Round 2).

## Next Action

Run **`/loop-design`** for each affected target in `docs/sdlc/001-ticket-telemetry/intent.md` (independent targets can run in parallel):
- `node harness/scripts/context-pack.mjs --phase design --epic 001-ticket-telemetry --target harness-runtime`
- `node harness/scripts/context-pack.mjs --phase design --epic 001-ticket-telemetry --target harness-agents`
- `node harness/scripts/context-pack.mjs --phase design --epic 001-ticket-telemetry --target harness-docs`
- `node harness/scripts/context-pack.mjs --phase design --epic 001-ticket-telemetry --target repo-infra`
