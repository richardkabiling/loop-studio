# Loop Receipt

- **Phase:** `<intent|design|plan|build|improve>`
- **Gate:** `<local|distributed>`
- **Tier:** `<routine|expedited|standard|emergency>`
- **Target / Work Item:** `<target-id / WI-#>`
- **Primary Artifact:** `<path or PR>`
- **Deterministic Checks:** `<pass/fail + command summary>`
- **Lens Review:** `<rounds used / 1 default (2–4 conditional on critical/major, 5+ human gate); reviewer model(s)>`
- **Triage:** `<jev settled X/N (model, avg ms, warnings: W) | sys2 hard-fallback: none or reason>`
  - `fix`: `<count (resolved)>`
  - `verify`: `<count (resolved)>`
  - `escalate`: `<count>`
  - `defer`: `<count + tracking refs>`
  - `drop`: `<count>`
- **Approval:** `<Approved locally | Approved with PR | PR opened>`
- **Telemetry:** `<pending-approval | published <ref> | queued (<id>) | skipped>`

### Distributed Gate (Optional — include when post-publish PR listening ran)

- **Listen Status:** `<merged | ready-to-merge (timeout) | pending (timeout) | closed | paused | hard-stopped | offline/rate-limited>` *(use `ready-to-merge (timeout)` only when CI is green and zero unaddressed findings remain; use `pending (timeout)` when CI is still pending/failing)*
- **Findings Collected:** `<CI: X, PR review: Y>`
- **Dispositions:** `<fix: A, verify: B, escalate: C, defer: D, drop: E>`
- **Cycles Used:** `<ci_retries: X/2, review_cycles: Y/2, total_pushes: Z/3>`
- **Open / Deferred Items:** `<count + refs or none>`
- **Resume / Next Action:** `<node harness/scripts/pr-listen.mjs listen --pr <N> for timeout/offline; phase Frontier Exploration & human approval for paused/hard-stopped; N/A when merged/closed>`
