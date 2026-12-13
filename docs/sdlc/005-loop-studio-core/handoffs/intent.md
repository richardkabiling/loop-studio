---
epic_id: "005"
phase: "intent"
next_phase: "design"
---

# Phase Handoff: Intent

## Completed Artifacts

- `docs/sdlc/005-loop-studio-core/intent.md` (`status: approved`, `github_epic: "#39"`, 16 EARS ACs `AC-001`–`AC-016`, 14 affected targets)
- GitHub Parent Epic Issue: `#39` (`https://github.com/richardkabiling/loop-studio/issues/39`) with local-gate telemetry comment (`#issuecomment-7596355968`)
- Friction log for later `/loop-improve`: `docs/sdlc/improve/20261211-post-pause-local-gate-freshness.md` (`status: draft`)

## Settled Decisions

- **Epic 005 v1 vertical slice (14 targets):** `schema`, `kb`, `engine`, `templates`, `tooling`, `server`, `web`, `skill-entrypoint`, `skill-explore`, `skill-collaborate`, `skill-generate`, `skill-document`, `docs-public`, `docs-contributing`. Multi-version schema migrations, long-tail `kb/` expansion, and full `fixtures/` + Tier 2/3 `evals/` are deferred to Epic 006.
- **Two-part composable manifest + extensible module categories:** Typed domain catalogs (Team & Roles, Processes, Tools, Targets with `T0`–`T5`/custom tiers & distributed gates, Change Tiers & Matrix, Profiles) plus a recursive composable Loop tree organized into extensible categories (starting with Flow & Structure, Routing & Specialization, Guidance & Context, Governance & Verification), seeded with an **orthogonal, vendor-neutral default starter preset** (e.g., uniform PR gates across phases, no proprietary third-party AI vendor required by default).
- **Components vs. opt-in agentic capabilities & `offline → search → research` control:** Deterministic UI components, zero-token in-context concept explainers, non-blocking readiness nudges, and `offline` curated catalog lookup work standalone; `search`, `research`, free-text `describe`, and agent recommendations are opt-in host-agent-delegated capabilities (zero separate LLM API keys inside Loop Studio; exact session-vs-node precedence UI mechanics to be settled in `loop-design`).
- **Curated starter `kb/` baseline & token-efficiency discipline:** At least four stack families (`TypeScript/Node`, `Python`, `Go`, `Rust`), `T0`–`T5` validation guides, core AI review/loop strategies (basic review, context-less multi-lens review, deterministic-first gating, harness² meta-improvement loop), and five core SDLC skill areas; deterministic local tooling offloads mechanical setup work so agents consume bounded structured summaries rather than raw trees or full catalogs.
- **Multi-tool + provider-agnostic distributed gates + self-validation:** Local installer and CLI across `agy`, Claude Code, Cursor, and Codex plus declarative custom tools (`>4`); VCS/CI-provider-agnostic runnable entrypoints for `T0`–`T5` local/CI checks and cross-machine PR review variants (maintainers own CI YAML wiring; Node 24+ and `git` assumed); pre-preview deterministic self-validation of generated harness/skill files (`AC-015`) and zero-silent-overwrite preview/approval (`AC-010`).
- **Initial parity module catalog (`AC-016`):** Ships selectable, runnable modules achieving functional parity with this repo's SDLC harness (5-phase uniform 4-step workflows + handoffs, `GRAPES` Frontier Exploration, 3-level planning & multi-WI DAG/worktree build orchestration, Local Gate T0/T1 + context-less multi-lens review/triage + SHA-256 freshness receipts, deterministic safety/path-floor/tier/proportionality/test-integrity guards, Harness² `improve` loop, and context-pack / 4-tool sync / `doctor`). The orthogonal, vendor-neutral default starter preset (`AC-001`) is composed directly from this catalog with modified/uniform phase gates. System-1 classifier modules and VCS-specific CLI telemetry/PR-listener tooling are explicitly excluded from Epic 005.
- **Internal harness decoupling:** This repository's own `./loop.yaml` and `harness/` remain completely untouched and independent of Loop Studio product packages during Epic 005.

## Deferred Items (Non-Blocking)

- None from Intent triage (`defer: 0`).
- Separate `/loop-improve` friction note logged at `docs/sdlc/improve/20261211-post-pause-local-gate-freshness.md` for post-pause artifact-hash freshness checks.

## Next Action

- Start Phase 2 (**Design**) via `/loop-design` for Epic `005-loop-studio-core` (`#39`), beginning with:
  1. Primary-source foundational abstractions research (recursive/composable manifest abstractions & composable AI-agent UI toolkits such as A2UI, AG-UI, Vercel `json-render`, and MCP Apps) captured in `research/`.
  2. Ephemeral throwaway interactive prototypes (in scratch space only) validating the recursive Loop builder, semantics-matched node UX, and controllable `offline → search → research` experience before locking `design/schema.md`, `design/server.md`, and `design/web.md`.
