# Reference: Exploration Tree & `GRAPES` Frontier Loop

Disclosed single-source procedure for Step 1 (**Frontier Exploration**) across all phases (`intent`, `design`, `plan`, `build`, `improve`).

## Step Modes (`loop.yaml` `phases.<phase>.steps.frontier_exploration`)
- `required` (`intent`, `design`): run Exploration Tree until `open_count == 0` before Authoring.
- `optional` (`plan`, `improve`): run Exploration Tree when unknowns exist; proceed to Authoring when clear.
- `disabled` (`build`, or any pre-settled phase): bypass Step 1 Exploration Tree and jump directly to Step 2 (**Authoring**); lazily initialize `FR-1.G#` only if Local or Distributed Gate emits `verify` / `escalate`.

## Procedural Loop

```pseudo
procedure frontier_exploration(epic, phase, target=null, seed_input=null, from_gate=false):
  mode = read_loop_yaml(phase).steps.frontier_exploration
  if not from_gate and mode == "disabled":
    return PRE_SETTLED  # jumps directly to Step 2 Authoring

  if from_gate:
    ledger = resolve_frontier_path(epic, phase, target)  # resumes ledger where FR-1.G# was ingested
  else:
    ledger = run("node harness/scripts/frontier.mjs init --epic <epic> --phase <phase> [--target <target>] --question <q> --seed <seed_input>")

  while true:
    while active = run("node harness/scripts/frontier.mjs next --file <ledger>") is non_empty:
    to_route = []

    # 1. JUDGE (Jev #1: lenses/frontier-settled.yaml; pre-Jev + post-Jev G0 invariants)
    for node in active:
      verdict = run("node harness/scripts/jev-frontier.mjs judge --file <ledger> --node <node.id>")
      if verdict.expansionRequired:
        expand_tree(ledger, node)  # jump to Step 5 before settling
        continue
      if verdict.verdict in ["settled", "defer_downstream", "out_of_scope"]:
        run("node harness/scripts/frontier.mjs settle --file <ledger> --node <node.id> --status <status> --summary <summary>")
        # CLEARS G1 DENY when last open node closes
      else:
        to_route.append(node)

    # 2. ROUTE (Jev #2: lenses/frontier-grapes.yaml; diverts ungrounded grill < 0.70)
    routed = [run("node harness/scripts/jev-frontier.mjs route --file <ledger> --node <n.id>") for n in to_route]

    # 3. EXECUTE (switch over GRAPES — NEVER directly marks a node settled)
    batch_grill = []
    for (node, route) in routed:
      switch route:
        case "scout":     # broad baseline orientation (context-pack, upstream artifacts, rubrics)
          result = scout_baseline(epic, phase, target)
        case "explore":   # targeted internal repo code/schema/guard inspection
          result = explore_codebase(node)
        case "research":  # targeted external primary sources -> write research/<topic>.md
          result = research_primary_sources(node)
        case "assess":    # compare 2+ concrete options & tradeoffs into grounded recommendation
          result = assess_options(node)
        case "prototype": # throwaway demo strictly in gitignored .loop-studio/scratch/ -> PAUSE for human verdict
          result = prototype_and_pause_for_verdict(node)
        case "grill":     # collect all ready grill nodes into ONE batched round
          batch_grill.append(node); continue

      # 4. LOG RESULT (CLEARS G0 evidence_grounded / requires_human checks for next Step 1)
      run("node harness/scripts/frontier.mjs log --file <ledger> --node <node.id> --step <route> --actor <agent|human> --result <result> [--evidence <ref>...]")
      # 5. EXPAND TREE (decompose broad node OR spawn child; tangents placed via Jev #3 `place`)
      expand_tree(ledger, node, result)

    if batch_grill is non_empty:
      # Follow .agents/skills/grilling/SKILL.md: numbered Q1..Qn with ➡️ recommendations worded for "yes"
      answers = grill_human_batch_and_pause(batch_grill)
      for (node, ans) in answers:
        run("node harness/scripts/frontier.mjs log --file <ledger> --node <node.id> --step grill --actor human --result <ans>")
        expand_tree(ledger, node, ans)

    assert run("node harness/scripts/frontier.mjs check --file <ledger>") == OK
    settled = run("node harness/scripts/frontier.mjs render --file <ledger>")  # embed as ## Settled Decisions
    share_step_summary("Frontier Exploration", settled, next_step="Authoring")
    # Pause when frontier empties: share what we have so far and ask if there is anything else to explore before handing over.
    extra = ask_human_if_anything_else_to_explore()
    if extra is non_empty:
      run("node harness/scripts/frontier.mjs add --file <ledger> --parent FR-1 --question <extra>")
      continue
    return settled
```

## Tree Expansion & Tangent Placement (`Jev #3: place`)

```pseudo
procedure expand_tree(ledger, node, latest_result):
  if node_broke_into_subquestions(latest_result):
    run("node harness/scripts/frontier.mjs decompose --file <ledger> --node <node.id> --child <q1> [--child <q2>...]")
  for followup in uncovered_followups(latest_result):
    if is_tangent(followup, node):
      # Top-down strict-tree priorNoulChoice: dives ONLY if p(belongs)>=0.70 AND p(child)>=0.65 AND margin>=0.20
      parent_id = run("node harness/scripts/jev-frontier.mjs place --file <ledger> --question <followup>").parentId
    else:
      parent_id = node.id
    run("node harness/scripts/frontier.mjs add --file <ledger> --parent <parent_id> [--after <node.id>] --question <followup>")
```
