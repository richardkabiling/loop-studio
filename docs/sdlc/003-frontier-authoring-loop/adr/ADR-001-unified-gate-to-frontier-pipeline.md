# ADR-001: Canonical Frontier-Exploration Spine & Symmetric Gate-to-Frontier Transformation

- **Status:** Accepted (Epic `#11` — `003-frontier-authoring-loop`)
- **Date:** 2026-12-09
- **Intent Refs:** `AC-001`, `AC-002`, `AC-003`, `AC-005`, `AC-009`

## Context

Loop Studio previously named its uniform per-phase steps `grill -> write -> local gate -> distributed gate` in `loop.yaml`, `AGENTS.md`, phase skills, and `LOOP.html`, and treated `local gate` findings and `distributed gate` findings asymmetrically. Two structural decisions affect canonical config, rubrics, and runtime interfaces and are costly to change later:

1. **Canonical step keys in `loop.yaml`:** Whether to keep legacy `grill`/`write` keys with aliases or migrate cleanly to `frontier_exploration`/`authoring` plus a declarative `GRAPES` catalog.
2. **Formalizing how findings from both gates enter the Frontier:** Whether deterministic CI failures and semantic PR review critiques should share a single rigid triage mechanism or mirror Local Gate's split between deterministic checks and semantic review triage while converging on one formal Frontier contract.

## Decision

1. **Clean canonical rename in `loop.yaml` (zero legacy aliases):**
   - Rename `phases.<phase>.steps` keys across all five phases (`intent`, `design`, `plan`, `build`, `improve`) from `{ grill, write, local_gate, distributed_gate }` to `{ frontier_exploration, authoring, local_gate, distributed_gate }`, and rename `change_tiers.<tier>.grill_override` to `frontier_exploration_override`.
   - Add a declarative top-level `frontier_exploration:` block in `loop.yaml` defining the six **`GRAPES`** activities (`scout`, `assess`, `grill`, `research`, `explore`, `prototype`) and encoding the ephemeral non-build `prototype` boundary (artifacts never persist as phase deliverables or enter `spec/*` PRs).
   - Zero existing runtime scripts read the old `grill`/`write` keys, so a clean break avoids permanent dual-key schema drift across `loop.yaml`, skills, and linters.

2. **Symmetric Gate-to-Frontier transformation preserving the deterministic vs. semantic split:**
   - Local Gate and Distributed Gate findings are **never combined in the same pass** (a failed Local Gate never publishes to Distributed Gate). Instead, both gates obey the exact same two-lane discipline and converge on a single formal **`frontier_plan`** contract:
     - **Deterministic failure lane (bypasses `jev-triage.mjs`):** Failing Local Tier 0/1 checks and failing Distributed GitHub Actions/CI checks are already deterministically confirmed defects. They enter `frontier_plan` directly as clear `fix` or factual `verify` items (or `escalate` if resolving them contradicts an approved upstream spec), governed by `gates.defaults` (local) or `gates.distributed.ci` (distributed).
     - **Semantic review lane (`jev-triage.mjs` + `lens-assemble.mjs route`):** Local `lens-reviewer` critiques always run through `jev-triage.mjs --dedupe` and `lens-assemble.mjs route` (with `triage-judge` hard fallback). Distributed PR review comments/reviews/threads may invoke the **same** `jev-triage.mjs` + `lens-assemble.mjs route` pipeline **on a case-by-case basis** (e.g., multi-comment review batches or nuanced critiques) using the normalized finding contract emitted by `pr-listen.mjs`, with one deterministic post-route safety rule: human PR review findings routed to `drop` are promoted to `escalate` so human feedback is never silently dropped (while `pr-listen.mjs` conservatively tags all external PR comments as human-priority until bot-vs-human differentiation is enabled per ADR-002).
   - **Formal `frontier_plan` projection:** `lens-assemble.mjs route` projects settled dispositions orthogonally onto `(disposition, readiness)` action buckets—`fix` -> `readiness: clear` -> direct `authoring`; `verify` -> `readiness: unsettled` -> autonomous `GRAPES` (`Explore`/`Research`/`Prototype`); `escalate` -> `readiness: unsettled` -> `Scout`/`Assess` prep + human `Grill`; `defer`/`drop` -> `readiness: settled` -> non-blocking tracking—and computes the distributed-gate batch execution verdict (`drop_defer_only` | `autonomous_fix` | `human_pause_mixed` | `hard_stop`).

3. **Rubric key stability (`lenses/`):**
   - Preserve all existing axis IDs (`validity`, `severity`, `deferrability`, `resolution`), value keys (`fix_here`, `verify_or_spike`, `escalate_upstream`, etc.), and `routing_rules` in `lenses/triage.yaml` and `lenses/axis-*.yaml` to protect Jev calibration and existing contract tests; update only prose `action`/`description` fields to reflect Frontier Exploration (`GRAPES`), Authoring, and the human PR review non-drop rule.

## Alternatives Considered

- **Keeping legacy `grill`/`write` aliases in `loop.yaml`:** Rejected because zero scripts depend on those keys and dual keys complicate schema validation and four-tool documentation truth.
- **Forcing deterministic CI test failures through `jev-triage.mjs`:** Rejected because probabilistic critique triage adds latency, cost, and false-drop risk to deterministic unit-test or linter failures that are already verified facts.
- **Ad-hoc prose-only distributed-gate triage with no shared `frontier_plan` contract:** Rejected because it reintroduces asymmetry between local and distributed gates and leaves human-comment non-drop enforcement purely prompt-driven.

## Consequences

- Every phase and both gates share one unambiguous vocabulary (`frontier exploration`, `GRAPES`, `authoring`, `local gate`, `distributed gate`) and one formal `frontier_plan` projection.
- Existing Jev System-1 triage formulations and rubric schemas remain 100% backward-compatible with zero new lenses.
