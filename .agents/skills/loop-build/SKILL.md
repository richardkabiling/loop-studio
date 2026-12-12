---
name: loop-build
description: "Runs the Build phase across Epic dynamic DAGs (loop-build <epic>), individual Work Items (loop-build <work item>), and fast tiers (routine/expedited/emergency): single-layer worktrees, path leasing, immediate automated local gates, incremental epic/* push, and GitHub PR + CI distributed gates."
---

# Phase 4: Build

**Recommended session tier:** `orchestrator` (`loop-build <epic>`) or `author` (`loop-build <work item>` / fast-tier).
**Step profile:** `frontier_exploration: disabled` → `authoring: required` → `local_gate: required` → `distributed_gate: required`.
**Shared references:** [gate-protocol.md](../../../harness/references/gate-protocol.md) (Steps 3–4) · [frontier-loop.md](../../../harness/references/frontier-loop.md) (lazy Gate re-entry only).

## 1. Frontier Exploration (Disabled)

```pseudo
# loop.yaml sets frontier_exploration: disabled -> pre-settled upstream; jumps directly to Authoring
if tier == "standard":
  assert upstream_approved("docs/sdlc/<epic>/plan.md")
else:
  confirm_fast_tier_target_and_path_floors(tier)  # routine/expedited/emergency -> implicit trunk (wi/* -> main)
```

## 2. Authoring (Required)

```pseudo
# Single-layer worktree, workspace: inherit across all 4 tools, prefix mutating git with LOOP_PHASE=build
switch mode:
  case "epic":
    run("node harness/scripts/epic-build.mjs init --epic <epic>")
    while ready_wis = run("node harness/scripts/epic-build.mjs next --epic <epic> [--pr-per-wi]") is non_empty:
      for wi in ready_wis:  # up to caps.parallel_worktrees_max with exclusive owned_paths[] leases
        wt = run("node harness/scripts/epic-build.mjs claim --epic <epic> --wi <wi.id> [--manual-approval]")
        run("npm run telemetry:status -- --issue <wi.num> --state in_progress")
        run("node harness/scripts/context-pack.mjs --phase build --target <wi.target> --epic <epic> --wi <wi.id>")
        dispatch_builder(workspace="inherit", worktree=wt, owned_paths=wi.owned_paths)  # TDD; edit only owned_paths[]
        wi_local_gate_and_integrate(epic, wi, flags)
  case "work_item":
    wt = run("node harness/scripts/epic-build.mjs claim --epic <epic> --wi <wi.id> --interactive-wi")
    run("npm run telemetry:status -- --issue <wi.num> --state in_progress")
    dispatch_builder(workspace="inherit", worktree=wt, owned_paths=wi.owned_paths)
    wi_local_gate_and_integrate(epic, wi, flags + ["--approve-per-wi"])
```

## 3. Local Gate (Required)

```pseudo
procedure wi_local_gate_and_integrate(epic, wi, flags):
  run("npm run check:tier0")  # cap 3 attempts / 2 consecutive repeats
  run("npm run test:tier1")
  run("git diff <base>...HEAD > /tmp/wi-diff.patch")
  if tier in ["routine", "expedited"]:
    run("node harness/scripts/jev-tier-check.mjs --diff /tmp/wi-diff.patch --tier <tier>")
    run("node harness/scripts/jev-proportionality-guard.mjs --diff /tmp/wi-diff.patch --tier <tier> --target <wi.target>")
  if tests_changed("/tmp/wi-diff.patch"):
    run("node harness/scripts/jev-test-guard.mjs --diff /tmp/wi-diff.patch --target <wi.target>")
  # Run Step 3.2 (context-less lens review + jev-triage --dedupe + lens-assemble route) from harness/references/gate-protocol.md
  if "--approve-per-wi" in flags or manual_approval_required(flags):
    choice = pause_for_human_choice(["Approve", "Approve with PR", "Reject"])
    switch choice:
      case "Reject": return PRESERVE_WORKTREE_AND_HALT
      case "Approve with PR": return OPEN_WI_PR_FOR_DISTRIBUTED_GATE
      case "Approve": assert branch_mode != "trunk"  # PR-less local integration onto main is disallowed on trunk
  run("node harness/scripts/epic-build.mjs integrate --epic <epic> --wi <wi.id>")
  run("npm run telemetry:publish -- --phase build --target <wi.target> --gate local --tier standard --issue <wi.num> --approval-status plan_authorized")
  run("npm run telemetry:status -- --issue <wi.num> --state awaiting_epic_pr --plan docs/sdlc/<epic>/plan.md --approval-status plan_authorized")
```

## 4. Distributed Gate (Required)

```pseudo
if mode == "epic":
  receipt = run("node harness/scripts/epic-build.mjs receipt --epic <epic> --format markdown")
  if "--auto-open-epic-pr" not in flags and pause_for_human_choice(["Approve", "Reject"], receipt) == "Reject":
    return HALT_FOR_REWORK
  ensure_epic_branch_pushed("epic/<num>-<slug>")
  pr_num = open_pr("epic/<num>-<slug>", base="main")  # GUARD G4 ASK; closes Epic + WIs on merge
  # Delegates to distributed_gate() in harness/references/gate-protocol.md (`telemetry:evidence`, `pr-listen.mjs`, `telemetry:flush` on merge/close)
  distributed_gate(pr_num, epic, phase="build")
else:
  # Work-Item / fast-tier PR (`wi-to-epic` or `wi-to-main`)
  pr_num = open_pr("wi/<issue-num>-<slug>", base=target_base)  # GUARD G4 ASK
  distributed_gate(pr_num, epic, phase="build", target=wi.target)
```
