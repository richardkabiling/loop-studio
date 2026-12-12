---
id: "20261212-loop-command-permissions"
mode: friction
promotion_rung: guard
affected_targets:
  - harness-runtime
  - harness-agents
status: approved
---

# Improve Finding: Loop Command Permissions & `npm run` Guard Parity

## Observed Evidence

- Scanning all loop commands across `AGENTS.md`, `package.json`, `harness/references/`, `.agents/skills/loop*/`, `harness/guards/policy.mjs`, and 4-tool generated adapters revealed four concrete permission and guard gaps:
  1. `policy.mjs` G2/G4 only matched direct `node harness/scripts/...` invocations, bypassing `npm run telemetry:publish`, `npm run telemetry:file-issue`, and `npm run lens:assemble -- review`.
  2. `.claude/settings.json` had zero `permissions.allow` rules for safe local loop scripts and lacked `permissions.deny` parity for `gh pr merge`, `gh pr review --approve/-a`, `git branch -D main/master`, and `*.pem`/`*.key`.
  3. `.codex/rules/default.rules` only defined 2 `block` rules (`git push --force`, `git reset --hard`) with zero safe loop `allow` rules and missing `block` rules (`gh pr merge`, `git clean -f`, `git branch -D main`).
  4. `harness/references/gate-protocol.md` and `.agents/skills/loop-build/SKILL.md` used `&&`-chained commands that break prefix-based auto-approval across tools.

## Root Cause & Promotion Rung Choice

- **Root cause:** Guard matchers in `policy.mjs` checked script filenames instead of also matching `package.json` `npm run` aliases, and `harness/sync/sync.mjs` emitted minimal deny-only permissions without safe loop allowlists.
- **Promoted solution:**
  1. Extended `policy.mjs` G2/G4 to match both `node harness/scripts/...` and `npm run ...` forms, and added `ASK` on `telemetry:publish` / `telemetry:file-issue` (preserving `plan_authorized` autonomous epic WI telemetry).
  2. Generated scoped `permissions.allow` + full human-authority `permissions.deny` in `.claude/settings.json` and matching `allow`/`block` `prefix_rule()`s in `.codex/rules/default.rules` via `harness/sync/sync.mjs` (deliberately excluding gated commands like `lens-assemble review`, `telemetry:publish`, `gh pr create`, and `git push` from allowlists).
  3. Split `&&`-chained loop commands in `gate-protocol.md` and `loop-build/SKILL.md` into standalone prefix-matchable commands.

## Verification Delta (Before vs. After)

- **Before:** `npm run telemetry:publish` on a stale/draft artifact bypassed `policy.mjs` G4; `.claude/settings.json` had 0 `allow` entries and lacked `gh pr merge` deny; `.codex/rules/default.rules` had 2 rules.
- **After:** `policy.mjs` enforces G2/G4 across both `node` and `npm run` forms; `.claude/settings.json` and `.codex/rules/default.rules` sync scoped safe allowlists and full human-authority denies via `npm run harness:sync`; `npm run check:tier0` (9/9) and `npm run test:tier1` (12/12 files, 111/111 tests) pass.
