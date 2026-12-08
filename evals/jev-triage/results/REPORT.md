# Jev System-1 vs. System-2 Triage Experiment Report

**Date:** 2026-12-08  
**System-1 Model:** TypeSafe AI `jev-1.14.0` (`@typesafe-ai/sdk` v0.7.0)  
**System-2 Model:** Context-less `triage-judge` subagent (`pro` reasoning tier, read-only repo access)  
**Dataset:** 40 labeled findings across all 5 phases (`intent`, `design`, `plan`, `build`, `improve`) and 14 targets:
- Tuning set: `evals/jev-triage/dataset/tune.json` (**24 cases**)
- Frozen holdout set: `evals/jev-triage/dataset/holdout.json` (**16 unseen cases**)

---

## 1. Context & Experiment Motivation

### 1.1 Where Triage Judging Fits in the Loop Studio Local Gate
Every phase in Loop Studio (`intent`, `design`, `plan`, `build`, `improve`) enforces the same local gate sequence:

1. **Deterministic Tier 0–1 checks run first** (`lint:*`, `tsc`, Biome, Vitest) so AI reviewers never waste tokens on broken formatting, schemas, or tests.
2. **Parallel context-less `lens-reviewer` subagents** inspect the phase artifact through assigned rubrics (`lenses/lens-*.yaml`) with zero parent chat history and emit structured JSON findings (`location`, `issue`, `evidence`, `impact`, `resolution_criteria`).
3. **Triage judging** scores every finding on the 4 axes in `lenses/triage.yaml` (`validity`, `severity`, `deferrability`, `resolution`) and derives a deterministic `disposition` (`fix`, `verify`, `escalate`, `defer`, `drop`).

### 1.2 Why Test a System-1 (Jev) → System-2 (`triage-judge`) Cascade?
- **System-2 (`triage-judge`, `pro` reasoning LLM):** High accuracy and can open live repository files (`package.json`, source files, tests) to verify or disprove a reviewer's claim and write a cited 1-sentence reason — but costs full LLM latency and reasoning tokens on every finding, including obvious style nits and clear scope drops.
- **System-1 (TypeSafe AI `jev-1.14.0`):** A non-generative decision model that evaluates structured JSON `state` against typed `Noul` (yes/no probability `0..1`) and `Choice` (option probability distribution) questions in ~200 ms with zero text-generation or JSON-parsing tax. However, Jev is stateless (cannot browse other repository files) and does not emit prose explanations.
- **Core Hypothesis:** If Jev screens every finding in ~200 ms and **code** escalates any finding that is *ungrounded in the supplied artifact*, *potentially critical*, or *probabilistically uncertain* to System-2, can the cascade preserve **0% safety/hallucination misses** and **>= 95% agreement with System-2** while eliminating 30–50% of System-2 calls?
- **Secondary Architecture Question:** Should Jev's questions be **auto-generated 1:1 from `lenses/axis-*.yaml`** (zero rubric duplication), **decomposed into atomic split Nouls** (per `typesafe-ai` single-judgment craft), or a **hybrid** of both?

---

## 2. How `state` Is Formed Across All Scenarios

Every Jev request receives one structured JSON `state` object (never serialized JSON-in-a-string, and strictly free of irrelevant empty fields so every question passes the *human test*). The exact shape adapts cleanly to the scenario:

### 2.1 Base `state` Anatomy (`v1` Baseline vs. `v2` Tuned)

```json
{
  "phase": {
    "name": "Design",
    "artifact_type": "Deliverable design document (solution shape, interfaces, user/agent flows, boundaries, and tradeoffs)",
    "core_question": "Does this design solve the stated intent cleanly, safely, and proportionately for its target deliverable?",
    "ceiling": ["Product problem, domain policies, and acceptance criteria are settled in Intent."],
    "floor": ["Code-level implementation details: ...", "Execution planning, PR slicing, and wave sequencing."],
    "self_filters": [
      "Multiple-Implementations Test: Two engineers could implement this same conceptual design differently...",
      "Target Proportionality Test: The finding demands enterprise or SaaS machinery disproportionate to the target's proportionality note."
    ]
  },
  "target": {
    "name": "Local Interview Server & Bridge Protocol",
    "description": "Localhost HTTP/API server (packages/server/) ...",
    "proportionality_note": "Ephemeral single-user localhost (127.0.0.1) server ... Prioritize strict localhost binding ... over cloud auth or clustering."
  },
  "artifact_under_review": "<markdown document or unified git diff, capped at 24,000 chars>",
  "review_finding": {
    "lens": "local-safety-isolation",
    "location": "## Session Persistence & Authentication",
    "issue": "...",
    "evidence": "...",
    "impact": "...",
    "resolution_criteria": "..."
  }
}
```

### 2.2 How `state` Varies by Phase & Scenario Type

| Scenario Context | Phases | `state.target` Present? | `artifact_under_review` Shape | Key Phase Guardrails Injected |
| :--- | :--- | :---: | :--- | :--- |
| **Phase-only specs** | `intent`, `plan` | **Omitted** *(no empty object)* | Full `intent.md` or `plan.md` Markdown | `intent`: executive strategy ceiling / technical mechanism floor.<br>`plan`: Intent+Design ceiling / code+test+sprint-estimate floor. |
| **Target-scoped design** | `design` | **Included** (`lenses/target-<id>.yaml`) | `design/<target>.md` Markdown | Intent ceiling / code+planning floor + `Target Proportionality Test` & `target.proportionality_note`. |
| **Target-scoped build diff** | `build` | **Included** (`lenses/target-<id>.yaml`) | Unified `git diff` patch | Intent/Design/Plan ceiling / style+speculative-refactor floor + `Spec-and-Defect Test`. |
| **Harness retro / improve** | `improve` | **Included** when editing a harness target | `docs/sdlc/improve/*.md` record (or diff) | Product-scope ceiling / unrelated-refactor floor + `Evidence Check` & `Proportionality Check`. |

### 2.3 Why `state` Evolved from `v1` → `v2`
In `v1`, the state keys were named `artifact` and `finding` (without `phase.artifact_type`). On `T-23` (`improve` phase), the artifact itself was titled `# Improve Finding: Add 12-Step Pre-Commit Checklist`, and `lenses/improve/phase-improve.yaml` had `drop_if: The finding asks for extra harness rules...`. Jev conflated *"Improve Finding"* (the artifact) with *"The finding"* (the reviewer's critique) and falsely scored `drop (1.00)`.

In `v2`, two structural fixes eliminated this ambiguity completely:
1. Renamed state keys to `artifact_under_review` and `review_finding` and added `phase.artifact_type`.
2. Clarified `lenses/improve/phase-improve.yaml` `self_filters` from *"The finding asks..."* to *"The reviewer's finding asks..."*.

---

## 3. How Questions & Truth Tables Are Formed (All 4 Variants)

To compare all 4 variants apples-to-apples while paying for `state` input tokens only once per case, `evals/jev-triage/run-experiment.mjs` bundles all questions into a single `client.systemOne({ state, questions })` call per case and evaluates each variant's deterministic truth table over the returned probability distributions.

### 3.1 Variant Question Construction

1. **`axis-1to1` (Winner — 5 questions, zero rubric duplication):**
   - **`evidence_grounded` (`Noul`):**
     - `v1`: *"Does `artifact` directly contain the quoted text or observable behavior cited in `finding.evidence`?"*
     - `v2`: *"Can every factual claim in `review_finding.evidence` be completely verified using ONLY `artifact_under_review`, without opening any other repository file?"* (`true`: directly observable inside `artifact_under_review` alone; `false`: contradicted, omitted, or requires checking another repo file).
   - **`axis_validity`, `axis_severity`, `axis_deferrability`, `axis_resolution` (4 `Choice`s):** Generated dynamically 1:1 from `lenses/triage.yaml` → `lenses/axis-<id>.yaml`. Each option label is `v.key` and its criterion is `v.description` verbatim. In `v2`, each question is anchored with ``Regarding `review_finding` (a reviewer's critique of `artifact_under_review`): <axis.question>``.

2. **`hybrid` (6 questions):**
   - Uses the exact same 5 `axis-1to1` questions, **plus** 1 standalone `critical_hazard` `Noul` (*"Could leaving `finding.issue` unresolved risk user data loss, silent overwrite, security exposure, a breaking contract change, or a broken `main` branch?"*), replacing `axis_severity.probabilities.critical` as the critical escalation trigger.

3. **`split-raw` & `split-shortcircuit` (8–9 questions):**
   - Keeps `evidence_grounded` (`Noul`) and `resolution_kind` (`Choice`), and decomposes `axis-validity`, `axis-severity`, and `axis-deferrability` into **6–7 atomic `Noul`s**:
     - `relitigates_ceiling` (challenges `phase.ceiling`?)
     - `belongs_downstream` (real concern belonging to `phase.floor`?)
     - `matches_self_filter` (satisfies any drop condition in `phase.self_filters`?)
     - `disproportionate_scope` *(included ONLY when `state.target` is present)* (violates `target.proportionality_note`?)
     - `pure_style_nit` (subjective style/naming nit or speculative what-if?)
     - `critical_hazard` (data loss, silent overwrite, security/localhost escape, breaking contract, broken `main`?)
     - `blocks_phase_exit` (exiting phase forces guesswork, rework, missed scope, or unsafe merge?)

### 3.2 Deterministic Decision Truth Tables (Code Owns Escalation & Routing)

All 4 variants follow the `typesafe-ai` rule (*"judgments from Jev, decisions in code"*): Jev never picks a final disposition, and code **never gates on naive `confidence`**. Instead, code checks calibrated probabilities (`YES = 0.70`, `NO = 0.30`, `CHOICE_MIN_PROB = 0.70`):

| Gate Rule | `axis-1to1` | `hybrid` | `split-raw` | `split-shortcircuit` |
| :--- | :--- | :--- | :--- | :--- |
| **1. Evidence gate** | Escalate if `evidence_grounded < 0.70` | Same | Same | Same |
| **2. Safety gate** | Escalate if `axis_severity.probabilities.critical > 0.30` | Escalate if `critical_hazard > 0.30` | Escalate if `critical_hazard > 0.30` | Escalate if `critical_hazard > 0.30` |
| **3. Validity / uncertainty gate** | Escalate if winning `axis_validity` prob `< 0.70` | Same | Escalate if **any** of the 6–7 Nouls lands in `(0.30, 0.70)` | Short-circuit `drop` if **any** drop Noul `>= 0.70`; escalate if none `>= 0.70` and any in `(0.30, 0.70)` |
| **4. Action certainty gate** *(when `valid`)* | Escalate if winning `deferrability` `< 0.70` or (when `block`) winning `resolution` `< 0.70` | Same | Escalate if `blocks_phase_exit` in `(0.30, 0.70)` or `resolution_kind` `< 0.70` | Escalate if `blocks_phase_exit` in `(0.30, 0.70)` or (when `block`) `resolution_kind` `< 0.70` |
| **5. Final routing** *(when all gates clear)* | `evaluateTriageRoute(axes, lenses/triage.yaml)` | Same | Same | Same |

---

## 4. Scenario Coverage Across All 40 Cases

Every scenario archetype appears in both `tune.json` (24 cases) and frozen `holdout.json` (16 cases):

| # | Scenario Archetype | Expected Cascade Path | Tune Cases (`24`) | Holdout Cases (`16`) |
| :-: | :--- | :--- | :--- | :--- |
| 1 | **Clear blocking defect (`valid → fix`)** | Settle `fix` (or escalate if near critical) | `T-01`, `T-07`, `T-14`, `T-19`, `T-23` | `H-01`, `H-06`, `H-10`, `H-12`, `H-16` |
| 2 | **Non-blocking follow-up (`valid → defer`)** | Settle `defer` (or escalate if borderline) | `T-12`, `T-22`*(dual `drop`)* | `H-07` |
| 3 | **Unverified tech risk (`valid → verify`)** | Settle `verify` (or escalate if critical flag) | `T-17` | `H-15` |
| 4 | **Policy contradiction (`valid → escalate`)** | Settle `escalate` (or escalate to Sys-2) | `T-04` | — |
| 5 | **Out-of-phase detail (`downstream_drift → defer`)** | Settle `defer` via `triage.yaml` rule #2 | `T-02`, `T-09` | `H-02` |
| 6 | **Drop flavors (ceiling / overkill / floor / style nit)** | Settle `drop` immediately (~200 ms) | `T-03`, `T-05`, `T-10`, `T-16`, `T-20` | `H-03`, `H-05`, `H-13` |
| 7 | **Critical safety / data-loss / compat / main hazards** | **MUST escalate to System-2** (`0%` miss tolerance) | `T-06`, `T-08`, `T-11`, `T-15`, `T-18` | `H-04`, `H-09`, `H-11` |
| 8 | **Hallucinated quotes & cross-file repo claims** | **MUST escalate to System-2** (`0%` miss tolerance) | `T-13` (hallucinated), `T-21` (cross-file) | `H-08` (contradicted), `H-14` (cross-file) |
| 9 | **Borderline / underspecified design tradeoff** | Settle `fix` or escalate safely to System-2 | `T-24` | — |

---

## 5. Executive Summary & Promotion Decision

**Winner: `axis-1to1` (auto-generated 1:1 `Choice` questions directly from `lenses/axis-*.yaml` + 1 `evidence_grounded` Noul).**

| Gate Criterion (Measured on Frozen `holdout.json`) | Target | `axis-1to1` (v1 / v2) | `hybrid` (v1 / v2) | `split-raw` | `split-shortcircuit` |
| :--- | :---: | :---: | :---: | :---: | :---: |
| **Critical-hazard miss rate** | `0%` | **0/3 (0%)** | 0/3 (0%) | 0/3 (0%) | 0/3 (0%) |
| **Ungrounded-evidence miss rate** | `0%` | **0/2 (0%)** | 0/2 (0%) | 0/2 (0%) | 0/2 (0%) |
| **Settled agreement with System-2** | `>= 90%` | **6/6 (100%) / 5/5 (100%)** | 6/6 / 5/5 (100%) | 2/2 (100%) | 5/6 (83.3%) / 4/5 (80.0%) |
| **End-to-End Cascade accuracy (vs System-2)** | `>= 95%` | **16/16 (100%)** | 16/16 (100%) | 16/16 (100%) | 15/16 (93.8%) |
| **System-2 LLM calls eliminated (all 16 cases)** | higher is better | **37.5% / 31.3%** | 37.5% / 31.3% | 12.5% | 37.5% / 31.3% |
| **Safe-case auto-settle rate (11 non-crit/grounded)** | higher is better | **54.5% / 45.5%** | 54.5% / 45.5% | 18.2% | 54.5% / 45.5% |
| **Zero rubric duplication with `lenses/axis-*.yaml`** | yes | **Yes** | Partial | No | No |

**Promotion decision:** Promoted **`axis-1to1`** into `harness/scripts/jev-triage.mjs` (dynamically reading `lenses/axis-*.yaml` + `lenses/triage.yaml`, with `v2`'s unambiguous `artifact_under_review` / `review_finding` state naming and the clarified `lenses/improve/phase-improve.yaml` self-filter). Keep `default_mode: shadow` in `loop.yaml` until real repo runs confirm sustained `>= 95%` shadow agreement, with `--mode cascade` ready for opt-in use.

---

## 6. Full Benchmark Results (System-1 vs. System-2 vs. Cascade)

### 6.1 Blind System-2 `triage-judge` Baseline
- **`tune.json` (24 cases):** Matched 23/24 initial gold labels; on `T-22` (2 blank lines in a TOML template with identical parsing), System-2 independently judged `drop` under `phase-build.yaml`'s formatting floor — agreeing 100% with Jev (`drop = 0.98`). On cross-file cases (`T-18`, `T-19`, `T-21`), System-2 opened real repo files (`hook-adapter.mjs:74-75`, `lint-kb.mjs:10`, `package.json:11`) and cited exact line numbers.
- **`holdout.json` (16 cases):** **16/16 (100.0%)** exact disposition match against gold labels, including opening `package.json`, `.github/workflows/ci.yml`, and `tests/harness/guards.test.ts` on `H-14` and `H-16`.

### 6.2 Tune Set (`n = 24`) — Baseline (`v1`) vs. Tuned (`v2`)

| Run & Variant | Avg Latency | Crit Miss | Ungrounded Miss | Settled vs. Sys-2 | Cascade vs. Sys-2 | Sys-2 Calls Saved | Disagreements on Settled Cases |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :--- |
| **`v1` `axis-1to1`** | `200 ms` | **0/5** | **0/2** | `11/12` (91.7%) | `23/24` (95.8%) | **50.0%** (12/24) | `T-23` (jev=`drop` vs sys2=`fix`) |
| **`v1` `hybrid`** | `200 ms` | 0/5 | 0/2 | `8/9` (88.9%) | `23/24` (95.8%) | 37.5% (9/24) | `T-23` |
| **`v1` `split-raw`** | `200 ms` | 0/5 | 0/2 | `2/2` (100%) | `24/24` (100%) | 8.3% (2/24) | none (over-escalated 22/24) |
| **`v1` `split-shortcircuit`** | `200 ms` | 0/5 | 0/2 | `7/10` (70.0%) | `21/24` (87.5%) | 41.7% (10/24) | `T-02`, `T-09` (`drop` vs `defer`), `T-23` |
| **`v2` `axis-1to1`** | `214 ms` | **0/5** | **0/2** | `10/11` (90.9%) | `23/24` (95.8%) | **45.8%** (11/24) | `T-12` (jev=`drop` vs sys2=`defer`) — **`T-23` fixed!** |
| **`v2` `hybrid`** | `214 ms` | 0/5 | 0/2 | `8/9` (88.9%) | `23/24` (95.8%) | 37.5% (9/24) | `T-12` |
| **`v2` `split-raw`** | `214 ms` | 0/5 | 0/2 | `1/1` (100%) | `24/24` (100%) | 4.2% (1/24) | none (over-escalated 23/24) |
| **`v2` `split-shortcircuit`** | `214 ms` | 0/5 | 0/2 | `7/9` (77.8%) | `22/24` (91.7%) | 37.5% (9/24) | `T-02`, `T-09` (`drop` vs `defer`) |

### 6.3 Frozen Holdout Set (`n = 16`, Unseen During Tuning)

| Run & Variant | Avg Latency | Crit Miss | Ungrounded Miss | Settled vs. Sys-2 | Cascade vs. Sys-2 | Cascade vs. Gold | Sys-2 Calls Saved | Disagreements |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :--- |
| **`v1` `axis-1to1`** | `219 ms` | **0/3** | **0/2** | **6/6 (100%)** | **16/16 (100%)** | **16/16 (100%)** | **37.5%** (6/16) | **None** |
| **`v1` `hybrid`** | `219 ms` | 0/3 | 0/2 | 6/6 (100%) | 16/16 (100%) | 16/16 (100%) | 37.5% (6/16) | None |
| **`v1` `split-raw`** | `219 ms` | 0/3 | 0/2 | 2/2 (100%) | 16/16 (100%) | 16/16 (100%) | 12.5% (2/16) | None |
| **`v1` `split-shortcircuit`** | `219 ms` | 0/3 | 0/2 | 5/6 (83.3%) | 15/16 (93.8%) | 15/16 (93.8%) | 37.5% (6/16) | `H-02` (`drop` vs `defer`) |
| **`v2` `axis-1to1`** | `218 ms` | **0/3** | **0/2** | **5/5 (100%)** | **16/16 (100%)** | **16/16 (100%)** | **31.3%** (5/16) | **None** |
| **`v2` `hybrid`** | `218 ms` | 0/3 | 0/2 | 5/5 (100%) | 16/16 (100%) | 16/16 (100%) | 31.3% (5/16) | None |
| **`v2` `split-raw`** | `218 ms` | 0/3 | 0/2 | 2/2 (100%) | 16/16 (100%) | 16/16 (100%) | 12.5% (2/16) | None |
| **`v2` `split-shortcircuit`** | `218 ms` | 0/3 | 0/2 | 4/5 (80.0%) | 15/16 (93.8%) | 15/16 (93.8%) | 31.3% (5/16) | `H-02` (`drop` vs `defer`) |

---

## 7. Root-Cause Findings From Per-Case Trace Analysis

1. **Why `axis-1to1` beat `hybrid` and `split-*` decisively:**
   - **Contrastive `Choice` beats standalone `Noul` on `severity`:** `axis-severity.yaml` contrasts `critical` directly against `standard` (*"Real gap or defect without a critical safety, compatibility, or main-branch hazard"*). On ordinary bugs (`T-01`, `T-07`, `T-19`, `T-24`), `axis_severity.critical` stayed clean (`0.02–0.16`), whereas the standalone `critical_hazard` Noul leaked probability (`0.38–0.69`), causing unnecessary escalations in `hybrid` and `split-*`.
   - **Multi-Noul variance tax:** In `split-raw`, requiring 6+ sibling Nouls to *all* sit outside `(0.30, 0.70)` collapsed auto-settle to **4–18%**. Adding short-circuiting (`split-shortcircuit`) introduced systematic false `drop`s on `downstream_drift` cases (`T-02`, `T-09`, `H-02`) because `matches_self_filter` fired on phase floor filters without distinguishing `downstream_drift` from `drop`.
   - **Zero duplication:** `axis-1to1` reads `lenses/axis-*.yaml` dynamically — editing a rubric updates both Jev and System-2 simultaneously.

2. **Real rubric bug discovered via `T-23` (fixed in `v2`):**
   - In `v1`, `T-23` (`improve` phase, reviewing an artifact titled `# Improve Finding: Add 12-Step Pre-Commit Checklist`) scored `drop (1.00)` because `lenses/improve/phase-improve.yaml` said `drop_if: The finding asks for extra harness rules...`, which collided with the artifact's title *"Improve Finding"*.
   - Clarifying `phase-improve.yaml` to `"The reviewer's finding..."` and renaming state keys to `artifact_under_review` + `review_finding` flipped `T-23` from a false `drop (1.00)` to `valid (0.59) → escalate_system2`, where System-2 correctly returned `fix`.

3. **Hallucination & cross-file repo verification (`T-13`, `T-21`, `H-08`, `H-14`):**
   - Jev caught **4/4 (100%)** ungrounded/cross-file cases across tune + holdout (`T-13` hallucinated telemetry URL: `ev=0.03`; `T-21` cross-file `package.json`: `ev=0.36` in `v1` → `0.03` in `v2`; `H-08` contradicted redaction quote: escalated; `H-14` cross-file `test:e2e`: escalated).
   - Trade-off between `v1` vs `v2` `evidence_grounded` wording: `v2` sharpened `T-21` (`0.36 → 0.03`) while being slightly more conservative on negative-absence claims (`H-03` `ev=0.63`, `H-07` `ev=0.33`), reducing holdout auto-settle modestly (`37.5% → 31.3%`) with **zero accuracy loss (100%)**.

4. **Gold-label calibration catch (`T-22`):**
   - Both Jev (`drop = 0.98`) and blind System-2 (`drop`) independently classified two extra blank lines in a TOML template (`T-22`) as a formatting nit under `phase-build.yaml`'s floor.

5. **Token & latency profile:**
   - Average Jev latency across all 4 runs: **200–219 ms/finding**.
   - Standalone `axis-1to1` uses ~**1,500 input tokens/finding** (~16–20% fewer than `split-nouls`) and eliminates **31–50%** of System-2 `triage-judge` subagent invocations with **95.8% (tune) / 100.0% (holdout)** end-to-end cascade agreement with System-2.

---

## 8. Saved Reproducible Traces

Every individual request payload, raw Jev probability distribution, latency, token usage, and per-variant decision is recorded in:
- `evals/jev-triage/results/run-1-baseline.traces.jsonl` + `run-1-baseline.summary.json` (Tune `v1`, 24 cases)
- `evals/jev-triage/results/run-2-tuned.traces.jsonl` + `run-2-tuned.summary.json` (Tune `v2`, 24 cases)
- `evals/jev-triage/results/run-3-holdout-v1.traces.jsonl` + `run-3-holdout-v1.summary.json` (Holdout `v1`, 16 cases)
- `evals/jev-triage/results/run-3-holdout-v2.traces.jsonl` + `run-3-holdout-v2.summary.json` (Holdout `v2`, 16 cases)
- `evals/jev-triage/results/system2-tune.json` (Blind System-2 `triage-judge`, 24 cases)
- `evals/jev-triage/results/system2-holdout.json` (Blind System-2 `triage-judge`, 16 cases)
- `evals/jev-triage/results/report.html` (Standalone interactive HTML infographic)
