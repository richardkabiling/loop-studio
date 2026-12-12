---
name: loop
description: Entrypoint and status router for the Loop Studio SDLC harness. Use when starting a new change, checking current epic/work-item phase status, classifying a change tier, or deciding which phase skill (loop-intent, loop-design, loop-plan, loop-build, loop-improve) to run next.
---

# Loop Studio SDLC Router

**Recommended session tier:** `orchestrator` (parallel epic DAGs/swarms) or `reasoning`.

Inspect repo state, classify the change tier, and route to the right phase skill.

```pseudo
procedure route_loop():
  # 1. Inspect state (read-only)
  if env_or_state_uncertain:
    run("npm run harness:doctor")
  inspect_local_state([
    ".loop-studio/epic-state/*.json",     # active epics, halted WIs + worktrees, reverify_needed, push_pending/diverged, blocking PRs
    ".loop-studio/frontier/*.json",       # open Exploration Tree nodes blocking Authoring
    ".loop-studio/publish-queue/",        # healthy pending items (`npm run telemetry:flush`) vs remote failures
    ".loop-studio/pending-prs/",          # PRs awaiting merge/close reconciliation
    ".loop-studio/pr-listener/pr-*.json", # active listeners (resume via `pr-listen.mjs listen --pr <N>` or route findings)
    "docs/sdlc/",                         # active phase artifacts
  ])
  if gh_configured: run("gh issue list --label type:epic")

  # 2. Classify change tier (see loop.yaml path_floors -> min_tier: standard)
  tier = classify_and_confirm_tier(touched_paths, loop_yaml.path_floors)

  # 3. Route cleanly
  switch tier:
    case "routine" | "expedited":
      return handoff("loop-build <work item>", branch_mode="trunk")
    case "emergency":
      return handoff("loop-build <work item>", branch_mode="trunk", label="tier:emergency")
    case "standard":
      return handoff(next_incomplete_phase(["loop-intent", "loop-design", "loop-plan", "loop-build <epic>"]))
    case "improve":
      return handoff("loop-improve")
```
