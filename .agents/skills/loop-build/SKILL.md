---
name: loop-build
description: "Runs the Build phase per Work Item (or directly for routine/expedited/emergency tiers) in the Loop Studio SDLC harness: isolated branch/worktree, TDD implementation, Tier 0-1 local checks, context-less build lenses and triage judge, and mandatory GitHub PR + CI distributed gate."
---

# Phase 4: Build (Per Work Item)

**Recommended session tier:** `author`.
**Step profile:** `grill` (empty on `standard`; brief inline confirm on `routine`/`expedited`/`emergency`) → `write` (required) → `local gate` (required) → `distributed gate` (required).

## 1. Grill (Empty on Standard / Brief Confirm on Fast Tiers)

- **`standard`:** Empty. Intent, Design, and Plan are settled; escalate upstream only if a blocker contradicts them.
- **`routine` / `expedited` / `emergency`:** Confirm the 1-paragraph problem, target, change tier (checking `path_floors` in `loop.yaml`), and verification command before editing.

## 2. Write (Required)

- Assemble Work Item context pack: `node harness/scripts/context-pack.mjs --phase build --target <target-id> [--epic <slug> --wi <id>]`.
- Determine base branch (`main` for `branch_mode: trunk`; `epic/<num>-<slug>` only when `work-items.json` sets `branch_mode: epic`) and create isolated branch `wi/<issue-num>-<slug>` (using `git worktree` for parallel wave execution). Never build directly on `main`.
- Edit **only** declared `owned_paths` (plus colocated tests). Follow **`tdd`** (red → green → refactor) for testable logic; never weaken existing assertions without a spec change.
- Cap local check fix attempts per `loop.yaml` `gates.defaults` (**3 per failing check**; stop and escalate if the identical failure repeats **2** times in a row).

## 3. Local Gate (Required)

1. **Deterministic checks first:**
   - Run `npm run check:tier0` (must exit 0).
   - Run target Tier 1 tests (`npm run test:tier1` or target-scoped Vitest command from `loop.yaml`).
   - On `standard` touching `evals`, `server`, or `web`, run Tier 2 checks locally if fast/available.
2. **System-1 semantic diff guards (needs network for `https://api.typesafe.ai`; fail-safe offline):**
   - Generate diff file (e.g. `git diff <base>...HEAD > /tmp/wi-diff.patch`).
   - On `routine` / `expedited` tiers, run change-tier check: `node harness/scripts/jev-tier-check.mjs --diff /tmp/wi-diff.patch --tier <routine|expedited>` (runs `loop.yaml` `path_floors` first, then Jev `tierChoice`; exit `2` escalates to `standard`).
   - Whenever test files changed, run semantic test-weakening guard: `node harness/scripts/jev-test-guard.mjs --diff /tmp/wi-diff.patch [--spec-change "<declared spec change>"]` (3-zone gate: `allow`, `warn` for human confirmation, `block` on exit `2`).
3. **Context-less lens review (`gates.local.lens_review`: default 3 rounds, max 7 extended):**
   - Assemble prompts: `node harness/scripts/lens-assemble.mjs review --phase build --target <target-id> --artifact /tmp/wi-diff.patch --round 1`.
   - Launch parallel read-only `lens-reviewer` subagents (`spec-behavioral-correctness` + target lenses) and save collected findings to `<gate-dir>/findings.json`.
   - Run primary Jev dedupe & triage as its own command (needs network for `https://api.typesafe.ai`; falls back safely to System-2 if offline/missing key or diff >64 KB): `node harness/scripts/jev-triage.mjs --dedupe --phase build --target <target-id> --artifact /tmp/wi-diff.patch --findings <gate-dir>/findings.json --out <gate-dir>`.
   - Only if `<gate-dir>/escalated-findings.json` is non-empty, run `lens-assemble.mjs judge` + context-less `triage-judge`, then merge via `node harness/scripts/lens-assemble.mjs route --jev <gate-dir>/jev-result.json [--judgments <gate-dir>/sys2-judgments.json]`.
   - Exit early on clean rounds. Resolve `fix`/`verify`, stop for human input on `escalate`, record `defer`, and run the next round (`--full` after `critical`/`escalate`; `--diff` otherwise). Rounds `4–7` continue autonomously only when `disposition ∈ [escalate, fix, verify]` **AND** `severity ∈ [critical, major]`; `> 7` requires explicit human approval (`--approve-extended-rounds`).
4. **Human local approval:** Present the concise loop receipt, diff summary, and AC verification status. Ask the user to approve opening the PR.

## 4. Distributed Gate (Required)

- Push `wi/<issue-num>-<slug>` and open a GitHub PR via `gh pr create` using `.github/pull_request_template.md` (linking the Work Item issue, AC IDs, tier label, and loop receipt).
- Wait for required GitHub Actions CI checks to pass before squash-merging (cap autonomous CI fix-push retries per `gates.distributed.ci`: 2 attempts / 2 consecutive identical repeats; human PR review iterations remain human-controlled).
- Update the Work Item checklist / close on merge, and clean up the worktree.
