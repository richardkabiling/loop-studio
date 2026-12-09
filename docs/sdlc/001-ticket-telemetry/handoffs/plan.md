---
epic_id: "001"
phase: "plan"
target: "harness-runtime,repo-infra,harness-agents,harness-docs"
next_phase: "build"
---

# Phase Handoff: Plan

## Completed Artifacts

- `docs/sdlc/001-ticket-telemetry/plan.md` (`status: approved`, `branch_mode: trunk`, `AC-001`–`AC-011`)
- `docs/sdlc/001-ticket-telemetry/work-items.json` (5 Work Items across 5 sequential waves)
- Parent Epic Issue: `#3` (`https://github.com/richardkabiling/loop-studio/issues/3`)
- GitHub Work Item Child Issues (`type:work-item`, `tier:standard`):
  - **WI-1 (`#4`, `target:harness-runtime`, Wave 1):** Telemetry Hygiene, JSON v1 Contract, `publish` & `evidence` CLI — `https://github.com/richardkabiling/loop-studio/issues/4`
  - **WI-2 (`#5`, `target:harness-runtime`, Wave 2):** Post-Approval `file-issue`, Worktree-Safe Queue, `flush`, Open-PR Reconciliation & `doctor.mjs` Status — `https://github.com/richardkabiling/loop-studio/issues/5`
  - **WI-3 (`#6`, `target:repo-infra`, Wave 3):** `package.json` Telemetry Script Aliases, `biome.json` Ignore & GitHub Issue/PR Templates — `https://github.com/richardkabiling/loop-studio/issues/6`
  - **WI-4 (`#7`, `target:harness-agents`, Wave 4):** Declarative `loop.yaml` Telemetry Config, `AGENTS.md`, Phase Skills & Templates — `https://github.com/richardkabiling/loop-studio/issues/7`
  - **WI-5 (`#8`, `target:harness-docs`, Wave 5):** `LOOP.html` Visual Infographic Telemetry & Post-Approval Filing Updates — `https://github.com/richardkabiling/loop-studio/issues/8`

## Settled Decisions

- **Branch mode (`trunk`):** Each Work Item ships on `wi/<issue-num>-<slug>` branched off `main` and squash-merged via mandatory PR, keeping every intermediate `main` state green and truthful.
- **5-WI sequential wave ordering (`WI-1` → `WI-2` → `WI-3` → `WI-4` → `WI-5`):**
  - `harness-runtime` is split into 2 cohesive vertical WIs (`WI-1` online hygiene/JSON v1 contract/`publish`/`evidence`; `WI-2` post-approval `file-issue`, git-common-dir `.loop-studio/publish-queue/`, `.flush.lock`, `flush`, `.loop-studio/pending-prs/` reconciliation, and `doctor.mjs` status) so each stays comfortably within `builder` turn limits (`maxTurns: 30`).
  - `WI-3` (`repo-infra`) exposes the 4 `package.json` telemetry script aliases and adds `".loop-studio"` to `biome.json` `files.ignore` after all 4 CLI subcommands land in `WI-2`.
  - `WI-4` (`harness-agents`) updates `loop.yaml` (`telemetry:` block), `AGENTS.md`, the 6 `loop*` skills, and `loop-receipt.md`/`handoff.md` after `WI-3` (satisfying `lint:docs-truth` and avoiding `tests/harness/sync-and-linters.test.ts` collision), running `npm run harness:sync` followed by `npm run harness:check`.
  - `WI-5` (`harness-docs`) updates `LOOP.html` after `WI-4` so every diagram, path, and command is cross-checked verbatim against merged `loop.yaml`, `AGENTS.md`, and `package.json`.

## Deferred Items (Non-Blocking)

- None (Round 1 finding `F-1` resolved and verified clean in Round 2 with 0 findings across all 4 lenses).

## Next Action

Run **`/loop-build`** starting with Wave 1 (`WI-1` / Issue `#4`):
- `node harness/scripts/context-pack.mjs --phase build --epic 001-ticket-telemetry --target harness-runtime`
