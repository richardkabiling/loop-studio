---
name: loop-plan
description: Runs the Plan phase of the Loop Studio SDLC harness (optional Exploration Tree on slicing/sequencing, write plan.md + work-items.json + GitHub Work Item child issues, run local gate with plan lenses and freshness receipt, and optionally open a spec PR).
---

# Phase 3: Plan

**Recommended session tier:** `reasoning`.
**Step profile:** `frontier_exploration: optional` → `authoring: required` → `local_gate: required` → `distributed_gate: optional` (`Approve with PR`).
**Shared references:** [frontier-loop.md](../../../harness/references/frontier-loop.md) (Step 1) · [gate-protocol.md](../../../harness/references/gate-protocol.md) (Steps 3–4).

## 1. Frontier Exploration (Optional)

```pseudo
assert all_targets_designed_and_approved("docs/sdlc/<epic_slug>/intent.md")
ensure_or_checkout_branch("epic/<epic-id>-<slug>")
run("node harness/scripts/context-pack.mjs --phase plan --epic <epic_slug>")
# Quietly default standard epics to branch_mode: epic (epic/<epic-id>-<slug>); never grill branch_mode unless user requests trunk.
if slicing_or_dependency_tradeoffs_unsettled:
  settled_log = frontier_exploration(epic_slug, phase="plan", seed_input="Approved design/*.md")
```

## 2. Authoring (Required)

```pseudo
# GUARD G1: policy.mjs verifies all target designs approved + open_count == 0 + ASK
write_from_template("harness/templates/plan.md", "docs/sdlc/<epic_slug>/plan.md", { status: "draft" })
write_work_items_manifest("docs/sdlc/<epic_slug>/work-items.json", {
  branch_mode: "epic",           # or "trunk" only if explicitly requested
  epic_branch: "epic/<epic-id>-<slug>",
  # Acyclic depends_on[] DAG; non-empty disjoint owned_paths[] for concurrent WIs; github_issue: "#TBD"
})
```

## 3. Local Gate (Required)

```pseudo
# GUARD G2 ASK -> lint:artifacts/docs-truth/secrets -> 4 plan lenses -> Jev -> SHA-256 receipt -> human approval -> status: approved
choice = local_gate(epic_slug, phase="plan", artifact="docs/sdlc/<epic_slug>/plan.md", supporting=["docs/sdlc/<epic_slug>/intent.md"], anchors=["docs/sdlc/<epic_slug>/work-items.json"])
for wi in work_items:
  run("npm run telemetry:file-issue -- --kind work-item --artifact docs/sdlc/<epic_slug>/work-items.json --wi <wi.id> --key wi:<epic-id>-<wi.id> ...")
run("npm run telemetry:publish -- --phase plan --gate local --tier standard --artifact docs/sdlc/<epic_slug>/plan.md --target-key epic:<epic-id>")
```

## 4. Distributed Gate (Optional)

```pseudo
if choice == "Approve with PR":
  pr_num = branch_push_and_open_pr("plan/<epic-id>-<slug>", base="epic/<epic-id>-<slug>")  # GUARD G4 ASK
  # Delegates to distributed_gate() in harness/references/gate-protocol.md (`telemetry:evidence`, `pr-listen.mjs`, `telemetry:flush` on merge/close)
  distributed_gate(pr_num, epic_slug, phase="plan")
else:
  commit_and_push_branch("epic/<epic-id>-<slug>")
write_handoff("docs/sdlc/<epic_slug>/handoffs/plan.md")
```
