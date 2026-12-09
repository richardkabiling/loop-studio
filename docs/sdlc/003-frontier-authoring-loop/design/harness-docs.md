---
epic_id: "003"
target: "harness-docs"
intent_ref: "../intent.md"
ac_ids:
  - AC-001
  - AC-002
  - AC-003
  - AC-004
  - AC-009
  - AC-010
status: approved
---

# Design: Harness Visual Infographic (`harness-docs`)

## Intent Traceability

| AC ID | How This Target Satisfies It |
| :--- | :--- |
| `AC-001` | Updates `LOOP.html` Section 01 (`#sdlc-loop`), hero overview, tier cards, model-routing table, and JS tier descriptions from `Grill -> Write -> Local Gate -> Distributed Gate` to **`Frontier Exploration -> Authoring -> Local Gate -> Distributed Gate`** and adds a clear visual **`GRAPES`** reference strip (`Scout`, `Assess`, `Grill`, `Research`, `Explore`, `Prototype` with the ephemeral non-build boundary). |
| `AC-002` | Visualizes the orthogonal frontier-processing model (separating triage disposition from frontier readiness so unsettled items invoke only needed `GRAPES` activities while clear items proceed directly to `Authoring -> Local Gate`). |
| `AC-003` | Updates the Gate/Triage visual diagram (`#local-gate`) and disposition cards to depict **symmetric feedback** from both `Local Gate` and `Distributed Gate` back into the active Frontier (showing the deterministic-failure lane vs. semantic-review triage lane and the external PR comment non-drop invariant). |
| `AC-004` | Updates Section 04 (`#branching-ci` Distributed Gate panel) to depict bounded post-publish PR listening (`max_wait_seconds: 900`, `poll_interval_seconds: 30`, `settle_grace_seconds: 45`), immediate exit on merge/close/PR comment, CI check batching, ready-to-merge continuation, autonomous local-gated fix loop-back under cycle caps, and hard-stop / graceful resume paths. |
| `AC-009` | Synchronizes every factual value, command citation, and diagram `aria-label` in `LOOP.html` against canonical `loop.yaml`, `AGENTS.md`, and `package.json`—also fixing pre-existing factual drifts (`1` default / `4` hard max rounds, max `7` worktrees, max `5` findings per lens, and the `jev-proportionality-guard.mjs` System-1 diff guard). |
| `AC-010` | Preserves `LOOP.html` as a single self-contained, zero-dependency offline HTML file documenting local four-tool parity (`agy`, Claude Code, Cursor, Codex) and `gh` CLI usage without hosted webhooks or daemons. |

## Proportionality & Scope

- **In scope:**
  - **Updating standalone `LOOP.html` in place:**
    - Section 01 (`#sdlc-loop`): Rename the 4-step SVG spine, all 5 phase cards, and tier-filter JS descriptions to `Frontier Exploration -> Authoring -> Local Gate -> Distributed Gate`; add a concise `GRAPES` legend card/strip with ephemeral non-build `Prototype` callout.
    - Section 02 (`#tiers-floors`): Replace `Grill: optional` with `Frontier Exploration: optional` on fast tiers.
    - Section 03 (`#local-gate`): Depict symmetric Frontier loop-back (Local Gate + Distributed Gate feeding the active Frontier, deterministic lane vs. Jev triage lane), update `escalate`/`drop` disposition copy, and reconcile pre-existing drift (1 default / 4 max rounds, max 5 findings, all 3 System-1 diff guards including `jev-proportionality-guard.mjs`).
    - Section 04 (`#branching-ci`): Upgrade the Distributed Gate panel to show bounded post-publish listening through PR merge, branch-target-aware reconciliation (`main` vs. `epic/*`), cycle caps (`2` CI / `2` review / `3` total pushes), human-authority hard stops (no auto-merge/approve/resolve), and a concise recovery mapping pairing each non-merge exit/pause state (`timeout`, `offline/rate-limited`, mixed-batch `paused`/`escalate`, cap-exhausted or `policy.mjs`-denied `hard-stopped`) with its concrete operator recovery action.
    - Section 05 (`#four-tool`) & Section 07 (`#commands`): Update `reasoning` tier purpose, add the new `policy.mjs` human-authority shell guard note, sync `max 7 worktrees` in the hero metrics, and add copyable command cards for both `node harness/scripts/pr-listen.mjs --help` and the fresh-session resume command pattern (`node harness/scripts/pr-listen.mjs listen --pr <N>`).
  - **Accessibility & offline usability:** Update every modified SVG's `.diagram-frame[role="img"][aria-label]` to match its visual content, darken `--ink-faint` so all small/normal text (including `.disp-drop`, `.meta-stat-label`, `.section-num`, and footer) meets WCAG AA `>= 4.5:1` contrast against both `--bg` and `--surface`, give every copy button a command-specific `aria-label` with an `aria-live="polite"` status announcement and visible text-selection fallback when `navigator.clipboard` is unavailable over `file://`, ensure `.diagram-frame` containers support keyboard scrolling (`tabindex="0"` with appropriate region semantics) or avoid horizontal overflow on narrow/split-pane viewports, and keep print CSS intact.
- **Explicitly out of scope:**
  - Introducing a build pipeline, bundler, external CDN fonts/scripts, or client JS framework for `LOOP.html`.
  - Redesigning the visual theme or adding unrelated interactive tabs/widgets beyond the existing vanilla tier/group filters and copy buttons.
  - Duplicating `loop.yaml` exhaustively in prose where concise summaries suffice.

## Interfaces, Contracts & Boundaries

### 1. Canonical Source-of-Truth Sync Contract
- `LOOP.html` is a **derived visual reference**, never an independent source of truth. Every displayed number, step name, cap, guard, and command MUST match:
  - `loop.yaml` (`frontier_exploration`, `phases.*.steps`, `gates.local.lens_review`, `gates.distributed`, `caps`, `system1_guards`, `targets`),
  - `AGENTS.md` (4-step spine, symmetric frontier rules, safety boundaries), and
  - `package.json` / `harness/scripts/` (exact `npm run <script>` names and `node harness/scripts/pr-listen.mjs` invocation).
- **Automated truth backstop:** Every `npm run <script>` string rendered inside `LOOP.html` is checked against `package.json` by the extended `harness/scripts/lint-docs-truth.mjs` (`harness-runtime`).

### 2. Offline, Accessibility & Print Contract
- Zero external URLs (`http://`/`https://` `<script>`, `<link>`, or `@import` assets); opens cleanly via `file://` in any browser.
- Inline SVGs remain responsive (`viewBox` scaled cleanly) with accurate `aria-label` descriptions on their `.diagram-frame` wrappers; any `.diagram-frame` that can overflow horizontally on narrow/split-pane viewports (`< 680px`) either resizes cleanly without horizontal clipping or acts as a keyboard-focusable scroll container (`tabindex="0"` with region semantics).
- Every command copy button carries a command-specific `aria-label` (e.g., `Copy command: ...`), announces copy success or fallback via an `aria-live="polite"` status region, and provides a visible text-selection fallback when `navigator.clipboard` is unavailable under `file://`.
- Text tokens (including darkened `--ink-faint` for `.disp-drop`, `.meta-stat-label`, `.section-num`, and footer) meet WCAG AA `>= 4.5:1` contrast against both `--bg` and `--surface`, preserving `@media print` readability.

## Failure Modes, Safety & Recovery

| Failure Mode | Mitigation |
| :--- | :--- |
| **Factual drift between `LOOP.html` and `loop.yaml` / `AGENTS.md`** | Cross-check every metric, cap, step label, and command card against canonical `loop.yaml` and `AGENTS.md`; `lint:docs-truth` validates `npm run <script>` references automatically at Tier 0. |
| **Stale SVG `aria-label` or broken inline JS filter copy** | Update `tierDescriptions` in the inline `<script>` block and every modified SVG's `aria-label` alongside visual edits; verify interactive tier/group filters and copy buttons in browser inspection. |
| **Visual overflow, clipped SVG text, or silent copy failure over `file://`** | Keep `GRAPES` strip and Distributed Gate flow compact using existing responsive CSS grid/flex classes; make overflowing `.diagram-frame` wrappers keyboard-focusable (`tabindex="0"`), darken `--ink-faint` to `>= 4.5:1` WCAG AA contrast, add command-specific `aria-label` + `aria-live="polite"` + text-selection fallback for copy buttons, and verify desktop, narrow viewport, and print preview manually. |

## Hard-to-Reverse Decisions (ADRs)

- None (visual reference strictly mirrors canonical contracts settled in [ADR-001](../adr/ADR-001-unified-gate-to-frontier-pipeline.md) and [ADR-002](../adr/ADR-002-bounded-pr-listener-and-human-authority-guards.md)).

## Verification Strategy (Tier 0–3)

- **Tier 0:** `npm run lint:docs-truth` (validates `npm run <script>` citations in `LOOP.html` against `package.json`), `npm run lint:secrets`.
- **Tier 1:** N/A — `LOOP.html` is a standalone static HTML document (per `loop.yaml` `targets.harness-docs`, which defines Tier 0 only).
- **Tier 2 / 3 (if applicable):** Manual browser visual inspection opening `LOOP.html` directly over `file://` (verifying offline rendering with zero network requests, desktop + narrow viewport layout, print preview, keyboard navigation of tier/group filters & copy buttons, and zero SVG text clipping). No Playwright suite is warranted for a single static doc file.
