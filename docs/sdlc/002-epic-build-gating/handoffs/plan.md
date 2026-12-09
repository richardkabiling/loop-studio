---
epic_id: "002"
phase: "plan"
target: "harness-runtime,repo-infra,harness-agents,harness-docs"
next_phase: "build"
---

# Phase Handoff: Plan

## Completed Artifacts

- `docs/sdlc/002-epic-build-gating/plan.md` (`status: approved`, `branch_mode: epic`, `epic_branch: epic/10-epic-build-gating`, `AC-001`–`AC-010`)
- `docs/sdlc/002-epic-build-gating/work-items.json` (6 Work Items across 5 waves; Wave 1 parallel `WI-1` || `WI-2`)
- Parent Epic Issue: `#10` (`https://github.com/richardkabiling/loop-studio/issues/10`)
- Plan local-gate telemetry comment: `https://github.com/richardkabiling/loop-studio/issues/10#issuecomment-7548573554`
- GitHub Work Item Child Issues (`type:work-item`, `tier:standard`):
  - **WI-1 (`#12`, `target:harness-runtime`, Wave 1):** Shared Epic Build State CLI (`epic-build-state.mjs`) — `https://github.com/richardkabiling/loop-studio/issues/12`
  - **WI-2 (`#13`, `target:harness-runtime`, Wave 1):** `main`-Protection Guard Hardening & `epic_branch` Manifest Linter — `https://github.com/richardkabiling/loop-studio/issues/13`
  - **WI-3 (`#14`, `target:harness-runtime`, Wave 2):** Ticket Telemetry Status Labels, `plan_authorized` Authority, `pr_scope` Reconciliation & `doctor.mjs` State — `https://github.com/richardkabiling/loop-studio/issues/14`
  - **WI-4 (`#15`, `target:repo-infra`, Wave 3):** `package.json` Aliases, `.githooks/` Guards, GitHub Templates & Label Bootstrap — `https://github.com/richardkabiling/loop-studio/issues/15`
  - **WI-5 (`#16`, `target:harness-agents`, Wave 4):** Declarative `loop.yaml` Defaults, `AGENTS.md`, Skills, `builder.md`, Templates & 4-Tool Sync — `https://github.com/richardkabiling/loop-studio/issues/16`
  - **WI-6 (`#17`, `target:harness-docs`, Wave 5):** `LOOP.html` Visual Infographic Epic-Build & Branching Updates — `https://github.com/richardkabiling/loop-studio/issues/17`

## Settled Decisions

- **Branch mode (`epic`, `epic/10-epic-build-gating`):** All 6 Work Items branch as `wi/<issue-num>-<slug>` off `epic/10-epic-build-gating`, integrate onto `epic/10-epic-build-gating` in wave order while keeping every wave green (`npm run check:tier0` + `vitest run tests/harness`), and land onto `main` via one consolidated, CI-verified, human-approved Epic Pull Request (`epic/10-epic-build-gating` -> `main`).
- **6-WI / 5-wave decomposition (`WI-1` || `WI-2` -> `WI-3` -> `WI-4` -> `WI-5` -> `WI-6`):**
  - Wave 1 runs `WI-1` (`epic-build-state.mjs`) and `WI-2` (`policy.mjs` + `hook-adapter.mjs` + `lint-artifacts.mjs`) in parallel with disjoint owned paths.
  - Wave 2 (`WI-3`) extends `ticket-telemetry.mjs`, `telemetry-hygiene.mjs`, and `doctor.mjs` once `WI-1` exports the per-epic-lock transition seam for `flush` delegation.
  - Wave 3 (`WI-4`, `repo-infra`) adds `build:state` and `telemetry:status` script aliases to `package.json`, hardens `.githooks/pre-commit` & `.githooks/pre-push`, updates GitHub templates & `scripts/setup-github.sh`, and extends `tests/harness/sync-and-linters.test.ts` cleanly after `WI-2` and `WI-3`.
  - Wave 4 (`WI-5`, `harness-agents`) updates `loop.yaml`, `AGENTS.md`, `loop` / `loop-plan` / `loop-build` skills, `builder.md` (`workspace: inherit`), and templates, runs `npm run harness:sync` + `npm run harness:check`, and updates `tests/harness/sync-and-linters.test.ts` (updating the `builder.workspace` assertion from `"share"` to `"inherit"` per approved `ADR-001` with `--spec-change`).
  - Wave 5 (`WI-6`, `harness-docs`) updates standalone `LOOP.html` verbatim against finalized canonical config, docs, and `package.json`.

## Deferred Items (Non-Blocking)

- None (Round 1 clean across all 4 context-less plan lenses: 0 findings).

## Next Action

Create `epic/10-epic-build-gating` from `main` (if not yet created) and run **`/loop-build`** starting with Wave 1 (`WI-1` / Issue `#12` and `WI-2` / Issue `#13` in parallel):
- `node harness/scripts/context-pack.mjs --phase build --epic 002-epic-build-gating --target harness-runtime`
