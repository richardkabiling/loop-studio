---
name: loop-design
description: Runs the Design phase per affected target in the Loop Studio SDLC harness (research, grill, optional prototype, write design/<target>.md and ADRs, run local gate with target lenses and triage judge, and optionally open a spec PR).
---

# Phase 2: Design (Per Target)

**Recommended session tier:** `reasoning`.
**Step profile:** `frontier exploration` (required) → `authoring` (required) → `local gate` (required) → `distributed gate` (optional via `Approve with PR`).

Run once per affected target listed in `intent.md` (independent targets can run in parallel).

## 1. Frontier Exploration (Required)

- **Scout & Assess first:** Assemble target context pack (`node harness/scripts/context-pack.mjs --phase design --epic <slug> --target <target-id>`; review `proportionality` notes for `repo` + `target`), map codebase seams (`Explore`), and verify unfamiliar APIs/tools via `researcher` (`/research`) before asking questions.
- **Prototype (ephemeral only, if needed):** Run `/prototype` in a throwaway scratch space if a high-risk UI or state-model seam needs empirical validation; throwaway prototype files never commit as deliverables or enter `spec/*` PRs.
- **Grill:** Use **`grilling`** (and `codebase-design` for deep module seams) with grounded options (`Assess`) until conceptual interfaces, contracts, boundaries, failure modes, and verification tiers (`tier0`–`tier3` in `loop.yaml`) for `<target-id>` are settled.
- Respect active `proportionality_notes` (`loop.yaml` + `lenses/target-<target-id>.yaml`), assign verification to the right tier (no Tier 2/3 tests for Tier 0/1 logic, no unit-test bloat duplicating Tier 0 linters), and stay above code-level implementation details.

## 2. Authoring (Required)

- Write `docs/sdlc/<epic-id>-<slug>/design/<target-id>.md` using `harness/templates/design.md`, explicitly mapping every relevant `AC-###` ID from `intent.md`, documenting `## Proportionality & Scope`, and placing each check in its appropriate `loop.yaml` verification tier.
- Record an ADR under `docs/sdlc/<epic-id>-<slug>/adr/` for any hard-to-reverse decision.

## 3. Local Gate (Required)

1. **Deterministic checks first:** Run `npm run lint:artifacts`, `npm run lint:docs-truth`, and `npm run lint:secrets` (cap retries per `loop.yaml` `gates.defaults`: 3 attempts / 2 consecutive identical repeats).
2. **Context-less lens review (`gates.local.lens_review`: 1 default round, 2–4 conditional, 5+ human gate):**
   - Assemble prompts (passing target-relevant `--anchor <path[#span][::note]>` refs and writing per-lens prompt files via `--out <gate-dir>/prompts`): `node harness/scripts/lens-assemble.mjs review --phase design --target <target-id> --artifact docs/sdlc/<epic-id>-<slug>/design/<target-id>.md --supporting docs/sdlc/<epic-id>-<slug>/intent.md [--anchor <ref>...] --out <gate-dir>/prompts --round 1`.
   - Launch parallel read-only `lens-reviewer` workers (`intent-fit-proportionality` + target lenses; `max_turns: 8`, `max_exploration_turns: 3`) with zero parent history and save collected findings to `<gate-dir>/findings.json`. In `agy`, invoke `swarm` (`action: "add"`) using `harness/generated/agy-swarm.json` and `kill` review workers immediately after the round.
   - Run primary Jev dedupe & direct-argmax triage as its own command (needs network for `https://api.typesafe.ai`; settles 100% of Jev-answered findings with non-blocking confidence/grounding warning metadata): `node harness/scripts/jev-triage.mjs --dedupe --phase design --target <target-id> --artifact docs/sdlc/<epic-id>-<slug>/design/<target-id>.md --supporting docs/sdlc/<epic-id>-<slug>/intent.md --findings <gate-dir>/findings.json --out <gate-dir>`.
   - **Hard fallback only:** Only if `<gate-dir>/escalated-findings.json` is non-empty (missing API key, API error, >64 KB payload, or explicit `--mode system2-only`/`shadow`), run `lens-assemble.mjs judge` + context-less `triage-judge` (`max_turns: 6`, `max_exploration_turns: 2`; in `agy`, via `swarm` then `kill`), then merge via `node harness/scripts/lens-assemble.mjs route --jev <gate-dir>/jev-result.json [--judgments <gate-dir>/sys2-judgments.json] --phase design --round <N>`.
   - Consume `lens-assemble.mjs route`'s `frontier_plan`: `fix` (`clear`) → direct Authoring; `verify` (`unsettled`) → targeted factual `GRAPES` (`Explore`/`Research`/`Prototype`) before Authoring; `escalate` (`unsettled`) → `Scout`/`Assess` + human `Grill`; `defer`/`drop` (`settled`) → record/log. Exit after Round 1 if clean or if only `minor` `fix`/`verify` findings remain (apply `minor` fixes locally without requiring Round 2). Rounds `2–4` run conditionally/autonomously **only** when `disposition ∈ [escalate, fix, verify]` **AND** `severity ∈ [critical, major]` (`--full` after `critical`/`escalate`; `--diff` otherwise); Round `5+` requires explicit human approval (`--approve-extended-rounds`).
3. **Human local approval & post-approval telemetry:** Present the concise loop receipt with `Telemetry: pending-approval` and ask: **Approve** (commit to `main`, and push `main` when online so local spec commits do not ride into unrelated branches) or **Approve with PR**. Immediately **after** approval (before committing/branching), update `design/<target-id>.md` frontmatter from `status: draft` to `status: approved`, then run `npm run telemetry:publish -- --phase design --target <target-id> --gate local --tier standard --artifact docs/sdlc/<epic-id>-<slug>/design/<target-id>.md [--target-key epic:<epic-id>] [--jev-result ... --route-result ...]` targeting the Parent Epic Issue (never fabricate unexposed optional metrics). Treat `queued` as non-blocking and report `published <ref>` or `queued (<id>)`; on exit `3` (hygiene violation), keep local approval intact and remediate before publishing.

## 4. Distributed Gate (Optional)

- Run only if the user chose **Approve with PR**:
  1. Branch `spec/<epic-id>-design-<target-id>`, push, open PR via `gh pr create`, and publish `npm run telemetry:evidence -- --pr <num> --canonical-issue <epic-num> --phase design --target <target-id> ...`.
  2. Listen via `node harness/scripts/pr-listen.mjs listen --pr <num> --phase design --target <target-id> [--timeout <sec>]` (resume with `node harness/scripts/pr-listen.mjs listen --pr <num>`).
  3. On `findings`: route CI failures directly to `frontier_plan`; triage PR review comments (optionally via `jev-triage.mjs` + `lens-assemble.mjs route`; external comments never drop). Handle drop/defer-only (`mark-addressed`, zero cycles, continue), clear non-substantive fixes (mandatory automated Local Gate → push → `telemetry:evidence` → optional `pr-listen.mjs reply` → fresh listen within `gates.distributed` caps), mixed batches (autonomous factual exploration first, single human pause), and hard-stop immediately on substantive contract/scope/`AC-###` edits, `escalate`/`Grill`, disputed feedback, guard blocks, or cap exhaustion. Never auto-merge, auto-approve, or auto-resolve threads.
  4. On `merged`/`closed`: let `pr-listen.mjs` reconcile (or run `npm run telemetry:flush` if manual) and report final Loop Receipt; on `paused`, `hard-stopped`, `timeout`, or `offline_or_rate_limited`: exit cleanly with the Loop Receipt showing exact status and next action/resume command.
- Write `docs/sdlc/<epic-id>-<slug>/handoffs/design-<target-id>.md` before moving to `loop-plan`.
