---
epic_id: "002"
phase: "intent"
target: "harness-agents,harness-runtime,harness-docs,repo-infra"
next_phase: "design"
---

# Phase Handoff: Intent

## Completed Artifacts

- `docs/sdlc/002-epic-build-gating/intent.md` (`status: approved`, `AC-001`–`AC-010`)
- GitHub Parent Epic Issue `#10` (`type:epic`, `tier:standard`): `https://github.com/richardkabiling/loop-studio/issues/10`

## Settled Decisions

- **Default standard-epic branch mode (`AC-005`, E1):** Change standard-epic default branch mode from `trunk` to `epic` (`epic/<num>-<slug>`) across `loop.yaml`, `AGENTS.md`, and `loop-plan`, while retaining `trunk` (`wi/*` off `main`) as an explicit plan-level opt-in.
- **Epic-level full build execution (`AC-001`, `AC-002`):** `loop-build <epic>` (without overrides) runs all remaining incomplete Work Items in wave/dependency order through their full automated local gates—skipping per-Work-Item manual human approval and per-Work-Item PRs—integrating passed Work Items locally onto `epic/<num>-<slug>`. Once all Work Items complete, it pauses once locally with a consolidated Epic Loop Receipt before pushing `epic/<num>-<slug>` and opening one required consolidated Epic PR (`epic/<num>-<slug>` → `main`). Rejecting at this pause leaves `epic/<num>-<slug>` unpushed; reworking a completed Work Item supersedes its completion state and re-runs verification checks covering affected downstream dependent Work Items before re-presenting the consolidated receipt.
- **Explicit command-time overrides (`AC-003`):** `loop-build <epic>` honors explicit opt-ins for per-Work-Item manual approval, per-Work-Item PRs, or skipping the end-of-epic local pre-PR pause. When per-Work-Item PRs are active, `loop-build <epic>` opens PRs targeting each Work Item's parent branch and pauses whenever downstream dependent Work Items require human PR merges—and after the final wave on `epic`-branch epics until all open `wi/*` → `epic/*` PRs are human-merged.
- **Work-Item-level gated execution (`AC-004`):** `loop-build <work item>` always requires manual human local-gate approval at that Work Item. On `epic/<num>-<slug>`, PR is optional (`Approve` integrates locally onto `epic/<num>-<slug>`; `Approve with PR` targets `epic/<num>-<slug>`); on opt-in `trunk` (`main`), PR-less local integration onto `main` is disallowed so approval proceeds via PR targeting `main`. Rejecting preserves the unmerged worktree and keeps `in-progress` status without completion telemetry.
- **Non-negotiable automated local gates & safety halts (`AC-006`):** Every Work Item still runs Tier 0/1 checks, applicable semantic diff guards, owned-path isolation, and context-less lens review + triage. Safety/unresolvable halts stop immediately without starting new waves, preserving already-passed siblings on `epic/<num>-<slug>` while leaving halted/unfinished siblings unmerged in isolated worktrees for clean resume. Non-blocking semantic guard `warn` logs without halting autonomous epic progression.
- **Epic 001 prerequisite, Work Item markers & single-count closure (`AC-007`, E2):** Epic 001 (`#3`, `001-ticket-telemetry`) is a hard prerequisite. Epic 002 owns extending Epic 001's telemetry/PR-reconciliation contract and amends Epic 001's publishing invariant so an approved `plan` authorizes autonomous `loop-build <epic>` to publish Work Item progress markers (`in-progress`, `locally built / awaiting Epic PR`) and passed automated local-gate telemetry to the linked GitHub Work Item ticket (queued offline if unavailable). On `epic`-branch epics, Epic and linked Work Item tickets remain open until the consolidated Epic PR merges into `main` (recording one Epic distributed-gate completion milestone without double-counting intermediate `wi/*` → `epic/*` PRs). On opt-in `trunk` epics, each Work Item closes/records on its `main` PR merge and the Parent Epic closes on final Work Item PR merge.
- **Fast tiers, `main` protection & out-of-scope boundaries (`AC-008`, `AC-009`, `AC-010`):** Fast tiers (`routine`, `expedited`, `emergency`) keep required manual human approval, mandatory PR + CI, and `path_floors`. `loop-improve` is unchanged and out of scope. `build` never commits or pushes directly to `main`; remote branch pushes require interactive human approval or explicit maintainer PR opt-in, and PR merges always remain human-controlled. Four-tool parity (`agy`, Claude Code, Cursor, Codex) is required.

## Deferred Items (Non-Blocking)

- None (all 14 Jev-settled findings across Rounds 1–2 resolved; Round 3 `--diff` verified clean with 0 findings).

## Next Action

Epic 001 (`#3`, PR `#9`) is merged on `main`. Run **`/loop-design`** for each affected target in `docs/sdlc/002-epic-build-gating/intent.md` (independent targets can run in parallel):
- `node harness/scripts/context-pack.mjs --phase design --epic 002-epic-build-gating --target harness-agents`
- `node harness/scripts/context-pack.mjs --phase design --epic 002-epic-build-gating --target harness-runtime`
- `node harness/scripts/context-pack.mjs --phase design --epic 002-epic-build-gating --target harness-docs`
- `node harness/scripts/context-pack.mjs --phase design --epic 002-epic-build-gating --target repo-infra`
