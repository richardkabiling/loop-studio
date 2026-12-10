---
id: "20261211-post-pause-local-gate-freshness"
mode: friction
promotion_rung: check
affected_targets:
  - harness-runtime
  - harness-agents
status: draft
---

# Improve Finding: Prevent Post-Pause Local Gate Shortcircuiting After Substantive Artifact Edits

## Observed Evidence

- During Epic `005-loop-studio-core` `loop-intent` (2026-12-11), Rounds 1–4 of the Local Gate completed cleanly (Round 4 returned `0` findings across all 4 intent lenses) and paused for human approval.
- At the approval pause, the maintainer added substantive new requirements to `docs/sdlc/005-loop-studio-core/intent.md`: two new root problems in `Problem & Motivation` (unguided bootstrapping and unfamiliarity with foundational harness concepts), `AC-014` (guided bootstrapping, visual module configuration, in-context explainers, and readiness nudges), and a sixth root problem + `AC-015` (generated harness/skill craft quality and pre-preview deterministic self-validation).
- Because Rounds 1–4 had already reached `hard_max_rounds: 4` (`above_hard_max_requires_human_approval: true`), the agent re-ran only deterministic linters (`lint:artifacts`, `lint:docs-truth`, `lint:secrets`) and immediately re-offered **Approve** as Option #1 without re-running the context-less lens review on the substantive edits.
- When forced to run Round 5 full lens review (`--round 5 --full --approve-extended-rounds`), `scenarios-outcomes` immediately caught **2 real `major` defects** (`R5-1`: `loop.yaml` explicit save vs. zero-file-modification on generation abort; `R5-2`: local installer conflict handling over existing `/loop-studio` skill files) that would have shipped unreviewed had the shortcircuit been accepted.
- A secondary friction also occurred earlier in the same session: when the maintainer added two new root problems to `Problem & Motivation`, the agent initially edited prose without checking whether those new problems reopened the `grilling` frontier (`AC-014` only emerged after the maintainer prompted *"these new problems did not refill frontier?"*).

## Root Cause & Promotion Rung Choice

- **Root cause:**
  1. **No deterministic artifact-freshness enforcement:** Neither `lens-assemble.mjs` nor `ticket-telemetry.mjs` records or verifies the content hash (SHA-256) of the reviewed artifact when a clean lens round completes. An agent can modify an artifact after a clean round, re-run only Tier 0 linters, and proceed to human approval and `telemetry:file-issue` / `telemetry:publish` with a stale lens review.
  2. **Round-counter conflation:** `hard_max_rounds: 4` is intended to cap autonomous churn *within a single authoring revision*, not to trap a *new human-requested revision* after an approval pause into skipping lens review.
- **Why `check` rung (+ thin skill rule):**
  - Advisory prompt wording alone failed to prevent shortcircuiting under the Round 4 cap.
  - Promoting to a **deterministic check** guarantees enforcement regardless of model behavior:
    1. **Artifact content-hash gate receipt (`harness-runtime`):** `lens-assemble.mjs review` / `route` records the normalized SHA-256 of `--artifact` (stripping only expected post-approval frontmatter keys `status` and `github_epic` / `github_issue`) in `.loop-studio/gate-state/<phase>-<slug>.json` when a round exits cleanly (`clean: true` or minor-only exit).
    2. **Pre-approval / pre-publish freshness guard (`harness-runtime`):** `ticket-telemetry.mjs` (`file-issue`, `publish`) and a lightweight `check:gate-freshness` check deterministically verify that the on-disk artifact hash matches the latest clean lens-reviewed hash—failing with exit code + exact remediation command if substantive edits occurred after the last clean lens review.
    3. **Fresh revision cycle semantics (`harness-agents`):** Update `loop-intent`, `loop-design`, and `loop-plan` skills so that (a) any substantive human edit at the approval pause starts a **fresh review pass** (resetting the revision round counter rather than treating it as Round 5+ churn), (b) adding new problems/requirements explicitly triggers a frontier-refill check before re-authoring, and (c) agents must never present `Approve` / `Approve with PR` while an artifact has unreviewed substantive edits.
- **Pruned rules (if any):** Remove any ambiguous prose implying that hitting `hard_max_rounds` after a human-initiated revision excuses skipping lens review before approval.

## Verification Delta (Before vs. After)

- **Before:** Editing `intent.md` after a clean Round 4 lens review allowed re-offering **Approve** and running `telemetry:file-issue` / `telemetry:publish` with zero deterministic detection that the artifact changed after lens review.
- **After:** Modifying any body content or EARS AC of an artifact after its last clean lens review causes `check:gate-freshness` and `ticket-telemetry.mjs` to fail deterministically until a fresh lens review pass (`review` → `jev-triage` → `route`) completes cleanly on the updated artifact hash (verified by unit tests in `tests/harness/`).
