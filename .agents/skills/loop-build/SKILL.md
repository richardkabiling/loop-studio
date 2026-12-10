---
name: loop-build
description: "Runs the Build phase across Epic dynamic DAGs (loop-build <epic>), individual Work Items (loop-build <work item>), and fast tiers (routine/expedited/emergency): single-layer worktrees, path leasing, immediate automated local gates, incremental epic/* push, and GitHub PR + CI distributed gates."
---

# Phase 4: Build

**Recommended session tier:** `orchestrator` (for `loop-build <epic>`) or `author` (for `loop-build <work item>` / fast-tier).
**Step profile:** `frontier exploration` (empty on `standard`; brief inline confirm on `routine`/`expedited`/`emergency`) → `authoring` (required) → `local gate` (required) → `distributed gate` (required).

## 1. Frontier Exploration (Empty on Standard / Brief Confirm on Fast Tiers)

- **`standard`:** Empty upfront. Intent, Design, and Plan (`status: approved`) are settled; enter targeted `GRAPES` (`Explore`/`Research`) only if a concrete unknown surfaces during authoring, or escalate upstream if a blocker contradicts approved specs.
- **`routine` / `expedited` / `emergency`:** Implicitly use `trunk` (`wi/*` → `main`). Brief `Scout`/`Grill` confirmation of the 1-paragraph problem, target, change tier (checking `path_floors` in `loop.yaml`), active `proportionality_notes`, and verification command before editing.

## 2. Authoring (Required)

### Invocation Modes & Dynamic DAG Orchestration (`epic-build.mjs`)

1. **Epic mode (`loop-build <epic>` — implicit `epic` default):**
   - Run `node harness/scripts/epic-build.mjs init --epic <epic-id-or-slug>` (fails closed unless sibling `plan.md` has `status: approved`; creates `epic/<num>-<slug>` off `main` if absent; reconciles trailers/GH state; surfaces `reverify_needed`, halted worktrees, or `diverged` state).
   - Loop `node harness/scripts/epic-build.mjs next --epic <id>` (evaluates `depends_on[]` dynamically up to `caps.parallel_worktrees_max` while enforcing exclusive runtime `owned_paths[]` leases) → `claim --epic <id> --wi <WI-id>` (creates single-layer `.loop-studio/worktrees/<epic-id>-<wi-id>` off latest parent tip, or reuses preserved halted/in-flight worktree in place unless `--reset` is explicitly requested) → `npm run telemetry:status -- --issue <wi-num> --state in_progress`.
   - Dispatch `builder` (`workspace: inherit` across all 4 tools; in `agy`, `swarm` `action: "add"` with `workspace: "inherit"`, keeping `builder` alive until WI integration completes or preserving on halt). Pass the exact worktree path, `wi/*` branch, `owned_paths[]`, and context pack (`node harness/scripts/context-pack.mjs --phase build --target <target-id> --epic <slug> --wi <id>`).
   - **Overrides:**
     - `--approve-per-wi`: pass `--manual-approval` to `claim`; pause for human approval after each WI's local gate before integrating/pushing.
     - `--pr-per-wi` (or opt-in `branch_mode: trunk` epic): pass `--pr-per-wi` to `next`; open `wi/*` → parent (`epic/<num>-<slug>` or `main`) PRs for ready non-overlapping WIs (`--approve-per-wi` pauses before pushing). When remaining WIs depend on or lease-overlap with unmerged PRs (or before the consolidated Epic Receipt until all `wi/*` → `epic/*` PRs are human-merged), pause cleanly listing open blocking PR numbers, blocked WIs, how unmerged `CLOSED` PRs revert to `in_progress`, and the exact fresh-session resume command (`loop-build <epic>`).
     - `--auto-open-epic-pr`: skip the end-of-epic local pre-PR pause and open `epic/<num>-<slug>` → `main` directly once all WIs pass.
2. **Work-Item mode (`loop-build <work item>`):**
   - Run `epic-build.mjs claim --epic <id> --wi <WI-id> --interactive-wi` (or `git worktree` off `main` for standalone/fast-tier WIs), mark `telemetry:status --state in_progress`, dispatch `builder` inside the worktree, run the full automated local gate, and **always** pause for manual human approval before integrating or pushing.
   - Reworking an already-completed WI supersedes prior completion state via `epic-build.mjs transition` (marking transitive downstream dependents `reverify_needed`).
3. **Single-Layer Worktree & Git Safety Rules:**
   - Never create nested worktrees or switch branches inside a WI worktree. Edit **only** declared `owned_paths[]` (plus colocated tests) following `/tdd`.
   - Prefix mutating git commands with `LOOP_PHASE=build`. Never commit, merge, cherry-pick, or push directly to `main`, and never force-push or rewrite pushed `epic/*` history.
   - Cap local check fix attempts per `loop.yaml` `gates.defaults` (**3 per failing check**; stop if identical failure repeats **2** times in a row).

## 3. Local Gate (Required)

Run immediately per WI upon authoring completion (without waiting for sibling WIs):

1. **Deterministic checks first:** `npm run check:tier0` (concurrent 9-step Tier 0 + incremental `tsc`), target Tier 1 tests (`npm run test:tier1` or target-scoped Vitest command), and local Tier 2 if fast/available for `evals`/`server`/`web`.
2. **System-1 semantic diff guards (`git diff <base>...HEAD > /tmp/wi-diff.patch`; fail-safe offline):**
   - On `routine`/`expedited`: `node harness/scripts/jev-tier-check.mjs --diff /tmp/wi-diff.patch --tier <routine|expedited>` (exit `2` escalates to `standard`) and `node harness/scripts/jev-proportionality-guard.mjs --diff /tmp/wi-diff.patch --tier <routine|expedited> [--target <target-id>]`.
   - When test files changed: `node harness/scripts/jev-test-guard.mjs --diff /tmp/wi-diff.patch [--target <target-id>] [--spec-change "<declared>"]` (bounded concurrency `4`; `warn` logged in receipts; `block` exit `2` halts).
3. **Context-less lens review (`gates.local.lens_review`: 1 default, 2–4 conditional, 5+ human gate):**
   - Assemble prompts: `node harness/scripts/lens-assemble.mjs review --phase build --target <target-id> --artifact /tmp/wi-diff.patch [--anchor <ref>...] --out <gate-dir>/prompts --round 1`.
   - Run parallel read-only `lens-reviewer` workers (`max_turns: 8`, `max_exploration_turns: 3`; in `agy`, `swarm` + `kill` after each round) → `<gate-dir>/findings.json`.
   - Run bounded-concurrency Jev dedupe & triage: `node harness/scripts/jev-triage.mjs --dedupe --phase build --target <target-id> --artifact /tmp/wi-diff.patch --findings <gate-dir>/findings.json --out <gate-dir>` (hard-fallback to `lens-assemble.mjs judge` + `triage-judge` only when `<gate-dir>/escalated-findings.json` is non-empty).
   - Route via `node harness/scripts/lens-assemble.mjs route --jev <gate-dir>/jev-result.json [--judgments <gate-dir>/sys2-judgments.json] --phase build --round <N>`: apply autonomous `minor` fixes without Round 2; Rounds `2–4` only when `disposition ∈ [escalate, fix, verify]` **AND** `severity ∈ [critical, major]`; `escalate` or Round `5+` triggers an immediate human gate.
4. **Integration, Incremental Push & Telemetry:**
   - **Epic autonomous WI (passed local gate):** Run `node harness/scripts/epic-build.mjs integrate --epic <id> --wi <WI-id>` (squash-commits onto latest `epic/<num>-<slug>` tip, re-runs `npm run check:tier0` + affected `verify_command` if `epic/*` moved, and pushes `origin epic/<num>-<slug>`, classifying `pushed`, `push_pending`, or `diverged`). Strictly **after** `integrate` succeeds, run `npm run telemetry:publish -- --phase build --target <target-id> --gate local --tier standard --issue <wi-num> --approval-status plan_authorized ...` and `npm run telemetry:status -- --issue <wi-num> --state awaiting_epic_pr --plan docs/sdlc/<epic>/plan.md --approval-status plan_authorized`.
   - **Work-Item mode (`loop-build <work item>`):** Always pause with Loop Receipt for human decision:
     - **Reject:** leave unmerged in isolated worktree, `status:in-progress`, no completion telemetry.
     - **On `epic/<num>-<slug>`:** **Approve** runs `integrate --interactive-wi` (serial squash + moved-tip re-verify + incremental `epic/*` push) + `plan_authorized` telemetry + `awaiting_epic_pr`; **Approve with PR** pushes `wi/*` and opens `wi/*` → `epic/*` (`Relates to #<wi>`, `telemetry:evidence --pr-scope wi-to-epic`). If rework flagged `reverify_needed` on downstream WIs, prompt `loop-build <epic>` next.
     - **On `trunk` (opt-in `trunk` epic or fast-tier):** PR-less local integration onto `main` is disallowed; approval opens `wi/*` → `main` (`Closes #<wi>`, `telemetry:evidence --pr-scope wi-to-main`).
5. **Safety Halts & Recovery:** Any retry exhaustion, `escalate`, Round `5+`, guard `block`, re-verify failure, integration conflict, `diverged` push, or out-of-scope edit immediately freezes new dispatches, preserves already-integrated `epic/*` commits, and leaves halted/in-flight worktrees untouched. On any safety halt, report the **halted WI ID, halt reason, preserved worktree path, current `epic/*` push state, and exact fresh-session resume command (`loop-build <epic>` or `loop-build <work item>`)**; on `diverged`, also instruct the maintainer to reconcile local and remote `epic/<num>-<slug>` without force-pushing before resuming `loop-build <epic>`. Resuming reuses preserved worktrees in place unless `--reset` is requested.

## 4. Distributed Gate (Required)

1. **Consolidated Epic Pause & PR (`loop-build <epic>`):**
   - Once all WIs complete (and any `reverify_needed` WIs are re-verified), run `node harness/scripts/epic-build.mjs receipt --epic <id> --format markdown` and present `harness/templates/loop-receipt.md` (with Epic Roll-Up, push state, guard warnings, deferred items) for human approval (unless `--auto-open-epic-pr`).
   - **Approve:** Ensure `epic/<num>-<slug>` is pushed (if `push_pending`/offline, pause cleanly before `gh pr create` with exact `git push origin epic/<num>-<slug>` + `gh pr create` recovery commands), open consolidated `epic/<num>-<slug>` → `main` PR (`Closes #<epic>, Closes #<wi>...`), and run `npm run telemetry:evidence -- --pr <num> --pr-scope epic-to-main --canonical-issue <epic-num> --branch epic/<num>-<slug> ...`.
   - **Reject:** Stop without opening the Epic PR; rework via `loop-build <work item>`, then re-run `loop-build <epic>`.
2. **Bounded Post-Publish Listening:** Run `node harness/scripts/pr-listen.mjs listen --pr <num> --phase build --target <target-id> [--timeout <sec>]` (resume with `node harness/scripts/pr-listen.mjs listen --pr <num>`).
3. **Symmetric Distributed-Gate Loop-Back (`findings`):**
   - Route CI failures (`source_kind: "ci"`) directly to `frontier_plan`; triage PR review comments via `jev-triage.mjs` + `lens-assemble.mjs route --source-gate distributed` (external comments never silently drop).
   - **Drop/defer-only:** `pr-listen.mjs mark-addressed --pr <num> --items ...` and continue.
   - **Clear autonomous fix batch:** Human-approved PR publication grants bounded standing push authority within `gates.distributed` caps (`ci`: 2/check, `pr_review`: 2 cycles, `max_total_fix_pushes`: 3, repeat stop: 2). Run the full **automated Local Gate** before `LOOP_PHASE=build git push`, `mark-addressed --push-commit <sha>`, `npm run telemetry:evidence`, optional `pr-listen.mjs reply`, and fresh `pr-listen.mjs listen`.
   - **Mixed batch / Hard stops:** Complete factual exploration first, pause once for human resolution, and hard-stop on `escalate`, `Grill`, disputed feedback, spec contradictions, guard blocks, or cap exhaustion. Never auto-merge (`gh pr merge`), auto-approve (`gh pr review --approve`/`-a`), or auto-resolve threads (`resolveReviewThread`).
4. **Merge, Close, or Graceful Exit:** On `merged`/`closed`, `pr-listen.mjs` reconciles via `ticket-telemetry.mjs` (`epic-to-main` closes Epic + linked WIs and records the single Epic milestone; `wi-to-epic` updates evidence without closing tickets; `wi-to-main` closes WI and closes Parent Epic on final WI merge; unmerged `CLOSED` cleans up distributed tracking while preserving `local` telemetry; use `npm run telemetry:flush` if manual). Clean up worktrees (`unlink <worktree>/node_modules` first if symlinked, then `git worktree remove` and `git worktree prune`). On `paused`, `hard-stopped`, `timeout`, or `offline_or_rate_limited`, emit the Loop Receipt with exact status and resume command.
