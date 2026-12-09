---
epic_id: "003"
phase: "plan"
target: "harness-rubrics,harness-runtime,harness-agents,repo-infra,harness-docs"
next_phase: "build"
---

# Phase Handoff: Plan

## Completed Artifacts

- `docs/sdlc/003-frontier-authoring-loop/plan.md` (`status: approved`, `branch_mode: trunk`, `AC-001`–`AC-010`)
- `docs/sdlc/003-frontier-authoring-loop/work-items.json` (8 Work Items across 4 waves; Wave 1 parallel `WI-1` || `WI-2` || `WI-3` || `WI-4`)
- Parent Epic Issue: `#11` (`https://github.com/richardkabiling/loop-studio/issues/11`)
- Plan local-gate telemetry comment: `https://github.com/richardkabiling/loop-studio/issues/11#issuecomment-7550153926`
- GitHub Work Item Child Issues (`type:work-item`, `tier:standard`):
  - **WI-1 (`#18`, `target:harness-rubrics`, Wave 1):** Rubric Terminology Alignment (`triage.yaml`, `axis-resolution.yaml`) — `https://github.com/richardkabiling/loop-studio/issues/18`
  - **WI-2 (`#19`, `target:harness-runtime`, Wave 1):** Additive Telemetry v1 `distributed_gate` Schema, PR Evidence Summary & `baseRefName`-Aware Reconciliation — `https://github.com/richardkabiling/loop-studio/issues/19`
  - **WI-3 (`#20`, `target:harness-runtime`, Wave 1):** Shared Gate-to-Frontier `frontier_plan` Projection & Provenance Pass-Through — `https://github.com/richardkabiling/loop-studio/issues/20`
  - **WI-4 (`#21`, `target:harness-runtime`, Wave 1):** Deterministic Human-Authority Shell Guards & `LOOP.html` Script Truth Check — `https://github.com/richardkabiling/loop-studio/issues/21`
  - **WI-5 (`#22`, `target:harness-runtime`, Wave 2):** Bounded PR Listener CLI (`pr-listen.mjs`) & `doctor.mjs` Active Listener Surfacing — `https://github.com/richardkabiling/loop-studio/issues/22`
  - **WI-6 (`#23`, `target:harness-agents`, Wave 3):** Canonical `loop.yaml` Spine, `AGENTS.md`, `loop*` Skills, `loop-receipt.md` & Four-Tool Sync — `https://github.com/richardkabiling/loop-studio/issues/23`
  - **WI-7 (`#24`, `target:repo-infra`, Wave 3):** Pull Request Template Distributed-Gate Evidence & Human-Authority Cues — `https://github.com/richardkabiling/loop-studio/issues/24`
  - **WI-8 (`#25`, `target:harness-docs`, Wave 4):** `LOOP.html` Frontier Exploration, `GRAPES`, Symmetric Gate Loop-Back & Accessibility Updates — `https://github.com/richardkabiling/loop-studio/issues/25`

## Settled Decisions

- **Branch mode (`trunk`):** Every Work Item branches as `wi/<issue-num>-<slug>` off `main` and squash-merges via PR while keeping intermediate `main` 100% green (`npm run check:tier0` + `npx vitest run tests/harness`) and completely independent of Epic 002 (`002-epic-build-gating`).
- **8-WI / 4-wave decomposition (`WI-1` || `WI-2` || `WI-3` || `WI-4` -> `WI-5` -> `WI-6` || `WI-7` -> `WI-8`):**
  - Wave 1 runs four disjoint slices in parallel: rubric prose alignment (`WI-1`), additive Telemetry v1 + `baseRefName` merge reconciliation (`WI-2`), shared Gate-to-Frontier `frontier_plan` + `jev-triage` provenance (`WI-3`), and deterministic human-authority shell guards + `LOOP.html` script truth checking honoring `--if-present` (`WI-4`).
  - Wave 2 (`WI-5`) implements `harness/scripts/pr-listen.mjs` (with built-in ADR-002 fallback defaults when `loop.yaml` `gates.distributed` keys are not yet present) + `doctor.mjs` active listener count once `WI-2` and `WI-3` land.
  - Wave 3 runs `WI-6` (`harness-agents`: `loop.yaml` clean step rename, `AGENTS.md`, `loop*` skills, `loop-receipt.md`, `npm run harness:sync`) and `WI-7` (`repo-infra`: `.github/pull_request_template.md`) in parallel with disjoint paths.
  - Wave 4 (`WI-8`, `harness-docs`) updates standalone offline `LOOP.html` and offline accessibility/contrast/copy fallback once all canonical config, docs, and runtime scripts are merged on `main`.

## Deferred Items (Non-Blocking)

- None (Round 1 resolved 1 `major` slicing finding by splitting Wave 1 `WI-3` into `WI-3` and `WI-4`; Round 2 `--diff` passed clean with 0 findings across all 4 plan lenses).

## Next Action

Run **`/loop-build`** starting with Wave 1 (`WI-1` `#18`, `WI-2` `#19`, `WI-3` `#20`, and `WI-4` `#21` in parallel with disjoint owned paths):
- `node harness/scripts/context-pack.mjs --phase build --epic 003-frontier-authoring-loop --target harness-runtime`
