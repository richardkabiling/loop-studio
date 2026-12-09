---
epic_id: "004"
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
status: approved
---

# Design: Harness Canonical Definitions, Skills & Templates (`harness-agents`)

## Intent Traceability

| AC ID | How This Target Satisfies It |
| :--- | :--- |
| `AC-001` | `loop-build` (`SKILL.md`) dispatches `loop-build <epic>` through `epic-build.mjs` dynamic DAG scheduling and path-ownership leasing, enforces immediate per-WI automated local gates without sibling barriers or per-WI pauses/PRs, integrates serially onto `epic/<num>-<slug>`, re-verifies moved tips, and triggers incremental pushes. |
| `AC-002` | `loop-build` pauses once at epic completion with `harness/templates/loop-receipt.md`'s consolidated Epic roll-up before opening the single `epic/*` → `main` PR (unless explicitly overridden), and defines post-rejection `loop-build <work item>` rework + forward-only integration + `loop-build <epic>` downstream re-verification. |
| `AC-003` | `loop.yaml` and `loop-build` standardize invocation overrides (`--approve-per-wi`, `--pr-per-wi`, `--auto-open-epic-pr`) and opt-in `trunk` handling while preserving dynamic DAG + lease scheduling and pausing cleanly for unmerged dependent/lease-overlapping PRs. |
| `AC-004` | `loop-build <work item>` always pauses for manual human approval before integrating/pushing (`Approve` serial squash + incremental push on `epic/*`, `Approve with PR` `wi/*` → `epic/*`, `trunk` PR-only onto `main`, Reject keeps isolated worktree + `status:in-progress`). |
| `AC-005` | `loop.yaml` (`planning.branching.default_mode: epic`) and `loop-plan` / `harness/templates/plan.md` quietly default `standard` epics to `epic` without grilling branch mode unless `trunk` is requested, default independent/fast-tier builds to `trunk`, and target PRs to their parent branch. |
| `AC-006` | `loop-build` defines immediate halt handling on safety boundaries (freezing new dispatches, leaving integrated `epic/*` intact, preserving halted/unfinished sibling worktrees), in-place worktree reuse on resume, and non-blocking guard `warn` recording. |
| `AC-007` | `loop-build` invokes `ticket-telemetry.mjs status` (`in_progress`, `awaiting_epic_pr`), emits `plan_authorized` local-gate telemetry for autonomous epic WIs, uses `Relates to #<wi>` on `wi-to-epic` PRs and `Closes #<epic>, Closes #<wi>...` on `epic-to-main`, and relies on `pr-listen.mjs` reconciliation. |
| `AC-008` | `loop.yaml`, `AGENTS.md`, and `loop-build` keep `routine`, `expedited`, and `emergency` builds implicitly on `trunk` (`wi/*` → `main`) with manual local approval, PR + CI, and `path_floors` escalation intact. |
| `AC-009` | `AGENTS.md`, `loop-build`, and `harness/agents/builder.md` enforce inline `LOOP_PHASE=build` on git commands, forbid direct `main` commits/pushes, forbid force-pushes/rewrites, and gate remote pushes and PR merges cleanly. |
| `AC-010` | `harness/agents/builder.md` switches `workspace: inherit` so orchestrator worktrees are the single isolation layer across all 4 tools; `loop.yaml` configures `triage_cascade.concurrency` and `system1_guards.test_guard.concurrency` (default `4`); `loop` routes both epic and WI builds and inspects `epic-state`. |

## Proportionality & Scope

- **In scope:**
  - `loop.yaml`: implicit `planning.branching.default_mode: epic`, `planning.build_gating` defaults/overrides, `telemetry.epic_state_dir` & `status_labels`, `triage_cascade.concurrency: 4`, `system1_guards.test_guard.concurrency: 4`, and `phases.build` wording alignment.
  - `AGENTS.md`: concise planning/branching, dynamic DAG, single-layer worktree, fast local gate, and `epic-build.mjs` / `telemetry:status` command table updates (preserving strict `<24 KB` root budget).
  - `.agents/skills/loop-build/SKILL.md`, `.agents/skills/loop-plan/SKILL.md`, `.agents/skills/loop/SKILL.md`: unified epic vs. WI vs. fast-tier orchestration, quiet `epic` branch default, retiring mandatory wave barriers, single-layer worktree dispatch across all 4 tools, and `doctor`/state routing (preserving `<16 KB` per-skill cap).
  - `harness/agents/builder.md` (`workspace: inherit`, explicit worktree path & owned-path rules), `harness/templates/plan.md` (`branch_mode: epic` default, DAG `depends_on[]` + `owned_paths[]` replacing mandatory waves), and `harness/templates/loop-receipt.md` (consolidated Epic roll-up table, push state, guard warnings).
- **Explicitly out of scope:**
  - Changing `loop-intent`, `loop-design`, or `loop-improve` phase gating rules, or relaxing `path_floors`.
  - Editing compiled outputs (`.claude/`, `.cursor/`, `.codex/`, `harness/generated/`) directly instead of canonical sources + `npm run harness:sync`.
  - Hardcoding provider-specific model IDs inside skills or agent prompts (must stay abstract via `loop.yaml` model tiers).

## Interfaces, Contracts & Boundaries

### 1. Declarative Configuration (`loop.yaml`)

- **Branching & Build Gating:**
  - `planning.branching.default_mode: epic`, keeping `opt_in_trunk_branch: true`, `spec_pr_prefix: spec/`, `work_item_prefix: wi/`, `epic_prefix: epic/`, `merge_strategy: squash`.
  - `planning.build_gating`: documents default `epic_auto_local_gate: true`, `work_item_manual_gate: true`, `consolidated_epic_pr_pause: true`, `incremental_epic_push: true`, and canonical override flags (`--approve-per-wi`, `--pr-per-wi`, `--auto-open-epic-pr`).
  - `phases.build.artifact`: `"Branch epic/<num>-<slug> -> PR to main (epic default) | PR on wi/<issue-num>-<slug> (WI / fast-tier / opt-in trunk)"`.
- **Telemetry & Epic State:**
  - `telemetry.epic_state_dir: .loop-studio/epic-state` (git-common-dir relative) and `telemetry.status_labels` (`in_progress: status:in-progress`, `awaiting_epic_pr: status:awaiting-epic-pr`).
- **System-1 Bounded Concurrency:**
  - `triage_cascade.concurrency: 4` and `system1_guards.test_guard.concurrency: 4` (zero new dependencies; overridable on CLI).

### 2. Planning & Routing Skills (`loop-plan`, `loop`, `harness/templates/plan.md`)

- **`loop-plan` & `plan.md`:**
  - Quietly defaults every `standard` epic to `branch_mode: epic` (`epic_branch: "epic/<epic-num>-<slug>"`) regardless of Work Item count; never grills the maintainer about branch mode unless they explicitly request `trunk`.
  - Replaces mandatory wave-barrier planning (`## Execution Waves`) with a dependency-graph section (`## Dependency Graph & Owned Paths`) capturing `depends_on[]` edges, disjoint-when-concurrent `owned_paths[]`, and `verify_command` per WI. Legacy `wave` numbers remain optional informational metadata only.
- **`loop` (entrypoint router):**
  - Routes `standard` epics to `loop-build <epic>` (or `loop-build <work item>` when targeting a single WI) and inspects `.loop-studio/epic-state/` alongside queues and listeners during status/resume checks.

### 3. Build Skill & Builder Contract (`loop-build`, `harness/agents/builder.md`, `loop-receipt.md`)

- **Invocation Modes & Overrides (`loop-build`):**
  - **Epic mode (`loop-build <epic>`):** Initializes/resumes via `epic-build.mjs init`, creates `epic/<num>-<slug>` off `main` if absent, loops `next` → `claim` → `ticket-telemetry.mjs status --state in_progress` → `builder` dispatch inside the claimed worktree → immediate automated local gate (concurrent `check:tier0`, target `tier1`, applicable semantic diff guards, context-less lens review + bounded-concurrency Jev triage, autonomous `minor` fixes and conditional Rounds 2–4) → `epic-build.mjs integrate` (squash + moved-tip re-verify + incremental `epic/*` push) → strictly **after** integration succeeds, `ticket-telemetry.mjs publish --approval-status plan_authorized` + `ticket-telemetry.mjs status --state awaiting_epic_pr` (so halted or failed WIs never publish completion telemetry).
  - **Override modes:** Supports `--approve-per-wi` (pauses for human approval after each WI's local gate), `--pr-per-wi` (opens `wi/*` → parent PRs for non-overlapping ready WIs and pauses cleanly when remaining WIs depend on or lease-overlap with unmerged PRs, or before the consolidated Epic Loop Receipt until all open `wi/*` → `epic/*` PRs are human-merged), and `--auto-open-epic-pr` (opens consolidated `epic/*` → `main` PR without local pre-PR pause). Whenever `--pr-per-wi` or an opt-in `trunk` epic pauses on unmerged PRs, `loop-build` (and `loop` status) lists the open blocking PR numbers, blocked downstream/lease-overlapping WIs (or pending Epic Receipt), how unmerged `CLOSED` PRs revert to `in_progress`, and the exact fresh-session resume command (`loop-build <epic>`) once human merges complete.
  - **Work-Item mode (`loop-build <work item>`):** Claims single worktree off latest parent tip (`epic/<num>-<slug>` or `main`)—or reuses a preserved `halted` worktree in place unless `--reset` is explicitly requested—runs full automated local gate, and **always** pauses for human approval (`Approve` / `Approve with PR` / `Reject`). On `epic/<num>-<slug>`, `Approve` integrates serially and pushes `epic/*` incrementally, while `Approve with PR` opens `wi/*` → `epic/<num>-<slug>`; on `trunk` mode (`wi/*` → `main`), PR-less local integration onto `main` is disallowed so approval routes solely to opening a `wi/*` → `main` PR. Reworking an already-completed WI supersedes state via `epic-build.mjs transition` (marking transitive downstream dependents `reverify_needed`); post-rework receipts and `loop` status surface any `reverify_needed` WIs and explicitly prompt `loop-build <epic>` next so fresh sessions run downstream re-verification before opening the Epic PR.
  - **Fast-tier mode (`routine`, `expedited`, `emergency`):** Implicitly uses `trunk` (`wi/*` → `main`), enforces `path_floors`, requires manual local approval + PR + CI + `pr-listen.mjs`.
- **Four-Tool Single-Layer `builder` Contract (`harness/agents/builder.md`):**
  - Frontmatter sets `workspace: inherit` (removing stacked `isolation: worktree` / `workspace: "share"`).
  - Prompt contract requires operating strictly inside the orchestrator-provided worktree directory and `owned_paths[]` without creating nested branches or worktrees; in `agy`, orchestrator dispatches `builder` via `swarm` (`workspace: "inherit"`) and keeps `builder` alive until WI integration completes (or preserves on halt), while `lens-reviewer`/`triage-judge` continue `kill`ing after each round.
  - `LOOP_WORKTREE_ROOT`, `LOOP_OWNED_PATHS`, and `LOOP_PROTECT_TESTS=1` are treated as best-effort hook hints where supported by the runtime; cross-tool parity across `agy`, Claude Code, Cursor, and Codex relies on inline `LOOP_PHASE=build` on git commands, `.loop-studio/epic-state/` + `cwd`/payload fallback in `hook-adapter.mjs`, explicit worktree path + `owned_paths[]` scope in the `builder` dispatch brief, and `epic-build.mjs integrate`'s deterministic `git diff` backstop.
- **Consolidated Epic Loop Receipt (`harness/templates/loop-receipt.md`):**
  - Adds a compact Epic Roll-Up section listing per-WI status, integrated SHA, local-gate summary, guard `warn`s, deferred items, `epic/<num>-<slug>` push state (`pushed` / `push_pending` / `diverged`), and unambiguous stop prompt (**Approve** to ensure `epic/*` is pushed and open `epic/*` → `main` PR—or pause cleanly before `gh pr create` with the exact push/PR recovery command if `push_pending`/offline—vs. **Reject / Request changes** to rework via `loop-build <work item>`).

### 4. Root Agent Guide (`AGENTS.md`)

- Updates **Planning & Branching** (`epic` implicit default on `standard` epics, `trunk` on independent/fast-tier WIs, dynamic DAG + path leasing, incremental `epic/*` push, Epic vs. WI gating), **Symmetric Gate & Worktree Rules** (single-layer orchestrator worktrees, concurrent Tier 0 + incremental `tsc` + bounded-concurrency Jev), and **Key Commands** (`build:epic`, `telemetry:status`) while keeping total file size well below the 24,000-byte cap (currently 11.3 KB).

## Failure Modes, Safety & Recovery

- **Prompt/Instruction Bloat:** Progressive disclosure keeps detailed step-by-step build/plan orchestration in `.agents/skills/loop-build/` and `loop-plan/` (<16 KB each) and concise policy invariants in `AGENTS.md` (<24 KB).
- **Mid-DAG Halt & Recovery UX:** On any safety stop (retry cap, `escalate`, Round 5+, guard `block`, conflict, re-verify failure, out-of-scope edit), `loop-build` presents the exact halted WI, preserved worktree path, already-pushed `epic/*` state, and in-place resume command (`loop-build <epic>` or `loop-build <work item>`). On `diverged` (non-fast-forward push rejection), `loop-build` explicitly instructs the maintainer to reconcile local and remote `epic/<num>-<slug>` without force-pushing before resuming `loop-build <epic>`. On `Approve` at the consolidated Epic Loop Receipt while `push_pending` or offline, `loop-build` pauses cleanly before `gh pr create` with the exact push + PR recovery command once connectivity returns.
- **Unambiguous Human Gates:** `loop-build <work item>`, Epic pre-PR pause (unless `--auto-open-epic-pr`), fast-tier builds, and Round 5+ / `escalate` events all stop with explicit options; agents never merge, approve, resolve threads, or force-push.
- **Four-Tool Drift:** All compiled tool adapters regenerate solely via `npm run harness:sync` and are verified by `npm run harness:check`.

## Hard-to-Reverse Decisions (ADRs)

- [ADR-001: Epic DAG State, Path Leasing, Single-Layer Worktrees & Incremental Integration](../adr/ADR-001-epic-dag-state-leasing-and-incremental-integration.md)
- [ADR-002: Epic Lifecycle Markers, Plan-Authorized Telemetry & PR Reconciliation](../adr/ADR-002-epic-lifecycle-markers-and-pr-reconciliation.md)
- [ADR-003: Fast Local Gates — Concurrent Ordered Tier 0, Worktree-Safe Incremental Typecheck & Bounded-Concurrency System-1](../adr/ADR-003-fast-local-gates-and-bounded-concurrency.md)

## Verification Strategy (Tier 0–3)

- **Tier 0:** `npm run lint:skills` (16 KB cap, frontmatter, relative links), `npm run harness:check` (<24 KB `AGENTS.md` cap, zero drift across `.agents/`, `.claude/`, `.cursor/`, `.codex/`, `harness/generated/`), and `npm run lint:docs-truth`.
- **Tier 1:** Vitest contract checks in `tests/harness` asserting `builder` emits `workspace: "inherit"` in `agy-swarm.json` and omits `isolation: worktree` in `.claude/agents/builder.md`, plus `loop.yaml` schema/routing expectations.
- **Tier 2 / 3 (if applicable):** Manual/optional skill evals only (`tier3_evals_auto_run: false`).
