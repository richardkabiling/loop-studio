---
name: loop
description: Entrypoint and status router for the Loop Studio SDLC harness. Use when starting a new change, checking current epic/work-item phase status, classifying a change tier, or deciding which phase skill (loop-intent, loop-design, loop-plan, loop-build, loop-improve) to run next.
---

# Loop Studio SDLC Router

**Recommended session tier:** `orchestrator` (when coordinating parallel waves/swarms) or `reasoning`.

Inspect repo state, classify the change tier, and route the user to the right phase skill.

## Workflow

1. **Inspect state (read-only):**
   - Run `npm run harness:doctor` if environment health, telemetry queue, or PR listener state is uncertain. Clearly distinguish: (a) healthy pending `.loop-studio/publish-queue/` items awaiting auto-flush (`npm run telemetry:flush`), (b) per-item remote failures (surface recorded error details and recovery options: fix auth/target and run `npm run telemetry:flush`, or inspect/discard dead-lettered entries without blocking active work), (c) tracked `.loop-studio/pending-prs/` entries awaiting merge/close reconciliation, and (d) active `.loop-studio/pr-listener/pr-*.json` entries (inspect `last_status`, `cycle_counts`, and `addressed_items`: for `timeout`, `offline_or_rate_limited`, `ready_to_merge`, or `ci_pending`/`ci_settling` within caps, surface the exact resume command `node harness/scripts/pr-listen.mjs listen --pr <N>` where `--phase`/`--target` restore from state; for `findings_review`/`findings_ci` with unresolved human items or exhausted `cycle_counts` / `escalate` items—i.e., paused or hard-stopped—surface the recorded PR findings/cap status and route directly to the phase skill's Frontier Exploration & human approval flow rather than bare polling).
   - Check active artifacts under `docs/sdlc/` and open GitHub Epics/Work Items via `gh issue list --label type:epic` (when `gh` is configured).
2. **Classify change tier (see `loop.yaml`):**
   - Check touched/planned paths against `path_floors` (`packages/schema/**`, `lenses/**`, `harness/guards/**`, `.github/workflows/**`, `templates/**` → minimum `standard`).
   - Propose one of the 4 tiers and confirm with the user:
     - `routine` / `expedited` → route directly to **`loop-build`**.
     - `standard` → route to **`loop-intent`** → **`loop-design`** (per target) → **`loop-plan`** → **`loop-build`** (per Work Item).
     - `emergency` → route directly to **`loop-build`** (tagged `tier:emergency`).
   - For harness/workflow retrospectives or friction fixes → route to **`loop-improve`**.
3. **Hand off cleanly:** State the confirmed tier, affected target(s) from `loop.yaml`, and invoke or instruct the user to run the next phase skill (`loop-intent`, `loop-design`, `loop-plan`, `loop-build`, or `loop-improve`).
