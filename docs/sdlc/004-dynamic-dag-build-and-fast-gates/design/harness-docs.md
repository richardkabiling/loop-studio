---
epic_id: "004"
target: "harness-docs"
intent_ref: "../intent.md"
ac_ids:
  - AC-001
  - AC-002
  - AC-003
  - AC-004
  - AC-005
  - AC-006
  - AC-007
  - AC-008
  - AC-009
  - AC-010
status: approved
---

# Design: Harness Visual Infographic (`harness-docs` / `LOOP.html`)

## Intent Traceability

| AC ID | How This Target Satisfies It |
| :--- | :--- |
| `AC-001` | `#sdlc-loop` Build card and `#branching-ci` illustrate dynamic DAG scheduling, exclusive path-ownership leasing, immediate per-WI local gates, serial squash integration onto `epic/<num>-<slug>`, moved-tip deterministic re-verification, and incremental `epic/*` pushing. |
| `AC-002` | `#branching-ci` and `#sdlc-loop` depict the single end-of-epic local receipt pause, consolidated `epic/*` → `main` PR, and forward-only post-rejection rework with downstream re-verification. |
| `AC-003` | `#branching-ci` documents explicit `loop-build <epic>` overrides (`--approve-per-wi`, `--pr-per-wi`, `--auto-open-epic-pr`, as defined in [harness-agents.md](./harness-agents.md)) and opt-in `trunk` epics without hiding the default workflow. |
| `AC-004` | `#sdlc-loop` and `#branching-ci` contrast autonomous `loop-build <epic>` execution against always-gated `loop-build <work item>` execution (manual approval, `Approve` onto `epic/*` vs. `Approve with PR` `wi/*` → `epic/*` vs. `trunk` PR-only). |
| `AC-005` | `#sdlc-loop` Plan card and `#branching-ci` inline SVG flip the default to `epic/<num>-<slug> (default)` for standard epics (no branch-mode grill) while showing per-WI `wi/*` worktree branches off `epic/<num>-<slug>`, distinct from `wi/*` → `main` branches for standalone/fast-tier/opt-in `trunk` builds. |
| `AC-006` | `#branching-ci` summarizes mid-DAG safety halts (preserving `epic/*` and halted/in-flight worktrees for in-place resume) and offline warn-and-continue vs. non-fast-forward divergence halt. |
| `AC-007` | `#branching-ci` documents `status:in-progress` and `status:awaiting-epic-pr` labels, `plan_authorized` pre-PR telemetry, and single-count Epic closure (`epic-to-main` vs. final `trunk` WI merge). |
| `AC-008` | `#tiers-floors` and `#branching-ci` confirm `routine`, `expedited`, and `emergency` builds stay implicitly on `trunk` (`wi/*` → `main`) with manual approval, PR + CI, and `path_floors` escalation. |
| `AC-009` | `#four-tool` Hard Safety Boundaries list highlights blocking direct `main` commits and pushes during `build`, forbidding force-push/rewrites, and preserving human-only PR merge/approval/thread resolution. |
| `AC-010` | `#local-gate` highlights concurrent ordered Tier 0, worktree-safe incremental `tsc`, and bounded-concurrency Jev triage/test-guard; `#four-tool` updates `builder` to single-layer `workspace: inherit` orchestrator worktrees + `.loop-studio/epic-state/`; `#commands` adds `build:epic` and `telemetry:status` synced with `package.json`. |

## Proportionality & Scope

- **In scope:**
  - Updating content, inline SVGs, and command cards inside standalone `LOOP.html` across `#sdlc-loop`, `#local-gate`, `#branching-ci`, `#four-tool`, and `#commands` to stay factually synchronized with `loop.yaml`, `AGENTS.md`, and `package.json`.
  - Preserving zero external runtime/CDN dependencies, offline self-containment, accessible SVG labels (`role="img"`, `aria-label`, `tabindex="0"` frames), readable contrast, and clean print styles.
- **Explicitly out of scope:**
  - Introducing JS frameworks, build steps, external fonts/scripts, or new interactive dashboard chrome inside `LOOP.html`.
  - Duplicating full `loop.yaml` configuration tables in prose where concise visual summaries suffice.

## Interfaces, Contracts & Boundaries

`LOOP.html` is a single standalone HTML file synced to canonical sources (`loop.yaml`, `AGENTS.md`, `package.json`) and checked by `npm run lint:docs-truth`:

- **Section `#sdlc-loop` (Top SVG + `Plan` & `Build` cards):**
  - Updates the top `#sdlc-loop` SVG Build box (`LOOP.html#L1057`) and `aria-label` so it reflects `epic/*` default + `wi/*` worktrees + consolidated PR + CI rather than `wi/*` PR-per-WI only.
  - `Plan` card reflects quiet implicit `epic` branching default and dynamic DAG dependencies + `owned_paths[]` (retiring mandatory static wave barriers).
  - `Build` card reflects dual entrypoints (`loop-build <epic>` dynamic DAG + incremental `epic/*` push + single consolidated Epic PR vs. `loop-build <work item>` manual approval and independent `trunk` `wi/*` → `main` PRs).
- **Section `#local-gate` & `#tier-banner`:**
  - Updates the local-gate fast-check summary to reflect concurrent ordered Tier 0 (`run-tier0.mjs`), worktree-safe incremental `tsc` (`.loop-studio/cache/tsconfig.tsbuildinfo`), and bounded-concurrency Jev triage & test-guard (`concurrency: 4`).
  - Updates `#tier-banner` `aria-live` tier-filter descriptions (`LOOP.html#L2145-L2158`) so screen-reader announcements accurately contrast `standard` implicit `epic/*` execution against fast-tier `trunk` (`wi/*` → `main`).
- **Section `#branching-ci`:**
  - Updates the `#branching-ci` section description (`LOOP.html#L1557`) and post-SVG topology caption (`LOOP.html#L1605`) to eliminate stale `trunk`-default and static-wave prose, explicitly documenting dynamic DAG scheduling and runtime path-ownership leasing.
  - Updates the inline Branching SVG (`aria-label` + layout/proportions in `LOOP.html#L1566` so narrow or split-pane viewports remain legible without label overlap) to show `epic/<num>-<slug> (default)` with per-WI `wi/*` worktree branches integrating serially (or via optional `wi/*` → `epic/*` PRs) into one consolidated `epic/*` → `main` PR, clearly separated from `wi/*` → `main` branches used by standalone, fast-tier, and opt-in `trunk` builds.
  - Expands the Distributed Gate & Reconciliation callout (`LOOP.html#L1654-L1670`) to cover `status:in-progress` / `status:awaiting-epic-pr` markers, `plan_authorized` telemetry, `wi-to-epic` vs. `epic-to-main` vs. `wi-to-main` reconciliation, explicit overrides (`--approve-per-wi`, `--pr-per-wi`, `--auto-open-epic-pr` anchored to `harness-agents.md`), and concrete operator recovery steps for: (1) mid-DAG safety halts (inspecting preserved halted/in-flight worktrees and resuming in place via `loop-build <epic>` vs. reset), (2) non-fast-forward `epic/*` divergence (reconciling local/remote `epic/<num>-<slug>` without force-pushing before resuming), (3) offline end-of-epic PR pauses (retaining `epic/*` until remote access returns to push and open the consolidated PR), and (4) consolidated receipt rejection (`loop-build <work item>` forward-only rework followed by `loop-build <epic>` downstream re-verification).
- **Section `#four-tool`:**
  - Updates the `builder` role badge from `worktree` to `inherit (orchestrator worktree)` and documents single-layer `.loop-studio/worktrees/` isolation + `.loop-studio/epic-state/`.
  - Expands Hard Safety Boundaries to cite blocking direct `main` commits and pushes during `build`, no force-pushing/rewriting pushed history, and worktree-confined file writes.
- **Section `#commands`:**
  - Adds `build:epic` (`epic-build.mjs`) and `telemetry:status` (`ticket-telemetry.mjs status`) entries matching exact `package.json` script names so `npm run lint:docs-truth` passes cleanly, paired with concise fresh-session handoff notes explaining how `build:epic` resumes `.loop-studio/epic-state/` + preserved worktrees in place and how `telemetry:status` / `telemetry:flush` inspect and drain queued offline markers and pending PRs.

## Failure Modes, Safety & Recovery

- **Docs-truth drift:** Any `npm run <script>` cited inside `LOOP.html` is checked by `npm run lint:docs-truth` against `package.json`; script references stay strictly synced with `package.json` (`build:epic`, `telemetry:status`).
- **Accessibility / Offline regressions:** All diagrams remain inline SVG inside focusable `.diagram-frame` containers with descriptive `aria-label` attributes, WCAG-compliant foreground/background contrast, and zero external requests.

## Hard-to-Reverse Decisions (ADRs)

- [ADR-001: Epic DAG State, Path Leasing, Single-Layer Worktrees & Incremental Integration](../adr/ADR-001-epic-dag-state-leasing-and-incremental-integration.md)
- [ADR-002: Epic Lifecycle Markers, Plan-Authorized Telemetry & PR Reconciliation](../adr/ADR-002-epic-lifecycle-markers-and-pr-reconciliation.md)
- [ADR-003: Fast Local Gates — Concurrent Ordered Tier 0, Worktree-Safe Incremental Typecheck & Bounded-Concurrency System-1](../adr/ADR-003-fast-local-gates-and-bounded-concurrency.md)

## Verification Strategy (Tier 0–3)

- **Tier 0:** `npm run lint:docs-truth` (verifying every cited `npm run` command exists in `package.json`) and `npm run check:tier0`.
- **Tier 1:** Existing `tests/harness` docs-truth tests; visual/keyboard/print spot-check in browser during `build` verification.
- **Tier 2 / 3 (if applicable):** None required for static single-file documentation (`LOOP.html`).
