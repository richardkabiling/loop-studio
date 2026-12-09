---
epic_id: "002"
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
status: superseded
---

# Design: Harness Visual Infographic (`harness-docs`)

## Intent Traceability

| AC ID | How This Target Satisfies It |
| :--- | :--- |
| `AC-001` | Updates `LOOP.html` Phase 4 (`Build`) card and branching/execution diagram to show `loop-build <epic>` running remaining Work Items in wave order through automated local gates and locally squash-integrating onto `epic/<num>-<slug>` without per-WI approval pauses or per-WI PRs. |
| `AC-002` | Documents the consolidated end-of-epic local approval pause (with compact per-WI roll-up receipt), rework downstream re-verification, and the single required consolidated Epic PR (`epic/<num>-<slug>` -> `main`) in `LOOP.html`. |
| `AC-003` | Summarizes explicit invocation overrides (`--approve-per-wi`, `--pr-per-wi`, `--auto-open-epic-pr`) and per-WI PR wave-merge pauses alongside the default epic-level flow. |
| `AC-004` | Contrasts `loop-build <work item>` (always manual human local-gate approval; optional `wi/*` -> `epic/*` PR on epic branches; mandatory `wi/*` -> `main` PR on opt-in `trunk`) directly next to `loop-build <epic>`. |
| `AC-005` | Updates Section `Planning Hierarchy, Hybrid Branching & CI Backstop` and Phase 3 (`Plan`) card in `LOOP.html` to reflect `epic` (`epic/<num>-<slug>`) as the default standard-epic branch mode and `trunk` (`wi/*` off `main`) as the explicit plan-level opt-in. |
| `AC-006` | Notes that autonomous `loop-build <epic>` retains full automated local gates (Tier 0/1 checks, semantic diff guards, lens review + triage) and hard-stops on safety triggers while preserving passed siblings on `epic/*` and unmerged halted worktrees. |
| `AC-007` | Updates the telemetry/ticket flow in `LOOP.html` to show Work Item lifecycle labels (`status:in-progress`, `status:awaiting-epic-pr`), plan-authorized local-gate telemetry, open tickets through intermediate `wi/*` -> `epic/*` PRs, and single-count closure/distributed telemetry on consolidated Epic PR merge (or final `trunk` WI merge). |
| `AC-008` | Keeps the Change Tiers & Path Floors section explicitly stating that fast tiers (`routine`, `expedited`, `emergency`) retain mandatory manual human approval, mandatory PR + CI, and `path_floors` escalation to `standard`. |
| `AC-009` | Updates the Safety Guards section in `LOOP.html` to show deterministic blocking of both direct commits and direct pushes to `main` during `build`, plus human-controlled PR merges. |
| `AC-010` | Documents consistent local-state (`.loop-studio/epic-state/`) + `gh` CLI parity across all four tools (`agy`, Claude Code, Cursor, Codex) with zero hosted orchestration. |

## Proportionality & Scope

- **In scope:**
  - Targeted in-place updates across existing sections of standalone `LOOP.html`:
    1. **5 Phases × 4 Uniform Steps (`#h-sdlc-loop`):** Update `Plan` card (default `epic` branch mode, opt-in `trunk`) and `Build` card (`loop-build <epic>` vs. `loop-build <work item>` vs. fast-tier gating, automated local gates + safety halts, consolidated Epic PR, plus concise operator recovery / fresh-session resume callout for halts, wave-PR pauses, receipt rejection + rework re-verification, and offline stop).
    2. **Planning Hierarchy, Hybrid Branching & CI Backstop (`#h-branching-ci`):** Flip default/opt-in visual emphasis (`epic/<num>-<slug>` default -> consolidated Epic PR to `main`; `trunk` `wi/*` -> `main` opt-in), show `wi/*` -> `epic/*` local squash integration vs. optional PR, Work Item lifecycle labels (`status:in-progress`, `status:awaiting-epic-pr`), single-count ticket closure on merge to `main`, and concise resume/re-verification cues (expanding the `#h-branching-ci` SVG `viewBox` height as needed to keep all paths and labels readable on narrow viewports).
    3. **Canonical-Source Sync, Model Routing & Safety Guards (`#h-four-tool`):** Add `main`-commit + `main`-push guard enforcement during `build` and shared `.loop-studio/epic-state/` local state alongside `.loop-studio/publish-queue/` and `.loop-studio/pending-prs/`.
    4. **Key Harness Commands (`#h-commands`):** Add concise entries for `epic-build-state.mjs` and the `ticket-telemetry.mjs status` subcommand matching `package.json` / `AGENTS.md` verbatim, plus a one-line recovery note (`telemetry:flush` + re-run `loop-build <epic>` after halt, PR merge, or offline recovery).
  - Preserving offline `file://` standalone HTML with zero external CDN assets, zero build step, high contrast, semantic landmarks, updated `.diagram-frame[role="img"][aria-label]` descriptions, and clean print layout.
- **Explicitly out of scope:**
  - Adding new top-level sections, SPA frameworks, build pipelines, or live GitHub API widgets to `LOOP.html`.
  - Duplicating full CLI flag references or JSON schema definitions inside the visual infographic (link/point to `loop.yaml` and ADRs instead).

## Interfaces, Contracts & Boundaries

- **Source-of-truth boundary:** `LOOP.html` is a derived visual reference strictly synced with canonical `loop.yaml` (`planning.branching`, `planning.build_gating`, `telemetry`), `AGENTS.md`, and `package.json`. Every branch naming pattern, label name (`status:in-progress`, `status:awaiting-epic-pr`), state path (`.loop-studio/epic-state/`), and command name displayed in `LOOP.html` must match canonical sources verbatim.
- **Accessibility, responsive framing & offline invariants:** Update every edited diagram's wrapper `.diagram-frame[role="img"][aria-label]` (matching `LOOP.html`'s actual accessibility landmark structure) alongside visible SVG `<text>` nodes; expand the `#h-branching-ci` SVG `viewBox` height as needed and make overflowing `.diagram-frame` containers keyboard-focusable (`tabindex="0"` with visible focus outline) or responsive without horizontal clipping so keyboard-only users on narrow viewports can inspect all `epic`-default, `trunk`-opt-in, `wi/*` -> `epic/*` squash/PR, and lifecycle labels; preserve contrast ratios, keyboard focus order, print stylesheet, and zero external network requests.

## Failure Modes, Safety & Recovery

| Failure Mode | Mitigation |
| :--- | :--- |
| **Stale `trunk`-default wording or stale `.diagram-frame` `aria-label`** | Audit all occurrences of `trunk`, `epic/`, `loop-build`, and `main` across prose, SVG `<text>` nodes, and `.diagram-frame[role="img"][aria-label]` attributes against updated `loop.yaml` and `AGENTS.md`. |
| **Command or path drift vs. `package.json` / `AGENTS.md`** | Because `lint:docs-truth` currently scans Markdown docs (`README.md`, `CONTRIBUTING.md`, `AGENTS.md`, `docs/**/*.md`) and does not parse `LOOP.html`, explicitly cross-check every displayed command in `#h-commands` against `package.json` and `AGENTS.md` during build verification and review. |
| **Unclear operator recovery in `LOOP.html` after halts, pauses, rejections, or offline stops** | Include concise recovery callouts across `#h-sdlc-loop`, `#h-branching-ci`, and `#h-commands` documenting: (1) resuming `loop-build <epic>` in a fresh session after a safety halt or wave-PR merge (skipping already-passed WIs), (2) rework + downstream DAG re-verification after consolidated receipt rejection, and (3) restoring network/`gh auth` + running `telemetry:flush` and re-running `loop-build <epic>` after an offline stop. |
| **Broken offline, narrow-viewport, or print layout after diagram updates** | Expand `#h-branching-ci` SVG `viewBox` height cleanly within existing `.diagram-frame` / grid primitives and inspect desktop, narrow mobile viewport, and print preview before PR merge. |

## Hard-to-Reverse Decisions (ADRs)

- None (visual reference mirrors [ADR-001](../adr/ADR-001-epic-build-state-and-local-integration.md) and [ADR-002](../adr/ADR-002-epic-lifecycle-markers-and-pr-reconciliation.md)).

## Verification Strategy (Tier 0–3)

- **Tier 0 (`check:tier0`):**
  - `lint:docs-truth` and `lint:secrets` pass cleanly.
- **Tier 1:** Not applicable (`loop.yaml` defines `harness-docs` as Tier 0 static documentation owning only `LOOP.html`).
- **Tier 2 / 3 (if applicable):** Manual browser visual inspection of `LOOP.html` (desktop/mobile viewport + print preview) captured in PR review evidence; no Playwright harness needed for a static reference file.
