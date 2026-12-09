---
name: loop-intent
description: Runs the Intent phase of the Loop Studio SDLC harness (grill problem/requirements/ACs, write intent.md and GitHub Epic issue, run local gate with context-less intent lenses and triage judge, and optionally open a spec PR). Use for standard-tier features, architecture, or contract changes.
---

# Phase 1: Intent

**Recommended session tier:** `reasoning` (strongest model, high effort).
**Step profile:** `frontier exploration` (required) → `authoring` (required) → `local gate` (required) → `distributed gate` (optional via `Approve with PR`).

## 1. Frontier Exploration (Required)

- **Scout & Assess first:** Assemble minimal context (`node harness/scripts/context-pack.mjs --phase intent --epic <slug>`; review `proportionality` notes for `repo` + `phase`) and verify repo/primary-source facts via `explorer` / `researcher` (`/research`) before asking questions. Compare options/tradeoffs with grounded recommendations.
- **Grill:** Use **`grilling`** to settle subjective problem framing, actors, requirements, non-goals, policy invariants, and EARS acceptance criteria (`AC-001`, `AC-002`, ...), actively pushing back on enterprise/SaaS scope disproportionate to active `proportionality_notes`.
- **Prototype (ephemeral only, if needed):** Throwaway prototypes stay strictly in ephemeral scratch space and never persist as phase deliverables or enter `spec/*` PRs.
- Stay strictly above the Intent floor: do not prescribe architecture, schemas, UI widgets, or task breakdowns.

## 2. Authoring (Required)

- Write `docs/sdlc/<epic-id>-<slug>/intent.md` using `harness/templates/intent.md` with `github_epic: "#TBD"`, listing affected targets from `loop.yaml` and unique `AC-###` IDs while keeping scope strictly aligned to the active `proportionality_notes`.
- **Do not file the GitHub Parent Epic Issue before local gate approval.**

## 3. Local Gate (Required)

1. **Deterministic checks first:** Run `npm run lint:artifacts`, `npm run lint:docs-truth`, and `npm run lint:secrets` (cap retries per `loop.yaml` `gates.defaults`: 3 attempts / 2 consecutive identical repeats). Fix any errors before spawning reviewers.
2. **Context-less lens review (`gates.local.lens_review`: 1 default round, 2–4 conditional, 5+ human gate):**
   - Assemble prompts (passing any relevant repo `--anchor <path[#span][::note]>` refs and writing file-referenced prompts via `--out <gate-dir>/prompts`): `node harness/scripts/lens-assemble.mjs review --phase intent --artifact docs/sdlc/<epic-id>-<slug>/intent.md [--anchor <ref>...] --out <gate-dir>/prompts --round 1`.
   - Launch parallel read-only `lens-reviewer` workers (`max_turns: 8`, `max_exploration_turns: 3`) with zero parent history and save collected findings to `<gate-dir>/findings.json`. In `agy`, explicitly invoke `swarm` (`action: "add"`) using `harness/generated/agy-swarm.json` (`model`, `workspace`, read-only brief note, and each lens's prompt file path), then `kill` the review workers immediately after the round.
   - Run primary Jev dedupe & direct-argmax triage as its own command (needs network for `https://api.typesafe.ai`; settles 100% of Jev-answered findings with non-blocking confidence/grounding warning metadata): `node harness/scripts/jev-triage.mjs --dedupe --phase intent --artifact docs/sdlc/<epic-id>-<slug>/intent.md --findings <gate-dir>/findings.json --out <gate-dir>`.
   - **Hard fallback only:** Only if `<gate-dir>/escalated-findings.json` is non-empty (missing API key, API error, >64 KB payload, or explicit `--mode system2-only`/`shadow`), assemble the System-2 prompt with `lens-assemble.mjs judge --findings <gate-dir>/escalated-findings.json [--out <gate-dir>/judge-prompt.md]` and run a single context-less `triage-judge` (`max_turns: 6`, `max_exploration_turns: 2`; in `agy`, via `swarm` then `kill`). Merge and verify routing via `node harness/scripts/lens-assemble.mjs route --jev <gate-dir>/jev-result.json [--judgments <gate-dir>/sys2-judgments.json] --phase intent --round <N>`.
   - Consume `lens-assemble.mjs route`'s `frontier_plan`: `fix` (`clear`) → direct Authoring; `verify` (`unsettled`) → targeted factual `GRAPES` (`Explore`/`Research`/`Prototype`) before Authoring; `escalate` (`unsettled`) → `Scout`/`Assess` + human `Grill`; `defer`/`drop` (`settled`) → record/log. Exit after Round 1 if clean or if only `minor` `fix`/`verify` findings remain (apply `minor` fixes locally without requiring Round 2). Rounds `2–4` run conditionally/autonomously **only** when `disposition ∈ [escalate, fix, verify]` **AND** `severity ∈ [critical, major]` (`--full` after `critical`/`escalate`; `--diff <path>` otherwise); Round `5+` requires explicit human approval (`--approve-extended-rounds`).
3. **Human local approval & post-approval filing/telemetry:** Present the loop receipt (`harness/templates/loop-receipt.md`) with `Telemetry: pending-approval` and ask: **Approve** (commit to `main`, and push `main` when online so local spec commits do not ride into unrelated branches) or **Approve with PR**. Immediately **after** approval (and before committing to `main` or creating `spec/*`), update `intent.md` frontmatter from `status: draft` to `status: approved`, run `npm run telemetry:file-issue -- --kind epic --artifact docs/sdlc/<epic-id>-<slug>/intent.md --key epic:<epic-id> ...` (creates or queues Epic Issue and patches `#TBD`), then run `npm run telemetry:publish -- --phase intent --gate local --tier standard --artifact docs/sdlc/<epic-id>-<slug>/intent.md [--jev-result ... --route-result ...]` (never fabricate unexposed optional metrics). Treat `queued` as non-blocking and report `published <ref>` or `queued (<id>)`; on exit `3` (hygiene violation), keep local approval intact, remediate the offending field, and re-run before writing to GitHub.

## 4. Distributed Gate (Optional)

- Run only if the user chose **Approve with PR**:
  1. Branch `spec/<epic-id>-intent`, push, open a PR via `gh pr create`, and publish `npm run telemetry:evidence -- --pr <num> --canonical-issue <epic-num> --phase intent ...`.
  2. Listen via `node harness/scripts/pr-listen.mjs listen --pr <num> --phase intent [--timeout <sec>]` (pass `--timeout` within the host tool's shell timeout budget; resume with `node harness/scripts/pr-listen.mjs listen --pr <num>`).
  3. On `findings`: route CI failures directly to `frontier_plan`; triage PR review comments (optionally via `jev-triage.mjs` + `lens-assemble.mjs route`; external comments never drop). Handle drop/defer-only (`mark-addressed`, zero cycles, continue), clear non-substantive fixes (mandatory automated Local Gate → push → `telemetry:evidence` → optional `pr-listen.mjs reply` → fresh listen within `gates.distributed` caps), mixed batches (autonomous factual exploration first, single human pause), and hard-stop immediately on substantive requirement/scope/`AC-###` edits, `escalate`/`Grill`, disputed feedback, guard blocks, or cap exhaustion. Never auto-merge, auto-approve, or auto-resolve threads.
  4. On `merged`/`closed`: let `pr-listen.mjs` complete branch-target-aware reconciliation (or run `npm run telemetry:flush` if resuming manually) and emit final Loop Receipt; on `paused`, `hard-stopped`, `timeout`, or `offline_or_rate_limited`: exit cleanly with the Loop Receipt showing exact status and next action/resume command.
- Write `docs/sdlc/<epic-id>-<slug>/handoffs/intent.md` (`harness/templates/handoff.md`) before moving to `loop-design`.
