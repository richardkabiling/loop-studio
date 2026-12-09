---
epic_id: "004"
target: "repo-infra"
intent_ref: "../intent.md"
ac_ids:
  - AC-001
  - AC-002
  - AC-004
  - AC-005
  - AC-007
  - AC-008
  - AC-009
  - AC-010
status: approved
---

# Design: Repository Infrastructure, CI & GitHub Automation (`repo-infra`)

## Intent Traceability

| AC ID | How This Target Satisfies It |
| :--- | :--- |
| `AC-001` | `package.json` exposes `build:epic` for deterministic DAG scheduling/integration; `.github/workflows/ci.yml` keeps `push` scoped to `[main]` so incremental `epic/*` pushes protect work remotely without spamming premature CI runs before PR open. |
| `AC-002` | `.github/pull_request_template.md` guides consolidated `epic-to-main` PRs (`Closes #<epic>, Closes #<wi>...`) vs. intermediate `wi-to-epic` PRs (`Relates to #<wi>`); `ci.yml` runs full CI on `epic/*` → `main` PRs. |
| `AC-004` | `.githooks/pre-commit` and `.githooks/pre-push` enforce local `main` commit/push blocks when `LOOP_PHASE=build`; `pull_request_template.md` distinguishes `wi/*` → `epic/*` vs. `wi/*` → `main`. |
| `AC-005` | `.github/ISSUE_TEMPLATE/epic.yml` lists `epic` branch mode first as the default and `trunk` as opt-in. |
| `AC-007` | `scripts/setup-github.sh` seeds `status:in-progress` and `status:awaiting-epic-pr` labels idempotently; `package.json` exposes `telemetry:status` for lifecycle marker updates. |
| `AC-008` | `ci.yml` continues running Tier 0 and path-filtered Tier 1/2 checks on `wi/*` → `main` fast-tier PRs, and `setup-github.sh` preserves required status checks on `main` without blocking solo merges. |
| `AC-009` | `.githooks/pre-commit` and `.githooks/pre-push` enforce local `main` mutation boundaries during `build` alongside `policy.mjs`; `ci.yml` retains minimal `permissions: contents: read`. |
| `AC-010` | `tsconfig.json` enables `"incremental": true` with per-worktree `"tsBuildInfoFile": "./.loop-studio/cache/tsconfig.tsbuildinfo"` (clean in `.gitignore` and `biome.json`, zero cross-worktree collisions); `ci.yml` shares the accelerated `npm run check:tier0` command and expands its `harness` paths filter to cover `repo-infra` config files (`tsconfig*.json`, `biome.json`, `vitest.config.ts`, `.gitignore`, `.githooks/**`, `scripts/**`). |

## Proportionality & Scope

- **In scope:**
  - `tsconfig.json`: enable `"incremental": true` and `"tsBuildInfoFile": "./.loop-studio/cache/tsconfig.tsbuildinfo"`.
  - `package.json`: register `"build:epic"` (`node harness/scripts/epic-build.mjs`) and `"telemetry:status"` (`node harness/scripts/ticket-telemetry.mjs status`) scripts with zero added npm dependencies.
  - `.githooks/pre-commit` & `.githooks/pre-push`: reject direct `main` commits/merges/cherry-picks and `refs/heads/main` pushes when `LOOP_PHASE=build`, while continuing to run `npm run check:tier0` on push.
  - `.github/workflows/ci.yml`: keep `pull_request: branches: [main, "epic/**"]` and `push: branches: [main]` (avoiding CI runs on incremental `epic/*` pushes before PR open), and include `tsconfig*.json`, `biome.json`, `vitest.config.ts`, `.gitignore`, `.githooks/**`, and `scripts/**` in the `harness` paths filter so `repo-infra` PRs trigger `tier1`.
  - `.github/ISSUE_TEMPLATE/epic.yml`, `.github/pull_request_template.md`, and `scripts/setup-github.sh`: align defaults, linking footers (`Closes` vs. `Relates to`), and `status:*` label provisioning.
- **Explicitly out of scope:**
  - Adding `push` CI triggers for `epic/**` or `wi/**` branches (PRs targeting `epic/**` and `main` already cover CI verification).
  - Adding paid runners, external remote build caches, or enterprise branch-protection rulesets that block solo-maintainer merges.
  - Modifying `tsconfig.base.json` strict compiler flags or `vitest.config.ts` test discovery paths.

## Interfaces, Contracts & Boundaries

- **TypeScript Incremental Cache Boundary (`tsconfig.json`):**
  - Setting `"incremental": true` and `"tsBuildInfoFile": "./.loop-studio/cache/tsconfig.tsbuildinfo"` resolves relative to the active git worktree root (`.loop-studio/worktrees/<epic-id>-<wi-id>` or repo root).
  - Because `.loop-studio/` is already excluded in `.gitignore` and `biome.json`, repeated `npm run typecheck` and `npm run check:tier0` runs reuse warm build state with clean `git status` and zero cross-worktree lock/write races.
- **GitHub CI Triggers & Path Filter (`ci.yml`):**
  - `pull_request` targets `[main, "epic/**"]` so both optional `wi/*` → `epic/*` PRs and final `epic/*` → `main` (or `wi/*` → `main`) PRs execute required checks; `push` stays `[main]` so incremental `epic/*` backup pushes remain silent and fast.
  - Expanding `dorny/paths-filter`'s `harness` group to include `tsconfig*.json`, `biome.json`, `vitest.config.ts`, `.gitignore`, `.githooks/**`, and `scripts/**` ensures infrastructure PRs run `tier1` (`npm run test:tier1`) automatically after `tier0`.
- **Local Hook Safety Boundary (`.githooks/`):**
  - `pre-commit` denies commits on `main` during `LOOP_PHASE=build` in addition to fast Tier 0 checks (`lint:secrets`, `lint:rubrics`, `harness:check`, `lint:biome`).
  - `pre-push` inspects remote ref specs on stdin and rejects pushes targeting `refs/heads/main` during `LOOP_PHASE=build`, while permitting `epic/<num>-<slug>` and `wi/*` pushes after `npm run check:tier0`.
- **GitHub Templates & Labels (`ISSUE_TEMPLATE/epic.yml`, `pull_request_template.md`, `setup-github.sh`):**
  - `epic.yml` orders `epic (default)` ahead of `trunk (opt-in)` in branch-mode options.
  - `pull_request_template.md` explicitly guides `Closes #<epic>, Closes #<wi>...` for `epic-to-main`, `Closes #<wi>` for `wi-to-main`, and `Relates to #<wi>` (no `Closes`) for `wi-to-epic`.
  - `setup-github.sh` provisions `status:in-progress` and `status:awaiting-epic-pr` labels alongside existing `type:*` / `tier:*` labels.

## Failure Modes, Safety & Recovery

- **Stale or corrupt `.tsbuildinfo`:** Removing `.loop-studio/cache/tsconfig.tsbuildinfo` (or running clean `tsc --noEmit`) recovers immediately without touching tracked files.
- **Accidental `main` commit or push:** Dual enforcement in `.githooks/` and `harness/guards/policy.mjs` prevents `main` mutation during `build`; `.githooks/pre-push` still allows `epic/*` incremental pushes under `LOOP_PHASE=build`.
- **Missing GitHub labels on older setups:** Even if a contributor hasn't re-run `scripts/setup-github.sh`, `ticket-telemetry.mjs status` provisions `status:in-progress` / `status:awaiting-epic-pr` on demand.
- **Unfiltered `repo-infra` PRs skipping `tier1`:** Fixed by adding root config and `.githooks/**` / `scripts/**` globs to `ci.yml`'s `harness` filter.

## Hard-to-Reverse Decisions (ADRs)

- [ADR-001: Epic DAG State, Path Leasing, Single-Layer Worktrees & Incremental Integration](../adr/ADR-001-epic-dag-state-leasing-and-incremental-integration.md)
- [ADR-002: Epic Lifecycle Markers, Plan-Authorized Telemetry & PR Reconciliation](../adr/ADR-002-epic-lifecycle-markers-and-pr-reconciliation.md)
- [ADR-003: Fast Local Gates — Concurrent Ordered Tier 0, Worktree-Safe Incremental Typecheck & Bounded-Concurrency System-1](../adr/ADR-003-fast-local-gates-and-bounded-concurrency.md)

## Verification Strategy (Tier 0–3)

- **Tier 0:** `npm run lint:biome`, `npm run typecheck` (twice consecutively to confirm clean git status and valid `.loop-studio/cache/tsconfig.tsbuildinfo` reuse), `npm run lint:docs-truth` (validating `package.json` scripts), and `npm run check:tier0`.
- **Tier 1:** Vitest checks under `tests/harness` verifying `package.json` script registration, `tsconfig.json` incremental cache path isolation, `.githooks/` `main`-branch block behavior, and `ci.yml` trigger/paths-filter coverage.
- **Tier 2 / 3 (if applicable):** GitHub Actions PR workflow (`tier0` + `tier1` jobs) executing automatically on Pull Requests targeting `main` and `epic/**`.
