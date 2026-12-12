---
name: loop-improve
description: Runs the Improve phase of the Loop Studio SDLC harness (retrospective on friction/incidents/loop receipts, primary-source research before changing harness rules, promotion-ladder edits to rubrics/skills/linters/evals, local gate with improve lenses and freshness receipt, and mandatory PR+CI when editing code or harness files).
---

# Phase 5: Improve

**Recommended session tier:** `reasoning`.
**Step profile:** `frontier_exploration: optional` → `authoring: required` → `local_gate: required` → `distributed_gate: optional` (notes only) / **required** (any change to `lenses/`, `harness/`, `loop.yaml`, `AGENTS.md`, `.agents/skills/`, `.github/`, or `packages/`).
**Shared references:** [frontier-loop.md](../../../harness/references/frontier-loop.md) (Step 1) · [gate-protocol.md](../../../harness/references/gate-protocol.md) (Steps 3–4).

## 1. Frontier Exploration (Optional)

```pseudo
run("node harness/scripts/context-pack.mjs --phase improve [--target <target>]")
# Run /research against primary vendor docs before changing any 4-tool adapter, hook, rubric, or skill rule.
# Pick the lowest effective promotion-ladder rung (prefer a 10-line deterministic check/guard over verbose prose; prune obsolete rules).
if unknowns_or_tradeoffs_exist:
  settled_log = frontier_exploration(slug, phase="improve", target=target, seed_input="Observed friction / retrospective")
```

## 2. Authoring (Required)

```pseudo
write_from_template("harness/templates/improve.md", "docs/sdlc/improve/<YYYYMMDD>-<slug>.md", { status: "draft" })
if promoting_to_harness_or_code:
  checkout_branch("improve/<slug>")  # or wi/<slug>
  apply_minimal_edits_and_regression_tests()
  if canonical_harness_changed:
    run("npm run harness:sync")
```

## 3. Local Gate (Required)

```pseudo
# GUARD G2 ASK -> check:tier0 [+ test:tier1] -> improve-evidence [+ target] lenses -> Jev -> SHA-256 receipt -> human approval
choice = local_gate(slug, phase="improve", target=target, artifact="docs/sdlc/improve/<YYYYMMDD>-<slug>.md")
# Standalone notes with no Issue/PR skip remote telemetry (`Telemetry: skipped`); linked Issue/PR runs:
if has_linked_issue_or_pr:
  run("npm run telemetry:publish -- --phase improve --gate local --artifact docs/sdlc/improve/<YYYYMMDD>-<slug>.md")
```

## 4. Distributed Gate (Optional for notes / Required for harness or code edits)

```pseudo
if promoting_to_harness_or_code or choice == "Approve with PR":
  pr_num = push_and_open_pr()  # GUARD G4 ASK
  # Delegates to distributed_gate() in harness/references/gate-protocol.md (`telemetry:evidence`, `pr-listen.mjs`, `telemetry:flush` on merge/close)
  distributed_gate(pr_num, slug, phase="improve", target=target)
else:
  commit_and_push_main()
```
