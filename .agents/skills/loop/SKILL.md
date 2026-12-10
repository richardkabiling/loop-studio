---
name: loop
description: Entrypoint and status router for the Loop Studio SDLC harness. Use when starting a new change, checking current epic/work-item phase status, classifying a change tier, or deciding which phase skill (loop-intent, loop-design, loop-plan, loop-build, loop-improve) to run next.
---

# Loop Studio SDLC Router

**Recommended session tier:** `orchestrator` (when coordinating parallel epic DAGs/swarms) or `reasoning`.

Inspect repo state, classify the change tier, and route the user to the right phase skill.

## Workflow

1. **Inspect state (read-only):**
   - Run `npm run harness:doctor` if environment health, epic DAG state, telemetry queue, or PR listener state is uncertain. Clearly distinguish:
     - (a) `.loop-studio/epic-state/*.json`: active epics, halted WIs (preserved worktree path + halt reason), `reverify_needed` WIs (prompt `loop-build <epic>` before opening the Epic PR), `push_pending` vs. `diverged` remote `epic/*` status, and any open blocking PRs under `--pr-per-wi` / opt-in `trunk` mode (listing blocking PR numbers, blocked downstream/lease-overlapping WIs, and resume command `loop-build <epic>` once merged);
     - (b) healthy pending `.loop-studio/publish-queue/` items awaiting auto-flush (`npm run telemetry:flush`) vs. per-item remote failures (surface recorded error details and recovery options without blocking active work);
     - (c) tracked `.loop-studio/pending-prs/` entries awaiting merge/close reconciliation; and
     - (d) active `.loop-studio/pr-listener/pr-*.json` entries (`last_status`, `cycle_counts`, `addressed_items`: for `timeout`, `offline_or_rate_limited`, `ready_to_merge`, or `ci_pending`/`ci_settling` within caps, surface `node harness/scripts/pr-listen.mjs listen --pr <N>`; for `findings_review`/`findings_ci` with unresolved human items or exhausted caps/`escalate`, surface recorded findings and route to the phase skill's Frontier Exploration & human approval flow).
   - Check active artifacts under `docs/sdlc/` and open GitHub Epics/Work Items via `gh issue list --label type:epic` (when `gh` is configured).
2. **Classify change tier (see `loop.yaml`):**
   - Check touched/planned paths against `path_floors` (`packages/schema/**`, `lenses/**`, `harness/guards/**`, `.github/workflows/**`, `templates/**` → minimum `standard`).
   - Propose one of the 4 tiers and confirm with the user:
     - `routine` / `expedited` → route directly to **`loop-build <work item>`** (implicit `trunk` `wi/*` → `main`).
     - `standard` → route to **`loop-intent`** → **`loop-design`** (per target) → **`loop-plan`** (implicitly defaults to `branch_mode: epic`) → **`loop-build <epic>`** (or **`loop-build <work item>`** for a single WI or post-rejection rework).
     - `emergency` → route directly to **`loop-build <work item>`** (tagged `tier:emergency`, implicit `trunk`).
   - For harness/workflow retrospectives or friction fixes → route to **`loop-improve`**.
3. **Hand off cleanly:** State the confirmed tier, affected target(s) from `loop.yaml`, and invoke or instruct the user to run the next phase skill (`loop-intent`, `loop-design`, `loop-plan`, `loop-build`, or `loop-improve`).
