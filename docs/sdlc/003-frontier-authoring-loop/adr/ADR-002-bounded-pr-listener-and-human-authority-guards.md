# ADR-002: Dedicated Bounded PR Listener, Deterministic Human-Authority Guards & Additive Telemetry v1

- **Status:** Accepted (Epic `#11` — `003-frontier-authoring-loop`; extends Epic `#3` ADR-001 & ADR-002 compatibly with Epic `#10` ADR-002)
- **Date:** 2026-12-09
- **Intent Refs:** `AC-004`, `AC-005`, `AC-006`, `AC-007`, `AC-008`, `AC-009`, `AC-010`

## Context

Post-publish distributed-gate listening requires bounded polling of GitHub PR state (CI checks, PR reviews/comments/threads, merge/close), durable cross-worktree tracking of addressed comments and autonomous push cycles, hard enforcement of human merge/approval/thread-resolution authority, and branch-target-aware merge reconciliation—all running locally across `agy`, Claude Code, Cursor, and Codex without hosted webhooks, background daemons, or breaking Epic 001's `schema_version: "1.0"` telemetry contract or Epic 002's `wi/* -> epic/*` merge semantics.

## Decision

1. **Dedicated deep module `harness/scripts/pr-listen.mjs` (invoked directly via `node`):**
   - Place bounded PR listening, addressed-item tracking, and hygiene-checked PR thread replying in a single cohesive CLI module (`harness/scripts/pr-listen.mjs` with subcommands `listen`, `mark-addressed`, `reply`), invoked directly by agents/skills (`node harness/scripts/pr-listen.mjs ...`)—adding zero new scripts to `package.json` and keeping `ticket-telemetry.mjs` focused on telemetry CRUD, PR evidence, and queue flush.
   - Persist per-PR listener state in shared git-common-dir `.loop-studio/pr-listener/pr-<N>.json` (atomic temp-file + rename writes under per-PR lock, gitignored and Biome-ignored) tracking `last_seen_head_sha`, `addressed_items` keyed by `(item_id, updated_at)`, `cycle_counts` (`ci_failures_by_check`, `pr_review_cycles`, `total_fix_pushes`, `consecutive_repeat_signatures`), `announced_ready_sha`, and `last_status`.
   - Default bounded wait & cycle caps live declaratively in `loop.yaml` `gates.distributed`: `listen.max_wait_seconds: 900`, `listen.poll_interval_seconds: 30`, `listen.settle_grace_seconds: 45`, `pr_review.max_autonomous_cycles: 2`, `pr_review.stop_on_repeat_failure: 2`, and `max_total_fix_pushes: 3` (with CLI `--timeout` / `--poll-interval` overrides so tools with shorter command caps resume cleanly against persisted state).

2. **Conservative uniform external PR comment handling (bot differentiation deferred):**
   - Defer bot-vs-human login classification and `known_bot_logins` configuration as out of scope for this iteration.
   - Filter out Loop Studio's own managed comments (`<!-- loop-studio:pr-evidence v1 -->`, `<!-- loop-studio:telemetry v1 ... -->`) and harness-authored thread replies (tracked reply IDs + invisible `<!-- loop-studio:pr-reply -->` marker) so the listener never loops on its own output.
   - Treat **all** external PR review submissions, review comments, and inline threads conservatively as human-priority: exit the wait immediately on arrival, never silently drop them (promoting any `drop` to `escalate`), and never auto-resolve threads. Meanwhile, automated CI check failures (`statusCheckRollup`) wait (within the bounded window) for sibling in-flight CI checks to settle into a consolidated batch; `settle_grace_seconds: 45` provides a brief grace window after green CI before announcing ready-to-merge (bypassed immediately on any PR comment, merge, or close).

3. **Fail-closed deterministic human-authority guards in `harness/guards/policy.mjs`:**
   - Add shell-command deny rules in `harness/guards/policy.mjs` (compiled to all four tools via `npm run harness:sync`, preserving `agy`'s exit-0 JSON deny contract) blocking `gh pr merge`, `gh pr review --approve`, and GitHub GraphQL `resolveReviewThread` mutations.
   - Route `pr-listen.mjs reply` through `telemetry-hygiene.mjs` (fail-closed exit `3` on secrets, local paths, raw diffs/traces, or byte-cap overflow) and omit any thread-resolution API call by construction.

4. **Additive `schema_version: "1.0"` telemetry & `baseRefName`-aware merge reconciliation:**
   - Extend `TELEMETRY_SCHEMA_V1` in `harness/scripts/telemetry-hygiene.mjs` additively with an optional, nullable `distributed_gate` summary object (`findings_collected`, `dispositions`, `cycles_used`, `open_items`, `deferred_items`, `exit_reason`) while keeping `schema_version: "1.0"` 100% backward-compatible; mirror the same compact summary in `<!-- loop-studio:pr-evidence v1 -->` (`### Distributed Gate Listening`) and `harness/templates/loop-receipt.md`.
   - Make merge reconciliation in `pr-listen.mjs` and `ticket-telemetry.mjs` inspect the PR's `baseRefName` (and optional Epic 002 `pr_scope` when present): PRs targeting `epic/*` (`wi/* -> epic/*`) update PR review evidence and clean up listener/pending state **without** closing the ticket or emitting a `main`-landed `gate: "distributed"` milestone; PRs targeting `main` emit the completed `distributed` milestone on the canonical GitHub ticket. Unmerged `CLOSED` PRs clean up listener and pending distributed tracking while preserving prior `local` telemetry.

## Alternatives Considered

- **Embedding the polling loop inside `ticket-telemetry.mjs`:** Rejected to avoid bloating telemetry CRUD/queue code and mixing long-running PR polling with short-lived queue flushes.
- **Persistent background daemon or GitHub webhook server:** Rejected as disproportionate for solo local developer tooling and explicitly forbidden by `AC-010`.
- **Configurable `known_bot_logins` heuristics in `loop.yaml`:** Deferred to keep initial scope lean and fail-safe; treating all external PR comments uniformly as human-priority eliminates false-bot misclassification risk and allows additive bot classification later without breaking contracts.

## Consequences

- All four coding agents share one deterministic, offline-resilient, resumable PR listening seam with zero external infrastructure or new npm dependencies.
- Human PR merge, approval, and review-thread resolution boundaries are enforced deterministically at the hook layer rather than relying solely on prompt compliance.
- Epic 003 ships completely independently of Epic 002 while preserving full forward/backward compatibility with Epic 001's `schema_version: "1.0"` contract and Epic 002's `wi/* -> epic/*` reconciliation rules.
