---
epic_id: "002"
target: "harness-agents"
intent_ref: "../intent.md"
ac_ids:
  - AC-001
  - AC-002
  - AC-003
  - AC-004
  - AC-005
  - AC-006
  - AC-007
  - AC-008
  - AC-009
  - AC-010
status: superseded
---

# Design: Harness Canonical Definitions, Skills & Templates (`harness-agents`)

## Intent Traceability

| AC ID | How This Target Satisfies It |
| :--- | :--- |
| `AC-001` | Declares epic-level autonomous build defaults in `loop.yaml` (`planning.build_gating`) and updates `.agents/skills/loop-build/SKILL.md` so `loop-build <epic>` executes remaining Work Items in wave/dependency order through full automated local gates and squash-integrates passed Work Items locally onto `epic/<num>-<slug>` without per-WI manual approval or per-WI PRs. |
| `AC-002` | Defines the consolidated end-of-epic local approval pause in `loop-build/SKILL.md` and `harness/templates/loop-receipt.md` (compact per-WI roll-up table), explicit Approve vs. Reject/Request changes handling, rework state superseding, and mandatory downstream DAG re-verification before re-presenting the consolidated Epic Loop Receipt and opening the single Epic PR (`epic/<num>-<slug>` -> `main`). |
| `AC-003` | Codifies explicit invocation overrides in `loop.yaml` and `loop-build/SKILL.md` (`--approve-per-wi`, `--pr-per-wi`, `--auto-open-epic-pr` plus natural-language equivalents), upfront effective gating profile printout, and wave/final-wave human-merge pause rules whenever per-WI PRs are active (by override or on opt-in `trunk` epics). |
| `AC-004` | Defines the Work-Item-level flow in `loop-build/SKILL.md` (`loop-build <work item>`): always pauses for manual human approval; rejection preserves the unmerged worktree and `status:in-progress`; on `epic/*` defaults to local squash integration upon approval with optional `Approve with PR` (`wi/*` -> `epic/*`); on opt-in `trunk` (`main`) disallows PR-less local integration and requires PR (`wi/*` -> `main`). |
| `AC-005` | Flips standard-epic default `branch_mode` from `trunk` to `epic` across `loop.yaml`, `AGENTS.md`, `.agents/skills/loop-plan/SKILL.md`, `harness/templates/plan.md`, and `harness/agents/builder.md` while retaining `trunk` as an explicit plan-level opt-in and enforcing exact PR base targeting. |
| `AC-006` | Explicitly enumerates non-negotiable automated local gate steps and safety hard-stop triggers in `loop-build/SKILL.md` (deterministic retry exhaustion, lens `escalate`, Round 5+ human cap, semantic guard `block`, integration merge conflict, owned-path violation), preserving passed siblings on `epic/*` and halted/unfinished worktrees untouched while logging non-blocking guard `warn`s without halting. |
| `AC-007` | Updates `loop-build/SKILL.md` and `AGENTS.md` to invoke `ticket-telemetry.mjs status` (`status:in-progress`, `status:awaiting-epic-pr`), `publish --approval-status plan_authorized` on autonomous standard WI passes, `evidence --pr-scope <wi-to-epic|epic-to-main|wi-to-main>`, and `flush` for single-count Epic/WI ticket closure and distributed milestones (non-blocking offline queueing). |
| `AC-008` | Preserves fast-tier (`routine`, `expedited`, `emergency`) rules in `loop.yaml`, `AGENTS.md`, `loop/SKILL.md`, and `loop-build/SKILL.md`: mandatory manual human local approval, mandatory PR + CI targeting `main`, `jev-tier-check` + `jev-proportionality-guard`, and `path_floors` escalation to `standard`. |
| `AC-009` | Codifies the `build` `main`-protection contract in `AGENTS.md` and `loop-build/SKILL.md`: never commit or push directly to `main`, run build commands with `LOOP_PHASE=build`, push remote branches only on interactive human approval or explicit maintainer PR opt-in, and never auto-merge PRs. |
| `AC-010` | Keeps all epic/WI gating, override parsing, state CLI usage, and telemetry commands purely in canonical markdown/YAML skills compiled via `harness:sync` with zero tool-specific orchestration or hosted dependencies across `agy`, Claude Code, Cursor, and Codex. |

## Proportionality & Scope

- **In scope:**
  - Updating `loop.yaml`: flip `planning.branching.default_mode` to `epic` with `opt_in_trunk_branch: true` (matching existing `opt_in_epic_branch: true` naming), add compact `planning.build_gating:` defaults, align `phases.build` (`per_work_item`, `artifact`, `distributed_gate` notes) with `planning.build_gating`, and add `telemetry.epic_state_dir: .loop-studio/epic-state` + `telemetry.status_labels` declarations.
  - Concise updates to `AGENTS.md` (branching default, epic vs. WI build gating summary, inline `LOOP_PHASE=build` git-command rule, `epic-build-state.mjs` row in Key Commands, amended plan-authorized telemetry summary) keeping total bytes comfortably under the 24,000-byte Antigravity cap (currently ~9 KB).
  - Updating `.agents/skills/loop-build/SKILL.md` (unified `<epic>` / `<work item>` / fast-tier entrypoint), `.agents/skills/loop-plan/SKILL.md` (default `epic` branch mode, opt-in `trunk`), `.agents/skills/loop/SKILL.md` (routing to `loop-build <epic>` / `loop-build <work item>` and inspecting `.loop-studio/epic-state/` alongside queue status), and `harness/agents/builder.md` (portable orchestrator-managed `git worktree` ownership with `workspace: inherit` to eliminate four-tool isolation divergence, scoped to Tier 0/1 deterministic verification and handoff summary).
  - Updating `harness/templates/plan.md` (default `branch_mode: epic`) and `harness/templates/loop-receipt.md` (optional consolidated Epic roll-up section for end-of-epic receipts).
  - Running `harness:sync` so generated adapters stay zero-drift across all four tools.
- **Explicitly out of scope:**
  - Splitting `loop-build` into two separate phase skills (`loop-build-epic` / `loop-build-wi`).
  - Modifying `loop-intent`, `loop-design`, or `loop-improve` phase gating rules (settled non-goals in `intent.md`).
  - Duplicating state-machine implementation details or label-API mechanics in prose inside `AGENTS.md` or skills (those live once in `harness-runtime`).
  - Changing model routing tiers, review lens rubrics, or turn caps.

## Interfaces, Contracts & Boundaries

### 1. Declarative Config Contract (`loop.yaml`)
Single source of truth for branching and build gating defaults:
- **`planning.branching`:**
  - `default_mode: epic` (`epic/<num>-<slug>` -> single consolidated Epic PR -> `main`)
  - `opt_in_trunk_branch: true` (`wi/<issue-num>-<slug>` off `main` only when Plan sets `branch_mode: trunk`)
- **`planning.build_gating`:**
  - `epic_invocation`: `{ per_wi_approval: false, per_wi_pr: false, epic_local_pause: true, consolidated_epic_pr: true }`
  - `work_item_invocation`: `{ per_wi_approval: true, per_wi_pr_on_epic: optional, per_wi_pr_on_trunk: required }`
  - `fast_tier_invocation`: `{ per_wi_approval: true, pr_required: true }`
  - `overrides`: `[approve-per-wi, pr-per-wi, auto-open-epic-pr]`
- **`phases.build` alignment:**
  - Align `phases.build` with `planning.build_gating` (replace `per_work_item: true` and single-PR `artifact` wording with epic-default vs. per-WI / fast-tier scope notes: `scope: epic_or_work_item`, `artifact: "Consolidated PR on epic/<num>-<slug> (default standard epic) or PR on wi/<issue-num>-<slug> (opt-in trunk, --pr-per-wi, or fast tiers)"`, and `distributed_gate: required # Mandatory CI + PR at epic boundary (default) or per-WI (opt-in trunk / fast tiers)`).
- **`telemetry`:**
  - Add `epic_state_dir: .loop-studio/epic-state` (resolved relative to git common dir)
  - Add `status_labels`: `{ in_progress: "status:in-progress", awaiting_epic_pr: "status:awaiting-epic-pr" }`

### 2. Unified `loop-build` Skill Contract (`.agents/skills/loop-build/SKILL.md`)
Keep `loop-build/SKILL.md` crisp and well under the 16,000-byte skill budget via progressive disclosure (delegating state/telemetry mechanics to `epic-build-state.mjs` and `ticket-telemetry.mjs`):

1. **Invocation, Pre-Flight & Override Resolution (Startup):**
   - Resolve invocation target:
     - **Epic scope (`loop-build <epic-id|slug|#epic-num>`):** Runs a startup pre-flight verifying sibling `docs/sdlc/<epic>/plan.md` has frontmatter `status: approved` and `docs/sdlc/<epic>/work-items.json` is non-empty (pausing immediately with recovery steps to approve `loop-plan` before creating worktrees or calling `ticket-telemetry.mjs` if not), then initializes/loads `.loop-studio/epic-state/<epic-id>.json`.
     - **Work Item scope (`loop-build <WI-id|#wi-num>`):** Loads owning epic manifest + state (verifying `plan.md` `status: approved` for `standard` epics) or standalone fast-tier context.
     - **Fast-tier scope (`routine` / `expedited` / `emergency`):** Runs brief inline confirm (`grill_override: optional`) and enforces mandatory approval + PR + CI.
   - Parse explicit invocation overrides via canonical flags (`--approve-per-wi`, `--pr-per-wi`, `--auto-open-epic-pr`) or unambiguous natural-language equivalents. If a bare reference or override intent is ambiguous, ask to disambiguate before executing.
   - Print the resolved effective gating profile before starting work: `scope`, `branch_mode`, `per_wi_approval`, `per_wi_pr`, `epic_local_pause`, and remaining Work Items in wave order.

2. **Epic-Level Execution (`loop-build <epic>`):**
   - **Portable worktree ownership (`AC-010`):** Across all four tools (`agy`, Claude Code, Cursor, Codex), the `loop-build` orchestrator explicitly creates and manages each `git worktree` checkout on branch `wi/<num>-<slug>` off `epic/<num>-<slug>` (or `main` on opt-in `trunk`) and passes the explicit worktree path to `builder` running with `workspace: inherit` (removing tool-divergent `share` / `isolation: worktree` duplication so `agy` `swarm kill` never deletes unmerged `wi/*` worktrees and Claude Code never auto-branches from the wrong `HEAD`).
   - **Inline `LOOP_PHASE=build` enforcement (`AC-009`):** Because agent shell tool calls execute in fresh subshells, `loop-build/SKILL.md` and `AGENTS.md` instruct passing `LOOP_PHASE=build` inline on every build git command (`LOOP_PHASE=build git commit ...`, `git merge`, `git cherry-pick`, `git push`) rather than exporting it once per wave.
   - For each wave of remaining incomplete (`pending` / interrupted `in_progress` / resumed `halted`) Work Items whose dependencies are satisfied:
     - Mark each starting Work Item `in_progress` in `epic-build-state.mjs` + `ticket-telemetry.mjs status --state in_progress`.
     - Dispatch `builder` workers into their orchestrator-created `wi/<num>-<slug>` worktrees for TDD implementation and Tier 0/1 checks, then run the full orchestrator-owned automated local gate (Tier 0/1 verification, `jev-test-guard` when test files change, context-less lens review + Jev triage with autonomous `minor` fixes and conditional Rounds 2–4) and aggregate the results in `loop-build`.
     - **Safety hard-stop (`AC-006`):** If any Work Item hits deterministic retry exhaustion, lens `escalate`, Round 5+ cap, semantic guard `block`, integration merge conflict, or owned-path violation, immediately record `halted` in `epic-build-state.mjs`, stop starting subsequent waves, preserve already-passed siblings integrated on `epic/<num>-<slug>`, and leave halted and unfinished sibling `git worktree` directories unmerged for human inspection. The halt pause outputs: (a) halted WI ID and stop trigger/reason, (b) siblings already integrated on `epic/<num>-<slug>`, (c) exact `git worktree` paths and `wi/*` branch names for halted and unfinished siblings, and (d) explicit resume behavior (resuming a `halted` or interrupted `in_progress` WI via `loop-build <work item>` or `loop-build <epic>` **reuses** its existing preserved `git worktree` and manual edits in place rather than silently deleting or overwriting it—recreating only if the maintainer explicitly requests a clean reset). Non-blocking semantic guard `warn`s are recorded in state and receipts without halting.
     - **Integration / PR handoff per passed Work Item:**
       - *Default `epic` mode (no per-WI approval/PR overrides):* Squash-integrate onto clean `epic/<num>-<slug>` via single structured commit (with inline `LOOP_PHASE=build`), remove the `wi/*` worktree, update `epic-build-state.mjs` (`built_local` + commit SHA + receipt summary), update GitHub status (`status:awaiting-epic-pr`), and publish `ticket-telemetry.mjs publish --gate local --approval-status plan_authorized`.
       - *When `--approve-per-wi` is active (without `--pr-per-wi` on `epic` branch):* Pause at each Work Item with its Loop Receipt before integrating: **Approve** squash-integrates locally onto `epic/<num>-<slug>`, updates `status:awaiting-epic-pr`, and publishes `--approval-status approved`; **Reject / Request changes** halts subsequent waves (`halted` in `epic-build-state.mjs`), leaves the `wi/*` worktree unmerged with `status:in-progress` (preserving already-integrated siblings on `epic/*`), and skips completion telemetry.
       - *When per-WI PRs are active (`--pr-per-wi` or opt-in `trunk`):* Push passed `wi/*` branch (inline `LOOP_PHASE=build`, pausing for per-WI human approval first only if `--approve-per-wi` is also set; rejecting at that pause halts subsequent waves, preserves the unmerged worktree, and keeps `status:in-progress`), open PR targeting parent branch (`epic/<num>-<slug>` with `Relates to #<wi>` and `--pr-scope wi-to-epic`, or `main` with `Closes #<wi>` and `--pr-scope wi-to-main`), publish `ticket-telemetry.mjs publish --gate local` (`--approval-status approved_with_pr` when `--approve-per-wi` is active, or `plan_authorized` otherwise), update `ticket-telemetry.mjs status --state awaiting_epic_pr` on `epic`-branch PRs, upsert PR evidence, and mark `pr_open`. Whenever downstream dependent Work Items require human PR merge—or after the final wave on `epic`-branch epics until all open `wi-to-epic` PRs are human-merged—pause cleanly and output: (a) open blocking PR numbers/URLs, (b) why execution paused, and (c) exact resume instructions (merge PRs on GitHub, then run `npm run telemetry:flush` and re-run `loop-build <epic>`).
   - **End-of-Epic Gate (`epic` branch mode vs. opt-in `trunk` mode):**
     - **Opt-in `trunk` branch mode:** After opening the final wave's `wi/*` -> `main` PRs, stop cleanly **without** presenting a consolidated Epic Loop Receipt or opening a consolidated Epic PR, surfacing all open `wi-to-main` PR refs and instructing the maintainer to human-merge them and run `npm run telemetry:flush` (or re-run `loop-build <epic>`) so `flush` closes the Parent Epic issue and records Epic completion once the last Work Item merges.
     - **Default `epic` branch mode:** Verify zero Work Items remain `pending`, `in_progress`, `pr_open`, `halted`, or `reverify_needed` (running downstream `verify_command`s + `npm run check:tier0` if any Work Item is `reverify_needed`, reopening any failing downstream WI back to `in_progress`). Present the consolidated Epic Loop Receipt (compact per-WI roll-up table: WI ID, target, Issue `#`, local-gate/re-verify status, lens rounds/dispositions, guard `warn`s, deferred items) and pause for human approval unless `--auto-open-epic-pr` was explicitly requested:
       - **Approve (or `--auto-open-epic-pr`):** Publish Epic `gate: "local"` telemetry on the Parent Epic Issue, push `epic/<num>-<slug>` (inline `LOOP_PHASE=build`), open the single consolidated Epic PR (`epic/<num>-<slug>` -> `main`) listing `Closes #<epic>, Closes #<wi-1>, ...`, upsert consolidated PR review evidence (`--pr-scope epic-to-main`), and wait for CI (capping autonomous CI fix-push retries per `loop.yaml` `gates.distributed.ci`: **2 attempts / 2 identical repeats** before pausing with failing check details and recovery steps). After human merge—or if closed unmerged—run `npm run telemetry:flush` (on unmerged close, `flush` clears the closed PR tracker while preserving `epic/<num>-<slug>` and local epic state intact so the maintainer can rework via `loop-build <work item>` and re-run `loop-build <epic>`).
       - **Reject / Request changes:** Leave `epic/<num>-<slug>` unpushed without opening the Epic PR so the maintainer can rework targeted Work Items via `loop-build <work item>` before re-presenting the consolidated receipt.

3. **Work-Item-Level Execution (`loop-build <work item>`):**
   - Always runs the Work Item in an isolated `wi/<num>-<slug>` worktree off its plan-declared parent (`epic/<num>-<slug>` or `main`, reusing any preserved `halted` / `in_progress` worktree in place), updates `status:in-progress` (superseding any prior `built_local` state and marking transitive downstream dependents `reverify_needed` if reworking an already-integrated WI), runs the full automated local gate, and **always pauses** with the Work Item Loop Receipt and branch-aware approval options:
     - **On `epic/<num>-<slug>` (default):** Prompt **`Approve` (local squash onto `epic/<num>-<slug>`)**, **`Approve with PR` (`wi/*` -> `epic/<num>-<slug>`)**, or **`Reject / Request changes`**.
       - *Approve:* Squash-integrate locally onto `epic/<num>-<slug>`, set `status:awaiting-epic-pr`, publish `gate: "local"` (`approval: "approved"`), keep WI and Epic open, and emit the next-step resume command (`loop-build <epic>`).
       - *Approve with PR:* Push `wi/*`, open PR targeting `epic/<num>-<slug>` (`Relates to #<wi>`, `--pr-scope wi-to-epic`), publish `gate: "local"` (`approval: "approved_with_pr"`) + PR evidence, set `status:awaiting-epic-pr`, and emit the resume command (merge PR on GitHub, then run `npm run telemetry:flush` and `loop-build <epic>`).
     - **On opt-in `trunk` (`main`):** Explain `main` protection (PR-less local integration onto `main` is disallowed) and prompt **`Approve with PR` (`wi/*` -> `main`)** or **`Reject / Request changes`**.
       - *Approve with PR:* Push `wi/*`, open PR targeting `main` (`Closes #<wi>`, `--pr-scope wi-to-main`), publish `gate: "local"` + PR evidence, wait for CI (`gates.distributed.ci` caps), and emit the resume command (merge PR on GitHub, then run `npm run telemetry:flush` and `loop-build <epic>`).
     - **Reject / Request changes (any branch mode):** Leave unmerged in the isolated `wi/*` worktree, do not push/open PR, keep `status:in-progress`, and do not publish completion telemetry.

### 3. Upstream Skill, Agent & Template Alignment
- **`.agents/skills/loop-plan/SKILL.md` & `harness/templates/plan.md`:** Flip default `branch_mode` to `epic` (`epic/<num>-<slug>`); document `trunk` as explicit plan-level opt-in when independent `wi/*` -> `main` PRs are desired.
- **`.agents/skills/loop/SKILL.md`:** Update standard-tier handoff phrasing to `loop-build <epic>` (or `loop-build <work item>`), and surface active `.loop-studio/epic-state/` progress/halts alongside `.loop-studio/publish-queue/` and `.loop-studio/pending-prs/`.
- **`harness/agents/builder.md`:** Update frontmatter from `workspace: worktree` to `workspace: inherit` so the `loop-build` orchestrator owns explicit `git worktree` creation/preservation identically across all four tools; clarify that `builder` works strictly inside its assigned `wi/<issue-num>-<slug>` worktree (never committing directly to `main`) and scopes its return contract to Tier 0/1 deterministic check results, changed files, and AC verification summary (keeping semantic guards, lens review, Jev triage, and full local-gate state aggregation in `loop-build`).
- **`harness/templates/loop-receipt.md`:** Add compact optional `Work Item Roll-Up` table layout for consolidated Epic Loop Receipts (`WI | Target | Issue | Gate / Re-verify | Lenses | Guard Warns | Deferred`).

## Failure Modes, Safety & Recovery

| Failure Mode | Agent Instruction & Guardrail |
| :--- | :--- |
| **`AGENTS.md` > 24 KB or `loop-build/SKILL.md` > 16 KB** | Keep `AGENTS.md` additions under ~500 bytes and keep `loop-build/SKILL.md` concise by pointing to `loop.yaml` `planning.build_gating` and runtime CLI `--help`; enforced by `harness:check` and `lint:skills`. |
| **Ambiguous bare numeric invocation (e.g., `/loop-build 10` vs `/loop-build 11`)** | Instruct `loop-build` to resolve against local `docs/sdlc/*/intent.md` (`github_epic`) and `work-items.json` (`github_issue`) first, and ask the human before acting if ambiguous. |
| **Silent override misinterpretation (accidental unrequested push)** | Startup prints the resolved gating profile explicitly; remote pushes without interactive approval are permitted only when an explicit override (`--auto-open-epic-pr`, `--pr-per-wi` without `--approve-per-wi`) or opt-in `trunk` plan is active. |
| **Rework bypassing downstream re-verification** | `loop-build` requires checking `epic-build-state.mjs` for zero `reverify_needed` / `in_progress` / `halted` items before presenting the consolidated Epic Loop Receipt or pushing `epic/*`. |
| **Unapproved `plan.md` or `ticket-telemetry.mjs` exit `2` (`PreApprovalError`)** | Startup pre-flight verifies `plan.md` `status: approved` and non-empty `work-items.json` before starting waves; if rejected at pre-flight or exit `2`, stop cleanly with instructions to approve `loop-plan` before running `loop-build`. |
| **Telemetry/evidence hygiene block (`ticket-telemetry.mjs` exit `3`)** | Keep local Work Item integration and local approval intact; surface exact non-echoed hygiene violation rules, pause remote telemetry/PR-evidence writes, and remediate the offending field before retrying `publish`/`evidence`. |
| **Offline / unauthenticated `git push` or `gh pr create`** | Preserve local `.loop-studio/epic-state/<epic-id>.json`, integrated `epic/<num>-<slug>` commits, and queued telemetry; stop cleanly without losing local work or retrying blindly; present clear recovery steps (restore network / `gh auth login`, then run `npm run telemetry:flush` and re-run `loop-build <epic>` or `loop-build <work item>` to push and open the PR). |
| **Four-tool drift across `agy`, Claude Code, Cursor, Codex** | Zero tool-specific worktree/orchestration forks (`builder` uses `workspace: inherit` inside orchestrator-managed `git worktree`s); run `npm run harness:sync` and verify zero drift via `npm run harness:check`. |

## Hard-to-Reverse Decisions (ADRs)

- Governed by [ADR-001](../adr/ADR-001-epic-build-state-and-local-integration.md) and [ADR-002](../adr/ADR-002-epic-lifecycle-markers-and-pr-reconciliation.md). No separate agent-only ADR needed.

## Verification Strategy (Tier 0–3)

- **Tier 0 (`check:tier0`):**
  - `lint:skills`: validates frontmatter, `<16 KB` per `loop*` skill, and unbroken relative links.
  - `harness:check`: verifies zero drift across all four tool adapters and `AGENTS.md` `<24 KB`.
  - `lint:docs-truth`: verifies all cited `package.json` scripts and relative links.
- **Tier 1 (`vitest run tests/harness`):**
  - Extend `tests/harness/sync-and-linters.test.ts` with lightweight contract assertions verifying `loop.yaml` `planning.branching.default_mode === "epic"`, `planning.branching.opt_in_trunk_branch === true`, `planning.build_gating` defaults, aligned `phases.build`, `telemetry.epic_state_dir` / `status_labels`, `builder.md` `workspace: inherit`, and canonical skill alignment (`loop-build`, `loop-plan`, `loop`).
- **Tier 2 / 3 (if applicable):** Not applicable (static canonical definitions validated at Tier 0/1).
