---
id: "20261212-exploration-tree-guards-and-pseudocode-harness"
mode: friction
promotion_rung: guard
affected_targets:
  - harness-rubrics
  - harness-runtime
  - harness-agents
  - repo-infra
status: approved
---

# Improve Finding: Exploration Tree (`GRAPES`), Jev Frontier Routers, All-Phase Guards & Pseudocode Harness

## Observed Evidence

- During Epic `005-loop-studio-core` `loop-design` (2026-12-11), the agent skipped loading `.agents/skills/grilling/SKILL.md`, compressed multi-branch design decisions into 4 ad-hoc questions, bypassed pausing for a hands-on verdict on the ephemeral prototype, and authored + lens-reviewed un-grilled drafts.
- Separately, during Epic `005` `loop-intent` (captured in `docs/sdlc/improve/20261211-post-pause-local-gate-freshness.md`, absorbed here), substantive post-pause edits after Round 4 were able to bypass lens review because no normalized SHA-256 freshness receipt existed.
- Duplicated Local/Distributed Gate prose across all five `loop-*.md` skills inflated skill size (`loop-build/SKILL.md` at 12.1 KB) and buried control-flow completion predicates.

## Root Cause & Promotion Rung Choice

- **Root cause:**
  1. Step 1 (`frontier_exploration`) had no persisted structured state or deterministic exit guard before Step 2 (`authoring`).
  2. No System-1 Jev rubrics existed to separate settlement judgment (`frontier-settled`), `GRAPES` activity routing (`frontier-grapes`), and strict-tree tangent placement (`place`).
  3. `policy.mjs` did not enforce phase prerequisites, open-frontier blocks, Round 1 Local Gate checkpoints, or SHA-256 freshness on publish.
  4. Procedural loops and guards in `loop*.md` were written as dense, duplicated prose instead of concise ` ```pseudo ` blocks backed by shared `harness/references/`.
- **Promoted solution (grounded in `research/jev-frontier-rubrics.md` and `research/agent-pseudocode-and-grilling-patterns.md`):**
  1. **Canonical rubrics & Jev routers:** `lenses/frontier-settled.yaml` (4-way `settledChoice`, fail-closed `evidence_grounded < 0.70`), `lenses/frontier-grapes.yaml` (6-way `grapesChoice`, 2-axis exclusions, `grounded_for_grill < 0.70` redirect), `harness/scripts/jev-frontier.mjs` (`judge`, `route`, strict-tree `priorNoulChoice` `place` diving only at `>=0.70 / >=0.65 / margin >=0.20`), and `evals/jev-frontier/cases.json`.
  2. **Ancillary scripts:** `harness/scripts/frontier.mjs` (Exploration Tree CLI supporting generic `frontier_exploration: disabled` from `loop.yaml`), `harness/scripts/gate-receipt.mjs` (normalized SHA-256 freshness receipts), wired into `lens-assemble.mjs`, `lint-artifacts.mjs`, `package.json`, and `loop.yaml`.
  3. **All-phase deterministic guards (`harness/guards/policy.mjs`):** G0 (frontier invariants), G1 (upstream approved + open frontier `DENY` + non-`disabled` `ASK`), G2 (Round 1 non-build Local Gate `ASK`), and G4 (draft/stale-receipt publish `DENY` + `gh pr create` `ASK`).
  4. **Pseudocode harness refactor & 4-tool sync:** Extracted shared ` ```pseudo ` loops into `harness/references/frontier-loop.md` and `harness/references/gate-protocol.md`, refactored all 6 `loop*` skills + `AGENTS.md`, added tangent rule to `grilling/SKILL.md`, added `## Settled Decisions` to `harness/templates/design.md`, and enforced `loop*/SKILL.md <= 16 KB` in `harness/sync/sync.mjs`.

## Verification Delta (Before vs. After)

- **Before:** Agents could skip Step 1 grilling/prototype review, publish stale post-pause edits, and read duplicated prose across 5 `loop-*` skills (`loop-build/SKILL.md`: 12.1 KB; 11 test files / 106 tests).
- **After:**
  - `loop-build/SKILL.md` reduced from 12.1 KB to 3.4 KB; all 6 `loop*` skills use concise ` ```pseudo ` flows + shared `harness/references/` and pass `SKILL.md <= 16 KB` in `harness:check`.
  - `npm run check:tier0`: 9/9 checks green (`lint:rubrics`, `lint:skills`, `lint:artifacts`, `lint:kb`, `lint:docs-truth`, `lint:secrets`, `harness:check`, `lint:biome`, `typecheck`).
  - `npm run test:tier1`: 12/12 files, 111/111 tests passing (including new `tests/harness/frontier-and-guards.test.ts` covering `disabled` mode, G0–G4 guards, Jev fail-closed/redirect/dive thresholds, and SHA-256 freshness invalidation).
