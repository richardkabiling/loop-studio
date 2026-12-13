---
name: loop-design
description: Runs the Design phase per affected target in the Loop Studio SDLC harness (Exploration Tree GRAPES with mandatory prototype verdict & grilling pause, write design/<target>.md and ADRs, run local gate with target lenses and freshness receipt, and optionally open a spec PR).
---

# Phase 2: Design (Per Target)

**Recommended session tier:** `reasoning`.
**Step profile:** `frontier_exploration: required` → `authoring: required` → `local_gate: required` → `distributed_gate: optional` (`Approve with PR`).
**Shared references:** [frontier-loop.md](../../../harness/references/frontier-loop.md) (Step 1) · [gate-protocol.md](../../../harness/references/gate-protocol.md) (Steps 3–4).

Run once per affected target in `intent.md`. When multiple targets exist, present the full target/wave map first and confirm scope before starting.

## 1. Frontier Exploration (Required)

```pseudo
assert upstream_approved("docs/sdlc/<epic_slug>/intent.md")
ensure_or_checkout_branch("epic/<epic-id>-<slug>")
run("node harness/scripts/context-pack.mjs --phase design --epic <epic_slug> --target <target_id>")
# Run harness/references/frontier-loop.md (GRAPES Exploration Tree until open_count == 0):
#   - Load .agents/skills/grilling/SKILL.md before grilling rounds.
#   - Prototypes stay in gitignored .loop-studio/scratch/; PAUSE for human verdict before Authoring.
#   - Stay above code-level internals; assign verification to loop.yaml tiers (tier0-tier3).
settled_log = frontier_exploration(epic_slug, phase="design", target=target_id, seed_input="intent.md ACs")
```

## 2. Authoring (Required)

```pseudo
# GUARD G1: policy.mjs verifies intent.md approved + open_count == 0 + ASK
write_from_template("harness/templates/design.md", "docs/sdlc/<epic_slug>/design/<target_id>.md", {
  status: "draft",
  settled_decisions: settled_log,  # embeds ## Settled Decisions (Exploration Tree Log)
})
record_adrs_if_hard_to_reverse("docs/sdlc/<epic_slug>/adr/")
```

## 3. Local Gate (Required)

```pseudo
# GUARD G2 ASK -> T0 -> context-less target lenses -> Jev -> SHA-256 receipt -> human approval -> status: approved
choice = local_gate(epic_slug, phase="design", target=target_id, artifact="docs/sdlc/<epic_slug>/design/<target_id>.md", supporting=["docs/sdlc/<epic_slug>/intent.md"])
run("npm run telemetry:publish -- --phase design --target <target_id> --gate local --tier standard --artifact docs/sdlc/<epic_slug>/design/<target_id>.md")
```

## 4. Distributed Gate (Optional)

```pseudo
if choice == "Approve with PR":
  pr_num = branch_push_and_open_pr("design/<epic-id>-<target_id>", base="epic/<epic-id>-<slug>")  # GUARD G4 ASK
  # Delegates to distributed_gate() in harness/references/gate-protocol.md (`telemetry:evidence`, `pr-listen.mjs`, `telemetry:flush` on merge/close)
  distributed_gate(pr_num, epic_slug, phase="design", target=target_id)
else:
  commit_and_push_branch("epic/<epic-id>-<slug>")
write_handoff("docs/sdlc/<epic_slug>/handoffs/design-<target_id>.md")
```
