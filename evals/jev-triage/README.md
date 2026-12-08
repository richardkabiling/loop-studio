# Jev System-1 Triage Experiment (`evals/jev-triage/`)

Rigorous offline-trace + live-API experiment comparing TypeSafe AI / **Jev** System-1 triage formulations against our `lenses/` rubrics (`lenses/triage.yaml` + `lenses/axis-*.yaml`).

## Dataset (40 Labeled Cases)

- `dataset/tune.json` (**24 cases**): Stratified across all 5 phases (`intent`, `design`, `plan`, `build`, `improve`), 12+ targets, all 5 dispositions (`fix`, `verify`, `escalate`, `defer`, `drop`), critical hazards, ungrounded/cross-file claims, and borderline ambiguities. Used to inspect misses and refine question/truth-table design.
- `dataset/holdout.json` (**16 cases**): Frozen unseen cases spanning the same distribution. Never inspected during tuning; used only for final validation.

## Variants Compared Head-to-Head (1 Bundled Request / Case)

1. **`axis-1to1`**: Auto-generated 1:1 `Choice` per `lenses/axis-*.yaml` + 1 `evidence_grounded` Noul (zero rubric duplication with `lenses/`).
2. **`split-nouls`**: Atomic split Nouls decomposing `axis-validity`, `axis-severity`, `axis-deferrability` + `resolution_kind` Choice, with short-circuit drop logic.
3. **`hybrid`**: Auto-generated 1:1 `Choice` from `lenses/axis-*.yaml` + 2 explicit safety Nouls (`evidence_grounded` + `critical_hazard`).

## Metrics & Acceptance Gate (Measured on Frozen `holdout.json`)

- **Critical-hazard miss rate = 0%** (critical safety/data-loss/compatibility/main-branch findings must escalate to System-2 or route `critical`, never auto-drop/auto-defer).
- **Ungrounded-evidence miss rate = 0%** (hallucinated or cross-file claims not verifiable from `artifact` alone must escalate to System-2).
- **Settled disposition accuracy >= 90%** on non-escalated cases.
- **Auto-settle rate** (% of safe, grounded findings settled directly by Jev without System-2) and **input tokens / latency** per finding.

## Running

```bash
node evals/jev-triage/run-experiment.mjs --split tune --run-id run-1-baseline
node evals/jev-triage/run-experiment.mjs --split holdout --run-id run-3-holdout
```

Every call writes full reproducible traces (exact request payload, raw Jev probabilities, latency, token usage, per-variant truth-table decisions) to `evals/jev-triage/results/<run-id>.traces.jsonl`.

> **Note:** After upgrading `lenses/axis-severity.yaml` to 4 levels (`critical | major | minor | nit`), re-run `run-experiment.mjs` against `tune` and `holdout` during `loop-improve` to verify 4-class calibration on live Jev responses.
