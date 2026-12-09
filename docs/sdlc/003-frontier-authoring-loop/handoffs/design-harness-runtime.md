---
epic_id: "003"
phase: "design"
target: "harness-runtime"
next_phase: "plan"
---

# Phase Handoff: Design (`harness-runtime`)

## Completed Artifacts

- `docs/sdlc/003-frontier-authoring-loop/design/harness-runtime.md` (`status: approved`, covers `AC-002`–`AC-010`)
- `docs/sdlc/003-frontier-authoring-loop/adr/ADR-001-unified-gate-to-frontier-pipeline.md`
- `docs/sdlc/003-frontier-authoring-loop/adr/ADR-002-bounded-pr-listener-and-human-authority-guards.md`
- GitHub Parent Epic Issue `#11` (`type:epic`, `tier:standard`)

## Settled Decisions

- Dedicated deep module `harness/scripts/pr-listen.mjs` (`listen`, `mark-addressed`, `reply`), invoked directly via `node harness/scripts/pr-listen.mjs` (zero new `package.json` scripts), persisting atomic locked state under shared git-common-dir `.loop-studio/pr-listener/pr-<N>.json` with per-commit push idempotency (`recorded_push_commits[]`) and item-keyed reply idempotency (`<!-- loop-studio:pr-reply item:<item_id> -->` + hygiene exit `3`).
- Conservative uniform human-priority handling of all external PR comments/reviews for this iteration (bot-vs-human actor differentiation and `known_bot_logins` deferred), ignoring Loop Studio's own managed comments/replies and keying addressed state on `(item_id, updated_at)`.
- Symmetric Gate-to-Frontier pipeline: deterministic failures (Tier 0/1 & CI) bypass `jev-triage.mjs`; semantic critiques (local lenses always; PR reviews case-by-case) use `jev-triage.mjs` + `lens-assemble.mjs route` with formal `frontier_plan` projection and external PR review `drop -> escalate` promotion.
- Fail-closed `harness/guards/policy.mjs` shell rules blocking `gh pr merge`, `gh pr review --approve`, and `resolveReviewThread` across all four tools (`agy` exit-0 JSON deny); additive `schema_version: "1.0"` `distributed_gate` telemetry summary; `baseRefName` / optional `pr_scope`-aware merge reconciliation (`main` vs. `epic/*`); `LOOP.html` script truth check in `lint-docs-truth.mjs`; active listener count in `doctor.mjs`.

## Deferred Items (Non-Blocking)

- None (Round 1 resolved 1 major + 1 minor finding; Round 2 `--diff` verified clean with 0 findings across all 4 lenses).

## Next Action

- Run **`/loop-plan`** for Epic `003-frontier-authoring-loop` (`#11`) once all five target designs are approved: `node harness/scripts/context-pack.mjs --phase plan --epic 003-frontier-authoring-loop`.
