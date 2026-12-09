---
epic_id: "001"
target: "harness-runtime"
intent_ref: "../intent.md"
ac_ids:
  - AC-001
  - AC-002
  - AC-003
  - AC-004
  - AC-005
  - AC-006
  - AC-007
  - AC-008
  - AC-009
  - AC-010
  - AC-011
status: approved
---

# Design: Harness Deterministic Runtime (`harness-runtime`)

## Intent Traceability

| AC ID | How This Target Satisfies It |
| :--- | :--- |
| `AC-001` | Cohesive CLI (`harness/scripts/ticket-telemetry.mjs`) assembles and publishes compact human-scannable + JSON v1 telemetry records for approved `gate: "local"` and merged `gate: "distributed"` milestones, and discards unsent distributed-gate records when tracked PRs close without merging. |
| `AC-002` | `evidence` subcommand renders and upserts a single managed PR review evidence comment (`<!-- loop-studio:pr-evidence v1 -->`) covering AC-to-verification proof, deterministic/System-1 guard outcomes, resolved lens findings + deferred items, and applicable runtime/visual proof references. |
| `AC-003` | Deterministic canonical target resolver enforces Issue-first precedence (linked Epic/Work Item Issue when present; PR fallback only when no linked Issue exists) and attaches cross-links to PR/commit inside the record while keeping PR review evidence free of machine-counted telemetry blocks. |
| `AC-004` | `file-issue` subcommand creates GitHub Parent Epic or Work Item child issues only when invoked post-approval (never during draft writing) and safely binds the created issue number into the declared `#TBD` placeholder of local SDLC artifacts. |
| `AC-005` | Ticketless fast-tier builds route canonical telemetry to the build PR once created (queueing if opened later); standalone issue-less/PR-less `improve` notes exit cleanly as a deliberate no-op without queueing or remote calls. |
| `AC-006` | Deterministic `milestone_id` (`<scope>:<phase>[:<target_or_wi>]:<gate>:<rev>`) embedded in a hidden HTML marker (`<!-- loop-studio:telemetry v1 milestone:<id> -->`) preserves chronological comments across milestones/revisions while updating in place on retry. |
| `AC-007` | When offline, unauthenticated (`gh` unavailable), or waiting on a deferred ticket/PR, `file-issue` and `publish` return non-blocking queued status and write atomic per-item JSON records into the shared git-common-dir `.loop-studio/publish-queue/`. |
| `AC-008` | `flush` subcommand (also invoked opportunistically at the start/end of other `ticket-telemetry.mjs` subcommands) executes queued `create-issue` operations before dependent `publish-telemetry` records in chronological order, reconciles tracked open PRs, reports what was created/flushed, and isolates per-item remote failures with visible warnings. |
| `AC-009` | Direct ingestion of existing harness JSON outputs (`jev-result.json`, `lens-assemble.mjs route`, `jev-*-guard.mjs` JSON) combined with explicit 3-state encoding (verified value / `"n/a"` / `null` + optional reason) ensures identical cross-tool behavior across `agy`, Claude Code, Cursor, and Codex without fabricating metrics. |
| `AC-010` | Shared fail-closed payload hygiene validator (reusing/extending `harness/scripts/lint-secrets.mjs` patterns) blocks both remote publication and queue insertion if secrets/credentials, machine-local absolute user paths, raw diffs/trace dumps, or size-cap breaches are detected, reporting exact violations. |
| `AC-011` | Every published telemetry record validates against an explicit JSON schema (`schema_version: "1.0"`) via existing `ajv` devDependency and carries stable correlation IDs (`epic_id`, `slug`, `phase`, `target`, `work_item_id`, `tier`, `gate`, `milestone_id`, `artifact_path`, `pr_number`, `commit_sha`). |

## Proportionality & Scope

- **In scope:**
  - Single cohesive Node 24 ESM CLI entrypoint `harness/scripts/ticket-telemetry.mjs` (plus at most one small internal shared module for payload hygiene/schema validation if needed to share secret patterns cleanly with `harness/scripts/lint-secrets.mjs`).
  - Zero new npm dependencies: uses Node 24 stdlib (`node:fs`, `node:path`, `node:crypto`, `node:child_process`), `gh` CLI, and existing `ajv` + `yaml` devDependencies.
  - Worktree-safe gitignored state under the shared git common directory (`.loop-studio/publish-queue/` and `.loop-studio/pending-prs/`).
  - Read-only `harness/scripts/doctor.mjs` status check reporting pending queue depth (informational, non-blocking).
- **Explicitly out of scope:**
  - Downstream analytics/query scripts, dashboards, or `loop-improve` ticket ingestion (follow-up epic).
  - Hosted queues, SQLite/remote databases, or background daemon processes.
  - Modifying tool-specific hook interceptors (`harness/guards/policy.mjs`, `harness/guards/hook-adapter.mjs`) or four-tool sync compilation rules unless a canonical agent/config surface changes.
  - External issue trackers beyond GitHub via `gh`.

## Interfaces, Contracts & Boundaries

### 1. CLI Subcommand Surface (`harness/scripts/ticket-telemetry.mjs`)
All subcommands are pure CLI invocations (identical across `agy`, Claude Code, Cursor, Codex, and solo terminal runs), read defaults from `loop.yaml` `telemetry:`, and support `--dry-run` for local preview/testing:

- **`file-issue`**: Post-approval creation of a Parent Epic (`--kind epic`) or Work Item (`--kind work-item`) GitHub Issue via `gh issue create`.
  - Inputs: artifact path (`intent.md` or `work-items.json`), symbolic key (`epic:<id>` or `wi:<epic>-<wi>`), title/labels/body inputs, optional `--queue-only`.
  - **Path containment & pre-approval guard (fail-closed):** Before any remote `gh` call, queue write, or local file mutation, (1) resolve `--artifact` (including symlink resolution) and verify it resides strictly inside the active repository root and under `docs/sdlc/` (rejecting traversals, external paths, or out-of-repo symlinks), and (2) verify the governing artifact is approved (`status: approved` in `intent.md` frontmatter, or for `work-items.json` its sibling `plan.md` frontmatter `status: approved`), rejecting `status: draft` or unapproved artifacts immediately.
  - **Idempotent issue creation:** Embed a hidden HTML marker (`<!-- loop-studio:issue-key <symbolic_key> -->`) in the issue body. Before calling `gh issue create`, query existing issues for that exact marker; if already present, reuse its issue number instead of creating a duplicate. Immediately persist `symbolicKey -> issueNumber` atomically into `.loop-studio/publish-queue/.resolved-refs.json` before local `#TBD` patching.
  - Online behavior: resolves or creates the issue, atomically updates **only** the declared `#TBD` placeholder field in the validated local artifact (refusing to overwrite an existing concrete `#<num>` unless explicit `--force`), and returns `{ status: "created" | "reused", issueNumber, url }`.
  - Offline / `gh` failure behavior: enqueues a `create-issue` item (including `origin_branch`, `origin_worktree_root`, and repo-relative `artifact_rel_path`, `stage: "create_pending"`) in `.loop-studio/publish-queue/` and exits `0` with `{ status: "queued", queueId, reason }`.

- **`publish`**: Capture, validate, and publish (or queue) a single milestone telemetry comment (`gate: "local"` or `gate: "distributed"`).
  - Inputs: correlation metadata (`--epic`, `--phase`, `--tier`, `--gate`, `--target`, `--wi`, `--tool`, `--models`), optional concrete `--issue` / `--pr` or symbolic `--target-key`, optional structured gate input files (`--jev-result`, `--route-result`, `--guard-results`, `--checks-json`), optional `--artifact`, `--commit`, `--rev`, `--deferred`.
  - **Pre-approval guard (fail-closed):** For artifact-backed milestones (`intent`, `design`, `plan`, and `improve` records with frontmatter), verify `--artifact` does not have `status: draft` before writing to GitHub or `.loop-studio/publish-queue/`.
  - Canonical routing contract:
    1. If a linked Issue (concrete or symbolic) is present → canonical target is that Issue (`pr_number` is recorded as a cross-link field inside JSON + Receipt).
    2. Else if a PR is present (e.g., ticketless `routine`/`expedited`/`emergency` build or issue-less `improve` PR) → canonical target is that PR.
    3. Else if `phase === "improve"` with neither Issue nor PR → deliberate no-op (`{ status: "skipped", reason: "standalone_improve" }`).
    4. Else (e.g., ticketless build before PR exists) → enqueue pending `publish-telemetry` with symbolic key `branch:<head_branch>` (or `wi:<id>`) until bound to the concrete PR number when `evidence` registers the PR.
  - Opportunistic flush: before returning (when online and not `--no-flush`), triggers non-blocking `flush` of older pending items so previously queued records publish at the earliest opportunity.

- **`evidence`**: Assemble, hygiene-check, and upsert the single managed PR review evidence comment (`<!-- loop-studio:pr-evidence v1 -->`) on `--pr <num>`, register/update the PR in `.loop-studio/pending-prs/` for distributed-gate reconciliation, and—when no linked Issue exists (ticketless build/PR)—atomically record `branch:<head_branch>` (and `wi:<id>` if supplied) `-> { kind: "pr", number: <num> }` in `.loop-studio/publish-queue/.resolved-refs.json` so any pre-PR queued `gate: "local"` telemetry binds and flushes onto that PR on the immediate opportunistic flush.
  - Inputs: `--pr <num>`, AC-to-verification list, deterministic check & System-1 guard outcomes, resolved lens finding summary + deferred items, optional compact runtime/visual proof references, optional `--canonical-issue <num>`, `--branch <head_branch>`, `--wi <id>`.
  - Never includes the `<!-- loop-studio:telemetry ... -->` marker or JSON telemetry block (guaranteeing zero double-counting).

- **`flush`**: Chronologically process `.loop-studio/publish-queue/` and reconcile `.loop-studio/pending-prs/`.
  - **Single-writer flush serialization:** Acquires an exclusive lock/lease file (`.loop-studio/publish-queue/.flush.lock` with PID + TTL stale-lock recovery) before mutating remote or shared queue state; all updates to `.resolved-refs.json`, queue retry metadata, and `.loop-studio/pending-prs/` use atomic temp-file + rename. Opportunistic flushes skip cleanly without error if another worktree holds an active lock; explicit `flush` reports lock contention cleanly.
  - Execution order:
    1. Process `create-issue` items in chronological order: verify strict repo-root + `docs/sdlc/` path/symlink containment on `artifact_rel_path`.
       - If `stage === "create_pending"`: perform idempotent `<!-- loop-studio:issue-key <key> -->` lookup before calling `gh issue create`, and atomically persist `symbolicKey -> { kind: "issue", number: issueNumber }` into `.resolved-refs.json`.
       - If the active branch and worktree match `origin_branch` / `origin_worktree_root`: patch `#TBD` atomically and remove the queue entry.
       - If triggered from a different worktree/branch (such as `wi/*`): skip mutating that worktree, atomically transition the queue entry in place to `stage: "patch_pending"` with the resolved `issueNumber` (so future flushes skip remote `gh` calls), unblock dependent telemetry immediately via `.resolved-refs.json`, and emit a visible pending-placeholder notice; when `flush` later runs on matching `origin_branch` / `origin_worktree_root`, it applies the `#TBD` patch directly and removes the `patch_pending` entry.
    2. Reconcile tracked PRs in `.loop-studio/pending-prs/` via `gh pr view --json state,mergedAt,mergeCommit,headRefOid,url`:
       - `MERGED` → synthesize & publish `gate: "distributed"` telemetry to the tracked canonical target, then remove the PR tracker.
       - `CLOSED` (not merged) → discard the PR tracker and drop any unsent queued `gate: "distributed"` items for that PR, preserving prior `gate: "local"` records.
       - `OPEN` → keep tracked.
    3. Process `publish-telemetry` items in chronological order, resolving symbolic keys (Issue keys `epic:*` / `wi:*` and ticketless PR keys `branch:*`) from `.resolved-refs.json`, `.loop-studio/pending-prs/`, or local artifact frontmatter, upserting comments idempotently, and removing succeeded queue files.
  - Output: structured summary (`created[]`, `flushed[]`, `reconciledMerged[]`, `reconciledClosed[]`, `pendingPlaceholderPatches[]`, `failed[]` with visible warnings).

### 2. Published Comment & Structured JSON Contract (see [ADR-001](../adr/ADR-001-github-comment-telemetry-contract.md))
- **Telemetry comment layout:**
  - Line 1: `<!-- loop-studio:telemetry v1 milestone:<milestone_id> -->`
  - Human-readable Loop Receipt Markdown (phase, gate, tier, target/WI, artifact/PR/commit links, deterministic checks, lens review rounds/models, Jev triage summary, guard verdicts, deferred items).
  - Collapsed `<details><summary>Structured Telemetry (JSON v1)</summary>` block containing schema-validated JSON (`schema_version: "1.0"`).
- **Required JSON top-level fields:** `schema_version`, `milestone_id`, `timestamp`, `epic_id`, `slug`, `phase`, `gate` (`"local" | "distributed"`), `tier`, `target`, `work_item_id`, `canonical_target` (`{ kind: "issue" | "pr", number }`), `links` (`artifact_path`, `pr_number`, `commit_sha`), `environment` (`tool`, `models`), `deterministic_checks`, `lens_review`, `triage`, `system1_guards`, `timing_and_usage`, `deferred_items`, `approval`.
- **Three-state metric rule:** Verified measured value; `"n/a"` when inapplicable to phase/tier; `null` (with optional `unavailable_reason`) when applicable but not exposed by host tool.
- **Idempotency:** Before creating a comment, query existing comments on the target issue/PR via `gh api` (paginated) for the exact HTML marker. If found, PATCH that comment ID in place; otherwise POST a new comment.

### 3. Shared Payload Hygiene Boundary (`AC-010`)
- Runs synchronously on every candidate telemetry JSON, rendered Markdown comment, and PR review evidence comment **before** any `gh` write or queue write.
- Rejects on:
  1. Any secret/credential/token pattern (shared canonical pattern list with `harness/scripts/lint-secrets.mjs`, extended with bearer/JWT/generic token assignments);
  2. Machine-local absolute user paths (`/home/<user>/`, `/Users/<user>/`, `C:\Users\<user>\`) — enforces repo-relative paths only;
  3. Prohibited bulk dumps (raw unified diff headers `diff --git` / `@@ `, raw JSONL trace streams, or exceeding `loop.yaml` `telemetry.max_comment_bytes` cap, default 16 KB for telemetry and 24 KB for PR evidence).
- Violation response: exit with distinct non-zero code (e.g., exit `3`), emit exact field + matched rule name (never echoing the secret value itself), write nothing to GitHub, and write nothing to `.loop-studio/publish-queue/`.

## Failure Modes, Safety & Recovery

| Failure Mode | System Behavior & Recovery |
| :--- | :--- |
| **Offline / `gh` missing or unauthenticated** | `file-issue` and `publish` enqueue atomically into shared `.loop-studio/publish-queue/` and exit `0` with explicit queued status; `evidence` surfaces a clear non-blocking warning without corrupting the PR. Local authoring/approval proceeds uninterrupted. |
| **Parallel worktree concurrency & worktree deletion** | Queue and PR tracker resolve to the shared git common directory root (`git rev-parse --git-common-dir`). Every enqueue writes an isolated file via temp-file + `fs.renameSync`; every `flush` acquires `.loop-studio/publish-queue/.flush.lock` (with PID/TTL stale-lock recovery) and atomically rewrites `.resolved-refs.json`, queue retry metadata, and `pending-prs` entries so parallel `wi/*` worktrees never race or clobber state. Deleting a `wi/*` worktree after build never loses pending telemetry. |
| **Artifact path containment, pre-approval guard & `#TBD` worktree scoping** | Before any `gh` call, queue write, or local mutation, `file-issue` (and artifact-backed `publish`) verifies that the resolved artifact path (including symlinks) stays strictly within `<repo-root>/docs/sdlc/` and that the governing artifact is approved (rejecting `status: draft`). During `flush`, cross-worktree `create-issue` entries transition to `stage: "patch_pending"` after remote resolution so future flushes skip remote calls until run on the matching `origin_branch` / `origin_worktree_root`, where `#TBD` is patched atomically and the entry removed—never dirtying unrelated `wi/*` worktrees or modifying files outside the repo. |
| **Deleted ticket / permission error on one queued item** | `flush` records `last_error`, `attempts`, and `last_attempt_at` atomically on that single queue file, emits a visible warning, keeps it queued for manual inspection/removal, and continues flushing all independent items. |
| **Retry after interrupted network call** | `create-issue` queries existing issues for its deterministic `<!-- loop-studio:issue-key <key> -->` marker before creating and persists `.resolved-refs.json` immediately on return; comment publishing queries for `<!-- loop-studio:telemetry v1 milestone:<id> -->` or `<!-- loop-studio:pr-evidence v1 -->` and updates in place—preventing duplicate issues or comments on crash/retry. |
| **Secret / local-path / dump violation (`AC-010`)** | Fail-closed exit (`3`) before any remote call or queue write. Secret value is never printed in error output. Local approval remains intact; user remediates the offending field and re-invokes `publish` or `evidence`. |
| **Malformed local gate input JSON** | Schema/parse validation fails clearly with actionable diagnostics before touching GitHub or the queue, preventing corrupt telemetry comments. |

## Hard-to-Reverse Decisions (ADRs)

- [ADR-001: GitHub Comment Telemetry Contract, Gate Separation & Managed PR Evidence](../adr/ADR-001-github-comment-telemetry-contract.md)
- [ADR-002: Worktree-Safe Local Publish Queue, Deferred Issue Filing & Open-PR Reconciliation](../adr/ADR-002-worktree-safe-publish-queue.md)

## Verification Strategy (Tier 0–3)

- **Tier 0 (`check:tier0`):**
  - Biome formatting/lint (`lint:biome`) and TypeScript check (`typecheck`) covering all runtime scripts.
  - Existing `harness:check` and `lint:secrets` verifying zero adapter drift and shared secret pattern hygiene.
- **Tier 1 (`vitest run tests/harness`):**
  - Contract & unit tests using injectable/stubbed `gh` command runner and temporary git/worktree directories (no real network calls, no custom mock framework) verifying:
    - Schema v1 validation, 3-state (`value` / `"n/a"` / `null`) encoding, and direct ingestion of `jev-result.json` / guard JSON fixtures;
    - Issue-first canonical routing (`standard` Epic/WI, `spec/*` PR, ticketless fast-tier PR fallback, standalone `improve` skip);
    - Deterministic `milestone_id` generation and idempotent comment update-in-place on retry vs. chronological append on revision/gate change;
    - Managed PR evidence comment upsert without telemetry marker duplication;
    - Fail-closed hygiene rejection (secrets, absolute user paths, raw diffs, size cap) with non-echoed secret diagnostics and zero queue/GitHub writes;
    - Worktree-safe atomic queue writes, `.flush.lock` serialization & stale-lock recovery, repo-root + `docs/sdlc/` path/symlink containment, fail-closed `status: draft` pre-approval guard, idempotent `issue-key` create-issue recovery, `patch_pending` cross-worktree `#TBD` lifecycle, pre-PR ticketless `branch:*` -> PR binding, per-item failure isolation, and `MERGED` vs. `CLOSED` (unmerged) PR reconciliation.
- **Tier 2 / 3 (if applicable):** Not applicable (`harness-runtime` is deterministic local Node automation; no browser UI or LLM eval tier required).
