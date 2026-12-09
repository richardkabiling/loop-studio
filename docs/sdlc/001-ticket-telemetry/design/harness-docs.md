---
epic_id: "001"
target: "harness-docs"
intent_ref: "../intent.md"
ac_ids:
  - AC-001
  - AC-002
  - AC-003
  - AC-004
  - AC-007
status: approved
---

# Design: Harness Visual Infographic (`harness-docs`)

## Intent Traceability

| AC ID | How This Target Satisfies It |
| :--- | :--- |
| `AC-001` | Updates `LOOP.html` local/distributed gate visual flow and receipt callouts to show durable GitHub ticket publishing for both `gate: "local"` (on approval) and `gate: "distributed"` (on PR merge) while keeping raw `.loop-studio/` traces local. |
| `AC-002` | Documents the managed PR review evidence comment surfaced directly on Pull Requests (AC proof, check/guard outcomes, resolved findings, runtime/visual proof) in the distributed gate section of `LOOP.html`. |
| `AC-003` | Clearly illustrates the Issue-first single-canonical-target rule (Epic Issue for `intent`/`design`/`plan` including `spec/*` PRs; Work Item Issue for `build`; PR fallback only when no linked Issue exists) so contributors understand why PR evidence never double-counts telemetry. |
| `AC-004` | Corrects the Phase 1 (`Intent`) and Phase 3 (`Plan`) phase cards and SVG workflow diagram in `LOOP.html` to show Epic Issue filing occurring *after* Intent local gate approval and Work Item child issue filing *after* Plan local gate approval (removing stale "draft + Epic Issue" phrasing). |
| `AC-007` | Adds a concise callout in Section 03 (`#local-gate`) of `LOOP.html` distinguishing offline/deferred queueing in the shared worktree-safe `.loop-studio/publish-queue/` (chronological auto-flush on later runs or on demand, with per-item failure isolation) from fail-closed secret hygiene (violating payloads excluded from the queue until remediated without blocking local approval). |

## Proportionality & Scope

- **In scope:**
  - Targeted factual and visual updates inside the existing standalone `LOOP.html` file (phase overview diagram, Phase 1/3/4 output cards, Local Gate receipt flow, and Distributed Gate PR review evidence note).
  - Maintaining zero external CDN assets, zero build step, offline `file://` usability, readable contrast, keyboard navigation, and clean print layout.
- **Explicitly out of scope:**
  - Redesigning `LOOP.html` aesthetics, introducing JS frameworks/bundlers, or adding interactive live GitHub API fetching inside `LOOP.html`.
  - Duplicating the full JSON v1 field schema table inside the visual infographic (point readers to `loop.yaml` and `docs/sdlc/001-ticket-telemetry/adr/ADR-001-github-comment-telemetry-contract.md` instead).

## Interfaces, Contracts & Boundaries

- **Source-of-truth boundary:** `LOOP.html` is a derived visual reference strictly synced to `loop.yaml` (`telemetry:`, `phases:`, `gates:`) and `AGENTS.md`. Every file path, phase step, and CLI command displayed in `LOOP.html` must match canonical repo sources verbatim.
- **Specific sections updated in `LOOP.html`:**
  1. **5-Phase SDLC SVG & Phase Cards:** Update Phase 1 (`intent.md` → local approval → Epic Issue `#N` + `gate: local` telemetry) and Phase 3 (`plan.md` + `work-items.json` → local approval → Work Item issues + `gate: local` telemetry).
  2. **Section 03 (`#local-gate`) & Receipt Flow:** Show Loop Receipt + collapsed JSON v1 telemetry comment publishing to the canonical Issue/PR, with a clear visual split between (a) offline/deferred `.loop-studio/publish-queue/` queueing (auto-flushed chronologically on later runs or via on-demand flush, isolating per-item remote failures) and (b) fail-closed secret/local-path hygiene (violating payloads are blocked and excluded from the queue until remediated, without blocking local approval).
  3. **Distributed Gate & PR Review:** Show managed PR review evidence comment on PRs alongside local open-PR tracking and reconciliation (`.loop-studio/pending-prs/` checked on merge or next flush via `gh pr view`, handling both CLI and GitHub web-UI merges/closes) that emits `gate: distributed` telemetry on merge or cleans up on close without merge—explicitly distinguishing PR review evidence from canonical Issue-first telemetry.
- **Accessibility & standalone guarantees:** Preserve semantic HTML headings, SVG `role="img"` + updated `aria-label` descriptions matching every edited diagram, high-contrast colors, and zero external requests.

## Failure Modes, Safety & Recovery

| Failure Mode | Mitigation |
| :--- | :--- |
| **Doc-truth drift from `loop.yaml` / `AGENTS.md`** | Cross-check every path, command, and workflow timing claim in `LOOP.html` against `loop.yaml`, `AGENTS.md`, and `package.json` before local gate approval. |
| **Stale SVG `aria-label` after diagram edits** | Update SVG `aria-label` attributes alongside visible SVG `<text>` nodes so screen readers and visual readers receive identical facts. |
| **Broken offline / print rendering** | Keep all CSS and inline SVGs self-contained in `LOOP.html` with zero external URLs or runtime fetches. |

## Hard-to-Reverse Decisions (ADRs)

- None (visual documentation mirrors contracts settled in [ADR-001](../adr/ADR-001-github-comment-telemetry-contract.md) and [ADR-002](../adr/ADR-002-worktree-safe-publish-queue.md)).

## Verification Strategy (Tier 0–3)

- **Tier 0 (`check:tier0`):**
  - `lint:docs-truth` and `lint:secrets` pass cleanly.
- **Tier 1:** Not applicable (`loop.yaml` defines `harness-docs` as Tier 0 static documentation owning only `LOOP.html`; avoid cross-target Vitest coupling outside `LOOP.html`).
- **Tier 2 / 3 (if applicable):** Manual browser visual inspection of `LOOP.html` (desktop/mobile viewport + print preview) as part of PR review evidence; no Playwright/Tier 2 harness needed for a static reference page.
