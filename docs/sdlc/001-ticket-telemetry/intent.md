---
epic_id: "001"
slug: "ticket-telemetry"
tier: standard
github_epic: "#3"
targets:
  - "harness-runtime"
  - "harness-agents"
  - "harness-docs"
  - "repo-infra"
status: approved
---

# Intent: Publish Metadata, Metrics, Receipts, and PR Review Evidence to Tickets

## Problem & Motivation

Loop Studio currently presents phase Loop Receipts only in ephemeral agent chat (with coarse manual checklists on Pull Requests), while detailed triage and System-1 guard traces live solely in gitignored local files under `.loop-studio/`. At the same time, GitHub Epic and Work Item issues are currently specified to be created during draft writing before local gate approval, risking premature draft noise on GitHub.

Because phase metadata, gate/review metrics, Loop Receipts, and verifiable PR review evidence are not consistently persisted onto their corresponding GitHub tickets:
- Future `loop-improve` retrospectives and harness calibration lack durable, comparable records of lens review rounds, finding signal-to-noise (`fix`/`verify`/`escalate`/`defer`/`drop`), Jev latency/warnings/fallbacks, System-1 guard verdicts, deterministic/CI retries, and tool/model usage across epics.
- Human PR reviewers must manually verify claims across local output, CI logs, and scattered docs instead of inspecting compact, verifiable proof directly on the Pull Request.
- Offline or interrupted sessions lose ephemeral receipt summaries unless manually copied into GitHub.

Solving this now establishes a lightweight, durable, GitHub-native evidence and telemetry trail from the very first product epics onward—without introducing any external database, SaaS backend, or multi-tenant machinery.

## Actors & Journeys

- **Primary actor:** Solo maintainer operating Loop Studio through any of the four supported coding agents (`agy`, Claude Code, Cursor, Codex) or directly via local CLI.
- **Secondary actor:** Future retrospective session (human maintainer or `loop-improve` agent) inspecting historical GitHub tickets to calibrate lenses, guards, models, and harness workflow rules.
- **Primary journey (Standard Epic):**
  1. During `intent`, the maintainer grills, drafts `intent.md`, and completes the local gate. Only **after** human local gate approval is the GitHub Parent Epic Issue filed, and the approved `intent` metadata, metrics, and Loop Receipt are immediately published to that Epic issue (if offline or unauthenticated, both Epic creation and the approved record are queued locally and executed in order once access returns).
  2. During `design` (per target) and `plan`, each approved milestone publishes its compact record chronologically onto the Parent Epic Issue (including when the maintainer opens a `spec/*` phase PR via "Approve with PR"). Only **after** `plan` local gate approval are GitHub Work Item child issues filed (or queued for creation if offline).
  3. During `build` (per Work Item), each approved local gate and completed distributed gate (PR merged after required CI checks and human review) publishes its canonical telemetry record once to the linked Work Item Issue, while the opened Pull Request surfaces compact, verifiable PR review evidence directly for the human reviewer.
- **Primary journey (Fast Tiers & Improve):**
  1. On `routine`, `expedited`, or `emergency` builds (which skip `intent`/`design`/`plan`), canonical telemetry publishes to the linked Work Item Issue whenever one exists, or falls back to the build Pull Request when no linked Issue exists—always surfacing PR review evidence directly on the PR.
  2. On `improve`, changes that have a linked Issue publish canonical telemetry to that Issue (falling back to the PR when no linked Issue exists); standalone notes with no Issue or PR skip remote publishing.
- **Disruptions / edge scenarios:**
  - **Offline / unauthenticated / missing ticket:** Publishing and ticket filing do not block local work; deferred Epic/Work Item issue creation and approved telemetry records are queued locally and automatically executed/flushed in chronological dependency order at the next opportunity (or via an on-demand flush) without re-prompting.
  - **PR closed without merging:** An abandoned or superseded PR closed without merge does not emit a completed distributed-gate milestone; previously published local-gate records remain intact and any unsent queued distributed-gate record for that closed PR is discarded rather than left pending.
  - **Duplicate retry:** Re-running a failed or interrupted publish for the same milestone updates/deduplicates idempotently instead of posting duplicate entries.
  - **Partial tool telemetry:** A tool or phase does not expose an optional metric (e.g., token usage, duration, or build-only guards during `intent`); publishing succeeds with explicit distinction between *not applicable* and *unavailable*, never fabricating values.
  - **Per-item remote failure during flush:** One queued item targets a deleted or inaccessible ticket; it remains queued with a visible warning without blocking active work or other queued items.
  - **Secret or prohibited payload violation:** A candidate telemetry record or PR review evidence snippet trips secret detection or contains sensitive local environment paths/unbounded raw dumps; publishing of that violating payload is hard-blocked, withheld from the auto-flush queue until remediated, and surfaced to the user—local authoring and local approval remain unblocked, while no violating evidence or telemetry is written to GitHub or included in a PR until remediated.

## Acceptance Criteria (EARS)

- **AC-001:** WHEN a phase or gate milestone completes (human local gate approval, or a distributed gate completing upon Pull Request merge after required CI checks and human review), THE SYSTEM SHALL capture and publish a compact, human-scannable and machine-parseable record containing phase metadata, aggregate gate/review/triage/guard metrics, and the Loop Receipt (including deferred items) to the corresponding canonical GitHub ticket; IF a Pull Request is closed without merging, THEN THE SYSTEM SHALL NOT publish a completed distributed-gate milestone and SHALL discard any unsent queued distributed-gate record for that closed PR while preserving any previously published local-gate records.
- **AC-002:** WHEN a Pull Request is opened or updated for human PR review (across `build` Work Items, fast-tier changes, or `spec/*` phase PRs), THE SYSTEM SHALL surface compact, verifiable PR review evidence directly on the PR—covering AC-to-verification proof, deterministic check and System-1 guard outcomes, resolved lens findings and deferred items, and applicable runtime or visual proof references.
- **AC-003:** WHERE a milestone involves both a GitHub Issue and a GitHub Pull Request (including `spec/*` phase PRs linked to an Epic, `standard` `build` PRs linked to a Work Item, and `improve` PRs linked to an Issue), THE SYSTEM SHALL follow Issue-first canonical precedence—publishing the machine-analyzed telemetry record (metadata, metrics, and receipt) exclusively to the linked GitHub Issue (with a unique milestone identity and cross-links to the associated PR and commit), and falling back to the Pull Request as the canonical telemetry target only when no linked Issue exists, so future analysis never double-counts the milestone.
- **AC-004:** WHEN executing a `standard` epic, THE SYSTEM SHALL file the GitHub Parent Epic Issue only after `intent` local gate approval and file GitHub Work Item child issues only after `plan` local gate approval—never during unapproved draft writing—except on non-standard change tiers (`routine`, `expedited`, `emergency`) that skip `intent`/`plan` and operate directly against a Work Item issue or PR.
- **AC-005:** WHEN a `routine`, `expedited`, or `emergency` build completes without a linked Work Item issue, THE SYSTEM SHALL publish the canonical milestone record to the build Pull Request once created; WHEN a standalone `improve` note has no associated Issue or PR, THE SYSTEM SHALL skip remote ticket publishing while preserving local artifacts.
- **AC-006:** WHEN multiple distinct milestones or revisions occur for the same ticket (such as `intent`, per-target `design`, and `plan` on an Epic, or a revised re-run), THE SYSTEM SHALL preserve a chronological trail of each milestone; IF a publish attempt for the same milestone is retried, THEN THE SYSTEM SHALL act idempotently without creating duplicate entries on the ticket.
- **AC-007:** IF GitHub issue filing or publishing cannot complete at milestone approval (because the environment is offline, GitHub authentication is unavailable, or the target ticket/PR does not yet exist), THEN THE SYSTEM SHALL NOT block local SDLC work, and SHALL persist any deferred Epic/Work Item issue creation and approved telemetry records in a local pending queue while clearly reporting the queued status to the user.
- **AC-008:** WHEN a subsequent harness milestone runs with GitHub access available (or when the maintainer triggers an on-demand flush), THE SYSTEM SHALL automatically execute any queued Epic/Work Item issue creations first (resolving local placeholder ticket references) and then publish dependent already-approved queued telemetry records in chronological order without re-prompting, reporting what was created and flushed; IF an individual queued item fails (for example, due to a deleted ticket or permission error), THEN THE SYSTEM SHALL retain that failed item in the queue with a visible warning without blocking active work or other queued items.
- **AC-009:** WHEN capturing metrics across any supported agent tool (`agy`, Claude Code, Cursor, Codex) or across phases where specific checks or tool telemetry do not apply, THE SYSTEM SHALL succeed whenever core metadata and gate outcomes are present, explicitly distinguishing not-applicable metrics from unavailable metrics rather than fabricating values or failing on missing optional fields.
- **AC-010:** IF a candidate published record or PR review evidence trips secret/credential detection or contains prohibited raw local environment secrets, machine-local absolute user paths, or unbounded raw diffs/prompt/trace dumps, THEN THE SYSTEM SHALL block publishing of that payload, keep sensitive data off GitHub, withhold the violating payload from the automatic flush queue until remediated, and surface the exact violation to the user—allowing local authoring and local approval to proceed without publishing the blocked telemetry, while preventing any violating evidence from being written into a Pull Request until remediated.
- **AC-011:** WHEN any telemetry record is published to a ticket, THE SYSTEM SHALL include an explicit format version and stable correlation identifiers (epic ID, phase, target or Work Item ID, change tier, unique milestone ID, and artifact/PR/commit references) so future automated analysis can reliably parse, group, and compare records across epics as the harness evolves.

## Policy Invariants

- **GitHub-only, solo-tool proportionality:** All remote persistence targets native GitHub Issues and Pull Requests via standard CLI tooling (`gh`); no remote database, SaaS telemetry service, hosted queue, or multi-tenant governance is introduced.
- **Fail-closed secret and privacy boundary:** No `.env` values, API keys, credentials, private keys, absolute machine-local user paths, raw full diffs, raw agent prompts, or verbose `.loop-studio/` per-finding trace dumps may be published to GitHub.
- **No premature draft noise:** Unapproved draft artifacts never create remote GitHub tickets or publish mid-loop draft telemetry; only human-approved milestones (and PR review evidence for opened PRs) reach GitHub.
- **Single-count analytical integrity:** Each milestone maps to a unique milestone identity and follows Issue-first canonical precedence—publishing structured telemetry exclusively to the linked GitHub Issue whenever one exists (Epic Issue for `intent`/`design`/`plan`, including `spec/*` PRs; Work Item Issue for `build` and linked `improve`), and falling back to the Pull Request only when no linked Issue exists, guaranteeing zero double-counting in downstream analysis.
- **Non-blocking local-first resilience:** Remote publishing failures, offline environments, isolated bad queue entries, or withheld secret-blocked telemetry payloads never halt local authoring, verification, or local human approval (though violating payloads are never written to GitHub or included in a PR until remediated).
- **Four-tool parity:** Capturing, queueing, flushing, and publishing behave identically across `agy`, Claude Code, Cursor, and Codex without relying on a single vendor's proprietary UI or hooks.

## Non-Goals & Scope Boundaries

- **Downstream analytics & reporting:** Querying GitHub tickets, aggregating cross-epic metrics, generating dashboards, or automating `loop-improve` ticket ingestion is deferred to a separate follow-up epic.
- **Hosted infrastructure:** No remote databases, SaaS observability tools, webhooks, or cloud queues.
- **Third-party trackers:** No Linear, Jira, Notion, or other non-GitHub issue trackers.
- **Raw trace publication:** Detailed per-finding Jev/guard JSONL traces remain local and gitignored under `.loop-studio/`.
- **Retroactive backfill:** Historical PRs and commits predating this epic do not need to be retroactively backfilled.
- **Replacing human approval:** Automated publishing and queue flushing never bypass local gate human approval or PR review boundaries; only already-approved milestones are eligible for remote publishing.

## Open Assumptions & Dependencies

- The repository remains hosted on GitHub (`richardkabiling/loop-studio`) with `gh` CLI available and authenticated when online; offline/unauthenticated sessions rely on the local pending queue (including deferred Epic and Work Item issue creation prior to flushing dependent telemetry records).
- Existing harness gates (`check:tier0`, `test:tier1`, `lens-assemble.mjs`, `jev-triage.mjs`, `jev-tier-check.mjs`, `jev-proportionality-guard.mjs`, `jev-test-guard.mjs`) remain the primary sources of deterministic, lens, triage, and System-1 guard metrics.
- Ticket filing timing updates in `loop-intent` and `loop-plan` skills (`harness-agents`) and `LOOP.html` (`harness-docs`) will be kept in sync via `npm run harness:sync` and verified by `npm run harness:check`.
