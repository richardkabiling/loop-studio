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

Every phase uses the same 4 steps: **`frontier exploration` → `authoring` → `local gate` → `distributed gate`** (each marked `required`, `optional`, or `empty` in `loop.yaml`). Before handing off between steps (unless at final completion), share a brief step summary of what was completed and what comes next (and when Frontier Exploration empties, share the settled summary and ask if there is anything else to explore before handing over to Authoring); whenever publishing (`file-issue`, `telemetry:publish`, `telemetry:evidence`, `git push`, `gh pr create`, `telemetry:flush`), report what is being published and its live status.

- **Frontier Exploration (`GRAPES`) & Exploration Tree:** Six activities resolve unknowns on demand—**G**rill (human decisions), **R**esearch (primary sources), **A**ssess (options/tradeoffs), **P**rototype (ephemeral throwaway validation strictly under `.loop-studio/scratch/`), **E**xplore (targeted codebase mapping), and **S**cout (baseline context before asking). Phases with `frontier_exploration: required | optional` run the persisted Exploration Tree (`harness/scripts/frontier.mjs` + `harness/scripts/jev-frontier.mjs`, see `harness/references/frontier-loop.md`); phases with `frontier_exploration: disabled` (e.g., `build`) jump directly to **Authoring** and lazily attach `FR-1.G#` only on Gate `verify`/`escalate`.
- **Phase skills (`.agents/skills/`):** `loop` (status/router), `loop-intent`, `loop-design`, `loop-plan`, `loop-build`, `loop-improve`.
- **Change tiers:**
  - `routine` / `expedited`: low-risk single-target fixes → direct to `loop-build` (`trunk`, mandatory PR + CI).
  - `standard`: features, multi-target changes, or path-floor matches (`packages/schema/`, `lenses/`, `harness/guards/`, `.github/workflows/`, `templates/`) → full `intent` → `design` (per target) → `plan` → `build` (epic DAG or per-WI).
  - `emergency`: urgent high-risk fix → minimal `loop-build` PR + CI (`tier:emergency`, `trunk`).

## Planning & Branching

- **3 levels:** **Epic** (GitHub Parent Issue, `type:epic`, filed post-`intent` approval) → **Work Item** (GitHub Child Issue, `type:work-item`, disjoint `owned_paths[]` when concurrent, filed post-`plan` approval) → **Task** (checklist inside the Work Item).
- **Telemetry, Lifecycle Markers & PR Evidence (`loop.yaml` `telemetry:`):** Post-approval milestones publish compact Loop Receipt + JSON v1 comments via `ticket-telemetry.mjs` using Issue-first canonical precedence (PR fallback only when ticketless; standalone `improve` skips). During `build`, `ticket-telemetry.mjs status` manages `status:in-progress` and `status:awaiting-epic-pr` markers, an approved `plan` authorizes `plan_authorized` local-gate telemetry for autonomous epic WIs, opened PRs upsert `<!-- loop-studio:pr-evidence v1 -->` (`evidence`), and `pr-listen.mjs` / `flush` reconcile by `pr_scope` (`wi-to-epic` non-closure, `epic-to-main` Epic+WI closure, `wi-to-main` closing Parent Epic on final WI merge). Offline/deferred calls queue non-blockingly under git-common-dir `.loop-studio/publish-queue/`; exit `3` hygiene blocks withhold payloads without revoking local approval.
- **Branching & Build Gating:**
  - **Standard epics (`branch_mode: epic` implicit default):** `intent`, `design`, `plan`, and `build` all live on **`epic/<epic-id>-<slug>`** (created off `main` at the start of `intent`; `policy.mjs` asks before committing/pushing directly to `main` during `intent`/`design`/`plan` and hard-blocks `main` during `build`). Post-`intent` approval still files the GitHub Epic issue and commits approved `intent.md` onto `epic/<epic-id>-<slug>`. On `Approve with PR` during `intent`/`design`/`plan`, open `intent/<epic-id>-<slug>`, `design/<epic-id>-<target>`, or `plan/<epic-id>-<slug>` targeting `epic/<epic-id>-<slug>`. `loop-build <epic>` reuses `epic/<epic-id>-<slug>` via `epic-build.mjs` dynamic DAG scheduling (`depends_on[]`) + exclusive runtime `owned_paths[]` leasing + immediate per-WI automated local gates + serial squash integration + moved-tip deterministic re-verification + incremental `epic/*` push, pausing once at epic completion with the consolidated Epic Loop Receipt before opening the single `epic/*` → `main` PR (unless `--approve-per-wi`, `--pr-per-wi`, `--auto-open-epic-pr`, or opt-in `trunk` is used).
  - **Independent WIs & fast tiers (`routine`, `expedited`, `emergency`):** Implicitly use `trunk` (`wi/*` → `main`) with manual local-gate approval + PR + CI.
  - **Work-Item builds (`loop-build <work item>`):** Always pause for manual human approval before integrating or pushing (`Approve` / `Approve with PR` on `epic/*`; PR-less local integration onto `main` is disallowed on `trunk`).
  - **Standalone `improve` notes:** Local approval commits to `main` (or opens an `improve/*` PR; PR + CI is mandatory when editing harness or code).

## Symmetric Gate-to-Frontier Routing, Worktrees & Fast Local Gates

Local Gate and Distributed Gate run in separate passes (a failed Local Gate never publishes to Distributed Gate), obey the same deterministic vs. semantic split, and converge on `lens-assemble.mjs route`'s formal `frontier_plan`:

1. **Single-layer orchestrator worktrees & git safety:** Across all 4 tools, `builder` uses `workspace: inherit` (`agy` `swarm` `workspace: "inherit"`, Claude Code omits `isolation: worktree`) so every builder works directly inside `.loop-studio/worktrees/<epic-id>-<wi-id>` on `wi/*` without nested worktrees or branch-base divergence. Prefix mutating git commands with `LOOP_PHASE=build`; never commit/push directly to `main` and never force-push or rewrite pushed `epic/*` history.
2. **Deterministic failure lane & fast local gates (bypasses `jev-triage.mjs`):** `npm run check:tier0` runs all 9 Tier 0 steps concurrently with ordered diagnostics, and `tsconfig.json` uses worktree-safe incremental caching (`.loop-studio/cache/tsconfig.tsbuildinfo`). Run `npm run check:tier0` (plus `npm run test:tier1` on `build`; retry cap `3` attempts / `2` repeats) or collect Distributed CI failures (`2` / `2`). Confirmed failures enter `frontier_plan` directly.
3. **Semantic review lane:** Assemble context-less reviewer prompts with `node harness/scripts/lens-assemble.mjs review --phase <p> [--target <t>] --artifact <path> [--anchor <path[#span][::note]>...] [--out <dir>] [--round N --diff <path> | --full]` and spawn parallel read-only `lens-reviewer` workers (`max_turns: 8`, `max_exploration_turns: 3`; in **`agy`**, dispatch via **`swarm`** and **`kill`** review/judge workers after each round).
4. **Bounded-concurrency System-1 dedupe, triage & guards:** Run `node harness/scripts/jev-triage.mjs --dedupe --phase <p> [--target <t>] --artifact <path> [--supporting <p>...] --findings <file.json> --out <dir>` (`concurrency: 4` default, deterministic order, atomic API-error fallback). `jev-test-guard.mjs` also runs with `concurrency: 4`. Run context-less `triage-judge` (`max_turns: 6`, `max_exploration_turns: 2`) **only** when `<dir>/escalated-findings.json` is non-empty, then route via `lens-assemble.mjs route`.
   - `fix` (`clear`) → Authoring; `verify` (`unsettled`) → autonomous `GRAPES`; `escalate` (`unsettled`) → `Scout`/`Assess` + human `Grill`; `defer`/`drop` (`settled`) → log.
   - **Local round caps (`gates.local.lens_review`):** Round `1` default (`minor`-only fixes exit without Round 2); Rounds `2–4` conditional on `disposition ∈ [escalate, fix, verify]` **AND** `severity ∈ [critical, major]`; **Round `5+` requires human approval**.
5. **Local Gate Freshness, Approval & Post-Publish Listening:** Clean Local Gate exits record a normalized SHA-256 freshness receipt (`harness/scripts/gate-receipt.mjs`, verified by `npm run check:gate-freshness` and `harness/guards/policy.mjs`, see `harness/references/gate-protocol.md`). Human-gated runs stop with the Loop Receipt; after human-approved PR publication (`gh pr create` + `npm run telemetry:evidence`), run `node harness/scripts/pr-listen.mjs listen --pr <N> --phase <p> [--target <t>] [--timeout <sec>]` (persisted under `.loop-studio/pr-listener/pr-<N>.json`). Standing push authority applies **only** to clear in-phase fixes passing the full automated Local Gate within `gates.distributed` caps (`ci`: 2/check, `pr_review`: 2 cycles, `max_total_fix_pushes`: 3, repeat stop: 2).

## Key Commands

| Command | Purpose |
| :--- | :--- |
| `npm run harness:doctor` | Preflight check (Node 24, `git`, `gh`, adapter sync, `.loop-studio/epic-state/`, rubrics) |
| `npm run harness:sync` | Compile canonical definitions to `agy`, Claude Code, Cursor, Codex |
| `npm run harness:check` | Verify zero drift across 4-tool adapters & `AGENTS.md` < 24 KB |
| `npm run check:tier0` | Run all 9 Tier 0 checks concurrently with ordered output (Biome, incremental `tsc`, 7 linters) |
| `npm run test:tier1` | Run Tier 1 Vitest unit & contract suite |
| `npm run build:epic` | `harness/scripts/epic-build.mjs` — dynamic DAG scheduling, path leasing, single-layer worktree claim, serial squash integration & incremental `epic/*` push, receipt |
| `npm run telemetry:status` | `harness/scripts/ticket-telemetry.mjs status` — manage `status:in-progress` / `status:awaiting-epic-pr` markers with `plan_authorized` & hygiene guards |
| `npm run frontier` | `harness/scripts/frontier.mjs` — Exploration Tree CLI (`init`, `next`, `log`, `settle`, `decompose`, `add`, `check`, `render`) |
| `npm run jev:frontier` | `harness/scripts/jev-frontier.mjs` — System-1 Jev frontier `judge`, `route` (`GRAPES`), and top-down `place` |
| `npm run check:gate-freshness` | `harness/scripts/gate-receipt.mjs verify` — verify normalized SHA-256 Local Gate freshness receipt |
| `node harness/scripts/lens-assemble.mjs --help` | Assemble context-less reviewer/judge prompts & route `frontier_plan` |
| `node harness/scripts/jev-triage.mjs --help` | Bounded-concurrency Jev System-1 dedupe (`--dedupe`) & direct-argmax triage |
| `node harness/scripts/jev-tier-check.mjs --help` | System-1 change-tier diff guard (`path_floors` + Jev `tierChoice` for `routine`/`expedited`) |
| `node harness/scripts/jev-proportionality-guard.mjs --help` | System-1 proportionality diff guard for `routine`/`expedited` diffs |
| `node harness/scripts/jev-test-guard.mjs --help` | Bounded-concurrency System-1 semantic test-weakening & proportionality guard |
| `node harness/scripts/ticket-telemetry.mjs --help` | Post-approval `file-issue`, `publish`, `evidence`, `status`, and `flush` (`npm run telemetry:flush`) |
| `node harness/scripts/pr-listen.mjs --help` | Bounded post-publish PR listener (`listen`), `mark-addressed`, and `reply` |
| `node harness/scripts/context-pack.mjs --help` | Build minimal token-budgeted context pack for a phase/Work Item |

## Hard Safety Boundaries

- Never commit or push directly to `main` during `build`, never force-push or rewrite pushed history (`epic/*`), never run destructive git resets/cleans, and never read/stage `.env*` or private keys.
- Never auto-merge PRs (`gh pr merge`), auto-approve PRs (`gh pr review --approve`/`-a`), or auto-resolve PR review threads (`resolveReviewThread`)—enforced deterministically by `harness/guards/policy.mjs`.
- Never weaken existing test assertions to force green builds without an explicit spec change.
- Agent logins never count as PR approvers.
