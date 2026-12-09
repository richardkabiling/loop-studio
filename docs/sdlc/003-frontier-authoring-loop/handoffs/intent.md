---
epic_id: "003"
phase: "intent"
target: "harness-agents,harness-runtime,harness-rubrics,harness-docs,repo-infra"
next_phase: "design"
---

# Phase Handoff: Intent

## Completed Artifacts

- `docs/sdlc/003-frontier-authoring-loop/intent.md` (`status: approved`, `AC-001`–`AC-010`)
- GitHub Parent Epic Issue `#11` (`type:epic`, `tier:standard`): `https://github.com/richardkabiling/loop-studio/issues/11`

## Settled Decisions

- **Renamed 4-step spine & `GRAPES` Frontier Exploration taxonomy (`AC-001`):** Formalize the four uniform SDLC phase steps across all 5 phases (`intent`, `design`, `plan`, `build`, `improve`) as **`frontier exploration` → `authoring` → `local gate` → `distributed gate`**. Unify six Frontier Exploration activities under **`GRAPES`**: **`Scout`** (pre-explore baseline repo/artifact context before asking questions), **`Assess`** (pre-research options and tradeoffs to bring grounded recommendations), **`Grill`** (human decision-tree interview), **`Research`** (deep primary-source investigation), **`Explore`** (targeted codebase inspection), and **`Prototype`** (strictly ephemeral throwaway empirical validation whose artifacts never persist as non-build phase deliverables or enter `spec/*` PRs). Preserve per-phase upfront step profiles (`intent`/`design` required with `Grill` required; `plan`/`improve` optional; `standard` `build` empty upfront with brief confirmation on fast tiers).
- **Orthogonal Frontier Processing Model (`AC-002`, `AC-003`):** Separate triage disposition (`fix`, `verify`, `escalate`, `defer`, `drop`) from frontier readiness: unsettled items invoke only the specific `GRAPES` activities they need, while already-clear items skip unnecessary exploration straight to **Authoring → Local Gate**. Treat **`local gate`** and **`distributed gate`** symmetrically as frontier sources—routing findings through the same 5-disposition discipline, with the invariant that human PR comments/reviews are never silently dropped (disputed or ambiguous human comments escalate to the human).
- **Post-Publish Distributed-Gate Listening Through PR Merge (`AC-004`, `AC-008`):** After publishing (opening or pushing to) a PR across any phase (`spec/*`, `wi/*`, `epic/*`, fast-tier, `improve`), listen within a bounded wait window across CI checks, automated PR review bots, human PR reviews/threads, and PR merge/close state. Terminal PR state changes (merge/close) and human PR reviews exit wait immediately; early automated CI/bot findings wait (within the bounded window) for sibling in-flight automated checks to settle into a consolidated batch. Once CI is green with no unaddressed findings, announce ready-to-merge and continue waiting up to the remaining bounded window. Reconcile immediately on merge/close (respecting Epic 002's precedence that intermediate `wi/* → epic/*` PR merges update PR review evidence without closing tickets or recording a `main`-landed `distributed` milestone), and exit gracefully and non-blockingly on timeout, offline, or rate-limit with an explicit on-demand re-check/resume path.
- **Bounded Autonomous Loop-Back, Mixed Batches & Safety Hard-Stops (`AC-005`, `AC-006`):** Settle the full active frontier batch before authoring/pushing. Drop/defer-only batches record dispositions, mark items addressed for the listener, skip authoring/pushing without consuming a cycle cap, and continue waiting. Under bounded standing push authority delegated by human-authorized initial PR publication, clear in-phase fix batches autonomously run any needed factual exploration, author fixes, pass the **automated Local Gate** (deterministic checks, semantic guards, context-less lens review/triage), push to the open PR, and start a fresh bounded wait window within configured CI retry and PR-review cycle caps. Mixed batches (clear `fix` + `Grill`/`escalate`) run factual exploration first and pause once for interactive human resolution before authoring/pushing. Hard-stop on `escalate`, `Grill`, disputed human comments, substantive `spec/*` scope/requirement/AC changes, upstream artifact contradictions, safety/guard blocks, or cap exhaustion.
- **PR Thread Policy & Human Merge Authority (`AC-007`):** Record distributed-gate findings/dispositions in managed PR review evidence and optionally post concise factual replies on addressed review threads; never auto-resolve human threads, never auto-approve PRs, and never auto-merge PRs.
- **Harness-Wide Propagation, Telemetry Compatibility & Independence (`AC-009`, `AC-010`):** Propagate across `harness-agents`, `harness-runtime`, `harness-rubrics`, `harness-docs`, and `repo-infra` with four-tool parity (`agy`, Claude Code, Cursor, Codex), solo-tool proportionality (no hosted webhooks or persistent daemons), backward-compatible additive extensions to Epic 001's `schema_version: "1.0"` telemetry contract, and full independence from Epic 002 (`002-epic-build-gating`). Future product `packages/*` and `skills/*` are explicitly out of scope.

## Deferred Items (Non-Blocking)

- None (all 7 Jev-settled Round 1 major findings resolved; Round 2 `--diff` verified clean with 0 findings across all 4 lenses).

## Next Action

Run **`/loop-design`** for each affected target in `docs/sdlc/003-frontier-authoring-loop/intent.md` (independent targets can run in parallel):
- `node harness/scripts/context-pack.mjs --phase design --epic 003-frontier-authoring-loop --target harness-agents`
- `node harness/scripts/context-pack.mjs --phase design --epic 003-frontier-authoring-loop --target harness-runtime`
- `node harness/scripts/context-pack.mjs --phase design --epic 003-frontier-authoring-loop --target harness-rubrics`
- `node harness/scripts/context-pack.mjs --phase design --epic 003-frontier-authoring-loop --target harness-docs`
- `node harness/scripts/context-pack.mjs --phase design --epic 003-frontier-authoring-loop --target repo-infra`
