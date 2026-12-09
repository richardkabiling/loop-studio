# Loop Studio — Agent Operating Guide

`loop-studio` is a local developer tooling repository (Node 24, TypeScript ESM, `npm` workspaces) designed to work natively across **Antigravity (`agy`)**, **Claude Code**, **Cursor**, and **OpenAI Codex**.

Read [loop.yaml](./loop.yaml) for the complete declarative catalog of targets, phases, change tiers, path floors, model tiers, and caps. Never duplicate that config in prose.

## Core Principles

1. **Proportionality:** Local developer tooling maintained solo initially. Keep code, tests, docs, and process small, fast, and free of SaaS/enterprise bloat.
2. **Artifact-first SDLC:** Persist phase outputs under `docs/sdlc/<epic-id>-<slug>/` (`intent.md`, `design/<target>.md`, `plan.md`, `work-items.json`, `handoffs/`). Never rely on ephemeral chat history across phases.
3. **Deterministic before AI:** Always pass Tier 0/1 deterministic checks before spawning AI lens reviewers.
4. **Canonical-source sync:** Edit canonical files (`loop.yaml`, `AGENTS.md`, `.agents/skills/`, `harness/agents/`, `harness/guards/`, `lenses/`). Never hand-edit generated files under `.agents/hooks.json`, `.claude/`, `.cursor/`, `.codex/`, or `harness/generated/`; run `npm run harness:sync` instead.
5. **Lean context & cost efficiency:** Use `node harness/scripts/context-pack.mjs` to slice minimum files per phase/Work Item, cap subagent returns at 1,000–2,000 tokens, trim logs to failures, and use `gh` CLI instead of heavy MCP servers.

## SDLC Loop (5 Phases × 4 Uniform Steps)

Every phase uses the same 4 steps: **`grill` → `write` → `local gate` → `distributed gate`** (each marked `required`, `optional`, or `empty` in `loop.yaml`).

- **Phase skills (`.agents/skills/`):** `loop` (status/router), `loop-intent`, `loop-design`, `loop-plan`, `loop-build`, `loop-improve`.
- **Change tiers:**
  - `routine` / `expedited`: low-risk single-target fixes → direct to `loop-build` (mandatory PR + CI).
  - `standard`: features, multi-target changes, or path-floor matches (`packages/schema/`, `lenses/`, `harness/guards/`, `.github/workflows/`, `templates/`) → full `intent` → `design` (per target) → `plan` → `build` (per Work Item).
  - `emergency`: urgent high-risk fix → minimal `loop-build` PR + CI (`tier:emergency`).

## Planning & Branching

- **3 levels:** **Epic** (GitHub Parent Issue, `type:epic`, filed post-`intent` approval) → **Work Item** (GitHub Child Issue, `type:work-item`, disjoint owned paths, filed post-`plan` approval) → **Task** (checklist inside the Work Item).
- **Telemetry & PR Evidence (`loop.yaml` `telemetry:`):** Post-approval milestones publish compact Loop Receipt + JSON v1 comments via `ticket-telemetry.mjs` using Issue-first canonical precedence (PR fallback only when ticketless; standalone `improve` skips), while opened PRs upsert a managed `<!-- loop-studio:pr-evidence v1 -->` comment (`evidence`) and reconcile `gate: "distributed"` on merge via `flush`. Offline/deferred calls queue non-blockingly under shared git-common-dir `.loop-studio/publish-queue/` with opportunistic auto-flush; fail-closed secret/path/dump blocks (exit `3`) withhold payloads from GitHub and the queue without revoking local approval.
- **Hybrid branching:**
  - Default (`branch_mode: trunk`): `wi/<issue-num>-<slug>` off `main` (in isolated `git worktree`s for parallel waves) → squash-merged via mandatory PR.
  - Opt-in (`branch_mode: epic`): `epic/<epic-num>-<slug>` only when `plan.md` / `work-items.json` explicitly flags coupled changes that cannot keep intermediate `main` green.
  - Non-build phases (`intent`, `design`, `plan`, `improve` notes): local approval commits directly to `main`, or opens `spec/<epic-id>-<phase>` PR when the user selects **"Approve with PR"**.

## Local Gate & Context-Less Lens Reviews

1. Run deterministic checks (`npm run check:tier0`; plus `npm run test:tier1` on `build`). Retry limits come from `loop.yaml` `gates` (`gates.defaults`: 3 fix attempts / 2 consecutive identical repeats; `gates.distributed.ci`: 2 / 2).
2. Assemble context-less reviewer prompts with `node harness/scripts/lens-assemble.mjs review --phase <p> [--target <t>] --artifact <path> [--anchor <path[#span][::note]>...] [--out <dir>] [--round N --diff <path> | --full]`.
3. Spawn read-only `lens-reviewer` workers in parallel with fresh context (no parent conversation history; `max_turns: 8`, `max_exploration_turns: 3`). In **`agy`**, dispatch all canonical roles via **`swarm`** using `harness/generated/agy-swarm.json` (`action: "add"` with each role's `model`, `workspace`, read-only brief note, and prompt file reference from `--out <dir>`) and **`kill` review/judge workers immediately after each round**.
4. Run primary System-1 dedupe & triage with `node harness/scripts/jev-triage.mjs --dedupe --phase <p> [--target <t>] --artifact <path> [--supporting <p>...] --findings <file.json> --out <dir>` *(run as its own command with outbound access to `https://api.typesafe.ai`; collapses O(N) paraphrased duplicates before triage, enforces `max_findings_per_lens: 5` descending by expected severity + `block` probability, and settles 100% of Jev-answered findings via direct argmax with non-blocking confidence/grounding warning metadata)*.
5. **Hard fallback only:** Run a single context-less `triage-judge` (`max_turns: 6`, `max_exploration_turns: 2`) via `lens-assemble.mjs judge` **only** when `<dir>/escalated-findings.json` is non-empty due to a hard fallback (missing `TYPESAFE_API_KEY`, API/network error, payload >64 KB, or explicit `--mode system2-only`/`shadow`). Merge and verify deterministic dispositions with `node harness/scripts/lens-assemble.mjs route --jev <dir>/jev-result.json [--judgments <sys2.json>] --phase <p> --round N`.
   - `fix` / `verify`: resolve before local approval (`minor`-only after Round 1 fixes locally and exits without Round 2; `critical`/`major` triggers a follow-up round).
   - `escalate`: stop and ask the human, then run a follow-up round after resolution.
   - `defer`: record follow-up (non-blocking).
   - `drop` (including `severity: nit`): log for `loop-improve` calibration.
   - **Round caps (`gates.local.lens_review`):** Round `1` is the default (`default_max_rounds: 1`); clean rounds or `minor`-only fixes exit after Round 1. Rounds `2–4` (`hard_max_rounds: 4`) run conditionally/autonomously **only** when `disposition ∈ [escalate, fix, verify]` **AND** `severity ∈ [critical, major]`. **Round `5+` requires explicit human approval** (`--approve-extended-rounds`). Follow-up rounds run **full** re-review after `critical`/`escalate` and **diff-only** (`--diff`) otherwise.
6. Present the concise loop receipt (including Jev settled/warning breakdown or System-2 hard-fallback note) and stop for explicit human approval (`Approve`, `Approve with PR`, or `Open PR`).

## Key Commands

| Command | Purpose |
| :--- | :--- |
| `npm run harness:doctor` | Preflight check (Node 24, `git`, `gh`, adapter sync, rubrics) |
| `npm run harness:sync` | Compile canonical definitions to `agy`, Claude Code, Cursor, Codex |
| `npm run harness:check` | Verify zero drift across 4-tool adapters & `AGENTS.md` < 24 KB |
| `npm run check:tier0` | Run all Tier 0 checks (Biome, `tsc`, 7 custom linters) |
| `npm run test:tier1` | Run Tier 1 Vitest unit & contract suite |
| `node harness/scripts/lens-assemble.mjs --help` | Assemble context-less reviewer/judge prompts (with `--anchor` & `--out`) & evaluate `triage.yaml` |
| `node harness/scripts/jev-triage.mjs --help` | Primary TypeSafe AI / Jev System-1 dedupe (`--dedupe`) & direct-argmax triage (`primary` default; System-2 hard fallback only; `shadow`/`system2-only`) |
| `node harness/scripts/jev-tier-check.mjs --help` | System-1 change-tier diff guard (deterministic `path_floors` + Jev `tierChoice` for `routine`/`expedited` PRs) |
| `node harness/scripts/jev-proportionality-guard.mjs --help` | System-1 proportionality diff guard (TS AST/import/call-graph + `package.json` deps + Jev 3-zone gate for `routine`/`expedited` diffs) |
| `node harness/scripts/jev-test-guard.mjs --help` | System-1 semantic test-weakening & test-proportionality guard (`guardChoice` + `testProportionalityChoice` 3-zone gate + offline fallback for `*.test.*` diffs) |
| `node harness/scripts/ticket-telemetry.mjs --help` | Post-approval issue filing (`file-issue`), Issue-first telemetry comments (`publish`), managed PR review evidence (`evidence`), and worktree-safe queue/open-PR reconciliation (`npm run telemetry:flush`) |
| `node harness/scripts/context-pack.mjs --help` | Build minimal token-budgeted context pack for a phase/Work Item |

## Hard Safety Boundaries

- Never push directly to `main` during `build`, never force-push or run destructive git resets/cleans, and never read/stage `.env*` or private keys.
- Never weaken existing test assertions to force green builds without an explicit spec change.
- Agent logins never count as PR approvers; irreversible actions always stop for human approval.
