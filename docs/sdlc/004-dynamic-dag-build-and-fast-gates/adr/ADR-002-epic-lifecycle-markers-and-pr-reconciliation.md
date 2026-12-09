# ADR-002: Epic Lifecycle Markers, Plan-Authorized Telemetry & PR Reconciliation

- **Status:** Accepted (Epic `#28` — `004-dynamic-dag-build-and-fast-gates`; evolves superseded Epic `#10` ADR-002 aligned with Epic `#11` `pr-listen.mjs`)
- **Date:** 2026-12-10
- **Intent Refs:** `AC-001`, `AC-002`, `AC-003`, `AC-004`, `AC-005`, `AC-007`, `AC-008`, `AC-009`

## Context

Under Epic `004`, `loop-build <epic>` executes an approved `standard` epic autonomously through per-Work-Item local gates onto `epic/<num>-<slug>` without manual per-Work-Item pauses or intermediate Pull Requests—while still allowing explicit `wi/*` → `epic/*` Pull Requests (via override or `loop-build <work item>` **Approve with PR**), opt-in `trunk` epics (`wi/*` → `main`), and post-publish PR listening via `harness/scripts/pr-listen.mjs`.

Epic 001's `ticket-telemetry.mjs` gates publishing behind local approval (`status: approved`), treats every merged `build` PR as closing tickets and emitting `gate: "distributed"`, and leaves Work Item status invisible until PR merge. Reconciling live ticket progress, pre-Epic-PR telemetry, multi-scope PRs (`wi-to-epic`, `epic-to-main`, `wi-to-main`), and out-of-order `trunk` epic merges requires explicit lifecycle markers, `plan_authorized` validation, and scope-aware PR reconciliation.

## Decision

1. **Mutually exclusive GitHub Work Item status labels (`status:in-progress` / `status:awaiting-epic-pr`):**
   - `scripts/setup-github.sh` seeds `status:in-progress` and `status:awaiting-epic-pr`, and `harness/scripts/ticket-telemetry.mjs` ensures they exist idempotently on demand.
   - Add a `status` subcommand to `ticket-telemetry.mjs` (exposed via `package.json` script `telemetry:status`) accepting `--state <in_progress|awaiting_epic_pr|clear>`. Applying one label removes the other; `clear` removes both.
   - Offline or symbolic-target updates enqueue coalesced `issue-status` operations in `.loop-studio/publish-queue/` (preserving only the latest desired state per issue before publishing).

2. **Plan-authorized local-gate telemetry (`approval.status: "plan_authorized"`):**
   - Extend `TELEMETRY_SCHEMA_V1` (`schema_version: "1.0"` unchanged) `approval.status` enum with `"plan_authorized"` alongside `"approved"` and `"merged"`.
   - `ticket-telemetry.mjs publish` and `status` accept `--approval-status plan_authorized` only under fail-closed validation (exit `2`, `PreApprovalError` otherwise): `phase === "build"`, `tier === "standard"`, and sibling `docs/sdlc/<epic>/plan.md` carries frontmatter `status: approved`.
   - When `loop-build <work item>` pauses for manual human approval and the maintainer rejects, neither `awaiting_epic_pr` nor `local`-gate completion telemetry is published; the Work Item remains in `status:in-progress`.
   - Exit `3` fail-closed secret/path/dump hygiene (`telemetry-hygiene.mjs`) applies uniformly to `status`, `publish`, and `evidence`.

3. **Scope-aware PR tracking (`pr_scope`) and reconciliation across `ticket-telemetry.mjs` & `pr-listen.mjs`:**
   - Extend `ticket-telemetry.mjs evidence` and `.loop-studio/pending-prs/pr-<N>.json` with `pr_scope` (`wi-to-epic | epic-to-main | wi-to-main | spec-to-main`), `--base` branch validation against the Work Item's or Epic's branch mode, `linked_work_item_issues[]`, `parent_epic_issue`, and `manifest_path`.
   - Reconciliation outcomes on PR state transitions (used by both `ticket-telemetry.mjs flush` and `pr-listen.mjs` under `.flush.lock` → per-epic lock order):
     - **`wi-to-epic`** (`Relates to #<wi>`, never `Closes`): `MERGED` into `epic/<num>-<slug>` transitions epic state `pr_open → built_local`, sets label `status:awaiting-epic-pr`, keeps both Work Item and Parent Epic tickets open, and emits **no** `gate: "distributed"` milestone.
     - **`epic-to-main`** (`Closes #<epic>, Closes #<wi-1>, ...`): PR evidence rolls up consolidated per-Work-Item local-gate verification and guard warnings from `epic-build.mjs receipt`. `MERGED` into `main` clears `status:awaiting-epic-pr`, transitions all manifest Work Items to `merged`, checks off Work Item task checklists, and emits the single Parent Epic `gate: "distributed"` milestone (`approval.status: "merged"`).
     - **`wi-to-main`** (`Closes #<wi>` on opt-in `trunk` epics or standalone Work Items): `MERGED` into `main` clears labels, transitions the Work Item to `merged`, checks off its tasks, and emits the Work Item `gate: "distributed"` milestone. For opt-in `trunk`-mode epics, once `reconcileMergedPr` confirms all manifest Work Items are `merged` on `main`, it closes `parent_epic_issue` via `gh issue close` and emits the single Parent Epic `gate: "distributed"` milestone (safe under out-of-order parallel Work Item PR merges).
     - **Unmerged `CLOSED`** (any PR scope): reverts Work Item epic state `pr_open → in_progress` (and `status:in-progress` on `wi-to-epic`), discards any unsent `gate: "distributed"` queue item for that PR while preserving `gate: "local"` history, and removes `pending-prs/pr-<N>.json` last.
   - `flush` processes queue items in dependency order: `create-issue` → coalesced `issue-status` → `pending-prs` reconciliation → `publish-telemetry`.

## Alternatives Considered

- **Closing `trunk`-mode Parent Epics via `Closes #<epic>` on the "last" Work Item PR:** Rejected because parallel DAG `wi/*` → `main` PRs can merge in any order; dynamically closing `parent_epic_issue` in `reconcileMergedPr` once all manifest Work Items are `merged` is order-independent.
- **Using GitHub Projects v2 boards instead of issue labels:** Rejected as disproportionate to a solo-maintained local CLI workflow; two mutually exclusive labels work natively with `gh issue edit` and existing `setup-github.sh`.

## Consequences

- Maintainers see live Work Item progress (`status:in-progress` → `status:awaiting-epic-pr`) on GitHub without premature ticket closure or double-counted distributed milestones.
- Unapproved draft work or rejected `loop-build <work item>` builds cannot emit `plan_authorized` telemetry or completion markers.
- Both `epic-to-main` and parallel `trunk` `wi-to-main` epics close Parent Epics accurately upon `main` integration.
