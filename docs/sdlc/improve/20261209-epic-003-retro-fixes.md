---
id: "20261209-epic-003-retro-fixes"
mode: retro
promotion_rung: check
affected_targets:
  - harness-runtime
  - harness-agents
status: approved
---

# Improve Finding: Epic 003 Retrospective Fixes (Triage Noise, Test Proportionality, Worktree & Post-Merge Hygiene)

## Observed Evidence

1. **Epic 003 / PR [#26](https://github.com/richardkabiling/loop-studio/pull/26) (`74c5544`) worktree & post-merge friction:**
   - Symlinked `node_modules` inside `.loop-studio/worktrees/{epic-11,wi-23,wi-24}` blocked clean `git worktree remove` without manual `unlink`, leaving 6 stale empty `.loop-studio/worktrees/wi-{18..22,25}` directories behind.
   - Six unpushed local-approval `docs(sdlc)` commits (`30d8615..ec151c5`, including Epic 002 specs) sat on local `main` ahead of `origin/main` and rode into Epic 003's PR #26.
   - Auto-closing Work Item issues (`#18`–`#25`) on PR #26 merge left every issue body with unchecked `- [ ]` task checklists requiring manual post-merge edits.
2. **`.loop-studio/triage-traces/2026-12-09-*.jsonl` (96 triaged findings):**
   - `5/96` dropped findings (`002-epic-build-gating`) logged `id: undefined`, risking key collisions in `buildDedupeRequest`.
   - `10/12` (`83%`) of `"elevated critical-hazard probability"` warnings fired redundantly when `axis_severity.choice` was already `"critical"` (`0.69`–`0.95`), leaving only `2` hidden-critical warnings (`003` design/build).
   - `60/96` (`63%`) emitted `evidence_grounded < 0.7` warnings (`22` fell in `0.50..0.69`) because the Noul wording penalized valid findings that also cited other repository files.
3. **`.loop-studio/guard-traces/2026-12-09-test-guard.jsonl` (16 runs):**
   - `5/16` (`31%`) runs emitted false-positive `warn: over_engineered_tests` (`pOver: 0.54–0.70`, `pSafe: 1.0`, `deterministicHits: []`) on new Tier 1 contract suites (`ticket-telemetry-contract.test.ts` 3x, `ticket-telemetry-queue.test.ts` 1x, `pr-listen.test.ts` 1x) because `detectDeterministicTestProportionality` triggered `addedLines >= 350` blind to production diff size (`+1,526` prod lines in `harness/scripts/pr-listen.mjs`).

## Root Cause & Promotion Rung Choice

- **Why this rung:** Deterministic script/threshold/question fixes (`harness/scripts/jev-triage.mjs`, `harness/scripts/jev-test-guard.mjs`, `harness/scripts/ticket-telemetry.mjs`, `harness/scripts/doctor.mjs`), `loop.yaml` threshold alignment, and 1-line operational reminders in the phase skills (`loop-intent`, `loop-design`, `loop-plan`, `loop-build`) eliminate the observed defects at the lowest effective rung without adding new dependencies, CLI subcommands, or verbose `AGENTS.md` prose.
- **Pruned / tightened behaviors:**
  - Suppress redundant `axis_severity.critical` warnings when `severity === "critical"`, tighten `evidence_grounded` to verify consistency with `artifact_under_review` / `supporting_artifacts` rather than penalizing external file citations, and lower `evidence_min_prob` from `0.7` to `0.5`.
  - Scale `detectDeterministicTestProportionality` volume thresholds against `prodAddedLines` and pass `diff_scope` into Jev's test-guard state.
  - Automate best-effort Work Item `### Tasks` checkbox completion during `main`-target `build` PR merge reconciliation (`ticket-telemetry.mjs`) and surface stale worktrees / unpushed `main` commits in `npm run harness:doctor`.

## Verification Delta (Before vs. After)

- **Before:**
  - `5/96` triage trace records logged `id: undefined`; `10/12` critical-hazard warnings fired on already-`critical` findings; `60/96` (`63%`) findings warned on `evidence_grounded < 0.7`.
  - `5/16` (`31%`) `jev-test-guard.mjs` runs emitted `over_engineered_tests` warnings on new Tier 1 contract suites despite zero mocking/wrong-tier issues.
  - `npm run harness:doctor` did not flag stale `.loop-studio/worktrees/*` dirs or unpushed local `main` commits, and `reconcileMergedPr` left Work Item `- [ ]` checklists unchecked.
- **After:**
  - `npm run harness:check`: passed (`23 synced targets verified`); `npm run check:tier0`: passed (`9/9 checks green in 3158ms`); `npm run test:tier1`: passed (`8 files, 67/67 tests`).
  - `jev-triage.mjs`: `normalizeFindingIds` prevents `undefined`/duplicate IDs; `severity === "critical"` emits `0` redundant `axis_severity.critical` warnings; `evidence_min_prob` set to `0.5` in `loop.yaml` and `jev-triage.mjs` with updated grounding wording (`60/96 -> 38/96` threshold hits on historical `0.50..0.69` band).
  - `jev-test-guard.mjs`: `ALLOW` on `jev-guards.test.ts` (`pWeak=0.00, pOver=0.19`) and `ticket-telemetry-queue.test.ts` (`pWeak=0.01, pOver=0.03`), `WARN` on `jev-triage.test.ts` (`pWeak=0.04, pOver=0.50`), with `propSignals: []` across all 3 edited test files; `detectDeterministicTestProportionality` scales volume limits against `prodAddedLines` while passing `diff_scope`.
  - `ticket-telemetry.mjs` & `doctor.mjs`: `reconcileMergedPr` auto-checks off `### Tasks` on `main` build merges (verified on single-WI & Epic manifest mocks), and `npm run harness:doctor` surfaces `Worktree hygiene` (`0 stale worktree dir(s)`) and `Local main vs origin/main` (`0 unpushed commit(s)`).
