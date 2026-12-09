---
name: loop-build
description: "Runs the Build phase per Work Item (or directly for routine/expedited/emergency tiers) in the Loop Studio SDLC harness: isolated branch/worktree, TDD implementation, Tier 0-1 local checks, context-less build lenses and triage judge, and mandatory GitHub PR + CI distributed gate."
---

# Phase 4: Build (Per Work Item)

**Recommended session tier:** `author` (or `orchestrator` when coordinating parallel multi-Work-Item waves).
**Step profile:** `grill` (empty on `standard`; brief inline confirm on `routine`/`expedited`/`emergency`) → `write` (required) → `local gate` (required) → `distributed gate` (required).

## 1. Grill (Empty on Standard / Brief Confirm on Fast Tiers)

- **`standard`:** Empty. Intent, Design, and Plan are settled; escalate upstream only if a blocker contradicts them.
- **`routine` / `expedited` / `emergency`:** Confirm the 1-paragraph problem, target, change tier (checking `path_floors` in `loop.yaml`), active `proportionality_notes` (avoiding unrequested abstractions, extra dependencies, or bloated/wrong-tier tests), and verification command before editing.

## 2. Write (Required)

- Assemble Work Item context pack: `node harness/scripts/context-pack.mjs --phase build --target <target-id> [--epic <slug> --wi <id>]` (review its `proportionality` notes for `repo` + `target`).
- Determine base branch (`main` for `branch_mode: trunk`; `epic/<num>-<slug>` only when `work-items.json` sets `branch_mode: epic`) and create isolated branch `wi/<issue-num>-<slug>` (using `git worktree` for parallel wave execution). Never build directly on `main`.
- Edit **only** declared `owned_paths` (plus colocated tests). Follow **`tdd`** (red → green → refactor) for testable logic; keep implementation and tests proportional to the work item and active `proportionality_notes` (no speculative abstractions, unrequested dependencies, custom mock frameworks, excessive/redundant test bloat, or wrong-tier tests); never weaken existing assertions without a spec change.
- Cap local check fix attempts per `loop.yaml` `gates.defaults` (**3 per failing check**; stop and escalate if the identical failure repeats **2** times in a row).

## 3. Local Gate (Required)

1. **Deterministic checks first:**
   - Run `npm run check:tier0` (must exit 0).
   - Run target Tier 1 tests (`npm run test:tier1` or target-scoped Vitest command from `loop.yaml`).
   - On `standard` touching `evals`, `server`, or `web`, run Tier 2 checks locally if fast/available.
2. **System-1 semantic diff guards (needs network for `https://api.typesafe.ai`; fail-safe offline):**
   - Generate diff file (e.g. `git diff <base>...HEAD > /tmp/wi-diff.patch`).
   - On `routine` / `expedited` tiers, run both change-tier check and proportionality guard:
     - `node harness/scripts/jev-tier-check.mjs --diff /tmp/wi-diff.patch --tier <routine|expedited>` (runs `loop.yaml` `path_floors` first, then Jev `tierChoice`; exit `2` escalates to `standard`).
     - `node harness/scripts/jev-proportionality-guard.mjs --diff /tmp/wi-diff.patch --tier <routine|expedited> [--target <target-id>]` (extracts TS AST symbols, import/call graph, `package.json` deps, and test metrics + Jev 3-zone gate; exit `2` blocks speculative abstractions or unnecessary dependencies unless overridden).
   - Whenever test files changed, run semantic test-weakening & test-proportionality guard: `node harness/scripts/jev-test-guard.mjs --diff /tmp/wi-diff.patch [--target <target-id>] [--spec-change "<declared spec change>"]` (3-zone gate checking both assertion weakening and excessive/wrong-tier tests: `allow`, `warn` for human confirmation, `block` on exit `2`).
3. **Context-less lens review (`gates.local.lens_review`: 1 default round, 2–4 conditional, 5+ human gate):**
   - Assemble prompts (passing key touched/contract `--anchor <path[#span][::note]>` refs and `--out <gate-dir>/prompts`): `node harness/scripts/lens-assemble.mjs review --phase build --target <target-id> --artifact /tmp/wi-diff.patch [--anchor <ref>...] --out <gate-dir>/prompts --round 1`.
   - Launch parallel read-only `lens-reviewer` workers (`spec-behavioral-correctness` + target lenses; `max_turns: 8`, `max_exploration_turns: 3`) and save collected findings to `<gate-dir>/findings.json`. In `agy`, invoke `swarm` (`action: "add"`) using `harness/generated/agy-swarm.json` and `kill` review workers immediately after the round.
   - Run primary Jev dedupe & direct-argmax triage as its own command (needs network for `https://api.typesafe.ai`; settles 100% of Jev-answered findings with non-blocking confidence/grounding warning metadata; hard-falls back to System-2 only if offline/missing key/API error or diff >64 KB): `node harness/scripts/jev-triage.mjs --dedupe --phase build --target <target-id> --artifact /tmp/wi-diff.patch --findings <gate-dir>/findings.json --out <gate-dir>`.
   - **Hard fallback only:** Only if `<gate-dir>/escalated-findings.json` is non-empty, run `lens-assemble.mjs judge` + context-less `triage-judge` (`max_turns: 6`, `max_exploration_turns: 2`; in `agy`, via `swarm` then `kill`), then merge via `node harness/scripts/lens-assemble.mjs route --jev <gate-dir>/jev-result.json [--judgments <gate-dir>/sys2-judgments.json] --phase build --round <N>`.
   - Exit after Round 1 if clean or if only `minor` `fix`/`verify` findings remain (apply `minor` fixes locally without requiring Round 2). Rounds `2–4` run conditionally/autonomously **only** when `disposition ∈ [escalate, fix, verify]` **AND** `severity ∈ [critical, major]` (`--full` after `critical`/`escalate`; `--diff` otherwise); Round `5+` requires explicit human approval (`--approve-extended-rounds`).
4. **Human local approval & post-approval telemetry:** Present the concise loop receipt (`Telemetry: pending-approval`), diff summary, and AC verification status. Ask the user to approve opening the PR. Immediately post-approval, run `npm run telemetry:publish -- --phase build --target <target-id> --gate local --tier <tier> [--issue <wi-issue> | --target-key wi:<epic-id>-<WI-id> | --branch <head-branch>] [--jev-result ... --route-result ... --guard-results ...]` (Issue-first precedence; use `--target-key wi:<epic-id>-<WI-id>` when `handoffs/plan.md` notes `#TBD (queued)` from offline filing; ticketless fast-tier builds bind via `--branch` when `evidence` runs; omit unexposed optional metrics rather than fabricating values). Treat `queued` as non-blocking; on exit `3` (hygiene violation), keep local approval intact and remediate before writing to GitHub.

## 4. Distributed Gate (Required)

- Push `wi/<issue-num>-<slug>` and open a GitHub PR via `gh pr create` using `.github/pull_request_template.md`, then run `npm run telemetry:evidence -- --pr <num> [--canonical-issue <wi-issue>] --branch <head-branch> --phase build --target <target-id> --tier <tier> ...` to upsert the managed PR review evidence comment (AC verification, deterministic/guard outcomes, lens resolutions, and applicable runtime/visual proof; remediate exit-`3` hygiene blocks before writing to the PR).
- Wait for required GitHub Actions CI checks to pass before squash-merging (cap autonomous CI fix-push retries per `gates.distributed.ci`: 2 attempts / 2 repeats; human PR review iterations remain human-controlled).
- After PR merge or close without merge, run `npm run telemetry:flush` (never manual `publish --gate distributed` on closed PRs) so open-PR reconciliation publishes `gate: "distributed"` only when `MERGED` and cleans up unmerged `CLOSED` PRs; then update the Work Item checklist / close on merge, and clean up the worktree.
