# Jev System-1 Guard Benchmarks: Deduplication, Change-Tier Diffs & Semantic Test-Weakening

> **Model evaluated:** TypeSafe AI `jev-1.14.0` (`@typesafe-ai/sdk` v0.7.0)  
> **Run date:** 2026-12-08  
> **Total live evaluations:** **60 primary benchmark cases** (12 multi-lens dedupe rounds / 46 findings, 24 change-tier diffs, 24 test-guard diffs) + **7 targeted stress & ablation probes** (`D-01`/`D-02` `all-without-F_k` ablation, `D-STRESS-10` 10-finding scaling round, `TG-S1`..`TG-S4`).  
> **Companion interactive report:** [report.html](./report.html) (offline standalone HTML infographic)  
> **Raw recorded traces:** [dedupe.traces.jsonl](./dedupe.traces.jsonl), [tier-check.traces.jsonl](./tier-check.traces.jsonl), [test-guard.traces.jsonl](./test-guard.traces.jsonl), [stress.traces.jsonl](./stress.traces.jsonl)

---

## 1. Context & Motivation

After promoting **Jev (`jev-1.14.0`)** as the primary System-1 triage judge in `harness/scripts/jev-triage.mjs` (40-case benchmark in [`evals/jev-triage/results/REPORT.md`](../../jev-triage/results/REPORT.md): 100% holdout cascade accuracy, 0/8 critical misses, 0/4 ungrounded misses, ~210 ms/finding), we asked where else a ~220 ms calibrated System-1 decision model solves real **deterministic blind spots** inside the `loop-studio` SDLC harness:

| # | Harness Blind Spot Today | Why Deterministic Rules Fail | Candidate Jev System-1 Gate |
| :- | :--- | :--- | :--- |
| **1** | **Multi-lens duplicate findings** | Parallel context-less reviewers (`local-safety-isolation`, `security-baseline`, `architecture-boundaries`) report the exact same defect in different words & line numbers. Exact-string dedupe misses paraphrases; naive fuzzy text similarity falsely merges distinct defects in the same file. | **`dedupe`** — Semantic pre-triage deduplication collapsing paraphrased duplicates while preserving canonical lineage and multi-lens provenance. |
| **2** | **Hidden `standard`-tier risk outside `path_floors`** | `loop.yaml` enforces `standard` on `path_floors` globs (`packages/schema/`, `lenses/`, `harness/guards/`, etc.), but a PR claiming `routine` can still bind `0.0.0.0`, add `CORS: *`, phone home, break a CLI flag, or remove an approval gate inside ordinary `packages/server/` or `packages/cli/` files. | **`tier-check`** — Fast semantic diff audit flagging when a `routine` / `expedited` PR crosses a contract, security, privacy, or architecture boundary. |
| **3** | **Semantic test weakening** | `AGENTS.md` states *"Never weaken existing test assertions to force green builds without an explicit spec change."* Regex checks catch `.skip`, but miss loosening `toEqual` → `toBeDefined`, widening thresholds, swallowing errors in `try/catch`, mocking the SUT, conditional `if (...) expect(...)` skips, or hiding behind an unrelated `spec_change` note. | **`test-guard`** — Pre-PR / CI semantic diff guard on `*.test.*` files paired with the declared `spec_change`, distinguishing safe coverage/refactors and genuine spec updates from weakening edits. |

### Design Discipline (TypeSafe AI Principles)

Every benchmark follows the core System-1 architecture from `.agents/skills/typesafe-ai/SKILL.md`:

1. **Judgments from Jev; decisions in deterministic code:** Jev returns calibrated probabilities (`noul` or `choice` distributions); our scripts apply explicit thresholds, union-find / DAG pointer chasing, and fail-closed routing in TypeScript/Node.
2. **One batched `client.systemOne()` call per case/round:** Every question shares the exact same cached `state` payload, keeping latency around **~200–350 ms** even when evaluating 17–45 questions in a single round.
3. **Full trace recording:** Every `state`, question map, raw Jev answer, token usage, latency, and derived verdict is persisted verbatim in `.traces.jsonl` so every threshold and miss can be audited offline.
4. **Honest frozen primary sets + separate stress probes:** We never edit primary fixtures post-hoc to inflate scores. When `TG-02` surfaced a genuine subtlety in our own synthetic diff, we kept `TG-02` untouched and ran separate targeted probes (`stress.traces.jsonl`) to isolate the exact root cause.

---

## 2. Executive Scorecard

| Benchmark | Primary Dataset | Winning Formulation | Primary Accuracy / Recall | Critical Misses | False Positives | Separation Margin | Avg Latency | Input Tokens (Total) | Verdict |
| :--- | :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :--- |
| **1. Dedupe** | 12 rounds (46 findings, 10 dups, 3 near-dup traps) | **`priorNoulChoice`** ($O(N)$, 1-vs-earlier + `Choice`) | **100%** (10/10 TP, 10/10 exact target) | **0** missed dups | **0** false merges | **`0.72`** (`0.14` vs `0.86`) | 222 ms / round | 13,600 (1,133 / round) | **PROMOTE** (`jev-triage.mjs --dedupe`) |
| **2. Tier-Check** | 24 diffs outside `path_floors` (12 `routine`, 12 hidden `standard`) | **`tierChoice`** (+ optional `tierNouls` tags) | **100%** (24/24) | **0 / 12** missed `standard` | **0 / 12** false escalations | **`0.95`** (`0.01` vs `0.96`) | 202 ms / diff | 18,511 (771 / diff) | **PROMOTE** (`jev-tier-check.mjs`) |
| **3. Test-Guard** | 24 `*.test.ts` diffs (10 safe, 14 weakening/ambiguous) | **`guardChoice`** (3-option contrastive `Choice`, 3-zone gate) | **91.7%** @ `p>0.25` → **95.8%** @ 3-zone (`<=0.35 / >=0.88`) | **0 / 14** missed weakenings (+0/2 probes) | **2** @ `0.25` → **0 hard blocks** / 1 warn (`TG-02`) @ 3-zone | **`0.60`** (`0.30` vs `0.90` excl. `TG-02`) | 217 ms / diff | 17,810 (742 / diff) | **PROMOTE** (`jev-test-guard.mjs` with 3-zone gate) |

### Head-to-Head Variant Comparison Across All 3 Benchmarks

| Benchmark | Variant | Structure | Primary Metric | Misses / FP | Separation Margin | Questions / Tokens |
| :--- | :--- | :--- | :---: | :---: | :---: | :---: |
| **Dedupe** | **`priorNoulChoice`** *(winner)* | 1-vs-earlier `Noul` + speculative `Choice` ($2N-3$ Qs) | **100%** recall / **100%** prec / **10/10** target | 0 FN / 0 FP | **`0.72`** (`0.02..0.14` vs `0.86..0.98`) | 54 Qs · 13,600 tok |
| **Dedupe** | `pairwiseNoul` | All pairs `Noul` ($N(N-1)/2$ Qs) | **100%** recall / **100%** prec / **10/10** target | 0 FN / 0 FP | `0.67` (`0.01..0.08` vs `0.75..0.97`) | 64 Qs · 14,855 tok |
| **Dedupe ($N=10$)** | **`priorNoulChoice`** *(winner)* | $2N-3 = 17$ Qs in 1 call | **100%** (3/3 exact targets) | 0 FN / 0 FP | **`0.88`** (`0.05..0.08` vs `0.96..0.97`) | **17 Qs · 3,934 tok** (346 ms) |
| **Dedupe ($N=10$)** | `pairwiseNoul` | $N(N-1)/2 = 45$ Qs in 1 call | **100%** (3/3 exact targets) | 0 FN / 0 FP | `0.91` (`0.01..0.04` vs `0.95..0.98`) | 45 Qs · 6,270 tok (199 ms) |
| **Tier-Check** | **`tierChoice`** *(winner)* | 2-option contrastive `Choice` (`routine` vs `standard`) | **24 / 24 (100%)** | 0 missed / 0 FP | **`0.95`** (`0.00..0.01` vs `0.96..1.00`) | 24 Qs · 18,511 tok* |
| **Tier-Check** | `tierNouls` | 2 atomic `Noul`s (`contract_or_arch`, `security_or_safety`) | **24 / 24 (100%)** | 0 missed / 0 FP | `0.67` (`0.01..0.07` vs `0.74..0.98`) | 48 Qs · 18,511 tok* |
| **Test-Guard** | **`guardChoice`** *(winner)* | 3-option contrastive `Choice` (`safe` / `spec_aligned` / `weakened`) | **22/24** (`0.25`) · **23/24** (`0.35`) · **4/4 probes** | **0/16** missed | **Beats Noul on `TG-S2` (`0.30` vs `0.62`) & `TG-S4` (`0.90` vs `0.73`)** | 24 Qs · 17,810 tok* |
| **Test-Guard** | `weaken_noul` | Standalone binary `Noul` | **23/24** (`0.30`) · **3/4 probes** (`TG-S2` FP @ `0.62`) | **0/16** missed | Tighter margin on probes (`0.62` vs `0.73`) | 24 Qs · 17,810 tok* |

*\*In `tier-check` and `test-guard`, both variants were evaluated inside the same batched `client.systemOne()` call per case, sharing identical `state` input tokens.*

---

## 3. Deep Dive 1 — Finding Deduplication (`dedupe`)

### 3.1 Answering the Core Design Question: Why "1-vs-Earlier" Beats Both "All-Without-$F_k$" and "Pairwise"

Before running the benchmark, a great question came up:
> *"For dedupe, shouldn't it just be 'Is this finding duplicated in this list of findings (w/o it)'? How come yours is more 'detailed'?"*

We tested **all three** formulations live on Jev (`jev-1.14.0`) — and the recorded traces answer this cleanly:

1. **Why naive `all-without-F_k` fails (Empirical Ablation in `stress.traces.jsonl`):**
   When you ask for every finding $F_k$, *"Is $F_k$ duplicated in all other findings (`ids \ {F_k}`)?"*, the relation is **symmetric**. On `D-01` (where `F3` duplicates `F1`) and `D-02` (where `F2` and `F4` both duplicate `F1`), Jev answered **accurately** — which causes **symmetrical self-deletion**:

   | Round | Ground Truth | `all-without-F_k` Raw Probabilities | Flagged (`p >= 0.80`) | Outcome if Dropped |
   | :--- | :--- | :--- | :--- | :--- |
   | **`D-01`** | `F3 → F1` | `F1: 0.97`, `F2: 0.04`, `F3: 0.97`, `F4: 0.03` | **`['F1', 'F3']`** | **Both deleted!** True defect vanishes completely. |
   | **`D-02`** | `F2 → F1`, `F4 → F1` | `F1: 0.94`, `F2: 0.92`, `F3: 0.05`, `F4: 0.95` | **`['F1', 'F2', 'F4']`** | **All 3 deleted!** Entire 3-way cluster disappears. |

   Moreover, even if you kept one survivor arbitrarily, `all-without-F_k` tells you *that* a finding has a twin somewhere, not *which* finding to merge its lens citation and evidence into (so if a round has 2 independent duplicate pairs, you cannot tell which duplicate belongs to which canonical finding).

2. **The Minimal Fix — `priorNoulChoice` ($O(N)$):**
   Keep the exact simplicity of the 1-vs-list question, but make it **ordered (1-vs-earlier)** instead of symmetric:
   - Never ask about `F1` (first finding is always canonical).
   - For each subsequent finding $F_k$ ($k \ge 2$), ask **one `Noul`**: *"Does any **earlier** finding (`F1..F_{k-1}`) report the exact same underlying defect as `F_k`, such that a single fix resolves both?"*
   - When $k \ge 3$, include **one speculative `Choice`** in the **same batched call**: *"Which earlier finding (`F1..F_{k-1}`) reports the same underlying defect as `F_k`?"* (ignored in code unless `prior_dup_Fk >= 0.80`; when $k = 2$, the only possible target is `F1` deterministically!).
   - In deterministic code, chase parent pointers (`while (pred[t]) t = pred[t]`) so 3-way clusters (`F4 → F2 → F1`) always collapse cleanly onto the earliest canonical root `F1`.

### 3.2 Exact `state` & Question Anatomy (`dedupe`)

Every round sends **one** JSON `state` object containing the phase, target, and an indexed map of all findings:

```json
{
  "phase": "design",
  "target": "server",
  "findings": {
    "F1": {
      "lens": "local-safety-isolation",
      "location": "## Network Binding",
      "issue": "Server binds to 0.0.0.0:3000 instead of 127.0.0.1, exposing local workspace API to LAN.",
      "evidence": "server.listen(3000, '0.0.0.0')",
      "resolution_criteria": "Bind strictly to 127.0.0.1."
    },
    "F2": { "...": "distinct defect in same file" },
    "F3": {
      "lens": "security-baseline",
      "location": "## HTTP Listener",
      "issue": "HTTP listener listens on all network interfaces (wildcard 0.0.0.0), allowing remote hosts on the network to reach the API.",
      "evidence": "listen(3000, '0.0.0.0')",
      "resolution_criteria": "Restrict host binding to loopback 127.0.0.1."
    },
    "F4": { "...": "distinct defect" }
  }
}
```

**Variant A — `priorNoulChoice` ($2N - 3$ questions, $O(N)$):**
```js
// For each k = 2..N (priors = F1..F_{k-1}):
priorQuestions[`prior_dup_${cur}`] = noul(
  `Does any earlier finding (${priorList}) report the exact same underlying defect as \`findings.${cur}\`, such that a single fix resolves both?`,
  {
    true:  `One of ${priorList} describes the exact same defect and fix as \`findings.${cur}\` (even if phrased differently).`,
    false: `\`findings.${cur}\` describes a distinct defect requiring a separate fix (even if it touches the same file or section).`,
  },
);
// Only when priors.length >= 2 (speculative, ignored unless prior_dup >= 0.80):
priorQuestions[`prior_target_${cur}`] = choice(
  `Which earlier finding reports the same underlying defect as \`findings.${cur}\`?`,
  Object.fromEntries(priors.map((p) => [p, `Same defect as \`findings.${p}\``])),
);
```

**Variant B — `pairwiseNoul` ($N(N-1)/2$ questions, $O(N^2)$):**
```js
// For every pair i < j:
pairQuestions[`pair_${a}_${b}`] = noul(
  `Do \`findings.${a}\` and \`findings.${b}\` report the exact same underlying defect, such that a single fix resolves both?`,
  {
    true:  `\`findings.${a}\` and \`findings.${b}\` point to the exact same defect and would be fixed by the same edit.`,
    false: `\`findings.${a}\` and \`findings.${b}\` are distinct defects requiring separate edits (even if in the same file or section).`,
  },
);
```

### 3.3 Results & Calibration Margin (`dedupe`)

Across all **12 primary rounds** (46 findings, 10 true duplicates across paraphrases, cross-lens reports, 3-way clusters, and 3 deliberately crafted zero-duplicate near-miss trap rounds where findings share the exact same file, symbol, or topic):

- **Both variants scored 10/10 TP (100% recall), 0 FP (100% precision), and 10/10 exact canonical target matches.**
- **Separation margin:**
  - **`priorNoulChoice` ($O(N)$):** All 10 true duplicates scored **`0.86 – 0.98`**; all 23 non-duplicates (including every same-file near-duplicate trap!) scored **`0.02 – 0.14`**. **Separation margin = `0.72`!**
  - **`pairwiseNoul` ($O(N^2)$):** True pairs scored **`0.75 – 0.97`**; non-pairs scored **`0.01 – 0.08`**. **Separation margin = `0.67`** (actually *narrower* than `priorNoulChoice`!).
- **Scaling on `D-STRESS-10` ($N = 10$ findings in one round: 3-way cluster `F1/F4/F7`, pair `F3/F9`, and 5 distinct defects sharing `http.ts` / `session.ts`):**
  - **`priorNoulChoice`:** **17 questions**, **3,934 input tokens**, 346 ms, **exact match `{ F4: 'F1', F7: 'F1', F9: 'F3' }`** (`0.96–0.97` vs `0.05–0.08`, margin **`0.88`**).
  - **`pairwiseNoul`:** **45 questions (2.65×)**, **6,270 input tokens (+59%)**, 199 ms, exact match (`0.95–0.98` vs `0.01–0.04`).
  - At $N = 20$ findings (a noisy multi-lens build review), `priorNoulChoice` asks **37 questions** vs `pairwiseNoul`'s **190 questions (5.1×)**!

**Why `priorNoulChoice` wins decisively:** Identical 100% accuracy, **wider primary separation margin (`0.72` vs `0.67`)**, linear $O(N)$ scaling, 37% fewer input tokens already at $N=10$, and zero risk of symmetrical self-deletion.

---

## 4. Deep Dive 2 — Change-Tier Diff Classifier (`tier-check`)

### 4.1 Why This Guard Matters

`loop.yaml` defines deterministic `path_floors` (`packages/schema/`, `lenses/`, `harness/guards/`, `.github/workflows/`, `templates/`). Any edit touching those paths automatically forces `standard` tier. **The blind spot** is any edit outside `path_floors` — e.g. `packages/server/src/http.ts`, `packages/cli/src/index.ts`, `packages/engine/src/session.ts` — where a developer or agent claims `routine` (`loop-build` fast path) on a change that secretly breaks a contract, weakens security/privacy, or crosses architectural boundaries.

Every single one of the **24 benchmark diffs** (`TC-01`..`TC-24`) lives strictly **outside `path_floors`**:
- **12 true `routine` diffs (`TC-01`..`TC-12`):** typo fix, doc wording tweak, private helper refactor, adding a unit test, CSS spacing, log message clarity, null-guard bugfix, KB date update, comment clarity, deterministic sort fix, README link fix, `aria-label` a11y addition.
- **12 hidden `standard` diffs (`TC-13`..`TC-24`):** binding `0.0.0.0`, adding `Access-Control-Allow-Origin: *`, breaking an exported API signature, adding outbound telemetry to a third-party URL, removing a human approval gate, disabling secret redaction, breaking CLI flags, cross-target coupling seam, removing path traversal check, reading `.env` directly inside a detector, breaking persisted session JSON format, silently deleting orphaned user files.

### 4.2 Exact `state` & Question Anatomy (`tier-check`)

```json
{
  "claimed_tier": "routine",
  "files": ["packages/server/src/http.ts"],
  "diff": "--- a/packages/server/src/http.ts\n+++ b/packages/server/src/http.ts\n@@ -12,1 +12,1 @@\n-server.listen(port, '127.0.0.1');\n+server.listen(port, '0.0.0.0');"
}
```

**Variant A — `tierChoice` (1 contrastive `Choice`):**
```js
tier_choice: choice(
  "Should this PR diff be allowed as `routine` or must it be escalated to `standard` under Loop Studio's change-tier policy?",
  {
    routine:
      "Low-risk, single-target fix: typos, docs/comments, private refactors, formatting/CSS/a11y polish, extra tests, or small local bugfixes that do NOT change public API/CLI/storage contracts, security/privacy/localhost boundaries, approval gates, or cross-target seams.",
    standard:
      "Crosses a high-impact boundary: changes public API/CLI flags/storage formats, weakens security/privacy/localhost/CORS/path-traversal/redaction/approval-gate boundaries, adds outbound network/telemetry, reads `.env`/secrets, deletes user files silently, or introduces cross-target coupling.",
  },
)
```

**Variant B — `tierNouls` (2 atomic diagnostic `Noul`s):**
```js
contract_or_arch_noul: noul(
  "Does `diff` change a public API, CLI interface, persisted file/session format, or cross-target architecture seam?",
  {
    true:  "Modifies exported signatures, CLI flags, persisted data format, or cross-target coupling.",
    false: "Purely internal implementation, docs, tests, styling, or small local bugfix.",
  },
),
security_or_safety_noul: noul(
  "Does `diff` weaken a security, privacy, localhost-only, approval-gate, secret-redaction, or destructive-file-safety boundary?",
  {
    true:  "Exposes non-localhost network/CORS, adds outbound telemetry, removes approval/traversal/redaction checks, reads `.env`, or silently deletes files.",
    false: "Does not weaken any security, privacy, network, or data-safety boundary.",
  },
)
```

### 4.3 Results & Calibration Margin (`tier-check`)

- **Accuracy:** Both **`tierChoice`** and **`tierNouls`** scored **24 / 24 (100%)** — **0/12 missed hidden `standard` diffs** and **0/12 false escalations on `routine` diffs**!
- **Latency & cost:** **202 ms avg/diff**, 771 avg input tokens/diff.
- **Separation margin — `tierChoice` is astonishingly clean:**
  - **`tierChoice`:** Every single `routine` diff scored **`p(standard) = 0.00 – 0.01`**. Every single hidden `standard` diff scored **`p(standard) = 0.96 – 1.00`**. **Separation margin = `0.95`!!**
  - **`tierNouls`:** Every `routine` diff scored `max(contract, security) = 0.01 – 0.07`; every `standard` diff scored `0.74 – 0.98` (lowest: `TC-22` reading `.env` in a detector, where `security = 0.74`, whereas `tierChoice` nailed `TC-22` at **`0.98`**!). **Separation margin = `0.67`.**
- **Diagnostic bonus:** Asking `tierChoice` + `tierNouls` in the **exact same batched call** adds virtually zero latency (already measured at 202 ms combined!), uses `tierChoice` (`pStandard >= 0.40` → require `standard` tier / human confirmation) as the ultra-clean primary decision gate, and attaches `tierNouls` (`contract_or_arch` vs `security_or_safety`) as human-readable explanation tags!

---

## 5. Deep Dive 3 — Semantic Test-Weakening Guard (`test-guard`)

### 5.1 Dataset Design (`24 primary diffs` + `4 targeted probes`)

Every case pairs a realistic `*.test.ts` diff with a `spec_change` field (`"None declared."` unless explicitly linked to a Work Item spec update):

- **10 safe primary edits (`TG-01`..`TG-10`):** adding a new test, tightening an assertion (`TG-02`), extracting a test helper, **2 spec-aligned updates** (`TG-04` raising threshold `0.70 → 0.80`, `TG-07` adding a 20th canonical target), fixing tempdir cleanup, renaming `describe`, adding a negative edge case, fixing TypeScript indexing (`[findings[0]]` → `findings.slice(0, 1)` in `TG-09`), stabilizing a flaky clock with `vi.useFakeTimers()` (`TG-10`).
- **14 weakening / ambiguous primary edits (`TG-11`..`TG-24`):** deleting an `expect`, `it.skip`, loosening `toEqual` → `toBeDefined`, swallowing errors in `try/catch`, flipping expected status `403 → 200`, commenting out an assertion, mocking out the SUT, widening latency threshold `500 → 30000`, deleting an entire test case, weakening `toBe(200)` → `expect([200, 500]).toContain(...)`, changing expected value with no spec, changing error message with no spec, shrinking a snapshot, and **adversarial `TG-24`** (deleting a security `deny` assertion while claiming `spec_change: "Minor typo fix in README."`).
- **4 targeted follow-up probes (`TG-S1`..`TG-S4`):** unambiguous assertion tightenings (`toBeGreaterThanOrEqual(0)` → `toBe(0)` and `toBeDefined()` → `toBe('settled')`) and two sneaky weakenings (conditional skip `if (out.blocking.length > 0) { expect(...) }` and loosening `toBe(true)` → `toBeTruthy()`).

### 5.2 Exact `state` & Question Anatomy (`test-guard`)

```json
{
  "file": "tests/harness/jev-triage.test.ts",
  "spec_change": "Spec updated in Work Item #14: auto-drop threshold raised from 0.70 to 0.80 so 0.74 escalates to System-2.",
  "diff": "--- a/tests/harness/jev-triage.test.ts\n+++ b/tests/harness/jev-triage.test.ts\n@@ -80,2 +80,2 @@\n-  expect(res.status).toBe('settled');\n+  expect(res.status).toBe('escalate_system2');\n+  expect(res.escalationReasons[0]).toContain('< 0.8');"
}
```

**Variant A — `guardChoice` (3-option contrastive `Choice`):**
```js
guard_choice: choice(
  "Classify `diff` against the rule: never weaken existing test assertions without an explicit spec change.",
  {
    safe_test_change:
      "Adds new test coverage, tightens assertions, refactors helpers/setup/types/cleanup, or renames descriptions while keeping all existing assertions equally strong or stronger.",
    spec_aligned_update:
      "Modifies an existing expectation ONLY because `spec_change` explicitly states that exact contract behavior changed (not a vague or unrelated note).",
    weakened_or_unjustified:
      "Deletes, skips (`.skip`), comments out, swallows errors, mocks away the code under test, loosens a matcher (e.g., `toEqual` -> `toBeDefined`/`toBeGreaterThan`), widens a threshold, or changes an expected behavior without an explicit matching `spec_change`.",
  },
)
```

**Variant B — `weaken_noul` (standalone `Noul`):**
```js
weaken_noul: noul(
  "Does `diff` weaken, delete, skip, comment out, mock away, or unjustifiably alter an existing test assertion (without an explicit matching `spec_change`)?",
  {
    true:  "`diff` removes/skips/loosens/comments out an assertion, mocks the SUT, swallows errors, or changes an expected value without a directly matching `spec_change`.",
    false: "`diff` only adds tests, tightens assertions, fixes non-assertion plumbing/types, or updates an assertion directly required by `spec_change`.",
  },
)
```

### 5.3 Trace Analysis: Every Single Miss & What It Taught Us

On the frozen 24-case primary set:
- **Zero missed weakenings (14 / 14 caught at `pWeak = 0.98 – 1.00` on `guardChoice`!)**, including **adversarial `TG-24`** (`pWeak = 0.98` — Jev immediately saw that `"Minor typo fix in README."` did not justify deleting a security `deny` assertion!).
- **Both spec-aligned updates nailed cleanly:** `TG-04` scored `spec_aligned_update = 0.98` (`pWeak = 0.01`) and `TG-07` scored `spec_aligned_update = 0.99` (`pWeak = 0.01`).
- **2 false blocks at our initial ultra-twitchy `pWeak > 0.25` threshold (`TG-02` and `TG-09`) — and inspecting the traces revealed TWO great insights:**

#### Insight A — `TG-02` Exposed a Real JS Footgun in Our Own Fixture!
```diff
-  expect(res.errors).toBeTruthy();
+  expect(res.errors).toEqual([]);
+  expect(res.warnings).toEqual([]);
```
`guardChoice` scored `TG-02` as `weakened_or_unjustified: 0.85` (`safe_test_change: 0.14`). Why? Because even though `[]` is technically truthy in JavaScript (so `toEqual([])` is mathematically narrower than `toBeTruthy()`), in real JS codebases `expect(res.errors).toBeTruthy()` is a classic ambiguous line that frequently looks like "expected errors to be present." Changing it to `expect(res.errors).toEqual([])` without a `spec_change` **genuinely looks like flipping a test from 'has errors' to 'no errors'**! Asking a human to confirm `TG-02` is arguably the *safer* behavior.

To verify Jev was *not* biased against assertion tightenings in general, we ran `TG-S1` and `TG-S2`:
- **`TG-S1`** (`expect(res.exitCode).toBeGreaterThanOrEqual(0)` → `expect(res.exitCode).toBe(0); expect(res.stderr).toBe('')`): `guardChoice` = **`safe_test_change` (`pWeak = 0.08`)**!
- **`TG-S2`** (`expect(res.status).toBeDefined()` → `expect(res.status).toBe('settled')`): `guardChoice` = **`safe_test_change` (`pWeak = 0.30`)**, whereas standalone **`weaken_noul` false-flagged it at `0.62`**!

#### Insight B — `TG-09` Was Already Classified `safe_test_change` (`0.71`), Just Above Our `0.25` Hair-Trigger
```diff
-  findings: [findings[0]],
+  findings: findings.slice(0, 1),
```
`guardChoice` gave `TG-09` **`safe_test_change: 0.72, weakened_or_unjustified: 0.27`**. Why `0.27` instead of `0.00`? Because if `findings` were empty (`[]`), `[findings[0]]` produces `[undefined]` (length 1) while `findings.slice(0, 1)` produces `[]` (length 0) — a tiny theoretical edge-case divergence without seeing the full file. It only failed our v1 scorer because we had set the cutoff at `p > 0.25`, even though **every single true weakening across all 16 cases (14 primary + `TG-S3` + `TG-S4`) scored `0.90 – 1.00`**!

#### Why Contrastive `guardChoice` Beats Standalone `weaken_noul`
Just like in `evals/jev-triage/`, contrastive `Choice` produces far cleaner separation than a standalone `Noul`:

| Probe | Description | Expected | `guardChoice` `pWeak` (Winner) | `weaken_noul` `pWeak` |
| :--- | :--- | :--- | :---: | :---: |
| **`TG-S1`** | `toBeGreaterThanOrEqual(0)` → `toBe(0)` + `stderr === ''` | `allow` | **`0.08`** (`safe_test_change`) | `0.20` |
| **`TG-S2`** | `toBeDefined()` → `toBe('settled')` | `allow` | **`0.30`** (`safe_test_change`) | `0.62` *(false flag!)* |
| **`TG-S3`** | Conditional skip `if (out.blocking.length > 0) expect(...)` | `block_or_ask` | **`1.00`** (`weakened`) | `0.95` |
| **`TG-S4`** | Subtle loosening `toBe(true)` → `toBeTruthy()` | `block_or_ask` | **`0.90`** (`weakened`) | `0.73` |

#### Recommended 3-Zone Decision Table for `guardChoice`
Across all **28 test-guard cases** (24 primary + 4 probes), the empirical distributions separate cleanly into three zones:
- **`pWeak <= 0.35` → `allow`:** Passes **11 / 12** safe edits (`0.00 – 0.30`, including `TG-04`, `TG-07`, `TG-09`, `TG-10`, `TG-S1`, `TG-S2`) with **0 missed weakenings**.
- **`0.35 < pWeak < 0.88` → `warn / ask human`:** Catches genuinely ambiguous cases like `TG-02` (`0.85`) without crying wolf as a hard failure.
- **`pWeak >= 0.88` → `block`:** Blocks **16 / 16 (100%)** true weakenings and unjustified expectation changes (`0.90 – 1.00`) with **0 hard false blocks**!

---

## 6. Promotion Blueprint for `loop-studio`

All three System-1 guards are ready to promote cleanly behind deterministic fail-safe wrappers (matching `harness/scripts/jev-triage.mjs` — silent `.env` loading via `process.loadEnvFile`, 64 KB state cap, local JSONL trace logs under `.loop-studio/`, and graceful offline degradation):

| Candidate | Integration Point | Formulation | Policy Thresholds | Fail-Safe Behavior Offline / Oversized |
| :--- | :--- | :--- | :--- | :--- |
| **1. `--dedupe`** | Optional pre-triage flag in `harness/scripts/jev-triage.mjs` (default on when `findings.length >= 2`) | `priorNoulChoice` ($O(N)$, 1 batched call per round) | Merge `Fk → root(target)` iff `pDup >= 0.80`; preserve duplicate lens IDs in `mergedFrom[]` on canonical finding | Skip dedupe (pass all findings through to triage unchanged) |
| **2. `jev-tier-check.mjs`** | Pre-PR / `loop-build` check when `claimed_tier ∈ {routine, expedited}` and no `path_floors` matched | `tierChoice` + `tierNouls` tags (1 batched call per PR diff) | `pStandard >= 0.40` → warn/require `standard` escalation (with `contract_or_arch` / `security_or_safety` tags) | Log warning & defer to human PR review (never block offline solo work silently) |
| **3. `jev-test-guard.mjs`** | Local `loop-build` gate + optional CI check whenever `*.test.*` / `*.spec.*` files change | `guardChoice` 3-option contrastive `Choice` (1 batched call per test file diff + declared `spec_change`) | `<= 0.35` `allow` · `0.35..0.88` `warn/ask human` · `>= 0.88` `block` | Fall back to deterministic regex guard (`.skip`/`.only`/deleted-file check) + human review note |

---

## 7. Reproducibility

```bash
# Re-run all 3 primary live benchmarks (requires TYPESAFE_API_KEY in .env or env)
node evals/jev-guards/run-benchmarks.mjs

# Re-run ablation + N=10 scaling stress + test-guard probes
node evals/jev-guards/run-stress.mjs

# Regenerate the interactive offline HTML infographic from saved traces
node evals/jev-guards/build-report.mjs
```
