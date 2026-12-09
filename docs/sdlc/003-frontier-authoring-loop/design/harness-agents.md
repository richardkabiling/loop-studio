---
epic_id: "003"
target: "harness-agents"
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

# Design: Harness Canonical Definitions, Skills & Templates (`harness-agents`)

## Intent Traceability

| AC ID | How This Target Satisfies It |
| :--- | :--- |
| `AC-001` | Renames the four uniform steps in `loop.yaml`, `AGENTS.md`, and all five phase skills to `frontier exploration -> authoring -> local gate -> distributed gate`, declares the six `GRAPES` activities (`Scout`, `Assess`, `Grill`, `Research`, `Explore`, `Prototype`) and ephemeral non-build prototype boundary in `loop.yaml`, and preserves per-phase upfront step profiles. |
| `AC-002` | Documents the orthogonal frontier-processing rule (`disposition` vs. `readiness`) in `AGENTS.md` and phase skills so unsettled items invoke only the needed `GRAPES` activities while clear items proceed directly to `authoring -> local gate`. |
| `AC-003` | Standardizes symmetric Local Gate and Distributed Gate frontier routing across `AGENTS.md` and phase skills: deterministic failures (Tier 0/1 or CI) enter the Frontier directly, semantic critiques (local lenses always; PR reviews case-by-case) use `jev-triage.mjs` + `lens-assemble.mjs route`, and external PR comments are never silently dropped. |
| `AC-004` | Updates `loop.yaml` `gates.distributed` (`listen.max_wait_seconds`, `poll_interval_seconds`, `settle_grace_seconds`) and every phase skill's Distributed Gate section to invoke `node harness/scripts/pr-listen.mjs listen` after publishing or pushing, batching in-flight CI checks, exiting immediately on merge/close/external PR comments, and announcing ready-to-merge while continuing within the remaining wait window. |
| `AC-005` | Encodes the three distributed-gate batch outcomes in `AGENTS.md` and phase skills: drop/defer-only (record dispositions, `mark-addressed`, skip push/cycle, continue listening), clear autonomous fix (bounded standing push authority + mandatory **automated Local Gate** without redundant human local-gate pause + push + fresh listen window), and mixed batch (autonomous factual exploration first, single human pause before consolidated update). |
| `AC-006` | Lists explicit hard-stop triggers in `loop.yaml`, `AGENTS.md`, and phase skills (`escalate`, `Grill`, disputed/ambiguous external PR feedback, substantive `spec/*` scope/requirement/AC edits, upstream artifact contradictions, safety/guard blocks, or CI/review/total-push cap exhaustion). |
| `AC-007` | Instructs skills to record distributed-gate resolutions in managed PR review evidence, optionally post concise factual replies via `node harness/scripts/pr-listen.mjs reply`, and never auto-resolve PR review threads, auto-approve PRs, or auto-merge PRs. |
| `AC-008` | Documents branch-target-aware merge reconciliation (`main` vs. `epic/*`), unmerged PR close cleanup, and graceful non-blocking timeout/offline/rate-limit exit with the exact on-demand resume command (`node harness/scripts/pr-listen.mjs listen --pr <N>`) in phase skills and `loop/SKILL.md`. |
| `AC-009` | Keeps `loop.yaml`, `AGENTS.md`, `.agents/skills/loop*/SKILL.md`, and `harness/templates/loop-receipt.md` mutually consistent, adding optional distributed-gate listening outcome fields to the Loop Receipt template while preserving Epic 001's `schema_version: "1.0"` contract. |
| `AC-010` | Uses canonical single-source files compiled to all four tools (`agy`, Claude Code, Cursor, Codex), abstract model tiers, and direct local CLI invocations with zero hosted services or Epic 002 dependency. |

## Proportionality & Scope

- **In scope:**
  - **`loop.yaml`:** Clean canonical step rename (`frontier_exploration`, `authoring`, `local_gate`, `distributed_gate`), `frontier_exploration_override: optional` on fast tiers, declarative `frontier_exploration` (`GRAPES`) block with ephemeral prototype rules, and `gates.distributed` listen/cycle-cap defaults.
  - **`AGENTS.md`:** Concise updates to the 4-step spine, `GRAPES` frontier model, symmetric local/distributed gate routing, bounded post-publish listening & standing push authority, key commands table (`node harness/scripts/pr-listen.mjs --help`), and hard safety boundaries—staying well under the `24,000`-byte cap (`harness:check`).
  - **Phase & router skills (`.agents/skills/loop/SKILL.md`, `loop-{intent,design,plan,build,improve}/SKILL.md`):** Uniform `## 1. Frontier Exploration`, `## 2. Authoring`, `## 3. Local Gate`, `## 4. Distributed Gate` cadence, `GRAPES` upfront guidance (including ephemeral throwaway `/prototype` in `intent`/`design`), symmetric `frontier_plan` consumption, and post-publish listening/loop-back protocol—each strictly under the `16,000`-byte cap (`lint:skills`).
  - **`harness/templates/loop-receipt.md`:** Additive optional Distributed Gate Listening summary block (findings collected, dispositions, cycles used, open/deferred items, exit/resume status).
- **Explicitly out of scope:**
  - Editing generated four-tool adapters (`.claude/`, `.cursor/`, `.codex/`, `.agents/hooks.json`, `harness/generated/`) by hand—these remain compiled via `npm run harness:sync` (`harness-runtime`).
  - Changing canonical agent role prompts (`harness/agents/*.md`) unless minor wording alignment is needed, or adding new agent roles (existing `explorer`, `researcher`, `builder`, `lens-reviewer`, `triage-judge` already map cleanly to `GRAPES` and Authoring).
  - Adding `known_bot_logins` configuration to `loop.yaml` (deferred per [ADR-002](../adr/ADR-002-bounded-pr-listener-and-human-authority-guards.md)).
  - Altering product skills (`skills/**`) or Epic 002's epic-branch default policy.

## Interfaces, Contracts & Boundaries

### 1. Canonical `loop.yaml` Schema Additions & Renames
Per [ADR-001](../adr/ADR-001-unified-gate-to-frontier-pipeline.md) and [ADR-002](../adr/ADR-002-bounded-pr-listener-and-human-authority-guards.md):

- **Top-level `frontier_exploration:` block:**
  - Lists the six canonical **`GRAPES`** activities with short behavioral intent and canonical role mapping: `scout` (baseline repo/artifact context before asking questions), `assess` (options & tradeoffs with grounded recommendations), `grill` (human decision-tree alignment), `research` (primary-source verification), `explore` (targeted codebase mapping), `prototype` (strictly ephemeral throwaway empirical validation; artifacts never persist as non-build deliverables or enter `spec/*` PRs).
- **Per-phase `phases.<phase>.steps` (clean canonical rename, zero legacy aliases):**
  - Keys: `frontier_exploration`, `authoring`, `local_gate`, `distributed_gate` (values: `required` | `optional` | `empty`).
  - Preserved upfront profiles: `intent` & `design` (`frontier_exploration: required`, with `Grill` required and `Scout`/`Assess` grounding facts before asking); `plan` & `improve` (`frontier_exploration: optional`); `build` (`frontier_exploration: empty` on `standard`, overridden to `optional` brief confirmation on fast tiers via `change_tiers.<tier>.frontier_exploration_override: optional`).
- **Declarative `gates.distributed` listening & cycle-cap defaults:**
  - `ci`: retains `fix_attempts_per_check: 2`, `stop_on_repeat_failure: 2`.
  - `pr_review`: retains `human_controlled: true`; adds `max_autonomous_cycles: 2`, `stop_on_repeat_failure: 2`.
  - `max_total_fix_pushes: 3` (combined hard ceiling across CI retries + PR review fix pushes in a PR session).
  - `listen`: `max_wait_seconds: 900`, `poll_interval_seconds: 30`, `settle_grace_seconds: 45`.
- **Model routing wording:** Update `model_routing.tiers.reasoning.purpose` to reference Frontier Exploration (`GRAPES`) alongside design tradeoffs, plan decomposition, and improve analysis.

### 2. `AGENTS.md` Progressive-Disclosure Budget & Rules
- Keep `AGENTS.md` lean (target <= 13 KB, well below `context_packs.root_instructions_max_bytes: 24000`) by stating the compact operating model and delegating step-by-step procedures to phase skills and `loop.yaml`:
  - Rename the spine section to **`frontier exploration -> authoring -> local gate -> distributed gate`** and summarize **`GRAPES`** + orthogonal frontier processing (`disposition` vs. `readiness`) in one concise subsection.
  - Document **Symmetric Gate-to-Frontier Routing**: Local Gate and Distributed Gate operate in separate passes (a failed Local Gate never publishes to Distributed Gate); deterministic failures (Tier 0/1 or CI) enter the Frontier directly without `jev-triage.mjs`, while semantic critiques (local lenses always; distributed PR reviews on a case-by-case basis) run through `jev-triage.mjs` + `lens-assemble.mjs route` into the same `frontier_plan`.
  - Summarize **Post-Publish Distributed-Gate Listening & Standing Push Authority**: human-authorized initial PR publication delegates bounded push authority for clear in-phase fixes that pass the **automated Local Gate** within `gates.distributed` caps; hard-stop immediately on `escalate`, `Grill`, disputed PR comments, substantive `spec/*` changes, upstream contradictions, safety/guard blocks, or cap exhaustion. Note four-tool timeout parity: pass `--timeout` within the host tool's shell command-timeout budget (or use tool-native background/wakeup handling where supported) so `pr-listen.mjs` exits cleanly with its structured `timeout` payload and resume command rather than being killed mid-poll.
  - Add `node harness/scripts/pr-listen.mjs --help` to the Key Commands table and reinforce the human-authority boundary (never auto-merge, auto-approve, or auto-resolve PR review threads) under Hard Safety Boundaries.

### 3. Uniform Phase Skills & Router (`loop` + `loop-{intent,design,plan,build,improve}`)
- **Router (`.agents/skills/loop/SKILL.md`):** Inspect `.loop-studio/pr-listener/` alongside `.loop-studio/publish-queue/` and `.loop-studio/pending-prs/` during status checks, surfacing each tracked PR's persisted listener status (`timeout`, `offline/rate-limited`, `paused`, `hard-stopped`) and pause/stop reason:
  - For `timeout` or `offline/rate-limited`, surface the explicit resume command (`node harness/scripts/pr-listen.mjs listen --pr <N>`, where `--phase` and `--target` are optional on resume because they are restored from `.loop-studio/pr-listener/pr-<N>.json`).
  - For `paused` (mixed batch awaiting `Grill`/resolution) or `hard-stopped` (cap exhausted, `escalate`, or safety/guard block), surface the recorded open frontier items and route directly back to the phase skill's frontier resolution and human approval flow rather than bare polling.
- **Phase skills (`loop-intent`, `loop-design`, `loop-plan`, `loop-build`, `loop-improve`):**
  - Standardize headings to `## 1. Frontier Exploration`, `## 2. Authoring`, `## 3. Local Gate`, `## 4. Distributed Gate`.
  - **`## 1. Frontier Exploration`:**
    - `loop-intent` & `loop-design`: Run `Scout` (context pack + repo truth) and `Assess` (options/tradeoffs) **before** `Grill`; invoke `Explore`, `Research`, and throwaway `Prototype` as needed—explicitly noting that throwaway prototypes stay in ephemeral scratch space and never commit as deliverables or enter `spec/*` PRs.
    - `loop-plan` & `loop-improve`: Optional targeted `GRAPES` only for genuine unknowns.
    - `loop-build`: Empty upfront on `standard` (frontier already settled upstream); brief inline confirmation on `routine`/`expedited`/`emergency`.
  - **`## 3. Local Gate`:** Consumes `lens-assemble.mjs route`'s `frontier_plan`—clear `fix` routes straight to `## 2. Authoring`, `verify` runs targeted factual `GRAPES`, `escalate` runs `Scout`/`Assess` + human `Grill`.
  - **`## 4. Distributed Gate`:** Shared concise listening protocol across all five skills (triggered on `spec/*` PRs via `Approve with PR`, `wi/*`/`epic/*`/fast-tier PRs in `build`, and `improve` PRs):
    1. Open PR (`gh pr create`) + publish managed PR review evidence (`npm run telemetry:evidence`).
    2. Invoke `node harness/scripts/pr-listen.mjs listen --pr <N> --phase <p> [--target <t>] [--timeout <sec>]`—passing `--timeout` within the host tool's shell command-timeout budget (or using tool-native background/wakeup handling where supported) so `pr-listen.mjs` always exits cleanly with its structured event (`merged`, `closed`, `findings`, `timeout`, `offline_or_rate_limited`) rather than being killed mid-poll. On subsequent resume calls against persisted `.loop-studio/pr-listener/pr-<N>.json` state, `--phase` and `--target` are optional (`node harness/scripts/pr-listen.mjs listen --pr <N>`).
    3. On `findings`: route CI failures directly into `frontier_plan`; triage PR review comments (optionally via `jev-triage.mjs` + `lens-assemble.mjs route` on a case-by-case basis, never silently dropping external comments). Handle drop/defer-only, clear autonomous fix (requiring full **automated Local Gate** before `git push` + `telemetry:evidence` + optional `pr-listen.mjs reply` + fresh `pr-listen.mjs listen`), mixed batch (single human pause), and hard-stop conditions per `AC-005`/`AC-006`.
    4. On `merged` / `closed`: let `pr-listen.mjs` complete branch-target-aware reconciliation (`ticket-telemetry.mjs` flush/evidence) and report final Loop Receipt; on `timeout` / `offline_or_rate_limited`: exit cleanly with status and exact resume command.

### 4. Loop Receipt Template (`harness/templates/loop-receipt.md`)
- Preserve all existing fields untouched for Local Gate receipts.
- Add an optional `Distributed Gate` subsection/bullets rendered whenever a Distributed Gate listen cycle occurred: `Listen Status` (`merged` | `ready-to-merge (timeout)` — used **only** when CI checks are green and zero unaddressed findings remain | `pending (timeout)` — used when the wait window expires while CI checks are still pending or failing | `closed` | `paused` | `hard-stopped` | `offline/rate-limited`), `Findings Collected` (CI vs. PR review counts), `Dispositions` (`fix/verify/escalate/defer/drop`), `Cycles Used` (`ci_retries`, `review_cycles`, `total_pushes` vs. caps), `Open / Deferred Items`, and `Resume Command` (when still open).

## Failure Modes, Safety & Recovery

| Failure Mode | Agent Instruction & Guardrail |
| :--- | :--- |
| **Instruction/skill bloat exceeding tool limits** | Keep `AGENTS.md` well below `24,000` B (`harness:check`) and every `loop*` `SKILL.md` well below `16,000` B (`lint:skills`); centralize shared listening mechanics in `pr-listen.mjs` + concise skill protocol instead of essay duplication. |
| **Prototype code leaking into `spec/*` PRs** | `loop-intent` and `loop-design` explicitly restrict non-build `Prototype` work to ephemeral scratch paths and prohibit staging/committing prototype files into phase deliverables or `spec/*` PRs. |
| **Skipping Local Gate before autonomous PR fix push** | Phase skills mandate running the full automated Local Gate (Tier 0/1 deterministic checks, applicable semantic guards, and context-less lens review/triage) on every autonomous distributed-gate fix before pushing; skipping is prohibited. |
| **Substantive spec drift during `spec/*` PR loop-back** | Skills explicitly classify substantive requirement, scope, or `AC-###` changes on `spec/*` PRs as hard-stop `escalate`/`Grill` items requiring human confirmation before pushing. |
| **Premature or silent autonomous merge/approval/resolve** | Skills forbid auto-merging, auto-approving, and auto-resolving PR review threads, backed deterministically by `harness/guards/policy.mjs`. |

## Hard-to-Reverse Decisions (ADRs)

- [ADR-001: Canonical Frontier-Exploration Spine & Symmetric Gate-to-Frontier Transformation](../adr/ADR-001-unified-gate-to-frontier-pipeline.md)
- [ADR-002: Dedicated Bounded PR Listener, Deterministic Human-Authority Guards & Additive Telemetry v1](../adr/ADR-002-bounded-pr-listener-and-human-authority-guards.md)

## Verification Strategy (Tier 0–3)

- **Tier 0:** `npm run lint:skills` (validates frontmatter, links, and `<= 16,000` B cap on all `loop*` skills), `npm run harness:check` (validates `AGENTS.md <= 24,000` B and zero adapter drift across all four tools), `npm run lint:docs-truth`, `npm run lint:secrets`.
- **Tier 1:** `vitest run tests/harness` — extend `tests/harness/sync-and-linters.test.ts` contract assertions to verify `loop.yaml` canonical step keys (`frontier_exploration`, `authoring`, `local_gate`, `distributed_gate`), `frontier_exploration` `GRAPES` entries, `gates.distributed` listen/cycle-cap schema, and required `pr-listen.mjs` + `telemetry:*` citations across all five phase skills.
- **Tier 2 / 3 (if applicable):** N/A — canonical markdown/YAML definitions and skill contracts are fully verified at Tier 0 and Tier 1.
