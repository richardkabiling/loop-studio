---
epic_id: "002"
slug: "epic-build-gating"
github_epic: "#10"
intent_ref: "./intent.md"
branch_mode: epic # trunk | epic
epic_branch: "epic/10-epic-build-gating"
status: superseded
---

# Plan: Epic-Level Full Build Execution & Work-Item-Level Gating

## Branching & Sequencing Strategy

- **Branch mode:** `epic` (`epic_branch: epic/10-epic-build-gating`). All 6 Work Items branch as `wi/<issue-num>-<slug>` off `epic/10-epic-build-gating`, integrate onto `epic/10-epic-build-gating` in wave order while keeping every wave green (`npm run check:tier0` + applicable `vitest run tests/harness`), and land onto `main` through one consolidated, CI-verified, human-approved Epic Pull Request (`epic/10-epic-build-gating` -> `main`).
- **Bootstrap note for Epic `#10`:** Because `epic-build-state.mjs` (`WI-1`), `ticket-telemetry.mjs` epic extensions (`WI-3`), and the updated `loop-build` skill (`WI-5`) are delivered by this epic itself, early waves integrate onto `epic/10-epic-build-gating` using the existing `loop-build` contract (CI already triggers on `pull_request: branches: [main, "epic/**"]`; intermediate `wi/*` -> `epic/10-epic-build-gating` PRs use `Relates to #<wi>` rather than `Closes` so tickets remain open until the consolidated Epic PR merges into `main`).
- **Machine-readable manifest:** [work-items.json](./work-items.json)
- **Design & ADR anchors:**
  - [design/harness-runtime.md](./design/harness-runtime.md)
  - [design/repo-infra.md](./design/repo-infra.md)
  - [design/harness-agents.md](./design/harness-agents.md)
  - [design/harness-docs.md](./design/harness-docs.md)
  - [ADR-001](./adr/ADR-001-epic-build-state-and-local-integration.md), [ADR-002](./adr/ADR-002-epic-lifecycle-markers-and-pr-reconciliation.md)
- **Proportionality & slicing rationale:**
  - `harness-runtime` spans three distinct runtime seams (new shared epic state CLI, shell guard + manifest linter hardening, and `ticket-telemetry.mjs` / `doctor.mjs` lifecycle extensions). Splitting it into **3 cohesive vertical Work Items** (`WI-1` `epic-build-state.mjs`, `WI-2` `policy.mjs` + `hook-adapter.mjs` + `lint-artifacts.mjs`, and `WI-3` `ticket-telemetry.mjs` + `telemetry-hygiene.mjs` + `doctor.mjs`) keeps each slice cleanly within `builder` turn budgets (`maxTurns: 30`) and unlocks **parallel Wave 1 execution** (`WI-1` || `WI-2`, zero overlapping paths).
  - The remaining 3 targets (`repo-infra`, `harness-agents`, `harness-docs`) stay at **1 Work Item each** (`WI-4`, `WI-5`, `WI-6`)—**6 Work Items across 5 waves** total (max wave concurrency = 2, well within `parallel_worktrees_max: 7`), avoiding micro-slicing or extra ceremony.
- **Cross-target dependency order:**
  1. **Wave 1 (`WI-1` || `WI-2`, `harness-runtime`):** `WI-1` delivers the standalone `harness/scripts/epic-build-state.mjs` module and worktree-backed Tier 1 test suite; `WI-2` runs in parallel with disjoint paths, hardening `harness/guards/policy.mjs` + `hook-adapter.mjs` for `LOOP_PHASE=build` `main` protection and adding `epic_branch` format validation to `harness/scripts/lint-artifacts.mjs`.
  2. **Wave 2 (`WI-3`, `harness-runtime`, depends on `WI-1`):** Extends `harness/scripts/ticket-telemetry.mjs`, `telemetry-hygiene.mjs`, and `doctor.mjs` once `WI-1` exports the per-epic-lock transition seam so `flush` delegates all `.loop-studio/epic-state/<epic-id>.json` mutations under strict `.flush.lock` -> per-epic lock ordering.
  3. **Wave 3 (`WI-4`, `repo-infra`, depends on `WI-2`, `WI-3`):** Adds `package.json` script aliases (`build:state`, `telemetry:status`) only after both CLIs exist (`WI-1`, `WI-3`), updates `.githooks/`, `.github/` templates, and `scripts/setup-github.sh`, and extends `tests/harness/sync-and-linters.test.ts` cleanly after `WI-2`.
  4. **Wave 4 (`WI-5`, `harness-agents`, depends on `WI-4`):** Updates canonical `loop.yaml`, `AGENTS.md`, `loop` / `loop-plan` / `loop-build` skills, `harness/agents/builder.md` (`workspace: inherit`), and templates (`plan.md`, `loop-receipt.md`) only after `package.json` exposes `build:state` and `telemetry:status` (`lint:docs-truth` checks cited `package.json` scripts) and after `WI-4` finishes editing `tests/harness/sync-and-linters.test.ts`, then runs `npm run harness:sync` to recompile all four tool adapters with zero drift.
  5. **Wave 5 (`WI-6`, `harness-docs`, depends on `WI-5`):** Updates standalone `LOOP.html` only after canonical `loop.yaml`, `AGENTS.md`, and `package.json` are finalized so every diagram, label, path, and command is cross-checked verbatim.
- **Ticket filing policy:** GitHub Work Item child issues (`#12`–`#17`) were created on GitHub after human local gate approval of this plan.

## AC Coverage Matrix

| AC ID | Work Item(s) | Verification |
| :--- | :--- | :--- |
| `AC-001` | `WI-1`, `WI-5`, `WI-6` | `npx vitest run tests/harness/epic-build-state.test.ts` (wave scheduling + local squash integration state), `npx vitest run tests/harness/sync-and-linters.test.ts` + `npm run lint:skills` (`loop.yaml` `build_gating` & `loop-build` epic flow), and `LOOP.html` inspection |
| `AC-002` | `WI-1`, `WI-3`, `WI-4`, `WI-5`, `WI-6` | `npx vitest run tests/harness/epic-build-state.test.ts` (rework superseding, transitive downstream `reverify_needed`/reopen, consolidated receipt & readiness check), `npx vitest run tests/harness/ticket-telemetry-queue.test.ts` (`epic-to-main` evidence/flush + Epic `gate: local`), `npx vitest run tests/harness/sync-and-linters.test.ts`, and `LOOP.html` inspection |
| `AC-003` | `WI-1`, `WI-3`, `WI-5`, `WI-6` | `npx vitest run tests/harness/epic-build-state.test.ts` (`pr_open` wave/final-wave blocking checks), `npx vitest run tests/harness/ticket-telemetry-queue.test.ts` (`wi-to-epic`/`wi-to-main` reconciliation), `npx vitest run tests/harness/sync-and-linters.test.ts` (`overrides` & `loop-build` pause rules), and `LOOP.html` inspection |
| `AC-004` | `WI-1`, `WI-3`, `WI-5`, `WI-6` | `npx vitest run tests/harness/epic-build-state.test.ts` (single-WI transitions & rejection/rework preservation), `npx vitest run tests/harness/ticket-telemetry-contract.test.ts`, `npm run lint:skills` (`loop-build <work item>` branch-aware approval prompts), and `LOOP.html` inspection |
| `AC-005` | `WI-1`, `WI-2`, `WI-3`, `WI-4`, `WI-5`, `WI-6` | `npx vitest run tests/harness/epic-build-state.test.ts`, `npx vitest run tests/harness/sync-and-linters.test.ts` (`lint-artifacts.mjs` `epic/<num>-<slug>` check, `epic.yml` default `epic`, `loop.yaml` `default_mode: epic`), `npx vitest run tests/harness/ticket-telemetry-contract.test.ts` (`evidence` `--base`/manifest consistency), and `LOOP.html` inspection |
| `AC-006` | `WI-1`, `WI-5`, `WI-6` | `npx vitest run tests/harness/epic-build-state.test.ts` (`halted` state/worktree preservation, passed sibling retention, non-blocking guard `warn` recording), `npm run lint:skills` (`loop-build` hard-stop triggers & worktree reuse), and `LOOP.html` inspection |
| `AC-007` | `WI-3`, `WI-4`, `WI-5`, `WI-6` | `npx vitest run tests/harness/ticket-telemetry-contract.test.ts tests/harness/ticket-telemetry-queue.test.ts` (`status` labels + coalesced queue, fail-closed `plan_authorized`, `wi-to-epic` non-closure / `epic-to-main` single-count / `trunk` final-WI Epic closure, unmerged `CLOSED` recovery), `scripts/setup-github.sh` & `.github/pull_request_template.md`, `npx vitest run tests/harness/sync-and-linters.test.ts`, and `LOOP.html` inspection |
| `AC-008` | `WI-3`, `WI-5`, `WI-6` | `npx vitest run tests/harness/ticket-telemetry-contract.test.ts` (fail-closed `PreApprovalError` rejecting `plan_authorized` on `routine`/`expedited`/`emergency`), `npx vitest run tests/harness/sync-and-linters.test.ts` (`fast_tier_invocation` + `path_floors` preserved), and `LOOP.html` inspection |
| `AC-009` | `WI-2`, `WI-4`, `WI-5`, `WI-6` | `npx vitest run tests/harness/guards.test.ts` (`policy.mjs` blocking `commit`/`merge`/`cherry-pick`/unqualified `push`/`-C`/chained `main` mutations during `LOOP_PHASE=build` and `wi/*`/`epic/*` pushes to `main`), `npx vitest run tests/harness/sync-and-linters.test.ts` (`.githooks/pre-commit` & `.githooks/pre-push`), `npm run harness:check`, and `LOOP.html` inspection |
| `AC-010` | `WI-1`, `WI-2`, `WI-3`, `WI-4`, `WI-5`, `WI-6` | `npm run check:tier0 && npx vitest run tests/harness` (zero four-tool adapter drift across `agy`, Claude Code, Cursor, Codex, portable `builder.md` `workspace: inherit`, zero new dependencies or hosted services), and `LOOP.html` inspection |

## Execution Waves (Disjoint Owned Paths per Wave)

### Wave 1
- **WI-1 — Shared Epic Build State CLI (`epic-build-state.mjs`)** (`target: harness-runtime`, GitHub Issue `#12`)
  - **Depends on:** none
  - **Design ref:** [design/harness-runtime.md](./design/harness-runtime.md), [ADR-001](./adr/ADR-001-epic-build-state-and-local-integration.md)
  - **Owned paths:** `harness/scripts/epic-build-state.mjs`, `tests/harness/epic-build-state.test.ts`
  - **ACs:** `AC-001`, `AC-002`, `AC-003`, `AC-004`, `AC-005`, `AC-006`, `AC-010`
  - **Tasks:**
    - [ ] Implement `harness/scripts/epic-build-state.mjs` managing shared git-common-dir `.loop-studio/epic-state/<epic-id>.json` with per-epic lock serialization (PID + TTL stale-lock recovery) and atomic temp-file + rename writes while keeping committed `work-items.json` immutable.
    - [ ] Implement `init` (manifest `branch_mode` / `epic_branch` validation plus fresh-clone commit-trailer reconciliation on `epic/<num>-<slug>`) and `next` (computing runnable wave items across `pending`, interrupted `in_progress`, and resumed `halted` with preserved worktree/branch refs, plus `reverify_needed`, `pr_open` wave/final-wave blocks, and epic readiness).
    - [ ] Implement and export `transition` across `pending | in_progress | built_local | pr_open | halted | reverify_needed | merged` (idempotent when already in target state for `flush` delegation, capturing commit SHA, worktree/branch refs, halt/rework reasons, and local-gate/guard-`warn` summaries) including transitive `depends_on[]` downstream `reverify_needed` invalidation on `built_local` -> `in_progress` rework and `verified` / `reopen` re-verification outcomes.
    - [ ] Implement `receipt` (`--format markdown|evidence-json`) producing the compact per-Work-Item roll-up and strict epic readiness assertion (`ready: true` only with zero `pending`, `in_progress`, `pr_open`, `halted`, or `reverify_needed` items).
    - [ ] Add Tier 1 Vitest suite (`tests/harness/epic-build-state.test.ts`) using temporary git/worktree repos verifying shared git-common-dir persistence, locking/stale-lock recovery, `next` wave & halt/crash resumption, halt sibling preservation, rework transitive DAG `reverify_needed` + reopen, consolidated receipt readiness, and fresh-clone `init` reconciliation.
  - **Verify:** `npm run check:tier0 && npx vitest run tests/harness`

- **WI-2 — `main`-Protection Guard Hardening & `epic_branch` Manifest Linter** (`target: harness-runtime`, GitHub Issue `#13`)
  - **Depends on:** none
  - **Design ref:** [design/harness-runtime.md](./design/harness-runtime.md), [ADR-001](./adr/ADR-001-epic-build-state-and-local-integration.md)
  - **Owned paths:** `harness/guards/policy.mjs`, `harness/guards/hook-adapter.mjs`, `harness/scripts/lint-artifacts.mjs`, `tests/harness/guards.test.ts`, `tests/harness/sync-and-linters.test.ts`
  - **ACs:** `AC-005`, `AC-009`, `AC-010`
  - **Tasks:**
    - [ ] Harden `harness/guards/policy.mjs` (`checkShellCommand` accepting optional `{ currentBranch, targetBranches }`) to deny `git commit`, `git merge`, `git cherry-pick`, unqualified `git push`, `-C <main-dir>` mutations, and chained `git checkout/switch main` mutations during `LOOP_PHASE=build`, and deny explicit `git push ... main` / `HEAD:main` whenever `currentBranch` starts with `wi/` or `epic/` regardless of `LOOP_PHASE`.
    - [ ] Update `harness/guards/hook-adapter.mjs` to populate `{ currentBranch, targetBranches }` via lightweight git branch lookup only on mutating git commands while preserving tool-native deny formats (including `agy` exit-0 JSON deny, Claude Code, Cursor, and Codex).
    - [ ] Update `harness/scripts/lint-artifacts.mjs` to validate `epic_branch` matches `epic/<num>-<slug>` whenever `branch_mode === "epic"`.
    - [ ] Extend `tests/harness/guards.test.ts` (covering all `LOOP_PHASE=build` `main` deny cases, `wi/*`/`epic/*` push-to-`main` denies, and permitted non-build `main` commits) and `tests/harness/sync-and-linters.test.ts` (rejecting malformed `epic_branch` values).
  - **Verify:** `npm run check:tier0 && npx vitest run tests/harness`

### Wave 2
- **WI-3 — Ticket Telemetry Status Labels, `plan_authorized` Authority, `pr_scope` Reconciliation & `doctor.mjs` State** (`target: harness-runtime`, GitHub Issue `#14`)
  - **Depends on:** `WI-1`
  - **Design ref:** [design/harness-runtime.md](./design/harness-runtime.md), [ADR-002](./adr/ADR-002-epic-lifecycle-markers-and-pr-reconciliation.md)
  - **Owned paths:** `harness/scripts/ticket-telemetry.mjs`, `harness/scripts/telemetry-hygiene.mjs`, `harness/scripts/doctor.mjs`, `tests/harness/ticket-telemetry-contract.test.ts`, `tests/harness/ticket-telemetry-queue.test.ts`
  - **ACs:** `AC-002`, `AC-003`, `AC-004`, `AC-005`, `AC-007`, `AC-008`, `AC-010`
  - **Tasks:**
    - [ ] Extend `harness/scripts/telemetry-hygiene.mjs` (`TELEMETRY_SCHEMA_V1`) additively with `approval.status: "plan_authorized"` while keeping `schema_version: "1.0"` backward-compatible and preserving fail-closed exit-`3` secret/path/dump/byte-cap hygiene across `status`, `publish`, and `evidence`.
    - [ ] Add `status` subcommand (`in_progress` | `awaiting_epic_pr` | `clear`) to `harness/scripts/ticket-telemetry.mjs` with fail-closed `plan.md` `status: approved` check (exit `2` `PreApprovalError`), on-demand label creation + opposite-label removal online, and coalesced `issue-status` queueing offline/for symbolic keys; enforce fail-closed `plan_authorized` authority on `publish` (standard `build` + approved `plan.md` only; rejected on fast tiers and non-`build` phases) and support consolidated Epic `gate: "local"` telemetry on the Parent Epic Issue.
    - [ ] Extend `evidence` with `pr_scope` (`wi-to-epic` | `epic-to-main` | `wi-to-main` | `spec-to-main`), fail-closed `--base` / manifest `branch_mode` consistency validation, and linked Work Item / parent Epic metadata; extend `flush` (`create-issue` -> `issue-status` -> `pending-prs` -> `publish-telemetry`) to delegate all `.loop-studio/epic-state/<epic-id>.json` updates through `epic-build-state.mjs` (strict `.flush.lock` -> per-epic lock order, removing trackers strictly last), suppressing closure/distributed telemetry on `wi-to-epic` merges, finalizing Epic distributed telemetry & label cleanup on `epic-to-main` merges, closing Parent Epic on final `trunk` `wi-to-main` merge, and recovering `pr_open` -> `in_progress` (+ label revert on `wi-to-epic`) on unmerged `CLOSED` PRs.
    - [ ] Extend `harness/scripts/doctor.mjs` with an informational, non-blocking summary of active in-flight / halted `.loop-studio/epic-state/` entries alongside telemetry queue and pending PRs.
    - [ ] Extend `tests/harness/ticket-telemetry-contract.test.ts` and `tests/harness/ticket-telemetry-queue.test.ts` (stubbed `gh` runner) covering `status` toggling & offline coalescing, `plan_authorized` validation & fail-closed rejections (draft/missing `plan.md`, fast tiers, non-`build`), `evidence` `pr_scope`/`--base`/manifest mismatch rejection, delegated idempotent epic-state transitions, all `pr_scope` `MERGED` and `CLOSED` reconciliation paths, and `doctor.mjs` output.
  - **Verify:** `npm run check:tier0 && npx vitest run tests/harness`

### Wave 3
- **WI-4 — `package.json` Aliases, `.githooks/` Guards, GitHub Templates & Label Bootstrap** (`target: repo-infra`, GitHub Issue `#15`)
  - **Depends on:** `WI-2`, `WI-3`
  - **Design ref:** [design/repo-infra.md](./design/repo-infra.md)
  - **Owned paths:** `package.json`, `.githooks/pre-commit`, `.githooks/pre-push`, `.github/ISSUE_TEMPLATE/epic.yml`, `.github/pull_request_template.md`, `scripts/setup-github.sh`, `tests/harness/sync-and-linters.test.ts`
  - **ACs:** `AC-002`, `AC-005`, `AC-007`, `AC-009`, `AC-010`
  - **Tasks:**
    - [ ] Add `telemetry:status` (`node harness/scripts/ticket-telemetry.mjs status`) and `build:state` (`node harness/scripts/epic-build-state.mjs`) script aliases to `package.json` with zero new dependencies; confirm `.gitignore`, `biome.json`, and `.github/workflows/ci.yml` remain unchanged and compliant.
    - [ ] Harden `.githooks/pre-commit` (block `LOOP_PHASE=build` commits on `main`, safe on detached `HEAD`) and `.githooks/pre-push` (during `LOOP_PHASE=build`, block both local `HEAD = main` and any stdin remote ref targeting `refs/heads/main`, referencing `wi/` or `epic/` branches and PRs).
    - [ ] Update `.github/ISSUE_TEMPLATE/epic.yml` (`epic` default first, `trunk` opt-in second), `.github/pull_request_template.md` (explicit `Closes` vs `Relates to #<wi>` rules across `epic/*` -> `main`, `wi/*` -> `epic/*`, and `wi/*` -> `main` scopes plus compact consolidated PR evidence), and `scripts/setup-github.sh` (seed `status:in-progress` and `status:awaiting-epic-pr` labels).
    - [ ] Extend `tests/harness/sync-and-linters.test.ts` with assertions verifying `package.json` script aliases, `.github/ISSUE_TEMPLATE/epic.yml` default `epic` option, `.githooks/pre-commit` and `.githooks/pre-push` `LOOP_PHASE=build` / `refs/heads/main` guards, and `.gitignore` / `biome.json` `.loop-studio` exclusions.
  - **Verify:** `npm run check:tier0 && npx vitest run tests/harness`

### Wave 4
- **WI-5 — Declarative `loop.yaml` Defaults, `AGENTS.md`, Skills, `builder.md`, Templates & 4-Tool Sync** (`target: harness-agents`, GitHub Issue `#16`)
  - **Depends on:** `WI-4`
  - **Design ref:** [design/harness-agents.md](./design/harness-agents.md), [ADR-001](./adr/ADR-001-epic-build-state-and-local-integration.md), [ADR-002](./adr/ADR-002-epic-lifecycle-markers-and-pr-reconciliation.md)
  - **Owned paths:** `loop.yaml`, `AGENTS.md`, `.agents/skills/loop/SKILL.md`, `.agents/skills/loop-plan/SKILL.md`, `.agents/skills/loop-build/SKILL.md`, `harness/agents/builder.md`, `harness/templates/plan.md`, `harness/templates/loop-receipt.md`, `tests/harness/sync-and-linters.test.ts`, `.agents/hooks.json`, `.claude/**`, `.cursor/**`, `.codex/**`, `harness/generated/**`
  - **ACs:** `AC-001`, `AC-002`, `AC-003`, `AC-004`, `AC-005`, `AC-006`, `AC-007`, `AC-008`, `AC-009`, `AC-010`
  - **Tasks:**
    - [ ] Update `loop.yaml` (`planning.branching.default_mode: epic` + `opt_in_trunk_branch: true`, `planning.build_gating` defaults & override list, aligned `phases.build`, and `telemetry.epic_state_dir` + `telemetry.status_labels`) and concisely update `AGENTS.md` (branching default, epic vs WI gating, inline `LOOP_PHASE=build` git rule, `epic-build-state.mjs` command row, amended plan-authorized telemetry) while staying well under the 24,000-byte budget.
    - [ ] Update `.agents/skills/loop-build/SKILL.md` (<16 KB) for unified `<epic>` / `<work item>` / fast-tier execution: startup `plan.md` `status: approved` pre-flight, explicit override parsing & gating-profile printout, portable orchestrator-managed `git worktree` ownership, inline `LOOP_PHASE=build`, non-negotiable automated local gate + safety hard-stop / worktree reuse on resume, default local squash integration vs `--approve-per-wi` vs `--pr-per-wi` / opt-in `trunk` wave & final-wave PR pauses, consolidated Epic Loop Receipt + rework downstream DAG re-verification, branch-aware `loop-build <work item>` prompts, `gates.distributed.ci` retry cap, and clean exit-`2`/`3`/offline recovery.
    - [ ] Update `.agents/skills/loop-plan/SKILL.md` & `harness/templates/plan.md` (default `branch_mode: epic`, opt-in `trunk`), `.agents/skills/loop/SKILL.md` (routing to `loop-build <epic>` / `<work item>` and surfacing `.loop-studio/epic-state/`), `harness/agents/builder.md` (`workspace: inherit` inside orchestrator-owned `wi/*` worktree, scoped to Tier 0/1 checks & handoff summary), and `harness/templates/loop-receipt.md` (optional compact consolidated `Work Item Roll-Up` table).
    - [ ] Run `npm run harness:sync` and `npm run harness:check` so all four tool adapters (`.agents/hooks.json`, `.claude/**`, `.cursor/**`, `.codex/**`, `harness/generated/**`) compile cleanly with zero drift, and update `tests/harness/sync-and-linters.test.ts` (updating the `agyManifest.agents.builder.workspace` assertion from `"share"` to `"inherit"` per approved `ADR-001`—declare `--spec-change` to `jev-test-guard.mjs` during build—plus contract assertions for `loop.yaml` `default_mode`, `build_gating`, `phases.build`, `telemetry` fields, `builder.md`, and canonical skills).
  - **Verify:** `npm run check:tier0 && npx vitest run tests/harness`

### Wave 5
- **WI-6 — `LOOP.html` Visual Infographic Epic-Build & Branching Updates** (`target: harness-docs`, GitHub Issue `#17`)
  - **Depends on:** `WI-5`
  - **Design ref:** [design/harness-docs.md](./design/harness-docs.md)
  - **Owned paths:** `LOOP.html`
  - **ACs:** `AC-001`, `AC-002`, `AC-003`, `AC-004`, `AC-005`, `AC-006`, `AC-007`, `AC-008`, `AC-009`, `AC-010`
  - **Tasks:**
    - [ ] Update `LOOP.html` in place across existing sections (`#h-sdlc-loop`, `#h-branching-ci`, `#h-four-tool`, `#h-commands`) to reflect `epic` default vs opt-in `trunk`, `loop-build <epic>` vs `loop-build <work item>` vs fast-tier gating, explicit overrides, safety halts, `status:in-progress` / `status:awaiting-epic-pr` labels, single-count ticket closure, `main`-commit + `main`-push guards, `.loop-studio/epic-state/`, and concise operator recovery / fresh-session resume callouts—cross-checking every displayed command, label, and path verbatim against finalized `loop.yaml`, `AGENTS.md`, and `package.json`.
    - [ ] Update edited `.diagram-frame[role="img"][aria-label]` descriptions alongside visible SVG `<text>` nodes, expand `#h-branching-ci` SVG `viewBox` height as needed, and ensure overflowing `.diagram-frame` containers are keyboard-focusable (`tabindex="0"` with visible focus outline) or responsive without horizontal clipping while preserving zero external CDN requests and clean print layout.
    - [ ] Perform manual browser visual inspection (desktop, narrow mobile viewport, and print preview) for consolidated PR review evidence.
  - **Verify:** `npm run lint:docs-truth && npm run lint:secrets`
