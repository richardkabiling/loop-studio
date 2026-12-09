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
