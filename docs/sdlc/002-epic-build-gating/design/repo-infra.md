---
epic_id: "002"
target: "repo-infra"
intent_ref: "../intent.md"
ac_ids:
  - AC-002
  - AC-005
  - AC-007
  - AC-009
  - AC-010
status: superseded
---

# Design: Repository Infrastructure, Git Hooks & GitHub Templates (`repo-infra`)

## Intent Traceability

| AC ID | How This Target Satisfies It |
| :--- | :--- |
| `AC-002` | Aligns `.github/pull_request_template.md` to support consolidated Epic PRs (`epic/<num>-<slug>` -> `main`) with multi-issue `Closes #<epic>, Closes #<wi-1>, ...` guidance and compact per-Work-Item PR review evidence expectations, plus adds `package.json` script aliases for `epic-build-state.mjs` and `ticket-telemetry.mjs status`. |
| `AC-005` | Updates `.github/ISSUE_TEMPLATE/epic.yml` so `epic (default — consolidated Epic PR to main)` is the default branch mode option and `trunk (opt-in — wi/* PRs directly to main)` is the explicit opt-in option, and updates `.github/pull_request_template.md` with clear base-branch / linking guidance for `wi/*` -> `epic/*`, `wi/*` -> `main`, and `epic/*` -> `main` PRs. |
| `AC-007` | Seeds `status:in-progress` and `status:awaiting-epic-pr` labels in `scripts/setup-github.sh`, exposes a `telemetry:status` script alias in `package.json`, and clarifies in `.github/pull_request_template.md` that intermediate `wi/*` -> `epic/*` PRs must use `Relates to #<wi>` (never `Closes`) so Work Item issues remain open until the consolidated Epic PR merges into `main`. |
| `AC-009` | Extends `.githooks/pre-commit` to block direct commits on `main` when `LOOP_PHASE=build`, and extends `.githooks/pre-push` to inspect pushed remote refs (`refs/heads/main`) in addition to local `HEAD = main` when `LOOP_PHASE=build` (closing `wi/*`/`epic/*` `HEAD:main` refspec and detached-HEAD gaps as defense-in-depth behind `harness/guards/policy.mjs`). |
| `AC-010` | Keeps all script aliases, hooks, and GitHub templates lightweight, local-first, and tool-agnostic with zero hosted workflow engines or CI write tokens across `agy`, Claude Code, Cursor, and Codex. |

## Proportionality & Scope

- **In scope:**
  - **`.github/ISSUE_TEMPLATE/epic.yml`:** Flip `branch_mode` dropdown order/copy to `epic (default — consolidated Epic PR to main)` first and `trunk (opt-in — wi/* PRs directly to main)` second.
  - **`.github/pull_request_template.md`:** Clarify `Closes / Links` guidance across the three build PR scopes:
    - Consolidated Epic PR (`epic/*` -> `main`): `Closes #<epic>, Closes #<wi-1>, ...`
    - Optional Work Item PR (`wi/*` -> `epic/*`): `Relates to #<wi>` (never `Closes`)
    - Opt-in `trunk` / fast-tier Work Item PR (`wi/*` -> `main`): `Closes #<wi>` (or `N/A — this PR is canonical telemetry target` when ticketless)
  - **`scripts/setup-github.sh`:** Add `status:in-progress` and `status:awaiting-epic-pr` to the standard seeded label list (idempotent `--force` upsert).
  - **`.githooks/pre-commit` & `.githooks/pre-push`:** Add `LOOP_PHASE=build` + `branch = main` block in `pre-commit`, and extend `pre-push` so that when `LOOP_PHASE=build` it inspects pushed remote refs from Git's `pre-push` stdin protocol to block any push targeting `refs/heads/main` (in addition to local `HEAD = main`, updating denial messaging to mention `wi/` or `epic/` branches and PRs).
  - **`package.json`:** Add two thin script aliases:
    - `telemetry:status`: invokes `node harness/scripts/ticket-telemetry.mjs status`
    - `build:state`: invokes `node harness/scripts/epic-build-state.mjs`
  - Confirm `.gitignore` and `biome.json` already exclude `.loop-studio/` (automatically covering `.loop-studio/epic-state/`).
- **Explicitly out of scope:**
  - Modifying `.github/workflows/ci.yml` — it already triggers Tier 0–2 on `pull_request: branches: [main, "epic/**"]` with minimal `permissions: contents: read` (no new CI jobs or write tokens needed).
  - Adding any new npm dependencies or external GitHub Actions/bots.
  - Changing solo branch protection rules in `scripts/setup-github.sh`.

## Interfaces, Contracts & Boundaries

### 1. `package.json` Script Aliases
Two thin aliases preserving all existing scripts unchanged:
- `telemetry:status` -> `node harness/scripts/ticket-telemetry.mjs status`
- `build:state` -> `node harness/scripts/epic-build-state.mjs`

### 2. Local Git Hook Enforcement (`.githooks/`)
- **`.githooks/pre-commit`:** Before running fast Tier 0 linters, inspect active branch (`git symbolic-ref --short HEAD`); if `LOOP_PHASE=build` and branch is `main`, exit `1` with actionable error directing work into a `wi/` worktree / `epic/` branch. Non-build phases (`intent`, `design`, `plan`, standalone `improve`) continue committing locally to `main` unaffected.
- **`.githooks/pre-push`:** When `LOOP_PHASE=build`, inspect both local `HEAD` (`main`) and the pushed remote ref lines supplied via Git's `pre-push` stdin protocol (`<local-ref> <local-oid> <remote-ref> <remote-oid>`), blocking exit `1` if `HEAD` is `main` **or** any pushed `<remote-ref>` targets `refs/heads/main` (preventing `git push origin HEAD:main` from `wi/*`, `epic/*`, or detached `HEAD`), with updated guidance referencing `wi/` or `epic/` branches and PRs, followed by full Tier 0 check.

### 3. GitHub Templates & Label Bootstrap
- **`.github/ISSUE_TEMPLATE/epic.yml`:** Default `branch_mode` dropdown puts `epic` first (`default`) and `trunk` second (`opt-in`).
- **`.github/pull_request_template.md`:** Keeps body compact and human-editable while making `Closes` vs. `Relates to` rules unambiguous so intermediate `wi/*` -> `epic/*` PRs never accidentally close Work Item tickets on merge.
- **`scripts/setup-github.sh`:** Seeds two status labels alongside existing `type:*`, `phase:*`, `tier:*`, `target:*` labels:
  - `status:in-progress`
  - `status:awaiting-epic-pr`

### 4. Unchanged Infrastructure Boundaries
- **`.github/workflows/ci.yml`:** Unchanged (`pull_request` already covers `[main, "epic/**"]`; `permissions: contents: read` preserved).
- **`.gitignore` & `biome.json`:** Unchanged (already exclude `.loop-studio/`, covering `.loop-studio/epic-state/`).

## Failure Modes, Safety & Recovery

| Failure Mode | Mitigation |
| :--- | :--- |
| **Accidental premature ticket closure on `wi/*` -> `epic/*` PR merge** | `.github/pull_request_template.md` explicitly instructs `Relates to #<wi>` (not `Closes`) on `wi/*` -> `epic/*` PRs, reinforced by `loop-build` skill and `ticket-telemetry.mjs` `wi-to-epic` reconciliation. |
| **Missing `status:*` labels on a repo where `setup-github.sh` wasn't re-run** | `scripts/setup-github.sh` seeds them cleanly, and `ticket-telemetry.mjs status` creates missing `status:*` labels on demand if absent. |
| **Detached HEAD in `.githooks/pre-commit`** | Use `git symbolic-ref --short HEAD 2>/dev/null || echo ""` (identical to `.githooks/pre-push`) so detached-HEAD operations never fail spuriously under `set -eu`. |
| **Accidental commit of `.loop-studio/epic-state/`** | `.gitignore` excludes `.loop-studio/` and `biome.json` ignores `.loop-studio`, preventing git staging or Biome formatting failures. |
| **Template YAML syntax regressions or broken npm script references** | Verified automatically at Tier 0 (`lint:biome`, `lint:docs-truth`) and Tier 1 (`tests/harness/sync-and-linters.test.ts`). |

## Hard-to-Reverse Decisions (ADRs)

- Governed by [ADR-001](../adr/ADR-001-epic-build-state-and-local-integration.md) and [ADR-002](../adr/ADR-002-epic-lifecycle-markers-and-pr-reconciliation.md).

## Verification Strategy (Tier 0–3)

- **Tier 0 (`check:tier0`):**
  - `lint:biome`, `typecheck`, `lint:docs-truth`, and `lint:secrets` validate `package.json`, templates, scripts, and hooks.
- **Tier 1 (`vitest run tests/harness`):**
  - Extend `tests/harness/sync-and-linters.test.ts` with lightweight assertions verifying `.github/ISSUE_TEMPLATE/epic.yml` lists `epic` as default branch mode, `.githooks/pre-commit` guards `LOOP_PHASE=build` on `main`, `.githooks/pre-push` inspects remote `refs/heads/main` targets during `LOOP_PHASE=build`, and `.gitignore` / `biome.json` continue excluding `.loop-studio`.
- **Tier 2 / 3 (if applicable):** Not applicable (static repo config, hooks, and templates fully verified at Tier 0/1).
