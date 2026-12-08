# Jev System-1 Guard Benchmarks (`evals/jev-guards/`)

Empirical benchmarks evaluating **TypeSafe AI / Jev (`jev-1.14.0`)** on three additional high-leverage System-1 harness gates beyond triage judging (`evals/jev-triage/`):

1. **Finding Deduplication (`dedupe`)** — 12 multi-lens review rounds (46 findings, 10 true duplicates + 3 near-duplicate zero-dup trap rounds) + $N=10$ scaling stress round + `all-without-F_k` ablation.
   - Compares **1-vs-Earlier (`priorNoulChoice`, $O(N)$)** against **Pairwise (`pairwiseNoul`, $O(N^2)$)**.
2. **Change-Tier Diff Classifier (`tier-check`)** — 24 PR diffs strictly **outside** `loop.yaml`'s deterministic `path_floors` (12 true `routine`, 12 hidden `standard`).
   - Compares **Contrastive `Choice` (`tierChoice`)** against **2 Atomic Risk Nouls (`tierNouls`: contract + security)**.
3. **Semantic Test-Weakening Guard (`test-guard`)** — 24 `*.test.ts` diffs (10 safe including 2 spec-aligned updates, 14 sneaky weakenings/ambiguous edits including a misleading `spec_change` note) + 4 targeted probes (`TG-S1`..`TG-S4`).
   - Compares **3-Option Contrastive `Choice` (`guardChoice`)** against **Standalone `Noul` (`weaken_noul`)**.

## Commands

```bash
# Run all 3 primary live benchmarks (reads TYPESAFE_API_KEY from .env)
node evals/jev-guards/run-benchmarks.mjs

# Run targeted ablation + N=10 scaling stress + test-guard probes
node evals/jev-guards/run-stress.mjs

# Rebuild standalone offline HTML infographic from saved traces
node evals/jev-guards/build-report.mjs
```

## Outputs

- [`results/REPORT.md`](./results/REPORT.md) — Full Markdown report with context, state/question anatomy, trace analysis, and promotion blueprint.
- [`results/report.html`](./results/report.html) — Standalone offline light/dark HTML infographic with interactive trace explorers.
- [`results/dedupe.traces.jsonl`](./results/dedupe.traces.jsonl) — Raw per-round traces for both dedupe variants.
- [`results/tier-check.traces.jsonl`](./results/tier-check.traces.jsonl) — Raw per-diff traces for both tier-check variants.
- [`results/test-guard.traces.jsonl`](./results/test-guard.traces.jsonl) — Raw per-diff traces for both test-guard variants.
- [`results/stress.traces.jsonl`](./results/stress.traces.jsonl) — Raw traces for `all-without-F_k` ablation, `D-STRESS-10`, and `TG-S1`..`TG-S4`.
- [`results/summary.json`](./results/summary.json) — Machine-readable summary metrics.
