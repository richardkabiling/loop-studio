# Jev System-1 Frontier Rubrics & Calibration Research

> Primary-source research for `loop-studio` (**Harness Improvement: Exploration Tree `GRAPES` + Jev Frontier Routers**). Every craft rule and empirical benchmark cites its primary source (first-party TypeSafe AI skill & live docs, plus verified `loop-studio` `jev-1.14.0` eval traces and scripts).

**Primary sources consulted:**
- First-party TypeSafe AI integration guide: [`.agents/skills/typesafe-ai/SKILL.md`](../.agents/skills/typesafe-ai/SKILL.md)
- TypeSafe AI live documentation: `https://docs.typesafe.ai/go/primitives.md`, `https://docs.typesafe.ai/go/patterns.md`, `https://docs.typesafe.ai/go/how-to-build.md`, `https://docs.typesafe.ai/go/jaggedness.md`, `https://docs.typesafe.ai/patterns/intent-routing.md`, `https://docs.typesafe.ai/patterns/fan-out.md`
- Repo empirical benchmarks (`jev-1.14.0`, `@typesafe-ai/sdk` v0.7.0):
  - [`evals/jev-guards/results/REPORT.md`](../evals/jev-guards/results/REPORT.md) (60 primary cases + 7 stress probes across `dedupe`, `tier-check`, `test-guard`)
  - [`evals/jev-triage/results/REPORT.md`](../evals/jev-triage/results/REPORT.md) (40-case `tune`/`holdout` triage benchmark)
- Repo production Jev scripts & rubrics: [`harness/scripts/jev-triage.mjs`](../harness/scripts/jev-triage.mjs), [`harness/scripts/jev-tier-check.mjs`](../harness/scripts/jev-tier-check.mjs), [`harness/scripts/jev-test-guard.mjs`](../harness/scripts/jev-test-guard.mjs), [`lenses/triage.yaml`](../lenses/triage.yaml), [`lenses/axis-resolution.yaml`](../lenses/axis-resolution.yaml), [`loop.yaml`](../loop.yaml)

---

## 1. Contrastive `choice()` vs. `noul()` Craft

### 1.1 Judgments from Jev, Decisions in Code
- **Separation of layers:** Jev supplies atomic, observable *judgments*; deterministic code owns the *truth table* that maps judgments to actions (`typesafe-ai/SKILL.md` L25–37; `docs.typesafe.ai/go/how-to-build.md`). Asking Jev *"What should the agent do next?"* or *"Should this node be escalated?"* puts the question at the wrong layer.
- **Deterministic G0 before Jev:** Arithmetic, counting, depth limits, empty-field checks, and exact policy/glob lookups belong in code (`docs.typesafe.ai/go/jaggedness.md`; `harness/scripts/jev-tier-check.mjs` `matchPathFloors`).

### 1.2 Choosing Between `choice()` and `noul()`

| Pattern | Use `choice()` | Use `noul()` | Primary Evidence |
| :--- | :--- | :--- | :--- |
| **Mutually exclusive classes** | **Yes (Contrastive `choice()`).** Consistently yields wider separation margins than parallel `noul()`s. | Only as optional diagnostic tags alongside `choice()`. | `evals/jev-guards/results/REPORT.md`: `tierChoice` margin **`0.95`** vs `tierNouls` **`0.67`**; `guardChoice` beat `weaken_noul` on `TG-S2` (`0.30` vs `0.62` FP) and `TG-S4` (`0.90` vs `0.73`). |
| **Co-occurring / orthogonal predicates** | **No.** Forces probability splitting when 2+ conditions hold simultaneously. | **Yes (1 `noul()` per predicate).** Each evaluates independently in `[0, 1]`. | `typesafe-ai/SKILL.md` L165–167. |
| **Null / "none fit" case** | **No `"none_of_the_above"` option** when avoidable. `choice()` always picks an option. | **Yes (Companion `noul()` + speculative `choice()`).** Gate the `choice()` in code on the `noul()`. | `typesafe-ai/SKILL.md` L148–152 (explicitly notes companion `noul()` outperforms `"none of the above"` as of `jev-1.14`); `evals/jev-guards/` `priorNoulChoice` (`0.72–0.88` margin, 100% accuracy). |

### 1.3 Option Wording, Overlap Prevention & State Framing
1. **Option keys are sent to Jev; question IDs are not:** Use descriptive semantic keys (`settled`, `codebase_explore`), never positional keys (`A`, `option_1`, or bare opaque node IDs) (`typesafe-ai/SKILL.md` L153–155).
2. **Eliminate shared wording & name confusion boundaries:** Shared vocabulary across options pulls probability mass toward both (`typesafe-ai/SKILL.md` L156–160). When two options are frequently confused, explicitly state what separates them in each option's criteria using the concrete case (`typesafe-ai/SKILL.md` L141–144).
3. **Avoid double-barreled options & questions:** Split options covering two distinct meanings if code needs to know which applied (`typesafe-ai/SKILL.md` L157–158). Avoid `"or"`/`"and"` joining independent conditions (`typesafe-ai/SKILL.md` L121–123).
4. **Concrete `false` criteria for `noul()`:** Describe `false` as an observable situation (*"the answer can be verified from local code or docs"*), never *"not X"* (`typesafe-ai/SKILL.md` L163–164).
5. **Plain, literal wording:** No LLM preambles, double negatives, or presuppositions (*"the next step"*). Jev reads scoping words and negations literally (`typesafe-ai/SKILL.md` L137–140; `docs.typesafe.ai/go/jaggedness.md`).
6. **State design ("The Human Test"):** Pass structured JSON with descriptive keys (never serialized JSON strings), omit irrelevant/empty fields (empty lists can act as spurious signal), state facts code already knows, and avoid key-name collisions (cf. `evals/jev-triage/results/REPORT.md` §2.3: renaming `artifact`/`finding` → `artifact_under_review`/`review_finding` eliminated a 1.00 false drop) (`typesafe-ai/SKILL.md` L86–109).
7. **Speculative fan-out:** Bundle all questions sharing the same `state` into **one** `client.systemOne()` call (~200–350 ms; state read/paid once) (`typesafe-ai/SKILL.md` L171–182; `docs.typesafe.ai/patterns/fan-out.md`).

### 1.4 Calibrated Probabilities & Threshold Discipline
- **Never gate on `confidence`:** `confidence` measures distribution concentration, not correctness (`typesafe-ai/SKILL.md` L191–196). Gate directly on calibrated option/noul probabilities.
- **Canonical starting thresholds:** For `noul()`, **`>= 0.70`** = yes, **`<= 0.30`** = no, **`(0.30, 0.70)`** = unsettled band (explicit truth-table row) (`typesafe-ai/SKILL.md` L204–207). For `choice()`, top option at **`>= 0.70`** (matching `CHOICE_MIN_PROB` in `harness/scripts/jev-triage.mjs`), tightened or asymmetrically banded when false positives/negatives have unequal cost (e.g., `guardChoice` 3-zone `<= 0.35 / >= 0.88` in `harness/scripts/jev-test-guard.mjs`; `tierChoice` `>= 0.40` in `harness/scripts/jev-tier-check.mjs`).
- **Avoid prompt gymnastics:** Never add case-specific clauses or fit thresholds to a handful of examples; always validate on a frozen holdout split (`typesafe-ai/SKILL.md` L245–257).

---

## 2. Audit & Concrete Improved Rubrics for the 3 Jev Frontier Formulations

### 2.1 Jev #1 — Node Settlement & Readiness (`lenses/frontier-settled.yaml`)

#### Audit of Proposed Formulation
1. **Double-barreled option (`defer_or_out_of_scope`):** Violates `typesafe-ai/SKILL.md` L157–158. In `loop-studio` (`lenses/triage.yaml`), `defer` (valid downstream/later-phase work carried forward) and `drop`/`out_of_scope` (invalid or outside current epic/phase ceiling) have different lifecycle actions. Splitting into `defer_downstream` vs `out_of_scope` gives code unambiguous routing (unless the tree treats both identically as pruned leaves — see §3).
2. **Deterministic G0 overrides belong strictly *before* Jev:** Do not ask Jev to count open children, check empty strings, or enforce depth caps (`docs.typesafe.ai/go/jaggedness.md`).
   - **G0-1 (Open children):** `node.open_children_count > 0` → deterministically `unsettled` (skip `settled_choice` or short-circuit).
   - **G0-2 (Empty resolution / evidence):** `node.current_answer` empty → deterministically `unsettled` (omit `evidence_grounded` so an empty list doesn't mislead Jev; `typesafe-ai/SKILL.md` L100–101).
   - **G0-3 (Recorded human decision):** `node.human_decision` explicitly recorded and matches `node.question` → deterministically `requires_human_decision = false`.
   - **G0-4 (Depth / budget cap):** `node.depth >= max_depth` → deterministic code cap (`needs_decomposition = false`, escalate to human if still unsettled).
3. **Ambiguous Noul name (`needsExpansion`):** "Expansion" can be read as "write a longer explanation" rather than "split into child questions." Rename to `needs_decomposition`.

#### Concrete Improved Rubric (`lenses/frontier-settled.yaml`)

```yaml
id: frontier-settled
version: 1
state_fields:
  - phase          # { name, core_question, ceiling[], floor[] }
  - node           # { path, question, current_answer, evidence[], child_summaries[] }
questions:
  settled_choice:
    type: choice
    question: "What is the current epistemic status of `node.question` given `node.current_answer`, `node.evidence`, and `phase`?"
    options:
      settled: "The `node.current_answer` directly and completely answers `node.question` for `phase` with concrete supporting facts or a recorded human decision, leaving no blocking unknowns."
      unsettled: "The `node.question` still has unresolved factual gaps, untested assumptions, competing options, or an unmade stakeholder decision required before `phase` can proceed."
      defer_downstream: "The `node.question` is a real concern, but belongs strictly to a later SDLC phase (`phase.floor`) and does not block exiting `phase`."
      out_of_scope: "The `node.question` relitigates a settled upstream decision (`phase.ceiling`), exceeds project proportionality, or is irrelevant to this change."

  evidence_grounded:
    type: noul
    include_when: "node.evidence.length > 0 && node.current_answer.length > 0"
    question: "Do the facts in `node.evidence` directly support `node.current_answer` without contradiction or unverified leaps?"
    criteria:
      true: "Every key claim in `node.current_answer` is consistent with and backed by `node.evidence` (or an explicitly recorded human decision)."
      false: "`node.current_answer` contradicts `node.evidence`, invents facts not present in `node.evidence`, or relies on unverified assumptions."

  requires_human_decision:
    type: noul
    question: "Does answering `node.question` require a human stakeholder choice (product intent, UX/scope tradeoff, risk tolerance, or policy) rather than factual verification?"
    criteria:
      true: "Reasonable engineers could choose different valid answers; only a human stakeholder can decide the preferred direction or tradeoff."
      false: "`node.question` has an objective factual or empirical answer verifiable from this repo's code, external primary-source docs, or a test/prototype."

  needs_decomposition:
    type: noul
    question: "Does `node.question` bundle two or more independent sub-questions that should be investigated separately as child nodes?"
    criteria:
      true: "`node.question` combines multiple distinct unknowns or subsystems whose answers depend on separate evidence streams."
      false: "`node.question` is a single cohesive question that can be answered directly without splitting into child nodes."
```

**Deterministic Truth Table (Code):**
1. Apply **G0-1..G0-4** first.
2. If `settled_choice == 'out_of_scope'` (`>= 0.70`) → `drop` (prune).
3. If `settled_choice == 'defer_downstream'` (`>= 0.70`) → `defer` (log to later phase).
4. If `settled_choice == 'settled'` (`>= 0.70`) **AND** `evidence_grounded >= 0.70` (or `human_decision` recorded) **AND** `requires_human_decision <= 0.30` → `settled` (ready for Authoring).
5. If `needs_decomposition >= 0.70` (and `depth < max_depth`) → `expand` (spawn child nodes).
6. Otherwise (`unsettled`, uncertain band `(0.30, 0.70)`, or ungrounded `evidence_grounded < 0.70`) → remain `unsettled` and invoke **Jev #2 (`frontier-grapes`)**.

---

### 2.2 Jev #2 — GRAPES Activity Router (`lenses/frontier-grapes.yaml`)

#### Audit: Preventing Overlap Among `scout`, `explore`, and `research`
A naive 6-option `choice()` over `scout`, `explore`, `research`, `assess`, `prototype`, `grill` has **two structural overlap traps**:
1. **`scout` vs. `explore` vs. `research`:** All three gather information. Without an explicit **2-axis boundary** — *(a) Breadth (broad map vs. targeted question)* and *(b) Evidence locus (internal repo vs. external primary source)* — Jev will split probability mass across them (`typesafe-ai/SKILL.md` L156–160).
2. **`assess` vs. `grill`:** Both involve human-facing tradeoffs. If a node needs a human decision (`requires_human_decision == true`) but options aren't framed yet, a 6-way `choice()` splits between `assess` and `grill`. Pairing with **`grounded_for_grill` (`noul()`)** enforces `AGENTS.md`'s `Scout`/`Assess` → `Grill` invariant deterministically in code!

#### Concrete Improved Rubric (`lenses/frontier-grapes.yaml`)

```yaml
id: frontier-grapes
version: 1
state_fields:
  - phase          # { name, core_question }
  - node           # { path, question, known_facts[], evidence[], framed_options[], open_gaps[] }
questions:
  grapes_choice:
    type: choice
    question: "Which single GRAPES activity directly resolves the primary blocker on `node.question` given `node.known_facts`, `node.evidence`, and `node.framed_options`?"
    options:
      scout: "Broad initial orientation when the affected files, modules, or problem boundaries are not yet mapped; NOT for answering a targeted question about a known repo file (`explore`) or external spec (`research`)."
      explore: "Targeted inspection of THIS repository's own code, schemas, config, tests, or git history to verify a specific internal fact; NOT for external third-party docs (`research`) and NOT for broad unmapped orientation (`scout`)."
      research: "Targeted lookup of external primary sources (vendor docs, library APIs, open specs, or web references outside this repo); NOT for reading this repo's own code (`explore`) and NOT for weighing repo tradeoffs (`assess`)."
      assess: "Structured comparison of 2+ concrete options, tradeoffs, or risks using facts already gathered in `node.evidence`; NOT for fetching missing facts (`explore`/`research`) and NOT for running code experiments (`prototype`)."
      prototype: "Ephemeral throwaway code spike, benchmark, or live API probe to test runtime behavior that cannot be settled by reading code (`explore`) or docs (`research`) alone."
      grill: "Direct human stakeholder interview to decide a product, UX, scope, or policy choice where repo facts and options are already known; NOT when baseline facts are missing (`scout`/`explore`/`research`) or options are unframed (`assess`)."

  grounded_for_grill:
    type: noul
    question: "Do `node.evidence` and `node.framed_options` already provide the concrete repo facts and 2+ distinct options/tradeoffs a human needs to decide `node.question` right now?"
    criteria:
      true: "Relevant repo/doc facts are already cited in `node.evidence` and at least two concrete options with tradeoffs are framed in `node.framed_options`."
      false: "Key factual constraints are still unverified in `node.evidence`, or concrete options/tradeoffs have not yet been framed for the human to choose between."
```

**Deterministic Guardrail in Code (`Scout`/`Assess` → `Grill`):**
- If `grapes_choice == 'grill'` **AND** `grounded_for_grill < 0.70`:
  - If `node.evidence.length === 0` → redirect to `scout` (or `explore` if `node.target_files` is non-empty).
  - Else (`node.evidence.length > 0` but `node.framed_options.length < 2`) → redirect to `assess`.
- **Recommended A/B eval variant (single batched call):** Benchmark this 6-way `grapes_choice` head-to-head against a **Factored Variant** (`is_unmapped_orientation` `noul()` + 4-way `choice(explore | research | assess | prototype)` + `requires_human_decision` from Jev #1 + `grounded_for_grill`). If the 6-way margin between `scout`/`explore`/`research` is `< 0.40` on `tune.json`, promote the Factored Variant.

---

### 2.3 Jev #3 — Top-Down Tree Parent Placement (`place`)

#### Audit: `"attach_here"` vs. Companion `noul()` + Speculative `choice()`
- **Primary-source rule (`typesafe-ai/SKILL.md` L148–152):** A `choice()` always picks an option even when nothing fits; as of `jev-1.14`, pairing a **companion `noul()`** (*"Does `new_item` fit under any child?"*) with a **speculative `choice()`** (*"Which child?"*) usually outperforms including a `"none_of_the_above"` (`attach_here`) option inside the `choice()`.
- **Direct repo precedent (`evals/jev-guards/` `priorNoulChoice`):** In `dedupe`, separating *"does any candidate match?"* (`noul()`) from *"which candidate?"* (`choice()`, omitted when `candidates.length === 1`) achieved **100% accuracy** and **`0.72–0.88` separation margin**.
- **Deterministic G0 shortcuts:**
  - `children.length === 0` → attach at `current_node` immediately (**0 Jev calls**).
  - `children.length === 1` → ask **only** `belongs_under_child` `noul()` (no `choice()` needed, matching `harness/scripts/jev-triage.mjs` L245).
- **State & option-key hygiene:** Pass `current_node` (`path`, `title`, `scope_summary`), `new_item` (`question`, `source_context`), and `children` keyed by descriptive slugs (e.g., `child_auth_boundary`, not bare `N1`/`N2`), each with a 1–2 sentence `scope_summary`. Cap branching factor (`<= 10–12` children) to avoid state bloat (`docs.typesafe.ai/go/jaggedness.md`).

#### Concrete Improved Rubric (`lenses/frontier-place.yaml` — Variant B Recommended Primary)

```yaml
id: frontier-place
version: 1
state_fields:
  - current_node   # { path, title, scope_summary }
  - children       # { <child_slug>: { title, scope_summary } }
  - new_item       # { question, context }
questions:
  belongs_under_child:
    type: noul
    question: "Does `new_item` fall strictly inside the narrower scope of one specific child in `children`, rather than belonging directly under `current_node` (or spanning multiple children)?"
    criteria:
      true: "`new_item` is a sub-question strictly contained within one child's `scope_summary`."
      false: "`new_item` is a new sibling topic under `current_node`, applies across two or more children, or is outside every child's narrow scope."

  target_child:
    type: choice
    include_when: "Object.keys(children).length >= 2"
    question: "Which single child in `children` most tightly contains `new_item`?"
    options_from: "children"   # key = child_slug, description = "<title>: <scope_summary>"
```

#### Initial Dive Threshold Recommendation & Asymmetry Analysis
- **Error asymmetry:** A **false dive** (burying a parent-level or cross-cutting item inside one narrow child subtree) causes sibling blind spots and is harder to recover from than a **false stop** (attaching one level higher at `current_node`, where it stays visible to all children).
- **Recommended initial threshold (conservative dive):**
  - **Variant B (`belongs_under_child` + `target_child`):** Dive into `best_child` iff **`p(belongs_under_child) >= 0.70`** **AND** **`p(target_child == best_child) >= 0.65`** (with margin `p1 - p2 >= 0.20` when `>= 2` children). Otherwise attach at `current_node`.
  - **Variant A (single `choice({ attach_here, ...children })`, for A/B eval):** Dive iff **`p(best_child) >= 0.70`** **AND** `p(best_child) - p(second_best) >= 0.20`.
  - Grounded in TypeSafe's canonical `0.70` `"yes"` threshold (`typesafe-ai/SKILL.md` L204–207) and `CHOICE_MIN_PROB = 0.70` (`harness/scripts/jev-triage.mjs`).

#### Calibration Eval Plan (`evals/jev-frontier/`)
Mirror `evals/jev-triage/` and `evals/jev-guards/` (frozen `tune.json` + `holdout.json`, full `.traces.jsonl` recording, zero post-hoc fixture edits):
1. **Dataset (~36 cases total: 22 `tune` + 14 frozen `holdout`):**
   - **Jev #1 (`settled`):** 12 cases (clear settled, ungrounded claim, missing human decision, compound question needing decomposition, downstream defer, out-of-scope ceiling relitigation).
   - **Jev #2 (`grapes`):** 12 cases (2 per GRAPES activity, explicitly including 4 `scout` vs `explore` vs `research` boundary traps and 2 ungrounded-`grill` traps).
   - **Jev #3 (`place`):** 12 cases (clear dive, clear attach_here, cross-cutting 2-child trap → must attach at parent, keyword-overlap near-miss trap, 2-level recursive dive).
2. **Head-to-head variants in 1 batched `systemOne()` call per case:**
   - Jev #2: 6-option `grapes_choice` vs. Factored (`scout` Noul + 4-way Choice).
   - Jev #3: `choice({ attach_here, ...children })` vs. `belongs_under_child` Noul + speculative `target_child` Choice.
3. **Acceptance gates (measured on frozen `holdout.json`):**
   - Jev #1: `0%` false-settled on ungrounded or human-decision-required nodes; `>= 90%` overall accuracy.
   - Jev #2: `0%` ungrounded `grill` (with `grounded_for_grill` guardrail); `>= 85%` exact activity accuracy; `>= 0.40` separation margin on `scout`/`explore`/`research` traps.
   - Jev #3: `<= 5%` false-dive rate (especially `0%` false dives on cross-cutting 2-child traps); `>= 90%` exact parent placement.

---

## 3. Open Tradeoffs & Questions for `/grilling`

These are genuine design/policy decisions that primary-source research cannot settle on its own:

1. **Jev #1 — 3-way (`defer_or_out_of_scope`) vs. 4-way (`defer_downstream` vs. `out_of_scope`):** Does the exploration tree record deferred later-phase items differently from dropped out-of-scope items (e.g., carrying `defer_downstream` into `handoffs/` or `plan.md`), or are both pruned identically?
2. **Jev #1 — Uncertain `evidence_grounded` band `(0.30, 0.70)`:** Should an uncertain grounding score **block** node settlement (fail-closed, forcing verification) or **allow** settlement with a warning badge (matching `jev-triage.mjs`'s non-blocking informational warning)?
3. **Jev #2 — Flat 6-way `grapes_choice` vs. Factored routing:** Prefer keeping all 6 GRAPES activities in a single YAML `choice()` for human readability even if margins are tighter, or allow code-level factoring (`scout` Noul + 4-way Choice + `grill` from Jev #1) if `evals/jev-frontier/` shows `< 0.40` margin?
4. **Jev #2 — Canonical key name (`scout` vs. `survey`):** `AGENTS.md` defines `GRAPES` as **S**cout. Keep `scout` everywhere for 1:1 terminology parity, or adopt `survey`?
5. **Jev #3 — Cross-cutting items in `place`:** When a new item genuinely spans two sibling subtrees, confirm whether it should always attach at their lowest common ancestor (`current_node` — strict tree) or support multi-parent links (DAG)?
6. **Offline / API-error degradation & `loop.yaml` caps:** Should frontier routers fail-safe to deterministic heuristics + orchestrator LLM judgment when `TYPESAFE_API_KEY` is missing/offline (non-blocking, like `jev-tier-check.mjs`), and reuse `concurrency: 4` and `max_state_chars: 64000` under a new `loop.yaml` `frontier_routers:` section?
