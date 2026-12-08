# Loop Studio AI Harness Blueprint

> Canonical specification for the internal AI SDLC harness governing development of `richardkabiling/loop-studio`.
> Grounded in [research/ai-harness-primary-sources.md](../../../research/ai-harness-primary-sources.md) and reconciled with [lenses/](../../../lenses/).

## 1. Posture & Design Principles

- **Proportionality first:** `loop-studio` is a local developer tooling and enabling repository maintained solo initially. Every gate, check, and guard must stay fast, deterministic, and free of enterprise or SaaS ceremony.
- **Artifact-first state:** Phases communicate through Git-tracked Markdown/YAML files under `docs/sdlc/<epic-id>-<slug>/`, never ephemeral chat transcripts.
- **Advisory vs. deterministic split:** `AGENTS.md` and `SKILL.md` are advisory guidance; hard safety boundaries live in deterministic scripts (`harness/guards/`), Git hooks (`.githooks/`), and GitHub Actions CI (`.github/workflows/ci.yml`).
- **Four-tool native portability:** Author once in canonical files (`loop.yaml`, `AGENTS.md`, `.agents/skills/`, `harness/agents/`, `harness/guards/`, `lenses/`) and compile thin tool-native adapters via `npm run harness:sync` for **Antigravity (`agy`)**, **Claude Code**, **Cursor**, and **OpenAI Codex**.
- **Cost & context discipline:** Deterministic Tier 0–1 checks always gate before spawning AI reviewers. Stable `<24 KB` `AGENTS.md` prefix maximizes prompt caching; `context-pack` slices minimum required files per role; subagent outputs cap at 1,000–2,000 tokens; no heavy MCP servers (`gh` CLI + local scripts only).

---

## 2. Audited 19-Target Catalog & Acyclic Architecture

```text
Core Data:       schema, kb
                   │
Product Core:    templates ◄── engine        tooling (runtime kit for generated harnesses)
                   │              │               │
Product UI:      server ◄── web   │               │
                   │              │               │
Product Skills:  skill-entrypoint, skill-explore, skill-collaborate, skill-generate, skill-document
                   │
Proof & Docs:    evals, docs-public, docs-contributing

(Independent repo-dev layer — zero circular dependency on product packages)
Repo Harness:    harness-rubrics ──► harness-agents
                       └──────────► harness-runtime ◄── repo-infra
```

| # | Target ID | Group | Owned Paths | Scope |
| :-: | :--- | :--- | :--- | :--- |
| 1 | `schema` | Core Data | `packages/schema/` | `loop.yaml` JSON Schema, TS types, validator, versioning, examples. |
| 2 | `kb` | Core Data | `kb/` | Primary-source-backed knowledge graph (`kb/INDEX.md` + cited entries). |
| 3 | `engine` | Product Core | `packages/engine/` | Setup/studio-time TS runtime & CLI (`explore` detectors, `generate` compiler/diff/upgrader, `document` renderer, installer). |
| 4 | `templates` | Product Core | `templates/` | Pure generated harness templates for `agy`, Claude Code, Cursor, Codex + golden snapshots. |
| 5 | `tooling` | Product Core | `packages/tooling/` | Runtime utilities for user harnesses built by Loop Studio (local-first telemetry/metrics, transcript redaction, loop receipts, findings ledger, deterministic guards). |
| 6 | `server` | Product UI | `packages/server/` | Localhost (`127.0.0.1`) server + canonical `server ↔ web ↔ skill-collaborate` bridge protocol (`packages/server/src/protocol/`). |
| 7 | `web` | Product UI | `packages/web/` | Composable web UI modules (`basics`, `tools & processes`, `targets`, `change tiers`, `paths`, `profiles`, `loop`). |
| 8 | `skill-entrypoint` | Product Skills | `skills/loop-studio/` | `/loop-studio` entrypoint skill, state detection, routing, and four-tool skill packaging. |
| 9 | `skill-explore` | Product Skills | `skills/explore/` | Thin read-only repo analyzer skill invoking `engine` detectors and surfacing cited facts/unknowns. |
| 10 | `skill-collaborate` | Product Skills | `skills/collaborate/` | Thin collaborative interview skill orchestrating `server`/`web` and writing `loop.yaml`. |
| 11 | `skill-generate` | Product Skills | `skills/generate/` | Thin generation/upgrade skill previewing diffs, gating writes on approval, invoking `engine`. |
| 12 | `skill-document` | Product Skills | `skills/document/` | Thin documentation skill generating human-readable harness docs (`LOOP.html` / markdown) from `loop.yaml`. |
| 13 | `evals` | Proof | `fixtures/`, `evals/` | Checked-in sample repo fixtures and Tier 2/3 cross-target behavioral eval suites. |
| 14 | `docs-public` | Docs | `README.md`, `docs/getting-started.md`, `docs/user-guide.md`, `docs/reference.md` | Public user-facing documentation surface with strict per-doc-type boundaries. |
| 15 | `docs-contributing` | Docs | `CONTRIBUTING.md` | Internal contributor guide and boundary with `AGENTS.md`. |
| 16 | `harness-rubrics` | Repo Harness | `lenses/` | Pure declarative review/triage YAML specs and `lens-review.schema.yaml` (zero prompts, zero code). |
| 17 | `harness-agents` | Repo Harness | `loop.yaml`, `AGENTS.md`, `CLAUDE.md`, `.agents/skills/loop*/`, `harness/agents/`, `harness/prompts/`, `harness/templates/` | Canonical authored-once harness config, phase orchestrator skills, canonical subagent roles, prompt & artifact templates. |
| 18 | `harness-runtime` | Repo Harness | `harness/scripts/`, `harness/guards/`, `harness/sync/`, `.agents/hooks.json`, `.claude/`, `.cursor/`, `.codex/`, `harness/generated/` | Deterministic Node 24 CLI scripts, custom linters, guards, 4-tool adapter compiler, and compiled tool-native outputs. |
| 19 | `repo-infra` | Repo Infra | `.github/`, `.githooks/`, `scripts/setup-github.sh`, `.gitignore`, `package.json`, `tsconfig.base.json`, `biome.json`, `vitest.config.ts` | GitHub Actions CI, issue/PR templates, labels, branch protection, Git hooks, `gh` bootstrap wizard, and root workspace config. |

---

## 3. Five Phases × Four Uniform Steps

Every phase follows the same four steps (`grill` → `write` → `local gate` → `distributed gate`), explicitly marking each step **Required**, **Optional**, or **Empty**:

| Phase | Skill | 1. `grill` | 2. `write` | 3. `local gate` | 4. `distributed gate` |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **`intent`** | `loop-intent` | **Required** (`/grilling` + optional `/research`) | **Required** (`intent.md` with EARS `AC-###` IDs + GitHub Epic Issue) | **Required** (`lint:artifacts`, `lint:docs-truth` + 4 `intent` lenses + triage judge + local approval [`Approve` / `Approve with PR`]) | **Optional** (if `Approve with PR`: CI + PR) |
| **`design`** *(per target)* | `loop-design` | **Required** (`/grilling` + `/research` + optional `/prototype`) | **Required** (`design/<target>.md` + ADRs for hard-to-reverse choices) | **Required** (`lint:artifacts`, `lint:docs-truth` + `intent-fit-proportionality` & target lenses + judge + local approval [`Approve` / `Approve with PR`]) | **Optional** (if `Approve with PR`: CI + PR) |
| **`plan`** | `loop-plan` | **Optional** (only if sequencing/slicing tradeoffs remain) | **Required** (`plan.md` + `work-items.json` [`branch_mode: trunk\|epic`] + GitHub Work Item issues with Task checklists) | **Required** (`lint:artifacts` [100% AC map, acyclic DAG, disjoint wave paths] + 4 `plan` lenses + judge + local approval [`Approve` / `Approve with PR`]) | **Optional** (if `Approve with PR`: CI + PR) |
| **`build`** *(per Work Item)* | `loop-build` | **Empty** on `standard` *(brief inline confirm on `routine`/`emergency`)* | **Required** (`/tdd` or target build on `wi/<num>-<slug>` + tests + handoff evidence) | **Required** (Tier 0–1 checks/lints/tests + `spec-behavioral-correctness` & target lenses + judge + draft-PR review & local approval) | **Required** (GitHub PR + CI backstop Tier 0–2 + required status checks before merge) |
| **`improve`** | `loop-improve` | **Optional** (`/retro` friction review + `/research` before rule changes) | **Required** (finding record in `docs/sdlc/improve/` + optional harness/lens/eval change) | **Required** (`harness:check` / paired before-after check + `improve`/target lenses + local approval [`Approve` / `Approve with PR`]) | **Optional** for retro notes only; **Required** (CI + PR) when changing harness, lenses, or code |

---

## 4. Four Proportionate Change Tiers & Path Floors

| Tier | Trigger | Route | Gates & Follow-up |
| :--- | :--- | :--- | :--- |
| **`routine`** | Low risk, can wait (typo, doc tweak, single-target small fix, minor dep bump) | Direct to `build` (concise why + verify in PR body) | Tier 0–1 checks + diff-scoped `build` lenses + mandatory PR & CI. |
| **`expedited`** | Low risk, urgent (unblocking active dev/demo) | Same as `routine`, labeled `tier:expedited` | Same checks & CI (never skips tests); prioritized queue. |
| **`standard`** | Higher risk, can wait (new feature, schema/template/contract change, multi-target work, path-floor match) | Full 4 phases (`intent` → `design` per target → `plan` → `build` per Work Item) | All phase + target lenses + Tier 0–2 checks/tests + mandatory build PR & CI. |
| **`emergency`** | Higher risk, urgent (broken `main`, broken install/skill, security/data-loss hazard) | Minimal fix directly in `build`, labeled `tier:emergency` | Tier 0–1 checks + targeted lens check + mandatory PR & CI + auto-creates `followup:emergency` GitHub Issue (due within 48h). |

**Path floors (default to `standard` unless explicitly overridden with a logged reason):** `packages/schema/`, `lenses/`, `harness/guards/`, `.github/workflows/`, and breaking changes under `templates/`.

---

## 5. Three-Level Planning & Hybrid Branching

- **Epics:** GitHub Parent Issue (`type:epic`, links `docs/sdlc/<epic-id>-<slug>/intent.md` and child Work Item sub-issues).
- **Work Items:** GitHub Child Issue (`type:work-item`, owned target & disjoint file paths, `AC-###` IDs, Task checklist, verify command).
- **Tasks:** Markdown checkboxes inside each Work Item issue.
- **Branching (Hybrid — Trunk-Based Default):**
  - Default (`branch_mode: trunk`): `wi/<issue-num>-<slug>` branches off `main` (in isolated `git worktree`s for parallel waves) and squash-merges to `main` via mandatory PR. Locally-approved `intent`/`design`/`plan`/`improve` notes commit directly to `main`, or via `spec/<epic-id>-<phase>` PR when **"Approve with PR"** is chosen.
  - Opt-in (`branch_mode: epic`, explicitly declared in `plan.md` / `work-items.json` only when intermediate `main` cannot stay green): `epic/<epic-num>-<slug>` off `main`, Work Item PRs merge into `epic/*`, followed by one final Epic PR to `main`.
- **Approval Model (Solo Maintainer):** Sole human approver at local gates and PRs. Branch protection requires passing CI checks and blocks force-push without requiring a second human reviewer; agent logins never count as approvers.

---

## 6. Local Gate & Context-Less Lens Review

1. **Deterministic checks first** (Tier 0 always; Tier 1 on `build`) — fail fast before invoking any AI reviewer.
2. **Deterministic assembly:** `node harness/scripts/lens-assemble.mjs` builds exact context-less reviewer prompts (`phase.lenses` + `target.lenses` deduplicated) from `lenses/` + `harness/prompts/`.
3. **Parallel read-only reviewers** (fresh context-less subagents) → **primary Jev System-1 triage (`harness/scripts/jev-triage.mjs`)** dynamically reading `lenses/axis-*.yaml` (`axis-1to1`, 100% holdout cascade accuracy in `evals/jev-triage/results/REPORT.md`). Findings that are ungrounded (`ev < 0.70`), potentially critical (`crit > 0.30`), uncertain (`< 0.70`, or `< 0.80` for `drop`), oversized (`> 64 KB`), or hit missing-key/API fallback automatically escalate to the **context-less System-2 `triage-judge`** subagent, merged via `lens-assemble.mjs route --jev`. Full local traces append to gitignored `.loop-studio/triage-traces/`.
4. **Deterministic routing (`lenses/triage.yaml`):** `fix` / `verify` block local approval; `escalate` pauses for human decision; `defer` records a non-blocking follow-up; `drop` logs for calibration.
5. **Round cap = 2:** Round 1 full review; Round 2 diff-only (`round.diff_path` + `round.handled`). Remaining blockers after Round 2 escalate to the user.
6. **Human local approval:** Present concise loop receipt summary and request **Approve** or **Approve with PR** (non-build) / **Open PR** (build).

---

## 7. Four-Tier Check, Lint & Test Pyramid

- **Tier 0 — Instant Static & Structural (<10s; pre-commit, every phase local gate, every CI PR):**
  - Biome (`format`/`lint`), `tsc --noEmit`, `actionlint` (when installed / in CI), plus 7 custom Node 24 linters: `lint:rubrics`, `lint:skills`, `lint:artifacts`, `lint:kb`, `lint:docs-truth`, `harness:check`, `lint:secrets`.
- **Tier 1 — Fast Deterministic Unit & Contract Tests (<30s; `build` local gate & path-filtered PR CI):**
  - Vitest suites per target (`schema` round-trip/error paths, `templates` 4-tool golden renders & idempotency, `engine` detector/diff/render units, `tooling` redaction/receipt/telemetry units, `server` in-process HTTP/protocol/127.0.0.1 binding, `web` pure state/component/a11y units, `skill-*` contract checks, `harness-runtime` guard/sync/lens-assemble/triage tests).
- **Tier 2 — Hermetic Integration & Fixture E2E (<2–3 min; PR CI & opt-in local on `standard`):**
  - `evals` deterministic temp-dir fixture runs + tiny Playwright smoke suite (3–5 flows) only when `server`/`web` change.
- **Tier 3 — Live LLM Behavioral Evals (Manual / nightly / `improve` — never on routine PRs, cost-capped):**
  - `evals` live trials verifying skills follow instructions, cite repo files, and honor stop gates.

---

## 8. Model Routing, Context Packs, Guards & Four-Tool Sync

- **Abstract model tiers (`harness/agents/*.md`)** (`reasoning`, `author`, `fast`) map via `loop.yaml`'s per-tool table and compile into native subagents via `npm run harness:sync`:
  - Claude Code → `.claude/agents/*.md` (`model`, `effort`, `maxTurns`)
  - Cursor → `.cursor/agents/*.md` (`model`, `readonly`) — supports cross-provider reviewer models natively
  - Codex → `.codex/agents/*.toml` (`model`, `model_reasoning_effort`) + `.codex/config.toml`
  - Antigravity (`agy`) → `harness/generated/agy-subagents.json` (read by skills calling `define_subagent` / `invoke_subagent`)
- **Context packs (`harness/scripts/context-pack.mjs`):** Stable `<24 KB` `AGENTS.md` prefix, per-phase minimal file slices, 1,000–2,000 token subagent return cap, trimmed failure output, fresh handoffs before compaction, `gh` CLI over heavy MCPs.
- **Five deterministic guards (`harness/guards/`):** (1) Destructive git & build-branch guard, (2) Secret & `.env` guard, (3) Worktree/owned-path scope guard, (4) Protected-path & test-integrity guard, (5) Fast Tier 0 pre-commit / anti-loop `Stop` guard. Compiled into `.agents/hooks.json` (exit `0` + JSON `deny` for `agy`!), `.claude/settings.json`, `.cursor/hooks.json`, `.codex/hooks.json` + `.codex/rules/default.rules`, backstopped by `.githooks/` and GitHub Actions CI.
