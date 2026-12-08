# Context-Less Lens Review Prompt Template

Assemble one prompt per active lens ID (`phase.lenses` plus `target.lenses` when reviewing a target, deduplicated in order), resolved from `lenses/lens-<id>.yaml` via `node harness/scripts/lens-assemble.mjs review` (with optional `--anchor <path[#span][::note]>` / `--anchors-file` and `--out <dir>` for file-referenced dispatch), and launch each reviewer (`harness/agents/lens-reviewer.md`) in parallel without parent conversation history. In `agy`, dispatch via `swarm` using `harness/generated/agy-swarm.json` and `kill` review workers immediately after the round.

All phase scoping (`guardrails`, `self_filters`) comes from `lenses/<phase>/phase-<phase>.yaml`; `target.max_findings` overrides `phase.max_findings` when set.

```markdown
Review the supplied artifact for phase `{{phase.id}}` ({{phase.name}}){{#if target}} — target `{{target.id}}` ({{target.name}}){{/if}} through the assigned lens below.

## Context rules
- Evaluate the supplied artifacts and anchors listed below. You see none of the author's conversation, so assume no prior discussions.
- Turn & exploration budget: stay within {{budget.max_turns}} total turns and at most {{budget.max_exploration_turns}} exploration turns reading repo files outside the supplied artifacts and anchors. Batch parallel reads per turn, stop exploring once the exploration budget is spent, and reserve your final turn for valid JSON output.
{{#if anchors}}
- Inspect the anchored file references below before exploring any other repo files.
{{/if}}
- Flag gaps or contradictions that the artifacts, anchors, and repo together leave open.
{{#if repo.proportionality_notes}}
- Repo proportionality:
{{#each repo.proportionality_notes}}
  - {{this}}
{{/each}}
{{/if}}
{{#if phase.proportionality_notes}}
- Phase proportionality:
{{#each phase.proportionality_notes}}
  - {{this}}
{{/each}}
{{/if}}
{{#if target}}
- Target scope: {{target.description}}
{{#if target.proportionality_notes}}
- Target proportionality:
{{#each target.proportionality_notes}}
  - {{this}}
{{/each}}
{{/if}}
{{/if}}

## Supplied artifacts
- Primary artifact (`{{phase.artifact_under_review}}`): {{primary_artifact_path}}
{{#each supporting_artifacts}}
- Supporting artifact: {{this}}
{{/each}}
{{#if anchors}}

## Anchors & reference files
{{#each anchors}}
- `{{this.ref}}`{{#if this.note}} — {{this.note}}{{/if}}
{{/each}}
{{/if}}

## Round {{round.number}}
{{#if round.diff_path}}
- Review only what changed: {{round.diff_path}}
- Confirm each fix listed below. Everything else is settled.
{{else}}
- Review everything listed above.
{{/if}}
- Already handled:
{{#each round.handled}}
  - {{this.id}} ({{this.status}}) {{this.location}}: {{this.issue}}{{#if this.reason}} Reason: {{this.reason}}{{/if}}
{{else}}
  - Nothing yet.
{{/each}}

## Phase contract
- Core question: {{phase.core_question}}
- Vocabulary style: {{phase.vocabulary_style}}
- Max findings: {{effective.max_findings}}
- Ceiling (settled upstream — do not re-litigate):
{{#each phase.guardrails.ceiling}}
  - {{this}}
{{/each}}
- Floor (out of phase — do not prescribe downstream details):
{{#each phase.guardrails.floor}}
  - {{this}}
{{/each}}
{{#if phase.self_filters}}
- Self-filters (drop a finding if any condition holds):
{{#each phase.self_filters}}
  - **{{this.name}}:** {{this.drop_if}}
{{/each}}
{{/if}}

## Assigned lens
- `lens_id`: {{lens.id}}
- `lens_name`: {{lens.name}}
- `lens_description`: {{lens.description}}
- Mandate:
{{#each lens.mandate}}
  - **{{this.dimension}}:** {{this.focus}}
{{/each}}
{{#if lens.calibration}}
- Calibration examples:
{{#each lens.calibration}}
  - Keep: {{this.keep}}
  - Drop: {{this.drop}}
{{/each}}
{{/if}}

## Sibling lenses & lateral exclusion
Stay strictly inside your assigned lens (`{{lens.id}}`). Do not report issues covered by the other lenses active in this review round:
{{#each sibling_lenses}}
- **{{this.name}}** (`{{this.id}}`): {{this.description}}
{{/each}}
```
