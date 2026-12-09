---
name: loop-build
description: "Runs the Build phase per Work Item (or directly for routine/expedited/emergency tiers) in the Loop Studio SDLC harness: isolated branch/worktree, TDD implementation, Tier 0-1 local checks, context-less build lenses and triage judge, and mandatory GitHub PR + CI distributed gate."
---

# Phase 4: Build (Per Work Item)

**Recommended session tier:** `author` (or `orchestrator` when coordinating parallel multi-Work-Item waves).
**Step profile:** `frontier exploration` (empty on `standard`; brief inline confirm on `routine`/`expedited`/`emergency`) → `authoring` (required) → `local gate` (required) → `distributed gate` (required).

## 1. Frontier Exploration (Empty on Standard / Brief Confirm on Fast Tiers)

- **`standard`:** Empty upfront. Intent, Design, and Plan are settled; enter targeted `GRAPES` (`Explore`/`Research`) only if a concrete unknown surfaces during authoring, or escalate upstream if a blocker contradicts approved specs.
- **`routine` / `expedited` / `emergency`:** Brief `Scout`/`Grill` confirmation of the 1-paragraph problem, target, change tier (checking `path_floors` in `loop.yaml`), active `proportionality_notes` (avoiding unrequested abstractions, extra dependencies, or bloated/wrong-tier tests), and verification command before editing.

## 2. Authoring (Required)

- Assemble Work Item context pack: `node harness/scripts/context-pack.mjs --phase build --target <target-id> [--epic <slug> --wi <id>]` (review its `proportionality` notes for `repo` + `target`).
- Determine base branch (`main` for `branch_mode: trunk`, ensuring local `main` is synced with `origin/main` first; `epic/<num>-<slug>` only when `work-items.json` sets `branch_mode: epic`) and create isolated branch `wi/<issue-num>-<slug>` (using `git worktree` for parallel wave execution). Never build directly on `main`.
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
   - Consume `lens-assemble.mjs route`'s `frontier_plan`: `fix` (`clear`) → direct Authoring; `verify` (`unsettled`) → targeted factual `GRAPES` (`Explore`/`Research`/`Prototype`) before Authoring; `escalate` (`unsettled`) → `Scout`/`Assess` + human `Grill`; `defer`/`drop` (`settled`) → record/log. Exit after Round 1 if clean or if only `minor` `fix`/`verify` findings remain (apply `minor` fixes locally without requiring Round 2). Rounds `2–4` run conditionally/autonomously **only** when `disposition ∈ [escalate, fix, verify]` **AND** `severity ∈ [critical, major]` (`--full` after `critical`/`escalate`; `--diff` otherwise); Round `5+` requires explicit human approval (`--approve-extended-rounds`).
4. **Human local approval & post-approval telemetry:** Present the concise loop receipt (`Telemetry: pending-approval`), diff summary, and AC verification status. Ask the user to approve opening the PR. Immediately post-approval, run `npm run telemetry:publish -- --phase build --target <target-id> --gate local --tier <tier> [--issue <wi-issue> | --target-key wi:<epic-id>-<WI-id> | --branch <head-branch>] [--jev-result ... --route-result ... --guard-results ...]` (Issue-first precedence; use `--target-key wi:<epic-id>-<WI-id>` when `handoffs/plan.md` notes `#TBD (queued)` from offline filing; ticketless fast-tier builds bind via `--branch` when `evidence` runs; omit unexposed optional metrics rather than fabricating values). Treat `queued` as non-blocking; on exit `3` (hygiene violation), keep local approval intact and remediate before writing to GitHub.

## 4. Distributed Gate (Required)

1. **Publish PR & Evidence:** Push `wi/<issue-num>-<slug>` (or `epic/<num>-<slug>`), open a GitHub PR via `gh pr create` using `.github/pull_request_template.md`, and run `npm run telemetry:evidence -- --pr <num> [--canonical-issue <wi-issue>] --branch <head-branch> --phase build --target <target-id> --tier <tier> ...` to upsert `<!-- loop-studio:pr-evidence v1 -->` (remediate exit-`3` hygiene blocks before writing).
2. **Bounded Post-Publish Listening:** Run `node harness/scripts/pr-listen.mjs listen --pr <num> --phase build --target <target-id> [--timeout <sec>]` (pass `--timeout` within the host tool's shell timeout budget across `agy`, Claude Code, Cursor, and Codex; on subsequent resume calls `--phase`/`--target` restore automatically via `node harness/scripts/pr-listen.mjs listen --pr <num>`).
3. **Symmetric Distributed-Gate Loop-Back (`findings`):**
   - Route deterministic CI check failures (`source_kind: "ci"`) directly into `frontier_plan` (bypassing `jev-triage.mjs`). Triage PR review comments/reviews/threads (`source_kind: "review_comment" | "review_summary"`) optionally via `jev-triage.mjs` + `lens-assemble.mjs route --source-gate distributed` on a case-by-case basis (external PR comments never silently drop—`drop` promotes to `escalate`).
   - **Drop/defer-only batch:** Record dispositions via `node harness/scripts/pr-listen.mjs mark-addressed --pr <num> --items ...` (zero push/cycle increment) and continue listening.
   - **Clear autonomous fix batch:** Human-approved PR publication grants bounded standing push authority within `gates.distributed` caps (`ci`: 2/check, `pr_review`: 2 cycles, `max_total_fix_pushes`: 3, repeat stop: 2). Run the full **automated Local Gate** (Tier 0/1 checks, applicable Jev guards, and context-less lens review/triage — no redundant human local-gate pause) before `git push`, `mark-addressed --push-commit <sha>`, `npm run telemetry:evidence -- --distributed-summary ...`, optional concise factual reply via `node harness/scripts/pr-listen.mjs reply --pr <num> ...` (hygiene exit `3`, never resolves threads), and a fresh `pr-listen.mjs listen` window.
   - **Mixed batch (`fix`/`verify` + `escalate`/`Grill`):** Complete autonomous factual exploration first, then pause **once** for human resolution before a consolidated push.
   - **Hard stops:** Stop immediately on `escalate`, `Grill`, disputed PR feedback, upstream spec contradictions, safety/guard blocks, or cap exhaustion. Never auto-merge (`gh pr merge`), auto-approve (`gh pr review --approve`/`-a`), or auto-resolve threads (`resolveReviewThread`).
4. **Merge, Close, Pause/Hard-Stop, or Graceful Exit:** On `merged`/`closed`, `pr-listen.mjs` delegates branch-target-aware reconciliation to `ticket-telemetry.mjs` (`main` emits `gate: "distributed"` and auto-checks off Work Item `### Tasks` checklists, `epic/*` updates evidence without closing tickets, unmerged `CLOSED` cleans up distributed tracking while preserving `local` telemetry; use `npm run telemetry:flush` for manual reconciliation), then verify Work Item closure and clean up worktrees (`unlink <worktree>/node_modules` first if symlinked, then `git worktree remove` and `git worktree prune`). On `paused`, `hard-stopped`, `timeout`, or `offline_or_rate_limited`, emit the Loop Receipt with exact status (`ready-to-merge (timeout)` vs. `pending (timeout)` vs. `paused`/`hard-stopped`) and exact next action/resume command.
