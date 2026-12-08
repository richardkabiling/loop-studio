---
name: loop-plan
description: Runs the Plan phase of the Loop Studio SDLC harness (optional grill on slicing/sequencing, write plan.md + work-items.json + GitHub Work Item child issues with Task checklists, run local gate with plan lenses and judge, and optionally open a spec PR).
---

# Phase 3: Plan

**Recommended session tier:** `reasoning`.
**Step profile:** `grill` (optional) → `write` (required) → `local gate` (required) → `distributed gate` (optional via `Approve with PR`).

## 1. Grill (Optional)

- Assemble context pack: `node harness/scripts/context-pack.mjs --phase plan --epic <slug>`.
- Only grill if slicing, wave sequencing, cross-target dependency order, or `branch_mode` (`trunk` default vs. opt-in `epic` branch for coupled intermediate states) has unresolved tradeoffs.

## 2. Write (Required)

- Write `docs/sdlc/<epic-id>-<slug>/plan.md` (`harness/templates/plan.md`) and machine-checkable `docs/sdlc/<epic-id>-<slug>/work-items.json` declaring:
  - `epic_id`, `branch_mode` (`trunk` | `epic`), and optional `epic_branch`.
  - Ordered **Work Items** grouped into parallel **waves**, each with: `id`, `title`, `target`, `depends_on[]`, `ac_ids[]`, disjoint `owned_paths[]` within its wave, `tasks[]`, and `verify_command`.
- Create GitHub Child Issues (`type:work-item`, `target:<id>`, `tier:standard`) with Task checklists linked to the parent Epic issue via `gh issue create`.

## 3. Local Gate (Required)

1. **Deterministic checks first:** Run `npm run lint:artifacts` (verifies 100% `AC-###` coverage, acyclic DAG, disjoint file ownership and wave size `<= parallel_worktrees_max` [7], valid `branch_mode`, and valid target IDs), `npm run lint:docs-truth`, and `npm run lint:secrets` (cap retries per `loop.yaml` `gates.defaults`: 3 attempts / 2 repeats).
2. **Context-less lens review (`gates.local.lens_review`: default 3 rounds, max 7 extended):**
   - Assemble prompts: `node harness/scripts/lens-assemble.mjs review --phase plan --artifact docs/sdlc/<epic-id>-<slug>/plan.md --supporting docs/sdlc/<epic-id>-<slug>/intent.md --round 1`.
   - Run the 4 `plan` lenses (`traceability-coverage`, `dependencies-parallelism`, `slicing-agent-readiness`, `verification-shippability`) in parallel and save collected findings to `<gate-dir>/findings.json`.
   - Run primary Jev dedupe & triage as its own command (needs network for `https://api.typesafe.ai`; falls back safely to System-2 if offline/missing key): `node harness/scripts/jev-triage.mjs --dedupe --phase plan --artifact docs/sdlc/<epic-id>-<slug>/plan.md --supporting docs/sdlc/<epic-id>-<slug>/intent.md --findings <gate-dir>/findings.json --out <gate-dir>`.
   - Only if `<gate-dir>/escalated-findings.json` is non-empty, run `lens-assemble.mjs judge` + context-less `triage-judge`, then merge via `node harness/scripts/lens-assemble.mjs route --jev <gate-dir>/jev-result.json [--judgments <gate-dir>/sys2-judgments.json]`.
   - Exit early on clean rounds; run `--full` after `critical`/`escalate` and `--diff` otherwise. Rounds `4–7` continue autonomously only when `disposition ∈ [escalate, fix, verify]` **AND** `severity ∈ [critical, major]`; `> 7` requires explicit human approval (`--approve-extended-rounds`).
3. **Human local approval:** Present the loop receipt and wave graph, and ask: **Approve** (commit to `main`) or **Approve with PR**.

## 4. Distributed Gate (Optional)

- Run only if the user chose **Approve with PR**: branch `spec/<epic-id>-plan`, open PR via `gh pr create`, verify CI Tier 0 green (cap autonomous CI retries per `gates.distributed.ci`: 2 attempts / 2 repeats), and merge.
- Write `docs/sdlc/<epic-id>-<slug>/handoffs/plan.md` before entering `loop-build`.
