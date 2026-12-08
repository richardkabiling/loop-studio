---
name: loop-intent
description: Runs the Intent phase of the Loop Studio SDLC harness (grill problem/requirements/ACs, write intent.md and GitHub Epic issue, run local gate with context-less intent lenses and triage judge, and optionally open a spec PR). Use for standard-tier features, architecture, or contract changes.
---

# Phase 1: Intent

**Recommended session tier:** `reasoning` (strongest model, high effort).
**Step profile:** `grill` (required) → `write` (required) → `local gate` (required) → `distributed gate` (optional via `Approve with PR`).

## 1. Grill (Required)

- Assemble minimal context: `node harness/scripts/context-pack.mjs --phase intent --epic <slug>`.
- Use the **`grilling`** skill to interview the user on the problem, actors, requirements, non-goals, policy invariants, and EARS acceptance criteria (`AC-001`, `AC-002`, ...).
- Dispatch `researcher` (or `/research`) for any factual unknowns; never ask the user facts you can verify from the repo or primary sources.
- Stay strictly above the Intent floor: do not prescribe architecture, schemas, UI widgets, or task breakdowns.

## 2. Write (Required)

- Write `docs/sdlc/<epic-id>-<slug>/intent.md` using `harness/templates/intent.md`, listing affected targets from `loop.yaml` and unique `AC-###` IDs.
- Create or update the GitHub Parent Epic Issue (`type:epic`, `tier:standard`) via `gh issue create` (when `gh` is configured) linking `intent.md`.

## 3. Local Gate (Required)

1. **Deterministic checks first:** Run `npm run lint:artifacts`, `npm run lint:docs-truth`, and `npm run lint:secrets` (cap retries per `loop.yaml` `gates.defaults`: 3 attempts / 2 consecutive identical repeats). Fix any errors before spawning reviewers.
2. **Context-less lens review (`gates.local.lens_review`: default 3 rounds, max 7 extended):**
   - Assemble prompts: `node harness/scripts/lens-assemble.mjs review --phase intent --artifact docs/sdlc/<epic-id>-<slug>/intent.md --round 1`.
   - Launch parallel read-only `lens-reviewer` subagents with zero parent history (in `agy`, read role specs from `harness/generated/agy-subagents.json`) and save collected findings to `<gate-dir>/findings.json`.
   - Run primary Jev dedupe & triage as its own command (needs network for `https://api.typesafe.ai`; falls back safely to System-2 if offline/missing key): `node harness/scripts/jev-triage.mjs --dedupe --phase intent --artifact docs/sdlc/<epic-id>-<slug>/intent.md --findings <gate-dir>/findings.json --out <gate-dir>`.
   - Only if `<gate-dir>/escalated-findings.json` is non-empty, assemble the System-2 prompt with `lens-assemble.mjs judge --findings <gate-dir>/escalated-findings.json` and run a single context-less `triage-judge` subagent. Merge and verify routing via `node harness/scripts/lens-assemble.mjs route --jev <gate-dir>/jev-result.json [--judgments <gate-dir>/sys2-judgments.json]`.
   - Exit early if zero `fix`/`verify`/`escalate` findings remain. Resolve `fix`/`verify` items, stop for human input on `escalate` items, record `defer` items, and run a next round (**full** re-review with `--full` after `critical`/`escalate`, **diff-only** with `--diff <path>` otherwise). Rounds `4–7` continue autonomously only when `disposition ∈ [escalate, fix, verify]` **AND** `severity ∈ [critical, major]`; `> 7` requires explicit human approval (`--approve-extended-rounds`).
3. **Human local approval:** Present the loop receipt (`harness/templates/loop-receipt.md`) and ask: **Approve** (commit to `main`) or **Approve with PR**.

## 4. Distributed Gate (Optional)

- Run only if the user chose **Approve with PR**: branch `spec/<epic-id>-intent`, push, open a PR via `gh pr create`, wait for CI Tier 0 green (cap autonomous CI retries per `gates.distributed.ci`: 2 attempts / 2 repeats), and merge.
- Write `docs/sdlc/<epic-id>-<slug>/handoffs/intent.md` (`harness/templates/handoff.md`) before moving to `loop-design`.
