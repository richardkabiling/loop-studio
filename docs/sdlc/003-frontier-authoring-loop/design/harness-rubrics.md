---
epic_id: "003"
target: "harness-rubrics"
intent_ref: "../intent.md"
ac_ids:
  - AC-001
  - AC-002
  - AC-003
  - AC-009
status: approved
---

# Design: Harness Review Rubrics & Schema (`harness-rubrics`)

## Intent Traceability

| AC ID | How This Target Satisfies It |
| :--- | :--- |
| `AC-001` | Aligns triage rubric action language with the canonical `frontier exploration` (`GRAPES`) and `authoring` terminology (replacing the legacy "Re-grill stakeholders" phrasing in `lenses/triage.yaml`). |
| `AC-002` | Aligns `lenses/triage.yaml` disposition actions and `lenses/axis-resolution.yaml` value descriptions with the orthogonal frontier model—distinguishing direct `authoring` (`fix`) from targeted factual/empirical `GRAPES` exploration (`verify`) and human `Grill` / upstream phase reopening (`escalate`). |
| `AC-003` | Encodes symmetric Local Gate and Distributed Gate semantics in `lenses/triage.yaml`, explicitly noting under `drop` that human PR review findings/comments at Distributed Gate are never silently dropped (promoting to `escalate` instead; per [ADR-002](../adr/ADR-002-bounded-pr-listener-and-human-authority-guards.md), `pr-listen.mjs` conservatively treats external PR comments as human-priority until bot differentiation is added). |
| `AC-009` | Keeps `lenses/` schema-valid, concise, and terminology-consistent with `loop.yaml` and `AGENTS.md` without altering axis IDs, value keys, `routing_rules`, or Jev System-1 calibration. |

## Proportionality & Scope

- **In scope:**
  - **Targeted prose alignment in `lenses/triage.yaml`:** Update `dispositions[].action` text for `fix`, `verify`, `escalate`, and `drop` so both System-1 Jev (`jev-triage.mjs`) and System-2 `triage-judge` speak the canonical Frontier Exploration (`GRAPES`) / Authoring language and reflect symmetric local/distributed gate handling plus the human PR review non-drop invariant (`AC-003`, `AC-005`).
  - **Targeted prose alignment in `lenses/axis-resolution.yaml`:** Refine the `purpose` and value `description` prose for `fix_here`, `verify_or_spike`, and `escalate_upstream` to align cleanly with Authoring vs. factual `GRAPES` (`Explore`/`Research`/`Prototype`) vs. human `Grill` / upstream phase reopening—without altering any key names.
- **Explicitly out of scope:**
  - Changing `lenses/lens-review.schema.yaml`, adding or renaming axis IDs (`validity`, `severity`, `deferrability`, `resolution`), changing axis value keys, or altering `routing_rules` in `lenses/triage.yaml`.
  - Adding new lenses or modifying unrelated product/phase lenses (all existing phase and target lenses already contain zero legacy 4-step terminology, and adding new lenses would add token overhead and orphan/overlap risk without solving a gap).
  - Embedding runtime scripts, prompt templates, or executable code inside `lenses/` (preserving pure declarative policy data).

## Interfaces, Contracts & Boundaries

### 1. Stable Triage Axis & Routing Contract (`lenses/triage.yaml`, `lenses/axis-resolution.yaml`)
- Because `harness/scripts/jev-triage.mjs` dynamically constructs Jev `Choice` questions 1:1 from `lenses/axis-*.yaml` and routes answers via `lenses/triage.yaml`, **all structural identifiers remain strictly frozen**:
  - `axes`: `[validity, severity, deferrability, resolution]`
  - `dispositions[].key`: `fix`, `verify`, `escalate`, `defer`, `drop`
  - `axis-resolution.yaml` value keys: `fix_here`, `verify_or_spike`, `escalate_upstream`
  - `routing_rules`: unchanged deterministic rule table.
- **Canonical prose alignment:**
  - `fix` (`fix_here`): Confirmed and unambiguous; skip unnecessary exploration and proceed directly to **Authoring** in the current phase (`intent`, `design`, `plan`, `build`, or `improve`).
  - `verify` (`verify_or_spike`): Unconfirmed defect, unknown repo truth, or empirical risk; enter **Frontier Exploration** using only the needed factual/empirical `GRAPES` activities (`Explore`, `Research`, or ephemeral `Prototype`) before authoring.
  - `escalate` (`escalate_upstream`): Missing stakeholder decision, scope/tradeoff ambiguity, substantive `spec/*` change, or upstream artifact contradiction; enter **Frontier Exploration** (`Scout`/`Assess` prep followed by human `Grill`) or reopen an earlier phase.
  - `defer`: Carry forward as an open item for a later phase or track as a non-blocking follow-up.
  - `drop`: Discard and log for `loop-improve` lens calibration (never silently applied to human PR review findings/comments at Distributed Gate; those promote to `escalate` so automated bot findings can still resolve cleanly to `drop` whenever bot-vs-human actor differentiation is active, while `pr-listen.mjs` conservatively tags all external PR comments as human-priority in this iteration per [ADR-002](../adr/ADR-002-bounded-pr-listener-and-human-authority-guards.md)).

### 2. Zero Lateral Overlap & Token Discipline
- No new lenses or rubric fields are introduced; total YAML footprint changes by only a few words while keeping `lenses/lens-review.schema.yaml` (`additionalProperties: false`) satisfied.

## Failure Modes, Safety & Recovery

| Failure Mode | Mitigation |
| :--- | :--- |
| **Schema or referential integrity break in `lenses/`** | Validated fail-closed at Tier 0 by `npm run lint:rubrics` (Ajv 2020 `additionalProperties: false`, zero-orphan check, axis/disposition/routing ref integrity). |
| **Unintended drift in Jev System-1 triage calibration** | Axis IDs, value keys, `routing_rules`, and `validity`/`severity`/`deferrability` definitions remain completely unchanged; only `triage.yaml` action wording and `axis-resolution.yaml` phrasing are refined while preserving semantic meaning. |
| **Conflicting terminology between Local Gate rubrics and Distributed Gate skills** | Both `triage.yaml` and `AGENTS.md`/phase skills share the exact `frontier exploration` / `GRAPES` / `authoring` terms and explicit human PR review non-drop rule (matching `intent.md` `AC-003`/`AC-005`, with runtime conservative deferral documented in ADR-002). |

## Hard-to-Reverse Decisions (ADRs)

- [ADR-001: Canonical Frontier-Exploration Spine & Symmetric Gate-to-Frontier Transformation](../adr/ADR-001-unified-gate-to-frontier-pipeline.md)

## Verification Strategy (Tier 0–3)

- **Tier 0:** `npm run lint:rubrics` (validates schema, referential integrity, YAML-only rule, and zero orphan lenses), `npm run lint:secrets`.
- **Tier 1:** `vitest run tests/harness` — existing `lens-assemble.mjs` and `jev-triage.mjs` contract tests confirm dynamic axis loading, deterministic routing, and unchanged routing behavior across all five dispositions.
- **Tier 2 / 3 (if applicable):** N/A — pure declarative rubric wording updates with frozen keys do not require LLM eval runs; Tier 3 calibration evals remain manual (`tier3_evals_auto_run: false`).
