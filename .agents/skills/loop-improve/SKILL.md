---
name: loop-improve
description: Runs the Improve phase of the Loop Studio SDLC harness (retrospective on friction/incidents/loop receipts, primary-source research before changing harness rules, promotion-ladder edits to rubrics/skills/linters/evals, local gate with improve lenses, and mandatory PR+CI when editing code or harness files).
---

# Phase 5: Improve

**Recommended session tier:** `reasoning`.
**Step profile:** `grill` (optional) → `write` (required) → `local gate` (required) → `distributed gate` (optional for notes; required when changing harness, lenses, or code).

## 1. Grill (Optional)

- Assemble context pack: `node harness/scripts/context-pack.mjs --phase improve [--target <harness-target>]` (review its `proportionality` notes for `repo`, `phase`, and optional `target`).
- Review recent loop receipts, `drop`/`defer` triage logs, or friction reports (compose **`retro`** skill when helpful).
- Before changing any four-tool adapter, hook, or skill rule, run `researcher` (`/research`) against primary vendor docs to confirm best practices are current.
- Pick the lowest effective rung on the promotion ladder respecting the active `proportionality_notes` (prefer a 10-line deterministic Tier 0 lint or guard over adding verbose prose to `AGENTS.md`, and prune obsolete rules).

## 2. Write (Required)

- Write a concise finding record under `docs/sdlc/improve/<YYYYMMDD>-<slug>.md` using `harness/templates/improve.md`.
- If promoting the finding into a harness change (`harness-rubrics`, `harness-agents`, `harness-runtime`, `harness-docs`, `repo-infra`, or `evals`), apply the minimal edit on a `wi/` or `improve/` branch, run `npm run harness:sync` if canonical definitions changed, and add a regression test or check proving the failure is now caught.

## 3. Local Gate (Required)

1. **Deterministic checks first:** Run `npm run check:tier0` and `npm run test:tier1` (cap retries per `loop.yaml` `gates.defaults`: 3 attempts / 2 consecutive identical repeats). If touching skills/evals, record paired before/after evidence (keep changes only when they demonstrably help).
2. **Context-less lens review (`gates.local.lens_review`: 1 default round, 2–4 conditional, 5+ human gate):**
   - Assemble prompts (passing any relevant `--anchor <path[#span][::note]>` refs and `--out <gate-dir>/prompts`): `node harness/scripts/lens-assemble.mjs review --phase improve [--target <harness-target>] --artifact <path> [--anchor <ref>...] --out <gate-dir>/prompts --round 1`.
   - Run `improve-evidence` (+ target lenses if modifying a harness target; `max_turns: 8`, `max_exploration_turns: 3`) in parallel and save collected findings to `<gate-dir>/findings.json`. In `agy`, invoke `swarm` (`action: "add"`) using `harness/generated/agy-swarm.json` and `kill` review workers immediately after the round.
   - Run primary Jev dedupe & direct-argmax triage as its own command (needs network for `https://api.typesafe.ai`; settles 100% of Jev-answered findings with non-blocking confidence/grounding warning metadata): `node harness/scripts/jev-triage.mjs --dedupe --phase improve [--target <harness-target>] --artifact <path> --findings <gate-dir>/findings.json --out <gate-dir>`.
   - **Hard fallback only:** Only if `<gate-dir>/escalated-findings.json` is non-empty (missing API key, API error, >64 KB payload, or explicit `--mode system2-only`/`shadow`), run `lens-assemble.mjs judge` + context-less `triage-judge` (`max_turns: 6`, `max_exploration_turns: 2`; in `agy`, via `swarm` then `kill`), then merge via `node harness/scripts/lens-assemble.mjs route --jev <gate-dir>/jev-result.json [--judgments <gate-dir>/sys2-judgments.json] --phase improve --round <N>`.
   - Exit after Round 1 if clean or if only `minor` `fix`/`verify` findings remain (apply `minor` fixes locally without requiring Round 2). Rounds `2–4` run conditionally/autonomously **only** when `disposition ∈ [escalate, fix, verify]` **AND** `severity ∈ [critical, major]` (`--full` after `critical`/`escalate`; `--diff` otherwise); Round `5+` requires explicit human approval (`--approve-extended-rounds`).
3. **Human local approval & post-approval telemetry:** Present the loop receipt (`Telemetry: pending-approval`) and before/after delta; ask for **Approve** / **Approve with PR** (notes only) or **Open PR** (required whenever harness, lenses, or code changed). Post-approval: standalone notes with no Issue or PR skip remote publishing cleanly (`Telemetry: skipped`); linked Issue or PR runs `npm run telemetry:publish -- --phase improve --gate local ...` (Issue-first precedence, PR fallback; treat `queued` as non-blocking and remediate exit-`3` hygiene blocks while keeping local approval intact).

## 4. Distributed Gate (Optional for notes / Required for harness or code edits)

- For notes-only records approved locally: commit to `main` (or open a `spec/` PR on `Approve with PR`, run `npm run telemetry:evidence -- --pr <num> ...`, and run `npm run telemetry:flush` after merge/close).
- For any change to `lenses/`, `harness/`, `loop.yaml`, `AGENTS.md`, `.agents/skills/`, `.github/`, or `packages/`: open a PR via `gh pr create`, run `npm run telemetry:evidence -- --pr <num> ...`, pass CI (cap autonomous CI retries per `gates.distributed.ci`: 2 attempts / 2 repeats), merge (or close), and run `npm run telemetry:flush`.
