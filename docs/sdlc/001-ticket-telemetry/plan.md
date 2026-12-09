---
epic_id: "001"
slug: "ticket-telemetry"
github_epic: "#3"
intent_ref: "./intent.md"
branch_mode: trunk # trunk | epic
epic_branch: null
status: approved
---

# Plan: Publish Metadata, Metrics, Receipts, and PR Review Evidence to Tickets

## Branching & Sequencing Strategy

- **Branch mode:** `trunk` (`wi/<issue-num>-<slug>` branched from `main` and squash-merged via PR). Every Work Item preserves a green, truthful `main` (`check:tier0` + applicable `test:tier1`) without breaking existing harness scripts, linters, or agent workflows.
- **Machine-readable manifest:** [work-items.json](./work-items.json)
- **Design & ADR anchors:**
  - [design/harness-runtime.md](./design/harness-runtime.md)
  - [design/repo-infra.md](./design/repo-infra.md)
  - [design/harness-agents.md](./design/harness-agents.md)
  - [design/harness-docs.md](./design/harness-docs.md)
  - [ADR-001](./adr/ADR-001-github-comment-telemetry-contract.md), [ADR-002](./adr/ADR-002-worktree-safe-publish-queue.md)
- **Proportionality & slicing rationale:**
  - `harness-runtime` carries the full deterministic CLI (`file-issue`, `publish`, `evidence`, `flush`), shared secret/hygiene validator, AJV JSON v1 contract, worktree-safe queue/lock/reconciliation, and `doctor.mjs` status. Splitting it into **2 cohesive vertical Work Items** (`WI-1` online contract/hygiene/`publish`/`evidence`, `WI-2` post-approval `file-issue`/queue/`flush`/PR reconciliation/`doctor.mjs`) keeps each PR cleanly within `builder` turn budgets (`maxTurns: 30`) while leaving `main` functional after `WI-1`.
  - The remaining 3 targets (`repo-infra`, `harness-agents`, `harness-docs`) stay at **1 Work Item each** (`WI-3`, `WI-4`, `WI-5`)—**5 Work Items total**, avoiding micro-slicing or extra ceremony.
- **Cross-target dependency order (why sequential waves on `trunk`):**
  1. `WI-1` → `WI-2` (`harness-runtime`): Both own `harness/scripts/ticket-telemetry.mjs`; `WI-1` ships the core hygiene/contract/`publish`/`evidence` CLI with `loop.yaml` `telemetry:` default fallbacks (`max_telemetry_comment_bytes: 16384`, `max_evidence_comment_bytes: 24576`, `queue_dir: .loop-studio/publish-queue`, `pending_prs_dir: .loop-studio/pending-prs`), and `WI-2` layers deferred `file-issue`, shared worktree-safe queue/lock/reconciliation, and `doctor.mjs` status on top.
  2. `WI-2` → `WI-3` (`repo-infra`): Exposes the 4 `package.json` telemetry script aliases (`telemetry:file-issue`, `telemetry:publish`, `telemetry:evidence`, `telemetry:flush`), `biome.json` `.loop-studio` ignore, and GitHub PR/Issue templates only after all 4 CLI subcommands exist on `main`.
  3. `WI-3` → `WI-4` (`harness-agents`): Updates `loop.yaml` (`telemetry:` block matching `WI-1`/`WI-2` keys), `AGENTS.md`, the 6 `loop*` skills, and `loop-receipt.md`/`handoff.md` templates only after `package.json` defines the telemetry scripts (`lint:docs-truth` requires cited `package.json` scripts to exist) and after `WI-3` finishes editing `tests/harness/sync-and-linters.test.ts` (avoiding path collision).
  4. `WI-4` → `WI-5` (`harness-docs`): Updates standalone `LOOP.html` only after canonical `loop.yaml`, `AGENTS.md`, and `package.json` are merged so every diagram, phase card, path, and command in `LOOP.html` is cross-checked verbatim against `main`.
- **Ticket filing policy (`AC-004`):** Work Item child issues (`#4`–`#8`) were created on GitHub after human approval of this plan.

## AC Coverage Matrix

| AC ID | Work Item(s) | Verification |
| :--- | :--- | :--- |
| `AC-001` | `WI-1`, `WI-2`, `WI-3`, `WI-4`, `WI-5` | `npx vitest run tests/harness/ticket-telemetry-contract.test.ts tests/harness/ticket-telemetry-queue.test.ts` (local/distributed telemetry publishing + unmerged PR close discard), `npm run check:tier0`, `npx vitest run tests/harness/sync-and-linters.test.ts`, and `LOOP.html` verification |
| `AC-002` | `WI-1`, `WI-2`, `WI-3`, `WI-4`, `WI-5` | `npx vitest run tests/harness/ticket-telemetry-contract.test.ts tests/harness/ticket-telemetry-queue.test.ts` (managed `<!-- loop-studio:pr-evidence v1 -->` upsert + PR tracker registration), `.github/pull_request_template.md` alignment, `npm run lint:skills`, and `LOOP.html` inspection |
| `AC-003` | `WI-1`, `WI-3`, `WI-4`, `WI-5` | `npx vitest run tests/harness/ticket-telemetry-contract.test.ts` (Issue-first precedence across Epic/WI/`spec/*` PRs + zero telemetry marker in PR evidence), `npx vitest run tests/harness/sync-and-linters.test.ts`, and `LOOP.html` inspection |
| `AC-004` | `WI-2`, `WI-3`, `WI-4`, `WI-5` | `npx vitest run tests/harness/ticket-telemetry-queue.test.ts` (fail-closed `status: draft` guard, `docs/sdlc/` path/symlink containment, post-approval `file-issue` + `#TBD` patch), `npx vitest run tests/harness/sync-and-linters.test.ts`, `npm run lint:skills`, and `LOOP.html` inspection |
| `AC-005` | `WI-1`, `WI-2`, `WI-3`, `WI-4` | `npx vitest run tests/harness/ticket-telemetry-contract.test.ts tests/harness/ticket-telemetry-queue.test.ts` (ticketless fast-tier PR fallback + `branch:*` pre-PR binding + standalone `improve` no-op skip), `npx vitest run tests/harness/sync-and-linters.test.ts`, `npm run lint:skills` |
| `AC-006` | `WI-1`, `WI-2` | `npx vitest run tests/harness/ticket-telemetry-contract.test.ts tests/harness/ticket-telemetry-queue.test.ts` (deterministic `milestone_id`, chronological append across milestones/revisions, idempotent comment PATCH and `issue-key` reuse on retry) |
| `AC-007` | `WI-2`, `WI-4`, `WI-5` | `npx vitest run tests/harness/ticket-telemetry-queue.test.ts` (non-blocking offline/unauthenticated atomic enqueue into git-common-dir `.loop-studio/publish-queue/`), `npm run lint:skills`, and `LOOP.html` Section 03 callout inspection |
| `AC-008` | `WI-2`, `WI-3`, `WI-4` | `npx vitest run tests/harness/ticket-telemetry-queue.test.ts` (`.flush.lock` serialization + stale-lock recovery, `create-issue` → `pending-prs` → `publish-telemetry` ordering, `patch_pending` cross-worktree lifecycle, per-item failure isolation, `doctor.mjs` status), `npx vitest run tests/harness/sync-and-linters.test.ts` |
| `AC-009` | `WI-1`, `WI-4` | `npx vitest run tests/harness/ticket-telemetry-contract.test.ts` (direct ingestion of `jev-result.json`/`route`/guard JSON + 3-state `value`/`"n/a"`/`null` encoding), `npm run harness:check` (zero 4-tool drift) |
| `AC-010` | `WI-1`, `WI-2`, `WI-4` | `npx vitest run tests/harness/ticket-telemetry-contract.test.ts tests/harness/ticket-telemetry-queue.test.ts` (fail-closed exit `3` on secrets, absolute user paths, raw diffs/JSONL dumps, byte caps with non-echoed diagnostics and zero GitHub/queue writes), `npm run lint:secrets`, `npm run lint:skills` |
| `AC-011` | `WI-1` | `npx vitest run tests/harness/ticket-telemetry-contract.test.ts` (AJV `schema_version: "1.0"` validation + required correlation IDs `epic_id`, `slug`, `phase`, `target`, `work_item_id`, `tier`, `gate`, `milestone_id`, `artifact_path`, `pr_number`, `commit_sha`) |

## Execution Waves (Disjoint Owned Paths per Wave)

### Wave 1
- **WI-1 — Telemetry Hygiene, JSON v1 Contract, `publish` & `evidence` CLI** (`target: harness-runtime`, GitHub Issue `#4`)
  - **Depends on:** none
  - **Design ref:** [design/harness-runtime.md](./design/harness-runtime.md), [ADR-001](./adr/ADR-001-github-comment-telemetry-contract.md)
  - **Owned paths:** `harness/scripts/telemetry-hygiene.mjs`, `harness/scripts/lint-secrets.mjs`, `harness/scripts/ticket-telemetry.mjs`, `tests/harness/ticket-telemetry-contract.test.ts`
  - **ACs:** `AC-001`, `AC-002`, `AC-003`, `AC-005`, `AC-006`, `AC-009`, `AC-010`, `AC-011`
  - **Tasks:**
    - [ ] Implement shared payload hygiene & AJV JSON v1 schema module (`harness/scripts/telemetry-hygiene.mjs`) enforcing canonical secret/token patterns, machine-local absolute user path rejection, raw diff/JSONL dump rejection, configurable byte caps (`max_telemetry_comment_bytes` default 16 KB / `max_evidence_comment_bytes` default 24 KB), and non-echoed violation diagnostics (exit `3`); update `harness/scripts/lint-secrets.mjs` to consume the shared canonical secret pattern list.
    - [ ] Implement `harness/scripts/ticket-telemetry.mjs` config loader (reading `loop.yaml` `telemetry:` with built-in defaults matching `design/harness-agents.md`), 3-state metric encoding (`value` / `"n/a"` / `null` + optional `unavailable_reason`), direct ingestion of existing gate JSON (`jev-result.json`, `lens-assemble.mjs route`, `jev-*-guard.mjs`), deterministic `milestone_id`, and fail-closed `status: draft` pre-approval guard for artifact-backed milestones.
    - [ ] Implement `publish` (Issue-first canonical routing, PR fallback when no Issue exists, standalone `improve` skip, Loop Receipt + collapsed JSON v1 Markdown rendering, paginated `gh api` idempotent comment upsert by `<!-- loop-studio:telemetry v1 milestone:<id> -->`, `--dry-run`) and `evidence` (managed `<!-- loop-studio:pr-evidence v1 -->` upsert with zero telemetry markers, `--dry-run`) using an injectable `gh` command runner.
    - [ ] Add Tier 1 Vitest unit & contract suite (`tests/harness/ticket-telemetry-contract.test.ts`) covering schema v1 validation, correlation IDs, 3-state encoding, gate JSON ingestion, Issue-first vs PR-fallback vs standalone-improve routing, idempotent retry vs chronological revision, PR evidence rendering, and fail-closed hygiene rejections.
  - **Verify:** `npm run check:tier0 && npx vitest run tests/harness`

### Wave 2
- **WI-2 — Post-Approval `file-issue`, Worktree-Safe Queue, `flush`, Open-PR Reconciliation & `doctor.mjs` Status** (`target: harness-runtime`, GitHub Issue `#5`)
  - **Depends on:** `WI-1`
  - **Design ref:** [design/harness-runtime.md](./design/harness-runtime.md), [ADR-002](./adr/ADR-002-worktree-safe-publish-queue.md)
  - **Owned paths:** `harness/scripts/ticket-telemetry.mjs`, `harness/scripts/doctor.mjs`, `tests/harness/ticket-telemetry-queue.test.ts`
  - **ACs:** `AC-001`, `AC-002`, `AC-004`, `AC-005`, `AC-006`, `AC-007`, `AC-008`, `AC-010`
  - **Tasks:**
    - [ ] Implement shared git-common-dir state resolution (`git rev-parse --git-common-dir`) for `.loop-studio/publish-queue/` and `.loop-studio/pending-prs/`, atomic temp-file + rename persistence, `.resolved-refs.json`, and `.flush.lock` exclusive serialization with PID + TTL stale-lock recovery (opportunistic flush skips cleanly on contention; explicit `flush` reports contention).
    - [ ] Implement `file-issue` subcommand (`--kind epic | work-item`, `--queue-only`, `--dry-run`) with fail-closed `<repo-root>/docs/sdlc/` path & symlink containment, `status: approved` pre-approval guard, payload hygiene check before GitHub/queue writes, idempotent `<!-- loop-studio:issue-key <key> -->` lookup before `gh issue create`, immediate `.resolved-refs.json` write, atomic `#TBD`-only local artifact patching, and non-blocking offline queueing.
    - [ ] Wire offline/deferred queueing and opportunistic flush into `publish`, wire `.loop-studio/pending-prs/` registration + ticketless `branch:*` / `wi:*` `.resolved-refs.json` PR binding into `evidence`, and implement `flush` in strict order (`create-issue` including cross-worktree `patch_pending` lifecycle → `pending-prs` `MERGED`/`CLOSED`/`OPEN` reconciliation → `publish-telemetry` with symbolic key resolution and per-item failure isolation).
    - [ ] Extend `harness/scripts/doctor.mjs` with an informational, non-blocking check reporting pending queue depth, failed queue items, and tracked pending PRs.
    - [ ] Add Tier 1 Vitest suite (`tests/harness/ticket-telemetry-queue.test.ts`) with temp git repos/worktrees and stubbed `gh` covering worktree-safe queue writes, `.flush.lock` & stale-lock recovery, path/symlink containment, `status: draft` rejection, hygiene exclusion from queue, idempotent `issue-key` recovery, `patch_pending` cross-worktree `#TBD` patching, pre-PR ticketless `branch:*` binding, per-item remote failure isolation, `MERGED` vs `CLOSED` PR reconciliation, and `doctor.mjs` output.
  - **Verify:** `npm run check:tier0 && npx vitest run tests/harness`

### Wave 3
- **WI-3 — `package.json` Telemetry Script Aliases, `biome.json` Ignore & GitHub Issue/PR Templates** (`target: repo-infra`, GitHub Issue `#6`)
  - **Depends on:** `WI-2`
  - **Design ref:** [design/repo-infra.md](./design/repo-infra.md)
  - **Owned paths:** `package.json`, `biome.json`, `.github/pull_request_template.md`, `.github/ISSUE_TEMPLATE/epic.yml`, `.github/ISSUE_TEMPLATE/work-item.yml`, `tests/harness/sync-and-linters.test.ts`
  - **ACs:** `AC-001`, `AC-002`, `AC-003`, `AC-004`, `AC-005`, `AC-008`
  - **Tasks:**
    - [ ] Add 4 thin script aliases (`telemetry:file-issue`, `telemetry:publish`, `telemetry:evidence`, `telemetry:flush`) to `package.json` pointing to `node harness/scripts/ticket-telemetry.mjs <subcommand>` with zero new dependencies.
    - [ ] Add `".loop-studio"` to `biome.json` `files.ignore` so runtime queue/tracker JSON files never break `biome check .`; verify `.gitignore` retains `.loop-studio/` and `.github/workflows/ci.yml` remains unchanged (`contents: read`).
    - [ ] Update `.github/pull_request_template.md` for the managed PR review evidence comment and Issue-first vs ticketless-PR canonical target linking, and update `.github/ISSUE_TEMPLATE/epic.yml` & `.github/ISSUE_TEMPLATE/work-item.yml` descriptions to document post-approval filing and canonical telemetry ownership.
    - [ ] Extend `tests/harness/sync-and-linters.test.ts` with lightweight assertions validating `.github/ISSUE_TEMPLATE/*.yml` YAML parsing, `package.json` telemetry scripts, `biome.json` `.loop-studio` ignore, and `.gitignore` `.loop-studio/` coverage.
  - **Verify:** `npm run check:tier0 && npx vitest run tests/harness`

### Wave 4
- **WI-4 — Declarative `loop.yaml` Telemetry Config, `AGENTS.md`, Phase Skills & Templates** (`target: harness-agents`, GitHub Issue `#7`)
  - **Depends on:** `WI-3`
  - **Design ref:** [design/harness-agents.md](./design/harness-agents.md)
  - **Owned paths:** `loop.yaml`, `AGENTS.md`, `CLAUDE.md`, `.agents/skills/loop/SKILL.md`, `.agents/skills/loop-intent/SKILL.md`, `.agents/skills/loop-design/SKILL.md`, `.agents/skills/loop-plan/SKILL.md`, `.agents/skills/loop-build/SKILL.md`, `.agents/skills/loop-improve/SKILL.md`, `harness/templates/loop-receipt.md`, `harness/templates/handoff.md`, `tests/harness/sync-and-linters.test.ts`, and generated four-tool adapter outputs (`.agents/hooks.json`, `.claude/**`, `.cursor/**`, `.codex/**`, `harness/generated/**` — strictly via `npm run harness:sync`, never hand-edited)
  - **ACs:** `AC-001`, `AC-002`, `AC-003`, `AC-004`, `AC-005`, `AC-007`, `AC-008`, `AC-009`, `AC-010`
  - **Tasks:**
    - [ ] Add the declarative `telemetry:` block (`schema_version`, `canonical_precedence`, `queue_dir`, `pending_prs_dir`, `max_telemetry_comment_bytes`, `max_evidence_comment_bytes`, `ticket_filing_policy`) to `loop.yaml` and concise Telemetry & Evidence guidance to `AGENTS.md` (staying well under the 24,000-byte budget).
    - [ ] Update `.agents/skills/loop-intent/SKILL.md`, `loop-design/SKILL.md`, `loop-plan/SKILL.md`, `loop-build/SKILL.md`, `loop-improve/SKILL.md`, and `loop/SKILL.md` (each well under 16,000 bytes) for post-approval ticket filing (`#TBD` during draft writing), `publish`/`evidence`/`flush` invocations across local and distributed gates, Issue-first precedence, fast-tier PR fallback / standalone `improve` skip, non-blocking queued handling, fail-closed hygiene remediation, and `loop` router queue/failure/`pending-prs` status surfacing.
    - [ ] Update `harness/templates/loop-receipt.md` (`Gate` + `Telemetry` status fields) and `harness/templates/handoff.md` (`#TBD (queued)` note), then run `npm run harness:sync` followed by `npm run harness:check` to ensure zero four-tool adapter drift.
    - [ ] Extend `tests/harness/sync-and-linters.test.ts` with lightweight contract assertions checking that `loop.yaml` `telemetry:` parses cleanly and canonical `loop*` skills reference post-approval filing and the telemetry CLI contract cleanly.
  - **Verify:** `npm run check:tier0 && npx vitest run tests/harness`

### Wave 5
- **WI-5 — `LOOP.html` Visual Infographic Telemetry & Post-Approval Filing Updates** (`target: harness-docs`, GitHub Issue `#8`)
  - **Depends on:** `WI-4`
  - **Design ref:** [design/harness-docs.md](./design/harness-docs.md)
  - **Owned paths:** `LOOP.html`
  - **ACs:** `AC-001`, `AC-002`, `AC-003`, `AC-004`, `AC-007`
  - **Tasks:**
    - [ ] Update the 5-phase SDLC SVG diagram and Phase 1 (`Intent`) / Phase 3 (`Plan`) cards in `LOOP.html` to reflect post-approval Epic and Work Item issue filing and `gate: local` telemetry publishing.
    - [ ] Update Section 03 (`#local-gate`) and the Distributed Gate section in `LOOP.html` to show Loop Receipt + collapsed JSON v1 publishing, the visual split between offline `.loop-studio/publish-queue/` queueing (auto-flush + failure isolation) and fail-closed secret hygiene (excluded from queue without blocking local approval), managed PR review evidence, `.loop-studio/pending-prs/` reconciliation, and Issue-first single-count telemetry—cross-checked verbatim against merged `loop.yaml`, `AGENTS.md`, and `package.json`.
    - [ ] Update all edited SVG `aria-label` attributes, preserve zero external CDN requests and offline `file://` / print usability, and perform manual desktop/mobile + print visual inspection for PR review evidence.
  - **Verify:** `npm run lint:docs-truth && npm run lint:secrets`
