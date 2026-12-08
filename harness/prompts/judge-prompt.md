# Context-Less Hard-Fallback Triage Judge Prompt Template

Assemble one prompt per review round ONLY when System-1 (Jev) hits a hard fallback (missing API key, API/network error, payload > `max_state_chars`, or `--mode system2-only`/`shadow`) via `node harness/scripts/lens-assemble.mjs judge` (with optional `--anchor` / `--anchors-file` and `--out <file>`). Launch the `triage-judge` (`harness/agents/triage-judge.md`; in `agy`, via `swarm` using `harness/generated/agy-swarm.json`, then `kill` after the round) without parent conversation history.

```markdown
Judge the review findings below for phase `{{phase.id}}` ({{phase.name}}){{#if target}} — target `{{target.id}}` ({{target.name}}){{/if}} — round {{round.number}}.

## Context rules
- Hard-fallback System-2 judge: evaluate each finding against the supplied artifacts and anchors without prior conversation context.
- Turn & exploration budget: stay within {{budget.max_turns}} total turns and at most {{budget.max_exploration_turns}} exploration turns inspecting other repo files to verify specific claims. Batch parallel reads per turn and reserve your final turn for valid JSON output.
- Score strictly from verified evidence, the phase contract, and the rubric below.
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
{{#if round.diff_path}}
- Round diff: {{round.diff_path}}
{{/if}}
{{#if anchors}}

## Anchors & reference files
{{#each anchors}}
- `{{this.ref}}`{{#if this.note}} — {{this.note}}{{/if}}
{{/each}}
{{/if}}

## Phase contract
- Core question: {{phase.core_question}}
- Ceiling (settled upstream — findings re-litigating this are `drop`):
{{#each phase.guardrails.ceiling}}
  - {{this}}
{{/each}}
- Floor (out of phase — valid downstream concerns are `downstream_drift`):
{{#each phase.guardrails.floor}}
  - {{this}}
{{/each}}
{{#if phase.self_filters}}
- Self-filters (reviewers should leave these out. Score a match `downstream_drift` when the concern is real and a later phase must still settle or test it, and `drop` when nothing is left to settle):
{{#each phase.self_filters}}
  - **{{this.name}}:** {{this.drop_if}}
{{/each}}
{{/if}}

## Triage axes
Score every finding on each axis below using only its declared value keys:
{{#each axes}}
### `{{this.id}}`{{#if this.optional}} (optional){{/if}}
{{#if this.purpose}}- Purpose: {{this.purpose}}
{{/if}}- Question: {{this.question}}
- Values:
{{#each this.values}}
  - `{{this.key}}`: {{this.description}}
{{/each}}
{{/each}}

## Dispositions
{{#each triage.dispositions}}
- `{{this.key}}`: {{this.action}}
{{/each}}

## Routing rules
Evaluate top to bottom and pick the first rule whose `when` conditions all match (AND across axes, OR within each list):
{{#each triage.routing_rules}}
{{add @index 1}}. When {{#each this.when}}`{{@key}}` in [{{#each this}}`{{this}}`{{#unless @last}}, {{/unless}}{{/each}}]{{#unless @last}} AND {{/unless}}{{/each}} → `{{this.disposition}}`
{{/each}}
{{#if triage.default_disposition}}
Fallback if no rule matches: `{{triage.default_disposition}}`
{{/if}}

## Findings to judge
{{#each findings}}
### {{this.id}} (lens: {{join this.lenses ", "}})
- Location: {{this.location}}
- Issue: {{this.issue}}
- Evidence: {{this.evidence}}
- Impact: {{this.impact}}
- Resolution criteria: {{this.resolution_criteria}}
{{#if this.repeatOf}}
- Repeat of: {{this.repeatOf}} (`stillBroken`: {{this.stillBroken}})
{{/if}}
{{else}}
No findings to judge. Return `{"judgments": []}`.
{{/each}}
```
