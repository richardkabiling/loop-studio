---
epic_id: "003"
target: "harness-runtime"
intent_ref: "../intent.md"
ac_ids:
  - AC-002
  - AC-003
  - AC-004
  - AC-005
  - AC-006
  - AC-007
  - AC-008
  - AC-009
  - AC-010
status: approved
---

# Design: Harness Deterministic Runtime & Four-Tool Sync (`harness-runtime`)

## Intent Traceability

| AC ID | How This Target Satisfies It |
| :--- | :--- |
| `AC-002` | Extends `harness/scripts/lens-assemble.mjs route` with a deterministic `frontier_plan` projection mapping every settled finding orthogonally by `(disposition, readiness)` to `authoring`, autonomous `GRAPES` (`Explore`/`Research`/`Prototype`), human `Grill`, or non-blocking tracking. |
| `AC-003` | Keeps deterministic failures (Local Tier 0/1; Distributed CI checks) on the direct frontier lane without `jev-triage.mjs`, enables case-by-case reuse of `jev-triage.mjs` + `lens-assemble.mjs route` for normalized PR review findings, and deterministically promotes any `drop` on external PR comments to `escalate` (enforced both in `lens-assemble.mjs route` and `pr-listen.mjs mark-addressed`). |
| `AC-004` | Introduces `harness/scripts/pr-listen.mjs` to poll GitHub PR state via `gh` CLI within a bounded wait window (`max_wait_seconds: 900`, `poll_interval_seconds: 30`, `settle_grace_seconds: 45`), exiting immediately on PR merge, PR close, or unaddressed external PR comments/reviews, waiting for sibling in-flight CI checks to settle on early CI failure, and announcing ready-to-merge once green while continuing to wait up to the remaining window. |
| `AC-005` | Persists per-PR addressed items and push/cycle counters in git-common-dir `.loop-studio/pr-listener/pr-<N>.json`, supports zero-cycle `mark-addressed` continuation on drop/defer-only batches, computes deterministic batch verdicts (`drop_defer_only`, `autonomous_fix`, `human_pause_mixed`, `hard_stop`), and resets the listen window cleanly after each autonomous local-gated push. |
| `AC-006` | Tracks CI retries per check, PR-review autonomous cycles, combined `max_total_fix_pushes`, and consecutive identical failure signatures in `.loop-studio/pr-listener/pr-<N>.json`, returning an explicit `hard_stop` verdict with summary metadata whenever caps exhaust or `escalate`/guard-block/disputed-comment conditions occur. |
| `AC-007` | Provides hygiene-gated `pr-listen.mjs reply` (reusing `telemetry-hygiene.mjs`, fail-closed exit `3`, tagging replies with `<!-- loop-studio:pr-reply -->`, and omitting thread-resolution mutations by construction) plus fail-closed `harness/guards/policy.mjs` shell rules denying `gh pr merge`, `gh pr review --approve`, and GraphQL `resolveReviewThread`. |
| `AC-008` | Implements `baseRefName` (and optional Epic 002 `pr_scope`) branch-target-aware merge reconciliation in `pr-listen.mjs` and `ticket-telemetry.mjs` (`main` emits `gate: "distributed"`; `epic/*` updates PR review evidence without closing tickets or emitting a `main`-landed `distributed` milestone), unmerged `CLOSED` cleanup preserving `local` telemetry, and graceful non-blocking exit with resume metadata on timeout, offline state, or rate limit. |
| `AC-009` | Extends `TELEMETRY_SCHEMA_V1` in `telemetry-hygiene.mjs` additively with optional nullable `distributed_gate` summary fields (strictly `schema_version: "1.0"`), renders `### Distributed Gate Listening` inside `<!-- loop-studio:pr-evidence v1 -->`, and lightly extends `lint-docs-truth.mjs` to check `npm run <script>` citations inside `LOOP.html`. |
| `AC-010` | Runs strictly on Node 24 stdlib, existing devDependencies (`ajv`, `yaml`), local git-common-dir JSON files, and `gh` CLI—zero hosted webhooks, persistent daemons, or new npm dependencies; compiles guards cleanly across `agy`, Claude Code, Cursor, and Codex via `harness/sync/sync.mjs` independently of Epic 002. |

## Proportionality & Scope

- **In scope:**
  - **One new cohesive deep module (`harness/scripts/pr-listen.mjs`):** Owns bounded PR polling (`listen`), addressed-item and cycle tracking (`mark-addressed`, `record-push`), hygiene-checked thread replies (`reply`), and git-common-dir `.loop-studio/pr-listener/pr-<N>.json` persistence (atomic locked writes, stale-lock recovery). Invoked directly via `node harness/scripts/pr-listen.mjs` (zero new `package.json` scripts).
  - **Formalized Frontier projection in `harness/scripts/lens-assemble.mjs` (and input pass-through in `jev-triage.mjs`):** Add `frontier_plan` projection + deterministic external-PR-comment non-drop promotion (`drop -> escalate`) to `route`; preserve additive provenance fields (`source_gate`, `source_kind`, `external_id`, `updated_at`, `thread_id`) through `jev-triage.mjs` when used case-by-case on PR review critiques.
  - **Targeted extensions to `harness/scripts/ticket-telemetry.mjs` & `harness/scripts/telemetry-hygiene.mjs`:** Optional nullable `distributed_gate` summary object in `TELEMETRY_SCHEMA_V1` (`schema_version: "1.0"`), `### Distributed Gate Listening` rendering in `evidence`, and `baseRefName` / optional `pr_scope`-aware merge reconciliation in `flush` and `pr-listen.mjs`.
  - **Deterministic human-authority guards in `harness/guards/policy.mjs`:** Deny `gh pr merge`, `gh pr review --approve`, and GraphQL `resolveReviewThread` mutations across all four tools (preserving `agy` exit-0 JSON deny).
  - **Lightweight operational hygiene:** Extend `harness/scripts/lint-docs-truth.mjs` to validate `npm run <script>` citations in `LOOP.html` against `package.json`; surface active `.loop-studio/pr-listener/` count informationally in `harness/scripts/doctor.mjs`; run `npm run harness:sync` to keep `.agents/hooks.json`, `.claude/`, `.cursor/`, `.codex/`, and `harness/generated/` zero-drift.
- **Explicitly out of scope:**
  - Bot-vs-human login heuristics or `known_bot_logins` configuration (deferred per [ADR-002](../adr/ADR-002-bounded-pr-listener-and-human-authority-guards.md): all external PR comments/reviews are treated uniformly as human-priority).
  - Routing deterministic CI check failures through `jev-triage.mjs` (per [ADR-001](../adr/ADR-001-unified-gate-to-frontier-pipeline.md)).
  - Hosted webhook servers, persistent background daemons, or new npm dependencies.
  - Modifying Epic 002's `.loop-studio/epic-state/` or `status` label contracts.

## Interfaces, Contracts & Boundaries

### 1. Bounded Distributed-Gate Listener Seam (`harness/scripts/pr-listen.mjs`)
Deep module operating on shared git-common-dir `.loop-studio/pr-listener/pr-<N>.json` (resolved via `git rev-parse --git-common-dir`, written atomically via temp-file + rename under per-PR lock with PID + TTL stale-lock recovery). Accepts injectable `ghRunner` and `clock`/`sleep` adapters for deterministic Tier 1 testing.

- **`listen --pr <num> [--phase <p>] [--target <t>] [--repo <owner/repo>] [--timeout <sec>] [--poll-interval <sec>] [--grace <sec>] [--once]`:**
  - Loads defaults from `loop.yaml` `gates.distributed` (`max_wait_seconds: 900`, `poll_interval_seconds: 30`, `settle_grace_seconds: 45`). Persists `phase` and `target` in `.loop-studio/pr-listener/pr-<N>.json` on initial listen so resume calls (`node harness/scripts/pr-listen.mjs listen --pr <N>`) can omit `--phase` and `--target`.
  - Polls PR metadata, `baseRefName`, `headRefOid`, `statusCheckRollup`, PR reviews, inline review threads, and PR issue comments via `gh` CLI (respecting rate-limit headers/errors with bounded backoff).
  - **Self-comment filtering:** Ignores Loop Studio's own managed comments (`<!-- loop-studio:pr-evidence v1 -->`, `<!-- loop-studio:telemetry v1 ... -->`) and harness-authored thread replies (matched by `<!-- loop-studio:pr-reply ... -->` markers or recorded reply IDs).
  - **Addressed-item tracking:** Keys previously settled PR review comments/threads by `(item_id, updated_at)` so edited comments or new replies on an existing thread surface as fresh unaddressed findings.
  - **Deterministic wait & exit precedence:**
    1. **`merged` (immediate exit):** Invokes branch-target-aware merge reconciliation (`baseRefName === "main"` -> `ticket-telemetry.mjs` `distributed` milestone + tracker cleanup; `baseRefName` matching `epic/*` or `pr_scope === "wi-to-epic"` -> update PR review evidence + remove listener/pending state without closing ticket or emitting `main`-landed `distributed` milestone), removes `.loop-studio/pr-listener/pr-<N>.json`, and returns structured receipt summary.
    2. **`closed` (immediate exit):** Cleans up `.loop-studio/pr-listener/pr-<N>.json` and any pending/unsent distributed-gate tracking in `.loop-studio/pending-prs/` & `.loop-studio/publish-queue/` while preserving prior `local` gate telemetry.
    3. **`findings` — External PR comment/review/thread (immediate exit):** Treats all unaddressed external PR comments/reviews uniformly as human-priority, exiting immediately with a normalized finding batch (`source_gate: "distributed"`, `source_kind: "review_comment" | "review_summary"`, `actor_type: "external"`, `id`, `lens: "distributed-pr-review"`, `location`, `issue`, `evidence`, `external_id`, `updated_at`, `thread_id`).
    4. **`findings` — CI check failures (batched settle):** When one or more CI checks fail while sibling CI checks in `statusCheckRollup` are still `QUEUED`/`IN_PROGRESS`, continues polling (within the remaining wait window) until in-flight CI checks finish (or until a terminal state or external PR comment interrupts), then exits with the consolidated CI failure batch (`source_kind: "ci"`, stable failure signature, check name, log/summary URL).
    5. **`ready_to_merge` announcement (non-terminal):** Once all CI checks succeed, zero unaddressed PR findings exist, and `settle_grace_seconds` has elapsed since `headRefOid` / last check completion, emits a clear ready-to-merge status event once per `headRefOid` (`announced_ready_sha`) and **continues waiting** up to the remaining bounded window for merge, close, or late-arriving PR feedback.
    6. **`timeout` / `offline_or_rate_limited` (graceful non-blocking exit `0`):** Persists current state and returns exact PR/CI/review/merge status plus the exact on-demand resume command (`node harness/scripts/pr-listen.mjs listen --pr <N>`).

- **`mark-addressed --pr <num> --items <json-or-file> [--push-commit <sha> --cycle-kind <ci|review|mixed>]`:**
  - Records settled dispositions for collected findings in `.loop-studio/pr-listener/pr-<N>.json` (`addressed_items[(item_id, updated_at)]`).
  - **Fail-closed non-drop guard:** Refuses `disposition: "drop"` on any `source_kind: "review_comment" | "review_summary"` item (exit `2`), enforcing the external PR review non-drop invariant deterministically.
  - **Cycle & repeat tracking (per-commit idempotent):** Drop/defer-only calls do **not** increment push/cycle counters. `.loop-studio/pr-listener/pr-<N>.json` persists `recorded_push_commits[]` so retrying `mark-addressed --push-commit <sha>` after an interrupted run is strictly idempotent and skips counter/repeat-signature increments whenever `<sha>` is already recorded. On a new `<sha>`, increments `ci_failures_by_check` / `pr_review_cycles` / `total_fix_pushes` and updates `consecutive_repeat_signatures`; returns `{ caps_exceeded, hard_stop_reason, cycles_used }` evaluated against `loop.yaml` `gates.distributed` caps.

- **`reply --pr <num> --thread-id <id> | --comment-id <id> --item-id <item_id> --body <text> [--dry-run]`:**
  - Appends a deterministic item-keyed marker (`<!-- loop-studio:pr-reply item:<item_id> -->`) and scans the full body through `telemetry-hygiene.mjs` (fail-closed exit `3` on secrets, local paths, raw diffs/traces, or byte-cap violation).
  - **Retry idempotency:** Before calling `gh` to post, checks both `replied_items[<item_id>]` in `.loop-studio/pr-listener/pr-<N>.json` and existing replies on the target thread/comment for the matching `<!-- loop-studio:pr-reply item:<item_id> -->` marker; if already posted, backfills local state and returns idempotently without posting a duplicate reply. Otherwise posts the factual reply via `gh` CLI and records the posted reply ID under `replied_items[<item_id>]`. Never invokes GitHub's `resolveReviewThread` mutation.

### 2. Shared Gate-to-Frontier Transformation (`lens-assemble.mjs` & `jev-triage.mjs`)
Per [ADR-001](../adr/ADR-001-unified-gate-to-frontier-pipeline.md):

- **Deterministic failure lane:** Local Tier 0/1 failures and Distributed CI failures (`source_kind: "ci"`) bypass `jev-triage.mjs` and enter `frontier_plan` directly (`fix` or `verify`, or `escalate` if spec-contradicting).
- **Semantic critique lane:** `jev-triage.mjs` preserves optional additive provenance fields (`source_gate`, `source_kind`, `actor_type`, `external_id`, `updated_at`, `thread_id`) on findings when invoked for Local `lens-reviewer` outputs (always) or Distributed PR review critiques (case-by-case).
- **`lens-assemble.mjs route` extensions:**
  - Enforces the deterministic post-route safety rule: any finding with `source_gate === "distributed"` and `source_kind ∈ ["review_comment", "review_summary"]` routed to `drop` is automatically promoted to `escalate` (`override_reason: "external_pr_comment_non_drop"`).
  - Emits a structured **`frontier_plan`** object alongside existing `judgments` and `nextRoundPolicy` (preserving 100% backward compatibility for existing callers):
    - `authoring_items[]` (`fix` -> `readiness: "clear"`)
    - `autonomous_exploration_items[]` (`verify` -> `readiness: "unsettled"`, suggested `GRAPES`: `Explore` / `Research` / `Prototype`)
    - `human_escalation_items[]` (`escalate` -> `readiness: "unsettled"`, suggested `GRAPES`: `Scout` / `Assess` -> `Grill`)
    - `non_blocking_items[]` (`defer` / `drop` -> `readiness: "settled"`)
    - `distributed_batch_verdict` (when `source_gate === "distributed"`): `drop_defer_only` | `autonomous_fix` | `human_pause_mixed` | `hard_stop` (incorporating cycle-cap status and `spec/*` substantive-change flag when supplied).

### 3. Additive Telemetry v1 & Branch-Target-Aware Reconciliation (`ticket-telemetry.mjs` & `telemetry-hygiene.mjs`)
- **`TELEMETRY_SCHEMA_V1` (`schema_version: "1.0"`):** Add optional, nullable `distributed_gate` property (`additionalProperties: false`) containing `{ findings_collected, dispositions: { fix, verify, escalate, defer, drop }, cycles_used: { ci_retries, review_cycles, total_pushes }, open_items, deferred_items, exit_reason }`. Omitted or `null` when absent so all existing v1 payloads and tests stay valid without migration.
- **`evidence` (`<!-- loop-studio:pr-evidence v1 -->`):** Accept optional `--distributed-summary <json-file>` to render a compact `### Distributed Gate Listening` subsection within the existing `24,576`-byte cap and hygiene boundary.
- **Branch-target-aware reconciliation (`flush` + `pr-listen.mjs`):** Query `baseRefName` in `gh pr view` (and honor optional Epic 002 `pr_scope` stored in `.loop-studio/pending-prs/pr-<N>.json` when present). If `pr_scope === "wi-to-epic"` or `baseRefName` starts with `epic/`, a `MERGED` PR updates PR review evidence and removes listener/pending trackers **without** closing the ticket or publishing a `main`-landed `gate: "distributed"` milestone. PRs merging into `main` publish the completed `gate: "distributed"` milestone on the canonical GitHub ticket (carrying the optional `distributed_gate` summary when available).

### 4. Deterministic Human-Authority Guards (`harness/guards/policy.mjs`)
- Extend `checkShellCommand(command, env)` with fail-closed deny rules blocking:
  - `gh pr merge` (any flags/arguments)
  - `gh pr review` with `--approve` / `-a`
  - `gh api graphql` (or `gh api`) calls containing `resolveReviewThread`
- Preserve exact four-tool adapter exit/JSON conventions in `harness/guards/hook-adapter.mjs` (specifically `agy` exit `0` JSON deny; Claude/Cursor/Codex exit `2`) and recompile adapters via `npm run harness:sync`.

### 5. `LOOP.html` Script Truth Check & Doctor Surfacing
- Extend `harness/scripts/lint-docs-truth.mjs` lightly to scan `LOOP.html` for `npm run <script>` citations and verify each cited script exists in `package.json` (zero HTML parser dependency needed).
- Extend `harness/scripts/doctor.mjs` to print an informational count of active `.loop-studio/pr-listener/pr-*.json` files alongside pending telemetry queue/PR counts.

## Failure Modes, Safety & Recovery

| Failure Mode | System Behavior & Recovery |
| :--- | :--- |
| **Offline, unauthenticated, or GitHub API rate-limited during listening** | `pr-listen.mjs listen` applies bounded backoff on transient rate limits and exits gracefully (`0`, `status: "offline_or_rate_limited"`) with exact status and resume command; local artifacts, prior approvals, and `.loop-studio/pr-listener/pr-<N>.json` remain intact. |
| **Bounded wait window expires or host tool shell timeout kills process** | State is persisted after each poll under atomic per-PR lock; timeout exits cleanly (`0`, `status: "timeout"`) and re-running `node harness/scripts/pr-listen.mjs listen --pr <N>` resumes without losing addressed items or cycle counts. |
| **New PR comments arrive while authoring a fix** | After pushing and starting a fresh listen window (or via `--once` pre-push check), any comment whose `(item_id, updated_at)` is absent from `addressed_items` is immediately surfaced as a fresh frontier item. |
| **Repeated CI failure or PR review oscillation** | `consecutive_repeat_signatures` and `ci_failures_by_check` / `pr_review_cycles` / `total_fix_pushes` trip `hard_stop` deterministically at configured caps, halting autonomous pushes with a concise summary. |
| **Accidental secret or local path in PR thread reply** | `pr-listen.mjs reply` scans body through `telemetry-hygiene.mjs` before calling `gh`, failing closed with exit `3` and posting nothing. |
| **Agent attempts auto-merge, auto-approve, or thread resolution** | Blocked deterministically by `harness/guards/policy.mjs` across all four tools (`agy` exit-0 JSON deny, Claude/Cursor/Codex exit `2`); `pr-listen.mjs` exposes no merge/approve/resolve commands. |
| **Worktree deletion or concurrent `pr-listen` / `telemetry:flush` access** | Listener state lives under git-common-dir `.loop-studio/pr-listener/` (surviving worktree removal), uses atomic temp-file + rename under per-PR lock, and delegates merge/close telemetry mutations through `ticket-telemetry.mjs`'s `.flush.lock` (strict lock ordering: never reverse-acquire). |

## Hard-to-Reverse Decisions (ADRs)

- [ADR-001: Canonical Frontier-Exploration Spine & Symmetric Gate-to-Frontier Transformation](../adr/ADR-001-unified-gate-to-frontier-pipeline.md)
- [ADR-002: Dedicated Bounded PR Listener, Deterministic Human-Authority Guards & Additive Telemetry v1](../adr/ADR-002-bounded-pr-listener-and-human-authority-guards.md)

## Verification Strategy (Tier 0–3)

- **Tier 0:** `npm run check:tier0` (`harness:check` verifying four-tool sync of new `policy.mjs` rules, `lint:biome`, `typecheck`, `lint:docs-truth` including `LOOP.html` script checks, `lint:secrets`).
- **Tier 1:** `vitest run tests/harness` — fast deterministic unit & contract tests (using injected fake `ghRunner` and virtual clock, zero live network calls) covering:
  - `pr-listen.mjs`: immediate exit on merge/close/external PR comment, CI sibling-check batching, `settle_grace_seconds` + ready-to-merge continuation, self-comment filtering, `(item_id, updated_at)` edit detection, fail-closed non-drop on `mark-addressed`, cycle/repeat hard-stop caps, hygiene exit `3` on `reply`, timeout/offline/rate-limit graceful exit & resume, and `baseRefName` (`main` vs. `epic/*`) merge reconciliation.
  - `lens-assemble.mjs` & `jev-triage.mjs`: `frontier_plan` orthogonal projection, external PR comment `drop -> escalate` promotion, and provenance pass-through.
  - `telemetry-hygiene.mjs` & `ticket-telemetry.mjs`: backward-compatible `schema_version: "1.0"` validation with and without `distributed_gate`, `pr-evidence v1` rendering, and `epic/*` vs. `main` `flush` reconciliation.
  - `policy.mjs` & `hook-adapter.mjs`: fail-closed deny on `gh pr merge`, `gh pr review --approve`, and `resolveReviewThread` (including `agy` exit-0 JSON deny) while allowing legitimate `gh` read/create/reply calls.
- **Tier 2 / 3 (if applicable):** N/A — all runtime automation and GitHub CLI interactions are deterministically verified via injectable runner seams at Tier 1; manual live `gh` smoke test against a real PR occurs naturally during this epic's own Distributed Gate.
