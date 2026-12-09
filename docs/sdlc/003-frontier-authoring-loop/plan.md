---
epic_id: "003"
slug: "frontier-authoring-loop"
github_epic: "#11"
intent_ref: "./intent.md"
branch_mode: epic # trunk | epic (switched per human decision before PR opening)
epic_branch: "epic/11-frontier-authoring-loop"
status: approved
---

# Plan: Formalize Frontier Exploration, Authoring, and Post-Publish Distributed-Gate Listening

## Branching & Sequencing Strategy

- **Branch mode:** `trunk` (`wi/<issue-num>-<slug>` branched from `main` and squash-merged via PR). Every Work Item preserves a green, truthful `main` (`npm run check:tier0` + applicable `npx vitest run tests/harness`) without breaking existing harness scripts, linters, rubrics, or four-tool adapters, and ships completely independently of Epic 002 (`002-epic-build-gating`).
- **Machine-readable manifest:** [work-items.json](./work-items.json)
- **Design & ADR anchors:**
  - [design/harness-rubrics.md](./design/harness-rubrics.md)
  - [design/harness-runtime.md](./design/harness-runtime.md)
  - [design/harness-agents.md](./design/harness-agents.md)
  - [design/repo-infra.md](./design/repo-infra.md)
  - [design/harness-docs.md](./design/harness-docs.md)
  - [ADR-001](./adr/ADR-001-unified-gate-to-frontier-pipeline.md), [ADR-002](./adr/ADR-002-bounded-pr-listener-and-human-authority-guards.md)
- **Proportionality & slicing rationale:**
  - `harness-runtime` spans four cohesive runtime seams: (1) additive Telemetry v1 + `baseRefName` merge reconciliation (`WI-2`), (2) shared Gate-to-Frontier `frontier_plan` projection + `jev-triage` provenance pass-through (`WI-3`), (3) deterministic enforcement (`policy.mjs` human-authority shell guards + `lint-docs-truth.mjs` `LOOP.html` script truth check, `WI-4`), and (4) the new bounded PR listener CLI `pr-listen.mjs` + `doctor.mjs` surfacing (`WI-5`). Separating the `lens-assemble.mjs`/`jev-triage.mjs` frontier pipeline (`WI-3`) from the lightweight deterministic guard/linter checks (`WI-4`) keeps every PR and bounded `builder` session (`maxTurns: 30`) tightly focused while maximizing Wave 1 parallelism without micro-slicing trivial edits.
  - The remaining 4 targets (`harness-rubrics`, `harness-agents`, `repo-infra`, `harness-docs`) stay at **1 Work Item each** (`WI-1`, `WI-6`, `WI-7`, `WI-8`)—**8 Work Items across 4 waves** total (max wave concurrency = `4`, well within `parallel_worktrees_max: 7`).
- **Cross-target dependency order:**
  1. **Wave 1 (`WI-1` || `WI-2` || `WI-3` || `WI-4`, disjoint paths):**
     - `WI-1` (`harness-rubrics`) aligns prose in `lenses/triage.yaml` and `lenses/axis-resolution.yaml` while keeping all axis IDs, value keys, and `routing_rules` frozen.
     - `WI-2` (`harness-runtime`) adds optional nullable `distributed_gate` to `TELEMETRY_SCHEMA_V1` (`schema_version: "1.0"`), `--distributed-summary` rendering to `evidence`, and `baseRefName` / optional `pr_scope`-aware merge/close reconciliation to `flush` in `ticket-telemetry.mjs` + `telemetry-hygiene.mjs`.
     - `WI-3` (`harness-runtime`) adds `frontier_plan` projection and external PR review `drop -> escalate` promotion to `lens-assemble.mjs` and additive provenance pass-through to `jev-triage.mjs`.
     - `WI-4` (`harness-runtime`) adds fail-closed human-authority shell rules (`gh pr merge`, `gh pr review --approve`/`-a`, GraphQL `resolveReviewThread`) to `harness/guards/policy.mjs` (preserving `hook-adapter.mjs` four-tool deny conventions) and `LOOP.html` `npm run <script>` validation (honoring `--if-present` per `.github/workflows/ci.yml`) to `lint-docs-truth.mjs`.
  2. **Wave 2 (`WI-5`, `harness-runtime`, depends on `WI-2`, `WI-3`):** Implements the dedicated bounded PR listener CLI (`harness/scripts/pr-listen.mjs`) with built-in ADR-002 fallback defaults when `loop.yaml` `gates.distributed` keys are not yet present (keeping `main` green before Wave 3), delegating reply hygiene to `telemetry-hygiene.mjs` and merge/close reconciliation to `ticket-telemetry.mjs` (`WI-2`), producing normalized findings compatible with `jev-triage.mjs` + `lens-assemble.mjs route` (`WI-3`), and surfacing active `.loop-studio/pr-listener/` count in `doctor.mjs`.
  3. **Wave 3 (`WI-6` || `WI-7`, disjoint paths):**
     - `WI-6` (`harness-agents`, depends on `WI-1`, `WI-4`, `WI-5`) updates canonical `loop.yaml` (clean step rename to `frontier_exploration`/`authoring`, `GRAPES` block, `gates.distributed` listen/cycle caps), `AGENTS.md` (<= 24 KB), all `loop*` skills (<= 16 KB each), and `harness/templates/loop-receipt.md` only after rubrics (`WI-1`), human-authority guards + `sync-and-linters.test.ts` updates (`WI-4`), and `pr-listen.mjs` (`WI-5`) exist on `main`; then runs `npm run harness:sync` and `npm run harness:check`.
     - `WI-7` (`repo-infra`, depends on `WI-5`) updates `.github/pull_request_template.md` with Distributed Gate evidence cues and human merge/thread-resolution boundaries once `pr-listen.mjs` exists on `main`, running in parallel with `WI-6` with zero overlapping paths.
  4. **Wave 4 (`WI-8`, `harness-docs`, depends on `WI-6`, `WI-7`):** Updates standalone offline `LOOP.html` only after canonical `loop.yaml`, `AGENTS.md`, `pr-listen.mjs`, `lint-docs-truth.mjs`, and `.github/pull_request_template.md` are merged on `main` so every metric, cap, step label, guard, and command is cross-checked verbatim and validated by `lint:docs-truth`.
- **Ticket filing policy:** GitHub Work Item child issues (`#18`–`#25`) were created on GitHub via `npm run telemetry:file-issue` after human local gate approval of this plan.

## AC Coverage Matrix

| AC ID | Work Item(s) | Verification |
| :--- | :--- | :--- |
| `AC-001` | `WI-1`, `WI-6`, `WI-8` | `npm run lint:rubrics` (`lenses/triage.yaml`, `lenses/axis-resolution.yaml`), `npx vitest run tests/harness/sync-and-linters.test.ts` + `npm run lint:skills` (`loop.yaml` canonical step keys, `GRAPES` catalog, ephemeral non-build prototype boundary, phase skills), and `LOOP.html` inspection |
| `AC-002` | `WI-1`, `WI-3`, `WI-6`, `WI-8` | `npm run lint:rubrics`, `npx vitest run tests/harness/rubrics-and-lens.test.ts` (`frontier_plan` orthogonal `(disposition, readiness)` projection), `npm run lint:skills` + `npm run harness:check`, and `LOOP.html` inspection |
| `AC-003` | `WI-1`, `WI-3`, `WI-5`, `WI-6`, `WI-8` | `npm run lint:rubrics`, `npx vitest run tests/harness/rubrics-and-lens.test.ts tests/harness/jev-triage.test.ts` (provenance pass-through + external PR comment `drop -> escalate` promotion), `npx vitest run tests/harness/pr-listen.test.ts` (CI direct lane vs PR review normalization + fail-closed non-drop), `npm run lint:skills`, and `LOOP.html` inspection |
| `AC-004` | `WI-5`, `WI-6`, `WI-8` | `npx vitest run tests/harness/pr-listen.test.ts` (bounded polling, immediate exit on merge/close/external comment, CI sibling-check batching, `settle_grace_seconds` + ready-to-merge continuation), `npx vitest run tests/harness/sync-and-linters.test.ts` (`gates.distributed` defaults & skill citations), and `LOOP.html` inspection |
| `AC-005` | `WI-2`, `WI-3`, `WI-5`, `WI-6` | `npx vitest run tests/harness/ticket-telemetry-contract.test.ts` (`evidence --distributed-summary`), `npx vitest run tests/harness/rubrics-and-lens.test.ts` (`distributed_batch_verdict`), `npx vitest run tests/harness/pr-listen.test.ts` (zero-cycle `mark-addressed` continuation, per-commit push idempotency), and `npm run lint:skills` (standing push authority + mandatory automated Local Gate + mixed-batch single pause) |
| `AC-006` | `WI-3`, `WI-5`, `WI-6` | `npx vitest run tests/harness/rubrics-and-lens.test.ts` (`hard_stop` batch verdict), `npx vitest run tests/harness/pr-listen.test.ts` (CI retry, PR review cycle, `max_total_fix_pushes`, and consecutive repeat hard-stop caps), and `npm run lint:skills` + `npx vitest run tests/harness/sync-and-linters.test.ts` |
| `AC-007` | `WI-2`, `WI-4`, `WI-5`, `WI-6`, `WI-7` | `npx vitest run tests/harness/ticket-telemetry-contract.test.ts` (`### Distributed Gate Listening` in `pr-evidence v1`), `npx vitest run tests/harness/guards.test.ts` (`policy.mjs` deny on `gh pr merge`, `gh pr review --approve`/`-a`, `resolveReviewThread`), `npx vitest run tests/harness/pr-listen.test.ts` (hygiene exit `3` + idempotent `reply` without resolve mutation), `npm run check:tier0` (`.github/pull_request_template.md` & skills) |
| `AC-008` | `WI-2`, `WI-5`, `WI-6` | `npx vitest run tests/harness/ticket-telemetry-queue.test.ts` (`baseRefName` / `pr_scope` `main` vs `epic/*` `flush` reconciliation + `CLOSED` cleanup), `npx vitest run tests/harness/pr-listen.test.ts` (merge/close reconciliation delegation + graceful timeout/offline/rate-limit exit & resume), and `npm run lint:skills` (`loop/SKILL.md` status & resume routing) |
| `AC-009` | `WI-1`, `WI-2`, `WI-3`, `WI-4`, `WI-5`, `WI-6`, `WI-7`, `WI-8` | `npm run check:tier0` (`lint:rubrics`, `lint:skills`, `lint:docs-truth` including `LOOP.html`, `harness:check`, `lint:secrets`), `npx vitest run tests/harness` (backward-compatible `schema_version: "1.0"` with optional nullable `distributed_gate`, `loop-receipt.md` + `pr-evidence v1`), and `LOOP.html` inspection |
| `AC-010` | `WI-2`, `WI-3`, `WI-4`, `WI-5`, `WI-6`, `WI-7`, `WI-8` | `npm run check:tier0 && npx vitest run tests/harness` (zero four-tool adapter drift across `agy`, Claude Code, Cursor, Codex; `agy` exit-0 JSON deny verified in `guards.test.ts`; zero new npm dependencies, hosted services, or Epic 002 coupling; unchanged read-only CI), and offline `file://` `LOOP.html` inspection |

## Execution Waves (Disjoint Owned Paths per Wave)

### Wave 1
- **WI-1 — Rubric Terminology Alignment (`triage.yaml`, `axis-resolution.yaml`)** (`target: harness-rubrics`, GitHub Issue `#18`)
  - **Depends on:** none
  - **Design ref:** [design/harness-rubrics.md](./design/harness-rubrics.md), [ADR-001](./adr/ADR-001-unified-gate-to-frontier-pipeline.md)
  - **Owned paths:** `lenses/triage.yaml`, `lenses/axis-resolution.yaml`
  - **ACs:** `AC-001`, `AC-002`, `AC-003`, `AC-009`
  - **Tasks:**
    - [ ] Update `dispositions[].action` prose in `lenses/triage.yaml` (`fix`, `verify`, `escalate`, `drop`) to align with canonical Frontier Exploration (`GRAPES`) and Authoring terminology, symmetric local/distributed gate handling, and the human PR review non-drop invariant (cross-referencing ADR-002's conservative runtime deferral) while leaving all disposition keys and `routing_rules` strictly unchanged.
    - [ ] Refine `purpose` and `values[].description` prose in `lenses/axis-resolution.yaml` (`fix_here`, `verify_or_spike`, `escalate_upstream`) to distinguish direct Authoring, factual/empirical `GRAPES` exploration, and human `Grill` / upstream phase reopening while freezing all axis IDs and value keys.
    - [ ] Verify schema compliance, zero-orphan integrity, and unchanged deterministic routing via `npm run lint:rubrics`, `npm run lint:secrets`, and `npx vitest run tests/harness`.
  - **Verify:** `npm run lint:rubrics && npm run lint:secrets && npx vitest run tests/harness`

- **WI-2 — Additive Telemetry v1 `distributed_gate` Schema, PR Evidence Summary & `baseRefName`-Aware Reconciliation** (`target: harness-runtime`, GitHub Issue `#19`)
  - **Depends on:** none
  - **Design ref:** [design/harness-runtime.md](./design/harness-runtime.md), [ADR-002](./adr/ADR-002-bounded-pr-listener-and-human-authority-guards.md)
  - **Owned paths:** `harness/scripts/telemetry-hygiene.mjs`, `harness/scripts/ticket-telemetry.mjs`, `tests/harness/ticket-telemetry-contract.test.ts`, `tests/harness/ticket-telemetry-queue.test.ts`
  - **ACs:** `AC-005`, `AC-007`, `AC-008`, `AC-009`, `AC-010`
  - **Tasks:**
    - [ ] Extend `TELEMETRY_SCHEMA_V1` in `harness/scripts/telemetry-hygiene.mjs` additively with optional, nullable `distributed_gate` (`additionalProperties: false`: `findings_collected`, `dispositions`, `cycles_used`, `open_items`, `deferred_items`, `exit_reason`) while keeping `schema_version: "1.0"` and fail-closed exit-`3` secret/path/dump/byte-cap hygiene 100% backward-compatible.
    - [ ] Extend `harness/scripts/ticket-telemetry.mjs` `evidence` with optional `--distributed-summary <json-file>` to render a compact `### Distributed Gate Listening` subsection inside `<!-- loop-studio:pr-evidence v1 -->` (within the 24,576-byte hygiene cap), and allow `publish` to carry the optional `distributed_gate` summary object on `gate: "distributed"` payloads.
    - [ ] Update `ticket-telemetry.mjs` `flush` (and export clean reconciliation entrypoints for `pr-listen.mjs`) to inspect PR `baseRefName` (and optional Epic 002 `pr_scope` when present): `MERGED` PRs targeting `epic/*` (or `pr_scope === "wi-to-epic"`) update PR review evidence and clean up pending trackers without closing tickets or emitting a `main`-landed `gate: "distributed"` milestone; `MERGED` PRs targeting `main` emit `gate: "distributed"` on the canonical GitHub ticket; unmerged `CLOSED` PRs clean up pending distributed tracking while preserving prior `local` telemetry.
    - [ ] Extend `tests/harness/ticket-telemetry-contract.test.ts` and `tests/harness/ticket-telemetry-queue.test.ts` covering backward-compatible `schema_version: "1.0"` validation with and without `distributed_gate`, `### Distributed Gate Listening` PR evidence rendering + hygiene caps, and `main` vs. `epic/*` `MERGED` and unmerged `CLOSED` reconciliation paths.
  - **Verify:** `npm run check:tier0 && npx vitest run tests/harness`

- **WI-3 — Shared Gate-to-Frontier `frontier_plan` Projection & Provenance Pass-Through** (`target: harness-runtime`, GitHub Issue `#20`)
  - **Depends on:** none
  - **Design ref:** [design/harness-runtime.md](./design/harness-runtime.md), [ADR-001](./adr/ADR-001-unified-gate-to-frontier-pipeline.md)
  - **Owned paths:** `harness/scripts/lens-assemble.mjs`, `harness/scripts/jev-triage.mjs`, `tests/harness/rubrics-and-lens.test.ts`, `tests/harness/jev-triage.test.ts`
  - **ACs:** `AC-002`, `AC-003`, `AC-005`, `AC-006`, `AC-009`, `AC-010`
  - **Tasks:**
    - [ ] Extend `harness/scripts/jev-triage.mjs` to preserve optional additive provenance fields (`source_gate`, `source_kind`, `actor_type`, `external_id`, `updated_at`, `thread_id`) through dedupe and triage outputs without altering existing local-gate formulations.
    - [ ] Extend `harness/scripts/lens-assemble.mjs` `route` to emit a structured `frontier_plan` projection alongside existing `judgments` and `nextRoundPolicy` (`authoring_items`, `autonomous_exploration_items`, `human_escalation_items`, `non_blocking_items`, plus `distributed_batch_verdict`: `drop_defer_only` | `autonomous_fix` | `human_pause_mixed` | `hard_stop`) and deterministically promote any `drop` on `source_gate === "distributed"` review findings (`review_comment` / `review_summary`) to `escalate` (`override_reason: "external_pr_comment_non_drop"`).
    - [ ] Extend `tests/harness/rubrics-and-lens.test.ts` and `tests/harness/jev-triage.test.ts` with Tier 1 unit & contract tests covering orthogonal `frontier_plan` projection, `distributed_batch_verdict` outcomes (including `hard_stop`), external PR comment `drop -> escalate` promotion, and provenance pass-through.
  - **Verify:** `npm run check:tier0 && npx vitest run tests/harness`

- **WI-4 — Deterministic Human-Authority Shell Guards & `LOOP.html` Script Truth Check** (`target: harness-runtime`, GitHub Issue `#21`)
  - **Depends on:** none
  - **Design ref:** [design/harness-runtime.md](./design/harness-runtime.md), [ADR-002](./adr/ADR-002-bounded-pr-listener-and-human-authority-guards.md)
  - **Owned paths:** `harness/guards/policy.mjs`, `harness/guards/hook-adapter.mjs`, `harness/scripts/lint-docs-truth.mjs`, `tests/harness/guards.test.ts`, `tests/harness/sync-and-linters.test.ts`
  - **ACs:** `AC-007`, `AC-009`, `AC-010`
  - **Tasks:**
    - [ ] Extend `harness/guards/policy.mjs` `checkShellCommand` with fail-closed deny rules blocking `gh pr merge`, `gh pr review --approve` / `-a`, and `gh api` / `gh api graphql` calls containing `resolveReviewThread`, verifying `harness/guards/hook-adapter.mjs` preserves exact four-tool deny conventions (`agy` exit-0 JSON deny; Claude/Cursor/Codex exit `2`) while permitting read/create/reply `gh` calls.
    - [ ] Extend `harness/scripts/lint-docs-truth.mjs` to scan `LOOP.html` for `npm run <script>` citations and verify each cited script exists in `package.json` (honoring npm's `--if-present` flag so optional CI commands like `npm run test:evals --if-present` remain truthful).
    - [ ] Extend `tests/harness/guards.test.ts` and `tests/harness/sync-and-linters.test.ts` covering human-authority shell denies across adapters (`agy` exit-0 JSON deny, Claude/Cursor/Codex exit `2`), allowed `gh` read/create/reply invocations, and `LOOP.html` script truth checking (including `--if-present` tolerance and invalid script failure).
  - **Verify:** `npm run check:tier0 && npx vitest run tests/harness`

### Wave 2
- **WI-5 — Bounded PR Listener CLI (`pr-listen.mjs`) & `doctor.mjs` Active Listener Surfacing** (`target: harness-runtime`, GitHub Issue `#22`)
  - **Depends on:** `WI-2`, `WI-3`
  - **Design ref:** [design/harness-runtime.md](./design/harness-runtime.md), [ADR-002](./adr/ADR-002-bounded-pr-listener-and-human-authority-guards.md)
  - **Owned paths:** `harness/scripts/pr-listen.mjs`, `harness/scripts/doctor.mjs`, `tests/harness/pr-listen.test.ts`
  - **ACs:** `AC-003`, `AC-004`, `AC-005`, `AC-006`, `AC-007`, `AC-008`, `AC-009`, `AC-010`
  - **Tasks:**
    - [ ] Implement cohesive deep module `harness/scripts/pr-listen.mjs` managing shared git-common-dir `.loop-studio/pr-listener/pr-<N>.json` (atomic temp-file + rename under per-PR lock with PID + TTL stale-lock recovery), loading `loop.yaml` `gates.distributed` defaults with built-in ADR-002 fallbacks (`max_wait_seconds: 900`, `poll_interval_seconds: 30`, `settle_grace_seconds: 45`, `max_autonomous_cycles: 2`, `stop_on_repeat_failure: 2`, `max_total_fix_pushes: 3`) and injectable `ghRunner` + `clock`/`sleep` adapters.
    - [ ] Implement `listen` subcommand (`--pr`, optional `--phase`/`--target` persisted for resume, `--repo`, `--timeout`, `--poll-interval`, `--grace`, `--once`) with self-comment filtering (`pr-evidence`, `telemetry`, `pr-reply`), `(item_id, updated_at)` addressed-item tracking, immediate exit on `merged` / `closed` / unaddressed external PR comments (emitting normalized findings compatible with `jev-triage.mjs` + `lens-assemble.mjs route`), CI sibling-check settling on early CI failure, `settle_grace_seconds` + one-shot-per-SHA `ready_to_merge` announcement while continuing to wait, branch-target-aware merge/close reconciliation delegated through `ticket-telemetry.mjs` (strict lock ordering), and graceful exit `0` (`timeout` / `offline_or_rate_limited`) with exact resume command.
    - [ ] Implement `mark-addressed` (fail-closed exit `2` refusing `disposition: "drop"` on `review_comment`/`review_summary`, zero-cycle continuation on drop/defer-only batches, per-commit idempotency via `recorded_push_commits[]`, and `ci_failures_by_check` / `pr_review_cycles` / `total_fix_pushes` / `consecutive_repeat_signatures` hard-stop evaluation) and `reply` (appending `<!-- loop-studio:pr-reply item:<item_id> -->`, scanning via `telemetry-hygiene.mjs` with fail-closed exit `3`, retry idempotency via local state + remote marker lookup, and zero `resolveReviewThread` calls).
    - [ ] Extend `harness/scripts/doctor.mjs` to report an informational, non-blocking count of active `.loop-studio/pr-listener/pr-*.json` files alongside pending telemetry queue and PR counts.
    - [ ] Add Tier 1 Vitest suite `tests/harness/pr-listen.test.ts` (injectable fake `ghRunner` + virtual clock, zero live network calls) covering all exit precedences, CI batching, `settle_grace_seconds` + ready-to-merge continuation, self-comment filtering, `(item_id, updated_at)` edit re-triggering, fail-closed non-drop, per-commit push idempotency, cycle/repeat hard-stop caps, reply hygiene exit `3` + retry idempotency, timeout/offline/rate-limit graceful exit & resume, `main` vs. `epic/*` merge/close reconciliation, and `doctor.mjs` listener count output.
  - **Verify:** `npm run check:tier0 && npx vitest run tests/harness`

### Wave 3
- **WI-6 — Canonical `loop.yaml` Spine, `AGENTS.md`, `loop*` Skills, `loop-receipt.md` & Four-Tool Sync** (`target: harness-agents`, GitHub Issue `#23`)
  - **Depends on:** `WI-1`, `WI-4`, `WI-5`
  - **Design ref:** [design/harness-agents.md](./design/harness-agents.md), [ADR-001](./adr/ADR-001-unified-gate-to-frontier-pipeline.md), [ADR-002](./adr/ADR-002-bounded-pr-listener-and-human-authority-guards.md)
  - **Owned paths:** `loop.yaml`, `AGENTS.md`, `.agents/skills/loop/SKILL.md`, `.agents/skills/loop-intent/SKILL.md`, `.agents/skills/loop-design/SKILL.md`, `.agents/skills/loop-plan/SKILL.md`, `.agents/skills/loop-build/SKILL.md`, `.agents/skills/loop-improve/SKILL.md`, `harness/templates/loop-receipt.md`, `tests/harness/sync-and-linters.test.ts`, `.agents/hooks.json`, `.claude/**`, `.cursor/**`, `.codex/**`, `harness/generated/**`
  - **ACs:** `AC-001`, `AC-002`, `AC-003`, `AC-004`, `AC-005`, `AC-006`, `AC-007`, `AC-008`, `AC-009`, `AC-010`
  - **Tasks:**
    - [ ] Update `loop.yaml`: clean rename of `phases.<phase>.steps` to `{ frontier_exploration, authoring, local_gate, distributed_gate }` (zero legacy aliases) and `change_tiers.<tier>.frontier_exploration_override: optional`; add top-level `frontier_exploration:` (`GRAPES` six activities + ephemeral non-build `prototype` boundary); add `gates.distributed` listen/cycle-cap defaults (`listen.{max_wait_seconds,poll_interval_seconds,settle_grace_seconds}`, `pr_review.{max_autonomous_cycles,stop_on_repeat_failure}`, `max_total_fix_pushes`); and align `model_routing.tiers.reasoning.purpose`.
    - [ ] Concisely update `AGENTS.md` (target <= 13 KB, strictly < 24,000 B) for the `frontier exploration -> authoring -> local gate -> distributed gate` spine, `GRAPES` + orthogonal frontier model, symmetric Local/Distributed Gate routing, bounded post-publish listening & standing push authority (including four-tool `--timeout` parity), Key Commands row (`node harness/scripts/pr-listen.mjs --help`), and human-authority Hard Safety Boundaries.
    - [ ] Update `.agents/skills/loop/SKILL.md` (surfacing `.loop-studio/pr-listener/` statuses and routing `timeout`/`offline/rate-limited` to `pr-listen.mjs listen --pr <N>` vs. `paused`/`hard-stopped` to phase frontier resolution) and all five phase skills (`loop-intent`, `loop-design`, `loop-plan`, `loop-build`, `loop-improve`, each strictly < 16,000 B) with uniform `## 1. Frontier Exploration` (`GRAPES` upfront profiles + ephemeral throwaway `Prototype` boundary), `## 2. Authoring`, `## 3. Local Gate` (`frontier_plan` consumption), and `## 4. Distributed Gate` (shared `pr-listen.mjs` listening, drop/defer-only, autonomous local-gated fix, mixed-batch single pause, hard-stop triggers, and merge/close/resume handling).
    - [ ] Update `harness/templates/loop-receipt.md` with the optional additive Distributed Gate subsection (`Listen Status` distinguishing `ready-to-merge (timeout)` vs. `pending (timeout)`, `Findings Collected`, `Dispositions`, `Cycles Used`, `Open / Deferred Items`, `Resume Command`).
    - [ ] Run `npm run harness:sync` and `npm run harness:check` for zero four-tool adapter drift across `agy`, Claude Code, Cursor, and Codex, and extend `tests/harness/sync-and-linters.test.ts` validating `loop.yaml` canonical step keys, `frontier_exploration` `GRAPES` entries, `gates.distributed` schema, and `pr-listen.mjs` + `telemetry:*` citations across all five phase skills.
  - **Verify:** `npm run check:tier0 && npx vitest run tests/harness`

- **WI-7 — Pull Request Template Distributed-Gate Evidence & Human-Authority Cues** (`target: repo-infra`, GitHub Issue `#24`)
  - **Depends on:** `WI-5`
  - **Design ref:** [design/repo-infra.md](./design/repo-infra.md)
  - **Owned paths:** `.github/pull_request_template.md`
  - **ACs:** `AC-007`, `AC-009`, `AC-010`
  - **Tasks:**
    - [ ] Update `.github/pull_request_template.md` to add concise Distributed Gate evidence and human-authority cues (referencing managed `<!-- loop-studio:pr-evidence v1 -->`, `node harness/scripts/pr-listen.mjs listen`, optional concise factual thread replies, and affirming that thread resolution, PR approval, and PR merge remain human-controlled) while preserving existing sections and Epic 001/002 linking conventions.
    - [ ] Verify `.github/workflows/ci.yml` (`contents: read` and required check names), `package.json`, `.github/ISSUE_TEMPLATE/*.yml`, `.githooks/`, `.gitignore`, `biome.json`, and `scripts/setup-github.sh` remain untouched and all Tier 0/1 checks pass.
  - **Verify:** `npm run check:tier0 && npx vitest run tests/harness`

### Wave 4
- **WI-8 — `LOOP.html` Frontier Exploration, `GRAPES`, Symmetric Gate Loop-Back & Accessibility Updates** (`target: harness-docs`, GitHub Issue `#25`)
  - **Depends on:** `WI-6`, `WI-7`
  - **Design ref:** [design/harness-docs.md](./design/harness-docs.md)
  - **Owned paths:** `LOOP.html`
  - **ACs:** `AC-001`, `AC-002`, `AC-003`, `AC-004`, `AC-009`, `AC-010`
  - **Tasks:**
    - [ ] Update standalone zero-dependency `LOOP.html` in place across Sections 01–05 & 07 (`#sdlc-loop`, `#tiers-floors`, `#local-gate`, `#branching-ci`, `#four-tool`, `#commands`) for `Frontier Exploration -> Authoring -> Local Gate -> Distributed Gate`, the `GRAPES` legend strip (with ephemeral non-build `Prototype` callout), orthogonal frontier processing, symmetric Local/Distributed Gate loop-back, bounded post-publish listening + branch-target-aware reconciliation + cycle caps + operator recovery mapping, copyable command cards (`node harness/scripts/pr-listen.mjs --help` and `node harness/scripts/pr-listen.mjs listen --pr <N>`), and pre-existing factual drift sync vs. `loop.yaml` (`1` default / `4` max rounds, max `7` worktrees, max `5` findings per lens, `jev-proportionality-guard.mjs`).
    - [ ] Strengthen offline accessibility and responsive/print layout: update all modified `.diagram-frame[role="img"][aria-label]` attributes and inline JS `tierDescriptions`, darken `--ink-faint` to >= 4.5:1 WCAG AA contrast against `--bg` and `--surface`, add command-specific `aria-label` + `aria-live="polite"` status region + visible text-selection fallback on copy buttons for `file://`, ensure narrow-viewport `.diagram-frame` containers avoid clipping or support keyboard scrolling (`tabindex="0"`), and preserve zero external URLs and `@media print` readability.
    - [ ] Perform manual browser visual inspection over `file://` (desktop, narrow viewport, print preview, keyboard navigation of tier/group filters & copy buttons, zero network requests, and zero SVG clipping) for PR review evidence.
  - **Verify:** `npm run lint:docs-truth && npm run lint:secrets`
