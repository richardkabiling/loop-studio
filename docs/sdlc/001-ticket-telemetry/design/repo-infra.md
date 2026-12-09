---
epic_id: "001"
target: "repo-infra"
intent_ref: "../intent.md"
ac_ids:
  - AC-001
  - AC-002
  - AC-003
  - AC-004
  - AC-005
  - AC-008
status: approved
---

# Design: Repository Infrastructure & GitHub Templates (`repo-infra`)

## Intent Traceability

| AC ID | How This Target Satisfies It |
| :--- | :--- |
| `AC-001` | Exposes consistent `package.json` CLI script aliases (`telemetry:publish`, `telemetry:evidence`, `telemetry:flush`, `telemetry:file-issue`) backed by `harness/scripts/ticket-telemetry.mjs` so local gate and distributed gate publishing are single-command across all 4 tools and verified against root/SDLC docs (`README.md`, `CONTRIBUTING.md`, `AGENTS.md`, `docs/**/*.md`) by `lint:docs-truth`. |
| `AC-002` | Aligns `.github/pull_request_template.md` with the managed PR review evidence comment (`<!-- loop-studio:pr-evidence v1 -->`), replacing redundant manual checklist friction with a clean pointer to the published PR review evidence comment and AC/Issue links. |
| `AC-003` | Keeps `.github/pull_request_template.md` explicitly oriented around linking the canonical Issue (`Closes #<num>` / `Links #<num>` or `N/A — PR is canonical target`) so Issue-first canonical routing is obvious to both agents and human reviewers without duplicating telemetry into the PR body. |
| `AC-004` | Updates `.github/ISSUE_TEMPLATE/epic.yml` and `.github/ISSUE_TEMPLATE/work-item.yml` descriptions/notes to state clearly that Epic issues are filed after `intent` local gate approval and Work Item issues after `plan` local gate approval (with fast-tier Work Item exceptions noted). |
| `AC-005` | Clarifies in `.github/pull_request_template.md` how ticketless fast-tier builds (`routine`/`expedited`/`emergency`) designate the PR as their canonical telemetry target when no Work Item Issue exists. |
| `AC-008` | Provides a top-level `telemetry:flush` script alias in `package.json` for on-demand queue flushing and open-PR reconciliation, while verifying `.gitignore` continues to ignore `.loop-studio/` (covering `.loop-studio/publish-queue/` and `.loop-studio/pending-prs/`). |

## Proportionality & Scope

- **In scope:**
  - Adding 4 thin `package.json` script aliases (`telemetry:file-issue`, `telemetry:publish`, `telemetry:evidence`, `telemetry:flush`) pointing to `node harness/scripts/ticket-telemetry.mjs <subcommand>`.
  - Slim, clear updates to `.github/pull_request_template.md`, `.github/ISSUE_TEMPLATE/epic.yml`, and `.github/ISSUE_TEMPLATE/work-item.yml`.
  - Confirming `.gitignore` covers `.loop-studio/` and `.github/workflows/ci.yml` path filters (`harness/**`, `.github/**`, `package.json`) already trigger Tier 0 + Tier 1 on every change to telemetry runtime, templates, and scripts.
- **Explicitly out of scope:**
  - Adding a new GitHub Actions workflow or granting `issues: write` / `pull-requests: write` tokens in `.github/workflows/ci.yml` (settled per [ADR-001](../adr/ADR-001-github-comment-telemetry-contract.md) & [ADR-002](../adr/ADR-002-worktree-safe-publish-queue.md): distributed-gate completion uses local merge + open-PR reconciliation on flush).
  - Adding branch-protection changes, release bots, or third-party GitHub Apps.
  - Adding any new `dependencies` or `devDependencies` to `package.json`.

## Interfaces, Contracts & Boundaries

### 1. `package.json` Script Surface
Thin, zero-overhead npm script entries delegating directly to `harness/scripts/ticket-telemetry.mjs`:
- `telemetry:file-issue`: invokes `node harness/scripts/ticket-telemetry.mjs file-issue`
- `telemetry:publish`: invokes `node harness/scripts/ticket-telemetry.mjs publish`
- `telemetry:evidence`: invokes `node harness/scripts/ticket-telemetry.mjs evidence`
- `telemetry:flush`: invokes `node harness/scripts/ticket-telemetry.mjs flush`

No existing `package.json` scripts are renamed or removed.

### 2. GitHub Pull Request Template (`.github/pull_request_template.md`)
- Retains concise Summary metadata (`Phase`, `Change Tier`, `Target(s)`, `Closes / Links`, `AC IDs Covered`).
- Simplifies the Local Gate section to verify:
  - Deterministic checks passed (`check:tier0`, plus `test:tier1` on `build`),
  - Managed PR review evidence comment published (`<!-- loop-studio:pr-evidence v1 -->`),
  - Canonical telemetry target (`linked Issue #<num>` or `this PR` when ticketless) recorded without unresolved `fix`/`verify`/`escalate` items,
  - Author reviewed diff before opening PR.
- Keeps the PR description body completely human-editable; automated scripts never overwrite the PR body.

### 3. GitHub Issue Templates (`.github/ISSUE_TEMPLATE/`)
- `epic.yml`: note in description that Epics are filed post-`intent` local gate approval and serve as the canonical telemetry ticket for `intent`, `design`, and `plan` milestones.
- `work-item.yml`: note in description that `standard` Work Items are filed post-`plan` local gate approval (fast-tier builds may file directly or use the PR) and serve as the canonical telemetry ticket for `build` milestones.

### 4. CI & Ignore Boundaries
- `.github/workflows/ci.yml`: **unchanged** — keeps `permissions: contents: read`, fast path-filtered Tier 0 (`check:tier0`) and Tier 1 (`test:tier1` triggered whenever `harness/**`, `.github/**`, or `package.json` changes).
- `.gitignore`: **unchanged** (already contains `.loop-studio/`, guaranteeing `.loop-studio/publish-queue/` and `.loop-studio/pending-prs/` are never staged or committed).
- `biome.json`: add `".loop-studio"` to `files.ignore` so runtime JSON files under `.loop-studio/publish-queue/`, `.loop-studio/pending-prs/`, and `.loop-studio/gates/` never cause `biome check .` pre-commit failures.

## Failure Modes, Safety & Recovery

| Failure Mode | Mitigation |
| :--- | :--- |
| **Accidental staging of `.loop-studio/publish-queue/` or `.loop-studio/pending-prs/`** | `.gitignore` already excludes `.loop-studio/`; `lint:secrets` and pre-commit hooks block tracked `.env` or secret leaks. |
| **CI permission sprawl / token exposure** | `.github/workflows/ci.yml` retains minimal `contents: read` permissions with zero write-token workflows. |
| **Broken npm script references in docs or skills** | `lint:docs-truth` deterministically fails Tier 0 if `README.md`, `CONTRIBUTING.md`, `AGENTS.md`, or `docs/**/*.md` cites a `package.json` script that does not exist; skill script alignment is verified by `harness-agents` Tier 1 contract tests (`tests/harness/sync-and-linters.test.ts`). |
| **GitHub Issue template YAML syntax regressions** | Validated by YAML parse / Tier 0 formatting (`lint:biome` / existing harness tests). |

## Hard-to-Reverse Decisions (ADRs)

- Governed by [ADR-001](../adr/ADR-001-github-comment-telemetry-contract.md) (no write-token CI bot) and [ADR-002](../adr/ADR-002-worktree-safe-publish-queue.md) (local-first open-PR reconciliation).

## Verification Strategy (Tier 0–3)

- **Tier 0 (`check:tier0`):**
  - `lint:biome`, `typecheck`, `lint:docs-truth`, and `lint:secrets` validate `package.json`, templates, and zero secret leaks.
- **Tier 1 (`vitest run tests/harness`):**
  - Lightweight assertions in `tests/harness/sync-and-linters.test.ts` verifying `.github/ISSUE_TEMPLATE/*.yml` parse as valid YAML and `.gitignore` retains `.loop-studio/`.
- **Tier 2 / 3 (if applicable):** Not applicable (`repo-infra` changes are static config/templates verified fully at Tier 0/1).
