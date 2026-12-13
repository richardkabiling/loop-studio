---
id: "20261213-agy-cursor-permissions-and-epic-branching"
mode: friction
promotion_rung: guard
affected_targets:
  - harness-runtime
  - harness-agents
status: approved
---

# Improve Finding: `agy` & Cursor Permissions Parity and Epic-Branch SDLC Model

## Observed Evidence

- During Epic `005-loop-studio-core` Design and reopened Intent runs on Antigravity (`agy`), two concrete harness friction points surfaced:
  1. **4-tool permission parity gap (`agy` & Cursor):** Commit `43474f3` added safe loop command allowlists only to `.claude/settings.json` and `.codex/rules/default.rules`. `harness/guards/hook-adapter.mjs` returned `{"decision": "allow"}` without `agy`'s `PreToolUse` `permissionOverrides: ["command(...)"]`, causing `agy` to prompt on routine safe loop commands (such as `lens-assemble.mjs judge`); `.cursor/` had no `.cursor/cli.json` or `.cursor/permissions.json` allowlists; and `policy.mjs` Guard G1 still emitted `ask` when creating new SDLC phase artifacts even after `frontier.mjs check` (`open_count == 0`) had already passed.
  2. **Branching mismatch for `intent`, `design`, and `plan`:** Non-build epic phases (`intent`, `design`, `plan`) committed directly to `main` (or opened `spec/*` PRs) and `epic-build.mjs` only created `epic/<gh-num>-<slug>` during `build`, leaving in-progress epic specifications landing directly on `main` instead of accumulating on the epic branch.
  3. **Step-transition & publish visibility gap:** Agents transitioned between the 4 uniform steps (`Frontier Exploration` → `Authoring` → `Local Gate` → `Distributed Gate`) and ran publish commands (`file-issue`, `telemetry:publish`, `telemetry:evidence`, `git push`, `gh pr create`, `telemetry:flush`) without consistently sharing a concise handoff summary or live publish status.

## Root Cause & Promotion Rung Choice

- **Root cause:** Safe loop command allowlists lived inline inside `.claude/settings.json` generation rather than a shared canonical module consumed by `agy` (`hook-adapter.mjs`) and Cursor (`sync.mjs`); G1 did not short-circuit to `allow` on a passing settled frontier ledger; and `loop.yaml`, `policy.mjs`, `epic-build.mjs`, and `loop-{intent,design,plan}` skills targeted `main` instead of `epic/<epic-id>-<slug>`.
- **Promoted solution (guard + sync + skill rung):**
  1. Extracted `harness/guards/safe-commands.mjs` (`SAFE_LOOP_COMMAND_SPECS`, `CURSOR_CLI_DENY_RULES`, `isSafeLoopCommand()` rejecting chained/redirected shells) shared by `hook-adapter.mjs` and `sync.mjs`.
  2. Updated `harness/guards/hook-adapter.mjs` (`agy`) to emit `permissionOverrides: ["command(<cmd>)"]` on unchained commands matching the canonical safe loop allowlist (excluding gated commands `lens-assemble review`, `telemetry:publish`, `telemetry:file-issue`, `gh pr create`, `git push`).
  3. Updated `harness/sync/sync.mjs` to generate `.cursor/cli.json` (`permissions.allow` + `permissions.deny`) and `.cursor/permissions.json` (`terminalAllowlist`) from the shared canonical allowlist.
  4. Updated `harness/guards/policy.mjs`:
     - G1 allows phase-artifact creation without redundant `ask` when the frontier ledger exists and passes (`open_count == 0`); still hard-DENYs unapproved upstream artifacts or incomplete frontiers, and still `ask`s when no frontier ledger exists.
     - Added `decision: "ask"` when `git commit`/`merge`/`cherry-pick`/`push` targets `main`/`master` during `intent`, `design`, or `plan` (keeping hard-`DENY` during `build`).
  5. Updated `loop.yaml`, `AGENTS.md`, `harness/scripts/epic-build.mjs`, and `.agents/skills/loop-{intent,design,plan}/SKILL.md` to standardize on `epic/<epic-id>-<slug>` across `intent` → `design` → `plan` → `build` (still filing the GitHub Epic post-`intent` approval and committing approved `intent.md` onto `epic/<epic-id>-<slug>`, with optional `Approve with PR` branches `intent/<epic-id>-<slug>`, `design/<epic-id>-<target>`, and `plan/<epic-id>-<slug>` targeting `epic/<epic-id>-<slug>`).
  6. Added concise step-transition summary (`share_step_summary`), empty-frontier confirmation pause (`ask_human_if_anything_else_to_explore` before handing over to Authoring), and publish-status visibility (`share_publish_status`) rules in `AGENTS.md`, `harness/references/frontier-loop.md`, and `harness/references/gate-protocol.md`.

## Settled Decisions (Exploration Tree Log)

| Node | Question | Status | Resolution & Evidence |
| :--- | :--- | :--- | :--- |
| `FR-1.1` | `agy` permissions via `hook-adapter.mjs` `permissionOverrides` & G1 `ask` behavior | `settled` (human) | Emit `permissionOverrides: ["command(<cmd>)"]` for canonical safe loop commands in `agy`, and drop G1's redundant `ask` once `frontier.mjs check` (`open_count == 0`) passes. |
| `FR-1.2` | Cursor permissions generation | `settled` (human) | Generate `.cursor/cli.json` (`permissions.allow`/`deny`) and `.cursor/permissions.json` (`terminalAllowlist`) from the shared canonical list in `sync.mjs`. |
| `FR-1.3` | Epic branch naming & post-`intent` GitHub Epic filing | `settled` (human) | Standardize on `epic/<epic-id>-<slug>` from `intent` through `build`; still file GitHub Epic post-`intent` approval and commit approved `intent.md` onto `epic/<epic-id>-<slug>`. |
| `FR-1.4` | Phase landing & `Approve with PR` prefixes | `settled` (human) | `Approve` commits/pushes to `epic/<epic-id>-<slug>`; `Approve with PR` opens `intent/`, `design/`, or `plan/` PRs targeting `epic/<epic-id>-<slug>` (replacing `spec/`). |
| `FR-1.5` | `main` branch guard during `intent`/`design`/`plan` & `epic-build.mjs` reuse | `settled` (human) | `policy.mjs` returns `decision: "ask"` on direct `main`/`master` commits/pushes during `intent`/`design`/`plan` (keeping hard-`DENY` in `build`); `epic-build.mjs` reuses existing `epic/<epic-id>-<slug>`. |

## Verification Delta (Before vs. After)

- **Before:** `agy` `PreToolUse` returned bare `{"decision":"allow"}` with no `permissionOverrides`; `.cursor/` had no `.cursor/cli.json` or `.cursor/permissions.json`; G1 prompted `ask` even after a settled frontier passed; `intent`/`design`/`plan` committed to `main` with `spec/` PRs and `epic-build.mjs` defaulted to `epic/<gh-num>-<slug>`.
- **After:** `agy` emits scoped `permissionOverrides` on unchained safe loop commands; `.cursor/cli.json` and `.cursor/permissions.json` sync deterministically via `npm run harness:sync`; G1 allows creation cleanly when `frontier.mjs check` passes; `policy.mjs` asks on direct `main` commits/pushes during `intent`/`design`/`plan`; `epic-build.mjs` defaults to and reuses `epic/<epic-id>-<slug>`; `npm run check:tier0` and `npm run test:tier1` pass with new regression tests.
