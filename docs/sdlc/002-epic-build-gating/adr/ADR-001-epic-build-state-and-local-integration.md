# ADR-001: Shared Epic Build State, Squash Local Integration & Rework Re-Verification

- **Status:** Accepted (Epic `#10` — `002-epic-build-gating`)
- **Date:** 2026-12-09
- **Intent Refs:** `AC-001`, `AC-002`, `AC-003`, `AC-004`, `AC-005`, `AC-006`, `AC-009`, `AC-010`

## Context

Defaulting standard epics to epic branching (`epic/<num>-<slug>`) and executing multi-Work-Item epics autonomously via `loop-build <epic>` introduces mutable execution state that spans multiple Work Items, parallel git worktrees, mid-epic safety halts, manual single-Work-Item interventions (`loop-build <work item>`), and end-of-epic rejection/rework cycles.

Committed plan artifacts (`docs/sdlc/<epic>/work-items.json`) must remain clean and conflict-free, while runtime execution state must survive worktree removal, offline sessions, and cross-tool switches (`agy`, Claude Code, Cursor, Codex) without introducing a database, background daemon, or hosted orchestrator. Additionally, local integration of passed Work Items onto `epic/<num>-<slug>` must keep history clean, isolate merge conflicts safely, re-verify affected downstream Work Items after rework, and enforce that `build` never commits or pushes directly to `main`.

## Decision

1. **Immutable plan manifest vs. shared git-common-dir runtime state (`.loop-studio/epic-state/<epic-id>.json`):**
   - `docs/sdlc/<epic>/work-items.json` remains strictly immutable as the human-approved plan manifest (only `#TBD` -> `#<num>` issue-filing placeholders may be patched per Epic 001).
   - Mutable per-epic build state lives in a single JSON state file per epic under the repository's shared git common directory (`.loop-studio/epic-state/<epic-id>.json`, gitignored alongside `.loop-studio/publish-queue/` and `.loop-studio/pending-prs/`), accessed through a cohesive deterministic Node CLI (`harness/scripts/epic-build-state.mjs`).
   - All writes to `.loop-studio/epic-state/<epic-id>.json` serialize behind a per-epic lock with stale-lock recovery and atomic temp-file + rename replacement, ensuring parallel `wi/*` worktrees never race or corrupt state.
   - Each Work Item entry tracks: lifecycle status (`pending` | `in_progress` | `built_local` | `pr_open` | `halted` | `reverify_needed` | `merged`), active worktree/branch ref (when unmerged/halted), integrated commit SHA on `epic/<num>-<slug>`, latest local-gate summary (deterministic checks, lens rounds/dispositions, semantic guard warnings, deferred items), and last halt/rework reason.
   - On missing state (e.g., fresh clone), `init` seeds from `work-items.json` and reconciles any already-integrated Work Items detectable from `epic/<num>-<slug>` commit trailers or closed/merged GitHub state, presenting the detected resume plan before executing.

2. **Single-commit squash local integration onto `epic/<num>-<slug>` (portable orchestrator-owned worktrees & forward-only rework):**
   - Across all four tools (`agy`, Claude Code, Cursor, Codex), the `loop-build` orchestrator explicitly creates and owns each isolated `git worktree` checkout on branch `wi/<num>-<slug>` branched from its plan-declared parent (`epic/<num>-<slug>` by default, or `main` in opt-in `trunk` mode) and runs `builder` with `workspace: inherit` inside that worktree path—avoiding tool-divergent isolation (`agy` `share` deletion on `swarm kill`, Claude `isolation: worktree` auto-branching from wrong `HEAD`).
   - When skipping per-Work-Item PRs on an epic branch, the orchestrator serializes integration of each passed Work Item onto a clean `epic/<num>-<slug>` checkout via squash integration producing one structured commit per Work Item (`<type>(<target>): <title> (<WI-id>, #<wi-num>)`).
   - On merge conflict, integration aborts cleanly on `epic/<num>-<slug>`, marks the Work Item `halted`, and leaves the `wi/*` worktree completely intact for human inspection while preserving previously integrated siblings on `epic/<num>-<slug>`.
   - Reworking a previously integrated Work Item branches a fresh `wi/<num>-<slug>` off current `epic/<num>-<slug>` and integrates a forward rework commit—never rewriting or force-pushing shared history.

3. **DAG-driven downstream re-verification on rework:**
   - When a previously completed (`built_local`) Work Item transitions back to `in_progress` for rework (or after end-of-epic receipt rejection), `epic-build-state.mjs` walks transitive downstream dependents in `work-items.json`'s `depends_on[]` graph and marks every already-integrated downstream Work Item as `reverify_needed`.
   - Before the consolidated Epic Loop Receipt can be presented, all `reverify_needed` downstream Work Items must pass their declared `verify_command`s plus full `npm run check:tier0` against updated `epic/<num>-<slug>` HEAD. Any downstream Work Item whose re-verification fails transitions back to `in_progress` (reopened for remediation, with its GitHub status marker reverted accordingly) and blocks Epic PR creation until resolved.

4. **Deterministic `main`-commit and `main`-push guard enforcement (`AC-009`):**
   - Extend `harness/guards/policy.mjs` (enforced across all four tools) and `.githooks/pre-commit` to deny direct `git commit`, `git merge`, `git cherry-pick`, and unqualified `git push` when `LOOP_PHASE=build` and `HEAD` (or a `git -C <dir>` / chained switch target) is `main`, and extend `.githooks/pre-push` to inspect pushed remote refs (`refs/heads/main`) in addition to local `HEAD` during `LOOP_PHASE=build` (with `loop-build` passing `LOOP_PHASE=build` inline on every build git command).

## Alternatives Considered

- **Mutating `docs/sdlc/<epic>/work-items.json` with runtime status:** Rejected because parallel worktrees would create merge conflicts and noisy runtime diffs on `epic/<num>-<slug>`.
- **GitHub-only state tracking (no local state file):** Rejected because offline execution, mid-epic halt preservation, rework downstream DAG invalidation, and compact consolidated Epic Loop Receipt aggregation cannot rely on live GitHub API availability.
- **Non-fast-forward merge commits (`git merge --no-ff`) per Work Item:** Rejected because raw WIP commit noise clutters `epic/<num>-<slug>` inspection and diverges from `loop.yaml` `merge_strategy: squash`.

## Consequences

- `loop-build <epic>` and `loop-build <work item>` share one deterministic, offline-capable resume and receipt-aggregation seam across all four coding agents.
- Mid-epic halts and end-of-epic rejections never lose completed sibling work or discard unmerged worktrees.
- Direct commits and pushes to `main` during `build` are blocked deterministically in both tool guards and local git hooks.
