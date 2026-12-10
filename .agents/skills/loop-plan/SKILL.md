---
name: loop-plan
description: Runs the Plan phase of the Loop Studio SDLC harness (optional grill on slicing/sequencing, write plan.md + work-items.json + GitHub Work Item child issues with Task checklists, run local gate with plan lenses and judge, and optionally open a spec PR).
---

# Phase 3: Plan

**Recommended session tier:** `reasoning`.
**Step profile:** `frontier exploration` (optional) → `authoring` (required) → `local gate` (required) → `distributed gate` (optional via `Approve with PR`).

## 1. Frontier Exploration (Optional)

- Assemble context pack: `node harness/scripts/context-pack.mjs --phase plan --epic <slug>` (review `proportionality` notes for `repo` + `phase`).
- Quietly default every `standard` epic to `branch_mode: epic` (`epic_branch: "epic/<epic-num>-<slug>"`) regardless of Work Item count. Never grill the maintainer about branch mode unless they explicitly request `trunk`.
- Use targeted `GRAPES` (`Scout`/`Assess`/`Explore` + `Grill`) only when slicing, dependency order, disjoint `owned_paths[]`, or an explicit `trunk` request has genuine unresolved tradeoffs; push back on over-slicing or ceremony disproportionate to active `proportionality_notes`.

## 2. Authoring (Required)

- Write `docs/sdlc/<epic-id>-<slug>/plan.md` (`harness/templates/plan.md`) and machine-checkable `docs/sdlc/<epic-id>-<slug>/work-items.json` (retiring mandatory static wave barriers; keeping `wave` optional informational metadata only) declaring:
  - `epic_id`, `branch_mode` (`epic` default for `standard` epics | `trunk` only when explicitly requested), and `epic_branch` (`"epic/<epic-num>-<slug>"` when `epic`).
  - Ordered **Work Items** forming an acyclic dependency graph (`depends_on[]`), each with: `id`, `title`, `target`, `github_issue: "#TBD"`, `depends_on[]`, `ac_ids[]`, non-empty `owned_paths[]` (disjoint for any WIs expected to run concurrently), `tasks[]`, and `verify_command`.
- **Do not file GitHub Work Item child issues before local gate approval.**

## 3. Local Gate (Required)

1. **Deterministic checks first:** Run `npm run lint:artifacts` (verifies 100% `AC-###` coverage, acyclic `depends_on[]` DAG, non-empty `owned_paths[]`, valid `branch_mode` and `epic/<num>-<slug>` format, and valid target IDs), `npm run lint:docs-truth`, and `npm run lint:secrets` (cap retries per `loop.yaml` `gates.defaults`: 3 attempts / 2 repeats).
2. **Context-less lens review (`gates.local.lens_review`: 1 default round, 2–4 conditional, 5+ human gate):**
   - Assemble prompts (passing design/manifest `--anchor <path[#span][::note]>` refs and `--out <gate-dir>/prompts`): `node harness/scripts/lens-assemble.mjs review --phase plan --artifact docs/sdlc/<epic-id>-<slug>/plan.md --supporting docs/sdlc/<epic-id>-<slug>/intent.md --anchor docs/sdlc/<epic-id>-<slug>/work-items.json --out <gate-dir>/prompts --round 1`.
   - Run the 4 `plan` lenses (`traceability-coverage`, `dependencies-parallelism`, `slicing-agent-readiness`, `verification-shippability`; `max_turns: 8`, `max_exploration_turns: 3`) in parallel and save collected findings to `<gate-dir>/findings.json`. In `agy`, invoke `swarm` (`action: "add"`) using `harness/generated/agy-swarm.json` and `kill` review workers immediately after the round.
   - Run primary Jev dedupe & direct-argmax triage as its own command (needs network for `https://api.typesafe.ai`; settles 100% of Jev-answered findings with non-blocking confidence/grounding warning metadata): `node harness/scripts/jev-triage.mjs --dedupe --phase plan --artifact docs/sdlc/<epic-id>-<slug>/plan.md --supporting docs/sdlc/<epic-id>-<slug>/intent.md --findings <gate-dir>/findings.json --out <gate-dir>`.
   - **Hard fallback only:** Only if `<gate-dir>/escalated-findings.json` is non-empty (missing API key, API error, >64 KB payload, or explicit `--mode system2-only`/`shadow`), run `lens-assemble.mjs judge` + context-less `triage-judge` (`max_turns: 6`, `max_exploration_turns: 2`; in `agy`, via `swarm` then `kill`), then merge via `node harness/scripts/lens-assemble.mjs route --jev <gate-dir>/jev-result.json [--judgments <gate-dir>/sys2-judgments.json] --phase plan --round <N>`.
   - Consume `lens-assemble.mjs route`'s `frontier_plan`: `fix` (`clear`) → direct Authoring; `verify` (`unsettled`) → targeted factual `GRAPES`; `escalate` (`unsettled`) → `Scout`/`Assess` + human `Grill`; `defer`/`drop` (`settled`) → record/log. Exit after Round 1 if clean or if only `minor` `fix`/`verify` findings remain (apply `minor` fixes locally without requiring Round 2). Rounds `2–4` run conditionally/autonomously **only** when `disposition ∈ [escalate, fix, verify]` **AND** `severity ∈ [critical, major]` (`--full` after `critical`/`escalate`; `--diff` otherwise); Round `5+` requires explicit human approval (`--approve-extended-rounds`).
3. **Human local approval & post-approval filing/telemetry:** Present the loop receipt (`Telemetry: pending-approval`) and dependency graph, and ask: **Approve** (commit to `main`, and push `main` when online so local spec commits do not ride into unrelated branches) or **Approve with PR**. Immediately **after** approval (before committing/branching), update `plan.md` frontmatter from `status: draft` to `status: approved`, run `npm run telemetry:file-issue -- --kind work-item --artifact docs/sdlc/<epic-id>-<slug>/work-items.json --wi <WI-id> --key wi:<epic-id>-<WI-id> ...` for each Work Item (creating/patching `#TBD` or queueing if offline), then run `npm run telemetry:publish -- --phase plan --gate local --tier standard --artifact docs/sdlc/<epic-id>-<slug>/plan.md [--target-key epic:<epic-id>] [--jev-result ... --route-result ...]` to the Parent Epic Issue. Treat `queued` as non-blocking and report status; on exit `3` (hygiene violation), keep local approval intact and remediate before writing to GitHub.

## 4. Distributed Gate (Optional)

- Run only if the user chose **Approve with PR**:
  1. Branch `spec/<epic-id>-plan`, push, open PR via `gh pr create`, and publish `npm run telemetry:evidence -- --pr <num> --canonical-issue <epic-num> --phase plan ...`.
  2. Listen via `node harness/scripts/pr-listen.mjs listen --pr <num> --phase plan [--timeout <sec>]` (resume with `node harness/scripts/pr-listen.mjs listen --pr <num>`).
  3. On `findings`: route CI failures directly to `frontier_plan`; triage PR review comments (optionally via `jev-triage.mjs` + `lens-assemble.mjs route`; external comments never drop). Handle drop/defer-only (`mark-addressed`, zero cycles, continue), clear non-substantive fixes (mandatory automated Local Gate → push → `telemetry:evidence` → optional `pr-listen.mjs reply` → fresh listen within `gates.distributed` caps), mixed batches (single human pause), and hard-stop on substantive scope/slicing/AC edits, `escalate`/`Grill`, disputed feedback, guard blocks, or cap exhaustion. Never auto-merge, auto-approve, or auto-resolve threads.
  4. On `merged`/`closed`: let `pr-listen.mjs` reconcile (or run `npm run telemetry:flush` if manual) and report final Loop Receipt; on `paused`, `hard-stopped`, `timeout`, or `offline_or_rate_limited`: exit cleanly with the Loop Receipt showing exact status and next action/resume command.
- Write `docs/sdlc/<epic-id>-<slug>/handoffs/plan.md` before entering `loop-build`.
