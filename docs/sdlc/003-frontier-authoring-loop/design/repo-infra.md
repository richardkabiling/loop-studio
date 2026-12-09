---
epic_id: "003"
target: "repo-infra"
intent_ref: "../intent.md"
ac_ids:
  - AC-007
  - AC-009
  - AC-010
status: approved
---

# Design: Repository Infrastructure, CI & GitHub Automation (`repo-infra`)

## Intent Traceability

| AC ID | How This Target Satisfies It |
| :--- | :--- |
| `AC-007` | Updates `.github/pull_request_template.md` with explicit Distributed Gate review-evidence and human-authority cues (recording distributed-gate findings/dispositions in managed PR review evidence, concise factual thread replies, and affirming that human review threads are never auto-resolved and PRs are never auto-approved or auto-merged). |
| `AC-009` | Keeps repository PR metadata aligned with the updated 4-step spine (`frontier exploration -> authoring -> local gate -> distributed gate`) and managed PR review evidence (`<!-- loop-studio:pr-evidence v1 -->`), without altering required CI checks or `package.json`. |
| `AC-010` | Preserves minimal, solo-maintained local-first repository infrastructure—keeping `.github/workflows/ci.yml` strictly read-only (`contents: read`) with zero hosted webhook automation, GitHub Actions write bots, or extra npm scripts. |

## Proportionality & Scope

- **In scope:**
  - **`.github/pull_request_template.md`:** Add a concise Distributed Gate checklist/evidence cue under `## Local Gate & Review Evidence` (renamed/clarified to `## Local & Distributed Gate Evidence` or adding a short Distributed Gate subsection) referencing managed PR review evidence (`<!-- loop-studio:pr-evidence v1 -->`), bounded post-publish listening (`node harness/scripts/pr-listen.mjs listen`), and the human merge/thread-resolution boundary.
- **Explicitly out of scope:**
  - **No changes to `package.json`:** `harness/scripts/pr-listen.mjs` is an agent-invoked runtime script (`node harness/scripts/pr-listen.mjs <listen|mark-addressed|reply>`), matching existing direct invocations of `context-pack.mjs`, `lens-assemble.mjs`, and `jev-triage.mjs` without adding npm script aliases.
  - **No changes to `.github/workflows/ci.yml`:** Existing `contents: read` permissions, path filters (`harness/**` already triggers both `tier0` and `tier1`), and required branch-protection check names (`"Tier 0 — Static, Linters & Sync"`, `"Tier 1 — Unit & Contract Tests"`) already cover all Epic 003 changes.
  - **No changes to `.github/ISSUE_TEMPLATE/*.yml`, `.githooks/`, `.gitignore`, `biome.json`, or `scripts/setup-github.sh`:** Target list is unchanged (20 targets), `.loop-studio/` is already gitignored and Biome-ignored (covering `.loop-studio/pr-listener/` automatically), and no new GitHub labels are introduced.

## Interfaces, Contracts & Boundaries

### 1. Pull Request Template Contract (`.github/pull_request_template.md`)
- Preserve all existing sections and markers (`## Summary`, `## Local Gate & Review Evidence` / Distributed Gate evidence cue, `## Deferred Follow-ups (if any)`), ensuring compatibility with `npm run telemetry:evidence` (`<!-- loop-studio:pr-evidence v1 -->`), Epic 001's canonical ticket linking, and Epic 002's `Closes #...` vs. `Relates to #...` conventions.
- Add concise, non-verbose guidance for Distributed Gate listening outcomes:
  - Managed PR review evidence comment captures distributed-gate findings, dispositions, and autonomous fix cycles.
  - Concise factual replies may be posted on addressed review threads, while thread resolution, PR approval, and PR merge remain strictly human-controlled.

### 2. Unchanged CI & Branch-Protection Invariant
- `.github/workflows/ci.yml` remains strictly read-only (`permissions: { contents: read }`) with unchanged job display names so `scripts/setup-github.sh` branch protection requires zero reconfiguration.
- `pr-listen.mjs` relies on GitHub's standard `statusCheckRollup` output from existing CI jobs (`tier0`, `tier1`, optional `tier2-*`) without requiring any custom CI status reporter or GitHub Action step.

## Failure Modes, Safety & Recovery

| Failure Mode | Mitigation |
| :--- | :--- |
| **Breaking required branch-protection check names in CI** | `.github/workflows/ci.yml` is untouched; exact job names (`Tier 0 — Static, Linters & Sync`, `Tier 1 — Unit & Contract Tests`) remain intact. |
| **Accidentally escalating CI token permissions or adding server-side bots** | CI stays `contents: read`; all post-publish listening and merge reconciliation run locally via `gh` CLI (`harness-runtime`). |
| **PR template drift breaking `lint:docs-truth` or telemetry references** | Keep every command reference in `.github/pull_request_template.md` verified against `package.json` and `harness/scripts/`, validated at Tier 0 by `npm run check:tier0`. |

## Hard-to-Reverse Decisions (ADRs)

- None (infrastructure stays minimal; listener module and invocation seam are recorded in [ADR-002](../adr/ADR-002-bounded-pr-listener-and-human-authority-guards.md)).

## Verification Strategy (Tier 0–3)

- **Tier 0:** `npm run check:tier0` (`lint:biome`, `typecheck`, `lint:docs-truth`, `lint:secrets`) — confirms zero broken references or formatting regressions.
- **Tier 1:** `vitest run tests/harness` — confirms existing `repo-infra` contract assertions (`.github/ISSUE_TEMPLATE/work-item.yml` target sync, `package.json` scripts, `.gitignore` / `biome.json` `.loop-studio` ignores) remain green without modification.
- **Tier 2 / 3 (if applicable):** N/A — a single markdown PR template update requires no Tier 2/3 pipeline changes.
