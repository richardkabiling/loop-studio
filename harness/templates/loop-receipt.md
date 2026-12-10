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
- **Approval:** `<Approved locally | Approved with PR | PR opened | Consolidated Epic Pause>`
- **Telemetry:** `<pending-approval | published <ref> (plan_authorized?) | queued (<id>) | skipped>`

### Epic Roll-Up (Include for consolidated Epic Loop Receipt / Epic PR)

| Work Item | Status | Integrated SHA | Local Gate | Guard Warnings | Deferred |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `WI-1` | `<integrated_local\|pr_open\|reverify_needed\|halted>` | `<short-sha>` | `<pass/fail + rounds>` | `<none or summary>` | `<none or refs>` |

- **Epic Branch:** `epic/<num>-<slug>`
- **Push State:** `<pushed | push_pending (offline/unauth — retry push before PR) | diverged (reconcile local & remote without force-push)>`
- **Re-verify Needed:** `<none | WI-# (run loop-build <epic> before Epic PR)>`
- **Next / Approval:**
  - **Approve:** Ensure `epic/<num>-<slug>` is pushed (if `push_pending`/offline, pause cleanly before `gh pr create` with exact `git push origin epic/<num>-<slug>` + `gh pr create` recovery commands) and open the consolidated `epic/<num>-<slug>` → `main` PR (`Closes #<epic>, Closes #<wi>...`).
  - **Reject / Request changes:** Stop without opening the Epic PR; rework targeted Work Items via `loop-build <work item>` (forward-only commits onto `epic/*` + downstream `reverify_needed`), then re-run `loop-build <epic>`.

### Distributed Gate (Optional — include when post-publish PR listening ran)

- **Listen Status:** `<merged | ready-to-merge (timeout) | pending (timeout) | closed | paused | hard-stopped | offline/rate-limited>` *(use `ready-to-merge (timeout)` only when CI is green and zero unaddressed findings remain; use `pending (timeout)` when CI is still pending/failing)*
- **Findings Collected:** `<CI: X, PR review: Y>`
- **Dispositions:** `<fix: A, verify: B, escalate: C, defer: D, drop: E>`
- **Cycles Used:** `<ci_retries: X/2, review_cycles: Y/2, total_pushes: Z/3>`
- **Open / Deferred Items:** `<count + refs or none>`
- **Resume / Next Action:** `<node harness/scripts/pr-listen.mjs listen --pr <N> for timeout/offline; phase Frontier Exploration & human approval for paused/hard-stopped; N/A when merged/closed>`
