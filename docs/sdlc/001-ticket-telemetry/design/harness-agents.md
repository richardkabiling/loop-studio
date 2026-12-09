---
epic_id: "001"
target: "harness-agents"
intent_ref: "../intent.md"
ac_ids:
  - AC-001
  - AC-002
  - AC-003
  - AC-004
  - AC-005
  - AC-007
  - AC-008
  - AC-009
  - AC-010
status: approved
---

# Design: Harness Canonical Definitions, Skills & Templates (`harness-agents`)

## Intent Traceability

| AC ID | How This Target Satisfies It |
| :--- | :--- |
| `AC-001` | Updates all 5 phase skills (`loop-intent`, `loop-design`, `loop-plan`, `loop-build`, `loop-improve`) and `AGENTS.md` to invoke `ticket-telemetry.mjs publish` at human local-gate approval (`gate: "local"`) and PR merge (`gate: "distributed"`). |
| `AC-002` | Updates `loop-build` Step 4 and optional `Approve with PR` steps in `loop-intent`, `loop-design`, `loop-plan`, and `loop-improve` to publish compact PR review evidence via `ticket-telemetry.mjs evidence` whenever a PR is opened or updated. |
| `AC-003` | Codifies Issue-first canonical precedence (Epic Issue for `intent`/`design`/`plan` including `spec/*` PRs; Work Item Issue for `build` and linked `improve`; PR fallback only when no Issue exists) in `loop.yaml` `telemetry:` and phase skills so agents never duplicate telemetry across Issue and PR. |
| `AC-004` | Moves GitHub Parent Epic Issue filing in `loop-intent` from Step 2 (`Write`) to post-approval Step 3/4, and moves GitHub Work Item child issue filing in `loop-plan` from Step 2 (`Write`) to post-approval Step 3/4, preventing premature draft tickets on GitHub. |
| `AC-005` | Explicitly directs fast-tier builds (`routine`/`expedited`/`emergency`) in `loop-build` to target the linked Work Item Issue or fall back to the build PR, and directs standalone issue-less `loop-improve` notes to skip remote ticket publishing. |
| `AC-007` | Instructs agents in all phase skills to treat `queued` telemetry/issue-filing responses as non-blocking (reporting queued status cleanly and proceeding with handoff/local work). |
| `AC-008` | Documents opportunistic auto-flush during milestone commands and on-demand `ticket-telemetry.mjs flush` in `AGENTS.md` and `loop` router skill so queued records flush automatically at the earliest opportunity without re-prompting. |
| `AC-009` | Directs agents to pass existing gate output files (`jev-result.json`, guard JSON, route JSON) to `ticket-telemetry.mjs` and omit unavailable tool-specific metrics rather than inventing numbers, ensuring identical workflow instructions across `agy`, Claude Code, Cursor, and Codex. |
| `AC-010` | Explicitly states the fail-closed hygiene boundary in `AGENTS.md` and phase skills: if `ticket-telemetry.mjs` exits on a secret/path/dump violation, local approval stays valid while the agent surfaces the violation and remediates before writing telemetry or PR evidence to GitHub. |

## Proportionality & Scope

- **In scope:**
  - Adding a compact, declarative `telemetry:` block to `loop.yaml` (schema version, canonical precedence rule, queue/tracker directories, comment byte caps, enabled toggle) so rules live in one canonical config rather than duplicated prose.
  - Concise updates to `AGENTS.md` (adding a single Telemetry & Evidence row in Key Commands + a 2–3 line summary in Local Gate/Planning, keeping total file size well below the 24,000-byte Antigravity cap — currently ~8 KB).
  - Targeted updates to `.agents/skills/loop-intent/SKILL.md`, `loop-design/SKILL.md`, `loop-plan/SKILL.md`, `loop-build/SKILL.md`, `loop-improve/SKILL.md`, and `loop/SKILL.md` (staying well under the 16,000-byte per-skill budget enforced by `lint:skills`).
  - Minor alignment of `harness/templates/loop-receipt.md` (adding explicit `Gate: local | distributed` and `Telemetry Status: published | queued | skipped` lines) and `harness/templates/handoff.md` (mentioning any pending queued ticket refs if offline).
  - Running `harness:sync` so generated adapters stay zero-drift across all four tools.
- **Explicitly out of scope:**
  - Duplicating JSON schema definitions or secret regex rules in prose inside `AGENTS.md` or skill files (those live once in `harness-runtime`).
  - Adding vendor-specific telemetry hooks in `.claude/`, `.cursor/`, `.codex/`, or `.agents/hooks.json` (all 4 tools invoke the same CLI contract).
  - Changing model routing tiers, review lens rubrics, or turn caps.

## Interfaces, Contracts & Boundaries

### 1. Declarative Config Contract (`loop.yaml`)
Add a single top-level `telemetry:` section as the declarative source of truth:
- `schema_version: "1.0"`
- `canonical_precedence: issue_first` (`issue` when linked, `pr` fallback only when no linked issue exists)
- `queue_dir: .loop-studio/publish-queue` (resolved relative to git common dir)
- `pending_prs_dir: .loop-studio/pending-prs` (resolved relative to git common dir)
- `max_telemetry_comment_bytes: 16384`
- `max_evidence_comment_bytes: 24576`
- `ticket_filing_policy`: `epic_after_intent_approval: true`, `work_items_after_plan_approval: true`

### 2. Phase Skill Workflow Contracts (Progressive Disclosure)
Each phase skill updates only its exact approval/PR boundaries without duplicating config tables:
- **`loop-intent`:**
  - Step 2 (`Write`): write `intent.md` with `github_epic: "#TBD"` (do **not** create the GitHub Issue yet).
  - Step 3 (`Local Gate` approval boundary): present the Loop Receipt with `Telemetry: pending-approval` and pause for human approval. Immediately **after** human selects `Approve` or `Approve with PR`—and **before** committing to `main` or creating the `spec/*` branch—run `ticket-telemetry.mjs file-issue --kind epic` (creates or queues Epic Issue and updates `#TBD`), then run `ticket-telemetry.mjs publish --phase intent --gate local`, and report the resulting `published <ref>` or `queued (<id>)` status.
  - Step 4 (`Distributed Gate` if `Approve with PR`): open `spec/<epic-id>-intent` PR, run `ticket-telemetry.mjs evidence --pr <num>`, and after PR merge (or close without merge) run `ticket-telemetry.mjs flush` so open-PR reconciliation publishes `gate: "distributed"` on merge or cleans up on unmerged close.
- **`loop-design`:**
  - Post-approval (before committing/branching): run `ticket-telemetry.mjs publish --phase design --target <target-id> --gate local` targeting the Parent Epic Issue (or symbolic `epic:<id>` if Epic filing is queued) and report publish/queued status.
  - If `Approve with PR`: open `spec/<epic-id>-design-<target-id>` PR, run `ticket-telemetry.mjs evidence --pr <num>`, and run `ticket-telemetry.mjs flush` after PR merge or close without merge.
- **`loop-plan`:**
  - Step 2 (`Write`): write `plan.md` and `work-items.json` with `github_issue: "#TBD"` (do **not** create Work Item child issues yet).
  - Step 3 (`Local Gate` post-approval, before committing/branching): immediately after approval, run `ticket-telemetry.mjs file-issue --kind work-item` for each planned Work Item (creating/patching `#TBD` or queueing if offline), then run `ticket-telemetry.mjs publish --phase plan --gate local` to the Parent Epic Issue, and report publish/queued status.
  - Step 4 (`Distributed Gate` if `Approve with PR`): open `spec/<epic-id>-plan` PR, run `ticket-telemetry.mjs evidence --pr <num>`, and run `ticket-telemetry.mjs flush` after PR merge or close without merge.
- **`loop-build`:**
  - Post-local-approval: run `ticket-telemetry.mjs publish --phase build --target <target-id> --gate local` (linking Work Item Issue when present, or queueing/binding to the PR on ticketless fast-tier runs) and report publish/queued status.
  - Step 4 (`Distributed Gate`): after opening PR via `gh pr create`, run `ticket-telemetry.mjs evidence --pr <num>` (with AC proof, deterministic/guard outcomes, lens resolutions, and applicable runtime/visual proof). After PR merge or close without merge, run `ticket-telemetry.mjs flush` (never manual `publish --gate distributed` on closed PRs) so open-PR reconciliation publishes `gate: "distributed"` only when `MERGED` and cleans up when `CLOSED` without merge.
- **`loop-improve`:**
  - Standalone notes (no Issue or PR): skip remote publish cleanly (`Telemetry: skipped`).
  - Linked Issue or PR: publish `gate: "local"` after approval, run `evidence` when PR opens, and run `flush` after PR merge or close without merge.
- **`loop` (Router):**
  - During read-only state inspection, inspect `harness:doctor` / queue status and clearly distinguish: (a) healthy pending items awaiting auto-flush, (b) per-item remote failures (surfacing recorded error details and recovery actions: fix auth/target and run `flush`, or inspect/discard dead-lettered entries), and (c) tracked `pending-prs` awaiting merge/close reconciliation.

### 3. Template Alignment (`harness/templates/`)
- `harness/templates/loop-receipt.md`: add `Gate: <local|distributed>` and `Telemetry: <pending-approval | published <ref> | queued (<id>) | skipped>` fields. Pre-approval stop-gate chat receipts display `Telemetry: pending-approval`; once approved, the agent reports the post-approval status (`published <ref>` or `queued (<id>)`) matching the published GitHub comment.
- `harness/templates/handoff.md`: add a concise note under `Completed Artifacts` for `#TBD (queued)` ticket references when an upstream approval occurred offline.

## Failure Modes, Safety & Recovery

| Failure Mode | Agent Instruction & Guardrail |
| :--- | :--- |
| **Root instruction budget bloat (>24 KB)** | Keep `AGENTS.md` additions under ~400 bytes by pointing to `loop.yaml` `telemetry:` and phase skills; verified automatically by `harness:check` and `harness:doctor`. |
| **Skill byte budget overflow (>16 KB)** | Keep per-skill additions concise (~5–8 lines per skill); verified automatically by `lint:skills`. |
| **Premature issue filing during draft `intent`/`plan`** | Explicit negative instruction in Step 2 of `loop-intent` and `loop-plan` ("Do not file GitHub issues before local gate approval"). |
| **Agent fabricating unavailable metrics** | Skills instruct agents to pass structured gate JSON output paths (`--jev-result`, `--route-result`, `--guard-results`) rather than hand-transcribing numbers, leaving unexposed optional metrics unset (`null`). |
| **Tool-specific drift across 4 tools** | Zero vendor-specific telemetry hooks; all 4 tools read canonical `.agents/skills/loop*/SKILL.md` and `AGENTS.md`, compiled and drift-checked by `harness:sync` / `harness:check`. |
| **Secret violation blocking local progress** | Skills clarify that an `AC-010` hygiene block stops only the GitHub write/PR evidence step; local gate approval stands while the agent removes the offending value and re-runs `publish`/`evidence`. |
| **Per-item remote flush failure or unresolved tracked PR** | `loop` router and phase skills surface recorded queue error details (e.g., deleted ticket or auth error) and pending `pending-prs` entries separately from healthy queued items, directing the maintainer to fix auth/target + run `flush` or discard a dead-lettered entry without blocking active work. |

## Hard-to-Reverse Decisions (ADRs)

- Shared contracts governed by [ADR-001](../adr/ADR-001-github-comment-telemetry-contract.md) and [ADR-002](../adr/ADR-002-worktree-safe-publish-queue.md). No additional agent-only ADR needed.

## Verification Strategy (Tier 0–3)

- **Tier 0 (`check:tier0`):**
  - `lint:skills`: enforces valid frontmatter, `<16 KB` per `loop*` skill, and unbroken relative links.
  - `harness:check`: verifies zero drift across all 4 tool adapters and `AGENTS.md` `<24 KB` cap.
  - `lint:docs-truth`: verifies all cited `package.json` scripts and relative markdown links in `AGENTS.md` and `docs/`.
- **Tier 1 (`vitest run tests/harness`):**
  - Extend `tests/harness/sync-and-linters.test.ts` with lightweight contract assertions checking that `loop.yaml` `telemetry:` parses cleanly and canonical phase skills reference the post-approval filing and telemetry CLI contract without broken links.
- **Tier 2 / 3 (if applicable):** Not applicable (deterministic canonical markdown/YAML configuration checked at Tier 0/1).
