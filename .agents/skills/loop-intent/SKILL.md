---
name: loop-intent
description: Runs the Intent phase of the Loop Studio SDLC harness (Exploration Tree GRAPES, write intent.md and GitHub Epic issue, run local gate with context-less intent lenses and freshness receipt, and optionally open a spec PR). Use for standard-tier features, architecture, or contract changes.
---

# Phase 1: Intent

**Recommended session tier:** `reasoning` (strongest model, high effort).
**Step profile:** `frontier_exploration: required` → `authoring: required` → `local_gate: required` → `distributed_gate: optional` (`Approve with PR`).
**Shared references:** [frontier-loop.md](../../../harness/references/frontier-loop.md) (Step 1) · [gate-protocol.md](../../../harness/references/gate-protocol.md) (Steps 3–4).

## 1. Frontier Exploration (Required)

```pseudo
ensure_or_checkout_branch("epic/<epic-id>-<slug>", base="main")
run("node harness/scripts/context-pack.mjs --phase intent --epic <epic_slug>")
# Run harness/references/frontier-loop.md (GRAPES Exploration Tree until open_count == 0).
# Stay strictly above the Intent floor: problem, actors, non-goals, policy invariants, EARS AC-### only.
settled_log = frontier_exploration(epic_slug, phase="intent", seed_input=user_seed)
```

## 2. Authoring (Required)

```pseudo
# GUARD G1: policy.mjs verifies open_count == 0 + ASK on creating intent.md
write_from_template("harness/templates/intent.md", "docs/sdlc/<epic_slug>/intent.md", {
  github_epic: "#TBD",       # NEVER file GitHub Epic before local gate approval
  status: "draft",
  settled_decisions: settled_log,
})
```

## 3. Local Gate (Required)

```pseudo
# GUARD G2 ASK -> T0 -> context-less lenses -> Jev -> SHA-256 receipt -> human approval -> status: approved
choice = local_gate(epic_slug, phase="intent", artifact="docs/sdlc/<epic_slug>/intent.md")
run("npm run telemetry:file-issue -- --kind epic --artifact docs/sdlc/<epic_slug>/intent.md --key epic:<epic-id> ...")
run("npm run telemetry:publish -- --phase intent --gate local --tier standard --artifact docs/sdlc/<epic_slug>/intent.md")
```

## 4. Distributed Gate (Optional)

```pseudo
if choice == "Approve with PR":
  pr_num = branch_push_and_open_pr("intent/<epic-id>-<slug>", base="epic/<epic-id>-<slug>")  # GUARD G4 ASK
  # Delegates to distributed_gate() in harness/references/gate-protocol.md (`telemetry:evidence`, `pr-listen.mjs`, `telemetry:flush` on merge/close)
  distributed_gate(pr_num, epic_slug, phase="intent")
else:
  commit_and_push_branch("epic/<epic-id>-<slug>")
write_handoff("docs/sdlc/<epic_slug>/handoffs/intent.md")
```
