---
epic_id: "001"
phase: "design"
target: "harness-runtime"
next_phase: "plan"
---

# Phase Handoff: Design (`harness-runtime`)

## Completed Artifacts

- `docs/sdlc/001-ticket-telemetry/design/harness-runtime.md` (`status: approved`, `AC-001`–`AC-011`)
- `docs/sdlc/001-ticket-telemetry/adr/ADR-001-github-comment-telemetry-contract.md` (`Accepted`)
- `docs/sdlc/001-ticket-telemetry/adr/ADR-002-worktree-safe-publish-queue.md` (`Accepted`)
- Parent Epic Issue: `#3`

## Settled Decisions

- Single cohesive CLI `harness/scripts/ticket-telemetry.mjs` (`file-issue`, `publish`, `evidence`, `flush`) using Node 24 stdlib + existing `ajv`/`yaml` (zero new dependencies).
- Comment-per-milestone with HTML marker `<!-- loop-studio:telemetry v1 milestone:<id> -->` + human Loop Receipt + collapsed JSON v1 (`schema_version: "1.0"`), explicitly separating `gate: "local"` vs. `gate: "distributed"`, Issue-first canonical precedence, and a separate managed PR review evidence comment (`<!-- loop-studio:pr-evidence v1 -->`).
- Direct ingestion of existing gate JSON outputs (`jev-result.json`, `lens-assemble.mjs route`, `jev-*-guard.mjs`) with 3-state (`value` / `"n/a"` / `null`) metric encoding.
- Fail-closed shared payload hygiene validator (extending `lint-secrets.mjs` patterns + local user paths + raw diff/dump/size caps) excluding violating payloads from both GitHub and `.loop-studio/publish-queue/`.
- Shared git-common-dir `.loop-studio/publish-queue/` with atomic per-item writes, `.flush.lock` serialization + stale-lock recovery, `docs/sdlc/` path/symlink containment, `status: draft` fail-closed pre-approval guard, idempotent `issue-key` create-issue lookup, `patch_pending` cross-worktree `#TBD` lifecycle, pre-PR ticketless `branch:*` -> PR binding, and `.loop-studio/pending-prs/` reconciliation (`MERGED` vs. `CLOSED`).

## Deferred Items (Non-Blocking)

- None.

## Next Action

Run `/loop-plan` for Epic `#3` (`001-ticket-telemetry`) once all target designs are approved:
- `node harness/scripts/context-pack.mjs --phase plan --epic 001-ticket-telemetry`
