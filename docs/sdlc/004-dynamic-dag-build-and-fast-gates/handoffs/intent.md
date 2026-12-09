---
epic_id: "004"
phase: "intent"
target: "harness-agents,harness-runtime,harness-docs,repo-infra"
next_phase: "design"
---

# Phase Handoff: Intent

## Completed Artifacts

- `docs/sdlc/004-dynamic-dag-build-and-fast-gates/intent.md` (`status: approved`, `AC-001`–`AC-010`)
- GitHub Parent Epic Issue `#28` (`type:epic`, `tier:standard`): `https://github.com/richardkabiling/loop-studio/issues/28`
- Intent local-gate telemetry comment: `https://github.com/richardkabiling/loop-studio/issues/28#issuecomment-7556735229`
- Superseded unbuilt Epic 002 (`docs/sdlc/002-epic-build-gating/`, marked `status: superseded`; GitHub issues `#10`, `#12`–`#17` closed as `not planned` with cross-reference to `#28`)

## Settled Decisions

- **Implicit branching policy (`AC-005`, `AC-008`):** Any `standard` epic implicitly and quietly defaults to `epic` branch mode (`epic/<num>-<slug>`) regardless of Work Item count without grilling the maintainer about branch mode unless `trunk` is explicitly opted into (uniform branch mode per epic). Independent Work Items (standalone or fast-tier `routine`/`expedited`/`emergency` changes not belonging to an epic) implicitly use `trunk` (`wi/*` → `main`).
- **Dynamic DAG scheduling, path-ownership leasing & immediate per-WI local gates (`AC-001`, `AC-003`, `AC-006`):** Retire mandatory static wave barriers (scheduling dynamically from dependency edges while remaining compatible with legacy wave labels), enforce exclusive runtime path-ownership leases so overlapping ready Work Items never run concurrently, branch each dispatched Work Item from the latest `epic/<num>-<slug>` tip, run each Work Item's full automated local gate immediately upon authoring completion, integrate serially onto the latest `epic/<num>-<slug>` tip, and re-run deterministic Tier 0 + affected Tier 1 verification before pushing whenever `epic/<num>-<slug>` moved mid-flight.
- **Automatic incremental `epic/<num>-<slug>` pushing & divergence safety (`AC-001`, `AC-002`, `AC-004`, `AC-006`, `AC-009`):** Under approved-plan authority (or approved `loop-build <work item>` local integration), automatically push `epic/<num>-<slug>` after each passed integration (failing open with warning when offline/unauthenticated; halting further dispatch for reconciliation on non-fast-forward remote branch divergence; keeping rework strictly forward-only without force-pushing).
- **Epic-level vs. Work-Item-level gating & rework (`AC-001`–`AC-004`, `AC-006`, `AC-007`):** `loop-build <epic>` skips per-WI manual approval and per-WI PRs by default, pauses once locally with a consolidated Epic Loop Receipt before opening one consolidated Epic PR (`epic/*` → `main`), and honors explicit overrides (`approve-per-wi`, `pr-per-wi`, `auto-open-epic-pr`). `loop-build <work item>` always pauses for manual human approval; post-Epic-pause rework via `loop-build <work item>` supersedes completion state back to `in-progress`, flags affected downstream dependents for re-verification, and `loop-build <epic>` re-verifies affected downstream dependents before re-presenting the consolidated Epic Loop Receipt. Mid-DAG safety halts freeze new dispatches, preserve integrated `epic/*` work, and preserve halted/unfinished sibling worktrees for in-place reuse on resume.
- **Single-layer worktree ownership & fast concurrent local gates (`AC-010`):** Eliminate stacked workspace isolation in `agy` and Claude Code so builders operate directly inside a single orchestrator-managed Work Item worktree across all 4 tools (`agy`, Claude Code, Cursor, Codex). Run all Tier 0 checks concurrently (ordered deterministic reporting, complete failure surfacing), enable worktree-safe incremental typechecking (clean `git status`, no linter/worktree collisions), and execute multi-item System-1 triage and multi-file test-guard evaluations with bounded concurrency (zero new dependencies, exact input-order determinism, preserved fail-safe fallbacks).
- **Ticket markers, single-count closure & `main` protection (`AC-007`–`AC-009`):** Plan-authorized Work Item lifecycle markers (`in-progress`, `locally built / awaiting Epic PR`) and local-gate telemetry keep `epic`-branch tickets open until the consolidated Epic PR merges into `main` (closing Epic + linked WIs with one distributed milestone). `build` never commits/pushes directly to `main`, never force-pushes, and never auto-merges/auto-approves/auto-resolves PRs.

## Deferred Items (Non-Blocking)

- None (Round 1 4/4 Jev-settled findings resolved; Round 2 `--diff` verified clean with 0 findings across all 4 context-less intent lenses).

## Next Action

Run **`/loop-design`** for each affected target in `docs/sdlc/004-dynamic-dag-build-and-fast-gates/intent.md` (independent targets can run in parallel; note `docs/sdlc/002-epic-build-gating/design/*.md` may be used as historical reference only where still accurate):
- `node harness/scripts/context-pack.mjs --phase design --epic 004-dynamic-dag-build-and-fast-gates --target harness-agents`
- `node harness/scripts/context-pack.mjs --phase design --epic 004-dynamic-dag-build-and-fast-gates --target harness-runtime`
- `node harness/scripts/context-pack.mjs --phase design --epic 004-dynamic-dag-build-and-fast-gates --target harness-docs`
- `node harness/scripts/context-pack.mjs --phase design --epic 004-dynamic-dag-build-and-fast-gates --target repo-infra`
