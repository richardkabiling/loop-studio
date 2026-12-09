# ADR-001: GitHub Comment Telemetry Contract, Gate Separation & Managed PR Evidence

- **Status:** Accepted (Epic `#3` — `001-ticket-telemetry`)
- **Date:** 2026-12-09
- **Intent Refs:** `AC-001`, `AC-002`, `AC-003`, `AC-005`, `AC-006`, `AC-009`, `AC-010`, `AC-011`

## Context

Loop Studio needs durable, human-scannable, and machine-parseable milestone telemetry on GitHub tickets for future analysis—plus compact, verifiable review evidence directly on Pull Requests—without introducing an external database, SaaS backend, or double-counting across Issues and PRs.

## Decision

1. **One GitHub comment per distinct milestone (chronological trail + idempotent upsert):**
   - Each approved milestone publishes as a single comment on its canonical GitHub target containing:
     1. A hidden HTML identity marker: `<!-- loop-studio:telemetry v1 milestone:<milestone_id> -->`
     2. The concise human-readable Loop Receipt in Markdown (including deferred items and cross-links to the associated PR/commit/artifact)
     3. A collapsed `<details><summary>Structured Telemetry (JSON v1)</summary>` fenced JSON block (`schema_version: "1.0"`) carrying correlated metadata and aggregate metrics.
   - On retry of the same `milestone_id`, the publisher searches existing comments on the target for the exact HTML marker and updates that comment in place instead of creating a duplicate.
2. **Explicit gate separation & deterministic `milestone_id`:**
   - Every telemetry comment explicitly distinguishes `gate: "local"` vs. `gate: "distributed"` using `<scope>:<phase>[:<target_or_wi>]:<gate>:<rev>`:
     - `gate: "local"`: `<rev>` derives from the approved artifact/HEAD digest (or explicit revision identifier), so retrying the same approved state updates in place while a revised re-approval creates a new chronological comment.
     - `gate: "distributed"`: `<rev>` is `pr-<number>`, ensuring one distributed-gate record per merged PR.
3. **Issue-first canonical precedence (zero double-counting):**
   - Whenever a linked GitHub Issue exists (Parent Epic Issue for `intent`, `design`, `plan`, including `spec/*` PRs; linked Work Item Issue for `build` and linked `improve`), structured telemetry publishes **exclusively** to that Issue.
   - Pull Requests receive structured telemetry **only** when no linked Issue exists (ticketless `routine`/`expedited`/`emergency` builds or issue-less `improve` PRs).
4. **Separate managed PR review evidence comment:**
   - Whenever a PR is opened or updated for review, compact human-facing PR review evidence (AC-to-verification map, deterministic check & System-1 guard outcomes, resolved lens findings + deferred items, applicable runtime/visual proof) publishes as a **single update-in-place PR comment** marked `<!-- loop-studio:pr-evidence v1 -->`.
   - This never overwrites manual human edits to the PR description body and carries no machine-counted telemetry block, preventing double-counting when a linked Issue holds canonical telemetry.
5. **Three-state metric encoding:**
   - Structured JSON fields use measured values when verified, `"n/a"` when not applicable to the phase/tier, and `null` (with optional `unavailable_reason`) when applicable but not exposed by the active tool/session—never fabricating zeros.

## Alternatives Considered

- **Rewriting Issue/PR body descriptions in place:** Rejected because it destroys natural chronological history across phases/revisions and risks overwriting manual human edits in the Issue/PR description.
- **GitHub Actions bot for `gate: "distributed"`:** Rejected for now to keep CI read-only (`contents: read`), avoid a second publisher implementation, and keep all telemetry publishing in one local-first CLI codepath with automatic open-PR reconciliation on flush.

## Consequences

- Future `loop-improve` / analytics scripts can scan canonical ticket comments deterministically using the `<!-- loop-studio:telemetry v1 ... -->` marker and JSON `schema_version` without scraping prose or double-counting PR evidence comments.
- Schema evolution is additive within `v1` (`schema_version: "1.0"`); breaking changes increment the marker/schema version cleanly.
