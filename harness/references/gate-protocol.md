# Reference: Symmetric Local & Distributed Gate Protocol

Disclosed single-source procedure for Step 3 (**Local Gate**) and Step 4 (**Distributed Gate**) across all phases (`intent`, `design`, `plan`, `build`, `improve`).

## Step 3: Local Gate (Deterministic -> Context-less Lenses -> Freshness Receipt)

*Step-transition rule:* Before entering Local Gate from Authoring (and before handing over from Local Gate to Distributed Gate), share a brief summary of what was authored/verified and what comes next (skip only when the phase is completely finished).

```pseudo
procedure local_gate(epic, phase, target=null, artifact, supporting=[], anchors=[]):
  # 1. Deterministic checks first (cap: 3 attempts / 2 consecutive identical repeats)
  if phase == "build":
    run("npm run check:tier0")
    run("npm run test:tier1")
  else if phase == "improve":
    run("npm run check:tier0")
    if touched_harness_or_code: run("npm run test:tier1")
  else:
    run("npm run lint:artifacts")
    run("npm run lint:docs-truth")
    run("npm run lint:secrets")

  # 2. Context-less lens review (Round 1 default; Rounds 2-4 conditional on critical/major + fix/verify/escalate; Round 5+ human gate)
  round = 1
  mode_flag = ""  # "--full" after critical/escalate; "--diff <path>" otherwise
  while true:
    # GUARD G2: policy.mjs asks human confirmation before Round 1 non-build lens review
    run("node harness/scripts/lens-assemble.mjs review --phase <phase> [--target <target>] --artifact <artifact> [--supporting <p>...] [--anchor <ref>...] --out <gate-dir>/prompts --round <round> <mode_flag>")

    # Spawn parallel read-only `lens-reviewer` workers (max_turns: 8, max_exploration_turns: 3)
    # In `agy`: dispatch via `swarm` (`action: "add"`, model from harness/generated/agy-swarm.json) and `kill` immediately after round
    findings = collect_reviewer_findings("<gate-dir>/findings.json")

    # Primary System-1 Jev dedupe & argmax triage (separate command; needs network for api.typesafe.ai)
    run("node harness/scripts/jev-triage.mjs --dedupe --phase <phase> [--target <target>] --artifact <artifact> [--supporting <p>...] --findings <gate-dir>/findings.json --out <gate-dir>")

    # Hard fallback ONLY if escalated-findings.json is non-empty (missing key / API error / >64 KB)
    if non_empty("<gate-dir>/escalated-findings.json"):
      run("node harness/scripts/lens-assemble.mjs judge --phase <phase> [--target <target>] --artifact <artifact> --findings <gate-dir>/escalated-findings.json --out <gate-dir>/judge.md")
      sys2 = run_contextless_triage_judge("<gate-dir>/judge.md")  # kill worker after round in agy

    # Route + auto-ingest verify/escalate into frontier + write SHA-256 freshness receipt on clean exit
    route = run("node harness/scripts/lens-assemble.mjs route --jev <gate-dir>/jev-result.json [--judgments <gate-dir>/sys2-judgments.json] --phase <phase> [--target <target>] --epic <epic> --artifact <artifact> --round <round> --out <gate-dir>/route-result.json")

    if not route.summary.nextRound.needsNextRound:
      apply_minor_fixes_if_any(route.frontier_plan.authoring_items)
      if phase != "build":
        run("node harness/scripts/gate-receipt.mjs write --phase <phase> [--target <target>] --artifact <artifact> --round <round>")
        # CLEARS G4 freshness DENY for markdown phase artifacts
      break

    # Symmetric gate-to-frontier routing
    for item in route.frontier_plan.authoring_items: author_fix(item)
    if non_empty(route.frontier_plan.autonomous_exploration_items) or non_empty(route.frontier_plan.human_escalation_items):
      # Already ingested as FR-1.G# -> resume harness/references/frontier-loop.md until open_count == 0
      frontier_exploration(epic, phase, target, from_gate=true)
      author_updates_from_settled_frontier()

    round += 1
    if round > 4: pause_for_human_extended_round_approval("--approve-extended-rounds")
    mode_flag = "--full" if had_critical_or_escalate else "--diff <round-diff>"

  # 3. Human local approval & freshness verification (non-build phase artifacts; build handles WI pause in loop-build/SKILL.md)
  if phase == "build":
    return PASS_LOCAL_GATE
  present_loop_receipt("Telemetry: pending-approval")
  choice = pause_for_human_choice(["Approve", "Approve with PR", "Reject / Edit"])
  if choice == "Reject / Edit":
    apply_requested_edits_or_reopen_frontier()
    return local_gate(epic, phase, target, artifact, supporting, anchors)  # fresh review pass
  if run("npm run check:gate-freshness -- --phase <phase> [--target <target>] --artifact <artifact>") != OK:
    return local_gate(epic, phase, target, artifact, supporting, anchors)  # re-gate stale substantive edits
  update_frontmatter_status(artifact, "approved")  # CLEARS G4 publish DENY
  return choice
```

## Step 4: Distributed Gate (PR + CI + Bounded Listening)

*Publish visibility rule:* Whenever executing any publish action (`telemetry:file-issue`, `telemetry:publish`, `telemetry:evidence`, `git push`, `gh pr create`, `telemetry:flush`), report what is being published (target issue/PR/branch/artifact) and its live status (`published`, `queued`, `pushed`, `opened`, or `flushed`) as it runs.

```pseudo
procedure distributed_gate(pr_num, epic, phase, target=null):
  # GUARD G4: `gh pr create` asks confirmation; `gh pr merge` / `gh pr review --approve` / `resolveReviewThread` are hard-DENY'd
  share_publish_status("telemetry:evidence", pr_num)
  run("npm run telemetry:evidence -- --pr <pr_num> --phase <phase> [--target <target>] ...")
  while true:
    outcome = run("node harness/scripts/pr-listen.mjs listen --pr <pr_num> --phase <phase> [--target <target>] [--timeout <sec>]")
    switch outcome.status:
      case "merged" | "closed":
        share_publish_status("telemetry:flush", pr_num)
        run("npm run telemetry:flush")
        return FINAL_RECEIPT
      case "findings":
        # External PR review comments NEVER drop; CI failures route directly to frontier_plan
        if has_substantive_or_escalate_or_cap_hit(outcome):
          return HARD_STOP_FOR_HUMAN
        apply_clear_in_phase_fixes(outcome)
        local_gate(epic, phase, target, artifact)  # mandatory fresh Local Gate before push
        push_and_update_evidence(pr_num)
      case "paused" | "hard-stopped" | "timeout" | "offline_or_rate_limited":
        return CLEAN_EXIT_WITH_RESUME_COMMAND
```
