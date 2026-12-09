---
epic_id: "003"
phase: "design"
target: "harness-agents"
next_phase: "plan"
---

# Phase Handoff: Design (`harness-agents`)

## Completed Artifacts

- `docs/sdlc/003-frontier-authoring-loop/design/harness-agents.md` (`status: approved`, covers `AC-001`–`AC-010`)
- `docs/sdlc/003-frontier-authoring-loop/adr/ADR-001-unified-gate-to-frontier-pipeline.md`
- `docs/sdlc/003-frontier-authoring-loop/adr/ADR-002-bounded-pr-listener-and-human-authority-guards.md`
- GitHub Parent Epic Issue `#11` (`type:epic`, `tier:standard`)

## Settled Decisions

- Clean canonical rename in `loop.yaml` (`steps: { frontier_exploration, authoring, local_gate, distributed_gate }`, `frontier_exploration_override: optional`) with zero legacy aliases, top-level `frontier_exploration` (`GRAPES`) block with ephemeral non-build `prototype` rules, and `gates.distributed` listen/cycle-cap defaults (`max_wait_seconds: 900`, `poll_interval_seconds: 30`, `settle_grace_seconds: 45`, `pr_review.max_autonomous_cycles: 2`, `stop_on_repeat_failure: 2`, `max_total_fix_pushes: 3`).
- `AGENTS.md` (<= 24 KB) and all owned `loop*` skills (<= 16 KB each) standardize on the 4-step spine, `GRAPES`, symmetric Local/Distributed Gate frontier routing, bounded post-publish listening via `node harness/scripts/pr-listen.mjs` (passing tool-safe `--timeout` budgets; `--phase`/`--target` optional on resume), and `loop/SKILL.md` status routing for `timeout`, `offline/rate-limited`, `paused`, and `hard-stopped` states.
- `harness/templates/loop-receipt.md` gains an optional Distributed Gate section with explicit `ready-to-merge (timeout)` vs. `pending (timeout)` statuses.

## Deferred Items (Non-Blocking)

- None (Round 1 resolved 3 major findings; Round 2 `--diff` verified clean with 0 findings across all 4 lenses).

## Next Action

- Run **`/loop-plan`** for Epic `003-frontier-authoring-loop` (`#11`) once all five target designs are approved: `node harness/scripts/context-pack.mjs --phase plan --epic 003-frontier-authoring-loop`.
