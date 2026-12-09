# ADR-002: Work Item Lifecycle Labels, Plan-Authorized Telemetry & Single-Count Epic PR Reconciliation

- **Status:** Accepted (Epic `#10` — `002-epic-build-gating`; amends Epic `#3` ADR-001 & ADR-002)
- **Date:** 2026-12-09
- **Intent Refs:** `AC-002`, `AC-003`, `AC-004`, `AC-006`, `AC-007`, `AC-008`, `AC-010`

## Context

Epic 001 (`001-ticket-telemetry`) established Issue-first canonical telemetry (`schema_version: "1.0"`), managed PR review evidence comments (`<!-- loop-studio:pr-evidence v1 -->`), a worktree-safe offline publish queue (`.loop-studio/publish-queue/`), and open-PR reconciliation (`.loop-studio/pending-prs/`) under a strict rule that every published telemetry milestone followed an interactive human approval click and every merged tracked PR emitted a `gate: "distributed"` milestone.

Epic 002 shifts standard epics to default epic branching (`epic/<num>-<slug>`) with autonomous per-Work-Item progression under a human-approved `plan`, requiring:
1. Visible Work Item lifecycle progress (`in-progress`, then `locally built / awaiting Epic PR`) on GitHub Work Item tickets;
2. Fail-closed authorization for autonomous Work Item local-gate telemetry under an approved `plan` without weakening draft or fast-tier approval boundaries;
3. Single-count distributed-gate milestones and ticket closure across three distinct PR scopes (`wi-to-epic`, `epic-to-main`, and `wi-to-main` for opt-in `trunk` epics) while keeping CI read-only (`contents: read`).

## Decision

1. **Visible Work Item lifecycle markers via GitHub labels + offline-queueable `status` operation:**
   - Represent Work Item build lifecycle visibly using two mutually exclusive GitHub status labels: `status:in-progress` and `status:awaiting-epic-pr` (seeded in `scripts/setup-github.sh` and created on demand if absent).
   - Add a `status` subcommand to `harness/scripts/ticket-telemetry.mjs` supporting transitions (`in_progress`, `awaiting_epic_pr`, `clear`) that atomically apply the desired label and remove the superseded label—and enqueue an `issue-status` operation into shared `.loop-studio/publish-queue/` when offline or when targeting a symbolic key (`wi:<epic-id>-<WI-id>`).
   - Coalesce/supersede redundant queued `issue-status` operations for the same target so offline start → pass → rework → pass cycles replay cleanly without flip-flop API noise.
   - Pair the `status:awaiting-epic-pr` label transition with the existing `publish --gate local` Loop Receipt comment when a Work Item passes its automated local gate (no extra prose status-only comments).

2. **Fail-closed `plan_authorized` telemetry authority (additive within JSON `schema_version: "1.0"`):**
   - Extend `approval.status` enum in `TELEMETRY_SCHEMA_V1` additively with `"plan_authorized"` (alongside existing `"approved"`, `"approved_with_pr"`, `"merged"`, `"pr_opened"`), keeping `schema_version: "1.0"` 100% backward-compatible for existing records and analytics.
   - Enforce the amended Epic 001 publishing boundary fail-closed in `ticket-telemetry.mjs` (exit `2` `PreApprovalError`):
     - `--approval-status plan_authorized` and autonomous `status` transitions on `standard` builds **require** a valid sibling `docs/sdlc/<epic>/plan.md` with frontmatter `status: approved`.
     - `--approval-status plan_authorized` is rejected unconditionally on fast tiers (`routine`, `expedited`, `emergency`) and on non-`build` phases (`intent`, `design`, `plan`, `improve`).
   - Fail-closed payload hygiene (exit `3` on secrets, absolute local paths, raw diffs/traces, or comment byte caps) applies identically to `status`, `publish`, and `evidence`.

3. **Explicit `pr_scope` tracking, Epic-level symmetry & single-count PR reconciliation:**
   - Extend `evidence` and `.loop-studio/pending-prs/pr-<N>.json` with `pr_scope` (`wi-to-epic` | `epic-to-main` | `wi-to-main` | `spec-to-main`), `base_branch`, and optional `linked_work_item_issues[]` / `parent_epic_issue` / `manifest_path`.
   - **Symmetric Epic-level milestones on `epic`-branch epics:**
     - Consolidated Epic local approval (or explicit `--auto-open-epic-pr`) publishes an Epic `gate: "local"` Loop Receipt telemetry comment on the Parent Epic Issue.
     - Consolidated Epic PR (`pr_scope: "epic-to-main"`, `epic/<num>-<slug>` -> `main`) carries a compact per-Work-Item roll-up inside its managed `<!-- loop-studio:pr-evidence v1 -->` comment (staying well within the 24 KB cap while linking each Work Item issue) and includes `Closes #<epic>, Closes #<wi-1>, ...` in its PR body so GitHub closes them atomically on merge.
     - When `flush` sees an `epic-to-main` PR `MERGED`, it clears `status:awaiting-epic-pr` labels on the linked Work Item issues, updates local epic state, and publishes the single Epic `gate: "distributed"` completion milestone on the Parent Epic Issue.
   - **Intermediate optional Work Item PRs (`pr_scope: "wi-to-epic"`, `wi/*` -> `epic/*`):**
     - Upserts managed PR review evidence and references `Relates to #<wi>` (never `Closes #<wi>`).
     - When `flush` sees a `wi-to-epic` PR `MERGED`, it delegates an idempotent `pr_open` -> `built_local` transition to `epic-build-state.mjs` before removing the pending-PR tracker, keeping the Work Item issue open with `status:awaiting-epic-pr` and emitting **no** `main`-landed `gate: "distributed"` milestone.
   - **Opt-in `trunk`-mode Work Item PRs (`pr_scope: "wi-to-main"`, `wi/*` -> `main`):**
     - Uses `Closes #<wi>`. When `flush` sees `MERGED`, it clears status labels, delegates `merged` state transition to `epic-build-state.mjs`, and publishes the Work Item's `gate: "distributed"` milestone.
     - When all planned Work Items in `work-items.json` for that `trunk` epic have merged to `main`, `flush` closes `parent_epic_issue` and publishes the single Parent Epic `gate: "distributed"` completion milestone before removing the tracker.
   - **Unmerged `CLOSED` PRs (any scope):** For `wi-to-epic` and `wi-to-main` PRs, `flush` first delegates `pr_open` -> `in_progress` recovery in `epic-build-state.mjs` (and reverts `status:awaiting-epic-pr` -> `status:in-progress` on `wi-to-epic`) before discarding any unsent `gate: "distributed"` queue entry and removing the pending-PR tracker—never closing issues or emitting a completed distributed milestone.

## Alternatives Considered

- **Update-in-place status comments instead of GitHub labels:** Rejected because status comments are invisible in GitHub issue list views and add comment API traffic on every start/rework transition.
- **GitHub Actions workflow with `issues: write` to close tickets and emit distributed telemetry:** Rejected to preserve ADR-001's minimal `contents: read` CI posture and keep a single local-first reconciliation codepath.
- **Bumping telemetry schema to `v2` (`schema_version: "2.0"`):** Rejected because adding `"plan_authorized"` to `approval.status` is strictly additive and preserves compatibility with all Epic 001 records and tests.

## Consequences

- Maintainers can scan in-flight epic progress directly in GitHub issue lists via `status:in-progress` and `status:awaiting-epic-pr` labels, while full per-Work-Item local-gate receipts live on each Work Item issue and consolidated milestones live on the Parent Epic issue.
- Intermediate `wi/*` -> `epic/*` PRs never prematurely close tickets or double-count `main`-landed milestones.
- Unapproved drafts and fast-tier changes remain strictly protected by fail-closed `PreApprovalError` checks.
