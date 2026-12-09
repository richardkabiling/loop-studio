# ADR-002: Worktree-Safe Local Publish Queue, Deferred Issue Filing & Open-PR Reconciliation

- **Status:** Accepted (Epic `#3` — `001-ticket-telemetry`)
- **Date:** 2026-12-09
- **Intent Refs:** `AC-001`, `AC-004`, `AC-006`, `AC-007`, `AC-008`, `AC-010`

## Context

Loop Studio executes parallel `build` waves inside ephemeral `git worktree`s (up to 7 concurrently), requires offline/unauthenticated approvals never to block local work, defers GitHub Epic and Work Item issue creation until after local gate approval, and must never leak secrets or lose queued items on worktree cleanup or partial remote failure.

## Decision

1. **Shared git-common-dir atomic queue & flush serialization (`.loop-studio/publish-queue/`):**
   - Resolve the repository's shared git common directory root so all parallel `git worktree`s read and write the **same** gitignored queue directory instead of ephemeral per-worktree paths.
   - Represent each pending operation as **one standalone JSON file** named with a monotonic UTC timestamp + stable operation ID, written atomically via temp-file + rename in the same directory so concurrent enqueues never corrupt a shared manifest file.
   - Serialize all `flush` mutations (remote `gh` calls, `.resolved-refs.json`, queue item retry metadata, and `.loop-studio/pending-prs/`) behind a shared exclusive lock/lease file (`.loop-studio/publish-queue/.flush.lock`) with PID + TTL stale-lock recovery and atomic temp-file + rename updates for every mutable state file. Opportunistic flushes triggered from parallel worktrees skip cleanly if another worktree already holds an active lock; explicit `flush` commands report lock contention clearly.
2. **Two minimal queued operation types with idempotent creation & branch/worktree-scoped patching:**
   - `create-issue`: deferred Epic (`intent` approval) or Work Item (`plan` approval) issue creation, carrying a symbolic key (e.g., `epic:001`, `wi:001-WI-1`), an embedded HTML idempotency marker in the issue body (`<!-- loop-studio:issue-key <symbolic_key> -->`), the declared local artifact placeholder target (`intent.md` frontmatter `github_epic: "#TBD"` or `work-items.json` item `github_issue: "#TBD"`), and its origin branch/worktree context (`origin_branch`, `origin_worktree_root`).
   - `publish-telemetry`: approved milestone telemetry record referencing either a concrete GitHub Issue/PR number or a symbolic key resolved once its prerequisite `create-issue` succeeds.
   - Before calling `gh issue create`, query existing issues for the deterministic `issue-key` marker so retries after an interrupted call reuse the already-created issue rather than duplicating it. Immediately upon obtaining `issueNumber`, atomically persist `symbolicKey -> issueNumber` into `.resolved-refs.json` before local placeholder patching or queue cleanup.
   - Local `#TBD` placeholder patching validates strict repo-root + `docs/sdlc/` path/symlink containment and executes **only** when running in the matching `origin_branch` / `origin_worktree_root`. If a cross-worktree `flush` (such as from `wi/*`) creates/resolves the issue remotely, it persists `symbolicKey -> issueNumber` in `.resolved-refs.json` (unblocking dependent telemetry immediately) and atomically transitions the `create-issue` queue file in place to `stage: "patch_pending"` (storing `issueNumber` so future flushes skip remote `gh` calls) until a subsequent `flush` on the matching `origin_branch` / `origin_worktree_root` patches `#TBD` and removes the queue file.
3. **Open-PR tracking & pre-PR ticketless binding:**
   - When a PR is opened and `evidence` runs, record a compact local tracking entry under the shared `.loop-studio/pending-prs/` directory (`pr_number`, `head_branch`, `canonical_target`, `epic`, `phase`, `target_or_wi`, `tier`, `milestone_context`) and, for ticketless runs, atomically record `branch:<head_branch>` (and `wi:<id>` if present) `-> { kind: "pr", number: pr_number }` in `.resolved-refs.json` so any pre-PR queued `gate: "local"` telemetry resolves and flushes onto that PR immediately.
   - On `loop-build` / `spec/*` Step 4 merge—or during any subsequent automatic or on-demand flush—reconcile tracked PRs via read-only `gh pr view`:
     - `MERGED`: emit and publish the `gate: "distributed"` milestone comment to the canonical target, then remove the tracking entry.
     - `CLOSED` (unmerged): discard the tracking entry and any unsent queued distributed-gate record for that PR without publishing a completed milestone, preserving prior `gate: "local"` records.
     - `OPEN`: leave tracked without noise.
4. **Fail-closed hygiene exclusion & per-item failure isolation:**
   - Payloads that fail secret, local-path, or size/dump hygiene checks are rejected before writing to GitHub **and** excluded from `.loop-studio/publish-queue/` so blocked payloads never retry silently on auto-flush.
   - During flush, any remote failure on one queued item (e.g., deleted ticket, permission error, transient outage) records the failure reason/timestamp on that item, emits a visible warning, and continues processing independent queued items without failing local work.

## Alternatives Considered

- **Single shared `queue.json` file:** Rejected due to concurrent read-modify-write corruption risk across parallel build worktrees.
- **Per-worktree queue directory:** Rejected because worktree removal after PR merge would silently discard unpublished queued records.

## Consequences

- Parallel worktrees safely enqueue approved milestones concurrently and serialize flushes cleanly without races, duplicate issues, or external queue infrastructure.
- Deferred Epic/Work Item issue creation resolves cleanly once online without stranding dependent `intent`, `design`, or `plan` telemetry records.
- Distributed gate completion works reliably whether PRs are merged via CLI or directly in the GitHub web UI.
