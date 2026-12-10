## Summary

- **Phase:** `build` | `intent` | `design` | `plan` | `improve`
- **Change Tier:** `routine` | `expedited` | `standard` | `emergency`
- **Target(s):**
- **PR Scope:** `epic-to-main` | `wi-to-main` | `wi-to-epic` | `spec-to-main`
- **Closes / Links:**
  - `epic-to-main`: `Closes #<epic>, Closes #<wi>...` (closes Epic and all linked Work Items on merge to `main`)
  - `wi-to-main`: `Closes #<wi>` (fast-tier or opt-in `trunk` Work Item PR to `main`)
  - `wi-to-epic`: `Relates to #<wi>` (do NOT use `Closes` — keeps Work Item open until consolidated Epic PR merges)
  - `spec-to-main`: `#<num>` (or `N/A — this PR is canonical telemetry target`)
- **AC IDs Covered:** `AC-###` (or N/A for routine)

## Local & Distributed Gate Evidence

- [ ] Deterministic checks passed (`npm run check:tier0`; plus `npm run test:tier1` on `build`)
- [ ] Managed PR review evidence comment published (`<!-- loop-studio:pr-evidence v1 -->` via `npm run telemetry:evidence`)
- [ ] Canonical telemetry target recorded (`linked Issue #<num>` or `this PR` when ticketless) with no unresolved `fix`, `verify`, or `escalate` items
- [ ] Distributed Gate listening (`node harness/scripts/pr-listen.mjs listen`) updates `<!-- loop-studio:pr-evidence v1 -->` with findings, dispositions, and autonomous fix cycles (optional factual thread replies via `node harness/scripts/pr-listen.mjs reply`; thread resolution, PR approval, and PR merge remain strictly human-controlled)
- [ ] Author reviewed diff before opening PR

## Deferred Follow-ups (if any)

- None
