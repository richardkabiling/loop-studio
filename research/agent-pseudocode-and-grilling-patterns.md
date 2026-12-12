# Agent Pseudocode & Tree-Based `/grilling` Primary-Source Research

> Research compiled for `loop-studio` (Harness Improvement: Pseudocode in Agent Instructions/Skills & Tree-Based `/grilling`). Every claim cites its primary source: official vendor documentation, open specifications, peer-reviewed empirical studies, or first-party local skills in this repository.

---

## Primary Sources

- **Local first-party authoring & interview skills:**
  - `.agents/skills/writing-for-agents/SKILL.md` (`writing-for-agents`)
  - `.agents/skills/writing-for-agents/SKILL-MECHANICS.md` (`SKILL-MECHANICS`)
  - `.agents/skills/grilling/SKILL.md` (`grilling`)
- **Anthropic (Claude Code, Prompting & Agent Skills):**
  - Claude Code Memory (`CLAUDE.md` / `AGENTS.md`): `https://code.claude.com/docs/en/memory`
  - Claude Code Skills: `https://code.claude.com/docs/en/skills`
  - Claude Prompting Best Practices & Skill Authoring Best Practices: `https://docs.anthropic.com` / `https://platform.claude.com`
  - *The AI-Native SDLC Playbook*: `https://claude.com/resources/articles/the-ai-native-sdlc-playbook`
- **Agent Skills Open Standard:**
  - Specification & progressive disclosure: `https://agentskills.io`
- **OpenAI (Codex & GPT-5 Prompting):**
  - Codex `AGENTS.md` discovery & budgets: `https://developers.openai.com/codex/guides/agents-md`
  - Codex Skills: `https://developers.openai.com/codex/skills`
  - GPT-5 Prompting Guide (persistence, eagerness, tool preambles): `https://cookbook.openai.com` / `https://platform.openai.com`
- **Cursor:**
  - Rules & `AGENTS.md`: `https://cursor.com/docs/context/rules`
  - Skills: `https://cursor.com/docs/context/skills`
- **Antigravity (`agy`):**
  - Local first-party docs: `agy-customizations/docs/rules.md`, `agy-customizations/docs/skills.md` (cited in `research/ai-harness-primary-sources.md`)
- **Peer-reviewed empirical research:**
  - Mishra et al. (IBM Research AI), *Prompting with Pseudo-Code Instructions*, EMNLP 2023: `https://arxiv.org/abs/2305.11790`
  - *Training with Pseudo-Code for Instruction Following* (2025): `https://arxiv.org/abs/2505.18011`

---

## 1. When Pseudocode Beats Prose in Agent Instructions & Skills

Across empirical benchmarks and vendor guidance, prose excels at *intent, domain vocabulary, and rationale ("why")*, whereas structured pseudocode excels at *branching control flow, termination invariants, and ordered state-to-guard contracts*.

### 1.1 Complex Control Flow (`while`, `switch`, `if / deny / ask`)
- **Empirical grounding:** Mishra et al. (EMNLP 2023) compared natural-language instructions against pseudocode equivalents across 132 tasks from Super-NaturalInstructions and measured **+7–16 F1 points** on classification and **+12–38% relative ROUGE-L gains** on generative tasks; ablations showed structural clues, docstrings, and inline comments drove the gains (`https://arxiv.org/abs/2305.11790`).
- **Branching & loop clarity:** Prose paragraphs with nested caveats ("except when…", "only if… unless…") obscure precedence and loop-exit conditions. Explicit `switch`/`match` dispatch, `while` retry/listening loops, and `if/else` decision trees make branch precedence unambiguous while reducing token count (`https://arxiv.org/abs/2305.11790`, `writing-for-agents/SKILL.md` §Information hierarchy).
- **Calibration caveat (Anthropic):** Modern reasoning models do not need brittle micro-managed steps for simple linear tasks—for straightforward tasks, state intent, justification, and end state rather than rigid step-by-step scripts (`https://docs.anthropic.com`). Reserve pseudocode for **non-trivial state machines**: multi-round gates, retry caps, override flags, and conditional fallbacks.

### 1.2 Explicit Completion Criteria (Fighting Premature Completion)
- **The failure mode:** Visible **post-completion steps** pull attention forward and cause **premature completion**—ending a step before it is genuinely done (`writing-for-agents/SKILL.md` §Steps and completion criteria). OpenAI's GPT-5 prompting guide identifies the same failure mode and prescribes explicit `<persistence>` termination rules ("keep going until completely resolved; stop only when verified or blocked by a hard boundary") (`https://cookbook.openai.com`).
- **Why pseudocode helps:** Encoding a step as a loop with a checkable, exhaustive exit predicate (`until frontier_empty and user_confirmed`, `while round <= 4 and has_blocking_findings`) turns a fuzzy prose bound ("once understanding is reached") into an explicit binary condition (`writing-for-agents/SKILL.md` §Steps and completion criteria).
- **Defense order:** Sharpen the completion bound first (cheapest); only if a boundary remains irreducibly fuzzy *and* rushing is observed, split across a real context boundary (subagent dispatch or handoff—not an inline call) (`writing-for-agents/SKILL.md` §Steps and completion criteria, §When to split).

### 1.3 State-Mutation-to-Guard Contracts
- **Advisory vs. deterministic split:** Standing instructions and skills are *advisory*, whereas hooks, scripts, and CI are *deterministic* (`https://claude.com/resources/articles/the-ai-native-sdlc-playbook`, `https://code.claude.com/docs/en/memory`). Agent Skills best practices likewise recommend preferring deterministic scripts in `scripts/` over prose for strict validation (`https://agentskills.io`).
- **Contract visibility:** When an agent must sequence mutations around deterministic gates (e.g., `assert status == approved` before `file-issue`; `integrate` must succeed before `telemetry:publish`; `check:tier0` before spawning AI reviewers), compact pseudocode makes the **precondition → command → postcondition / halt** contract scannable in ~5 lines instead of a 250-word paragraph.

### 1.4 Staying Within Host Size & Attention Budgets
Host platforms impose strict byte, line, and attention budgets where prose bloat degrades instruction adherence ("context rot" / sprawl):

| Surface | Primary-Source Budget / Target | Source |
| :--- | :--- | :--- |
| **`AGENTS.md` (`agy`)** | **24 KB** hard per-file cap (line-boundary truncation); 20k-token aggregate rules budget | `agy-customizations/docs/rules.md` |
| **`AGENTS.md` (Codex)** | **32 KiB** combined root-to-leaf `project_doc_max_bytes` cap | `https://developers.openai.com/codex/guides/agents-md` |
| **`CLAUDE.md` (Claude Code)** | **< 200 lines** recommended (adherence degrades well before 4 MiB hard skip) | `https://code.claude.com/docs/en/memory` |
| **Cursor Rules (`.mdc`)** | **50–500 lines** max; **< 2,000 tokens** combined for `alwaysApply` rules | `https://cursor.com/docs/context/rules` |
| **`SKILL.md` (`agentskills.io` / Claude)** | **< 500 lines** (~5,000 tokens); offload deep reference to `references/` | `https://agentskills.io`, `https://code.claude.com/docs/en/skills` |

In `loop-studio`, `AGENTS.md` is currently **11.3 KB** (73 dense lines) and `loop-build/SKILL.md` is **12.1 KB** (69 dense lines—several single bullets exceed 200 words). Pseudocode + progressive disclosure directly compresses always-loaded and phase-loaded control flow while preserving a healthy headroom under the `<= 24 KB` (`AGENTS.md`) and `<= 16 KB` (`SKILL.md`) budgets.

---

## 2. Accepted Pseudocode Conventions & Anti-Patterns

### 2.1 Positive Framing vs. the Negation Trap
- **Rule:** Prompt the **positive target behavior** rather than steering by prohibition (`writing-for-agents/SKILL.md` §Leading words; `https://docs.anthropic.com`).
- **Mechanism:** Negation ("don't run Round 2 for minor fixes", "don't ask the user for repo facts") activates the forbidden concept in context; the negation acts as a weak modifier that the activated concept can overrun (`writing-for-agents/SKILL.md` §Leading words; `https://docs.anthropic.com`).
- **Hard-guardrail exception:** Reserve prohibitions (`DENY` / `HALT` / `NEVER`) strictly for hard safety boundaries that cannot be stated positively—and pair every prohibition with its positive alternative and brief rationale (*why*) so the model generalizes edge cases (`writing-for-agents/SKILL.md` §Leading words; `https://docs.anthropic.com`).
  - *Weak (negative):* `if minor_only: don't run round 2`
  - *Strong (positive):* `if only_minor(findings): apply_locally(); return PASS`

### 2.2 Leading Words Over Repeated Explanations
- **Rule:** Collapse recurring multi-clause concepts into a single pretrained **leading word** repeated as a token, never re-explained as a sentence (`writing-for-agents/SKILL.md` §Leading words).
- **Application in pseudocode:** Use domain leading words as procedure/state identifiers (`scout()`, `grill()`, `frontier`, `halt_and_preserve()`, `receipt`) so the identifier recruits pretrained + repo priors in 1–2 tokens instead of restating definitions at every phase skill.

### 2.3 Avoid Fake Executable Syntax That Confuses Agents With Real Code
- **Anti-pattern:** Using language-tagged fenced blocks (` ```ts `, ` ```bash `, ` ```python `) with invented helper functions, fake imports, or pseudo-CLI flags that do not exist in the repo. Agents may attempt to copy-paste or execute invented commands verbatim.
- **Accepted convention:**
  1. Use an explicit non-executable fence tag (e.g., ` ```text ` or ` ```pseudo `) for workflow control flow.
  2. Visually distinguish **real runnable CLI commands** (exact backticked commands or a `run("node harness/scripts/...")` wrapper matching actual `--help` flags) from **conceptual agent actions** (`Scout`, `Grill`, `Author`, `HALT`).
  3. Follow Mishra et al.'s hybrid pattern: keep control flow syntactic (`if`, `while`, `match`) and keep semantic intent in concise inline comments (`# why / invariant`) (`https://arxiv.org/abs/2305.11790`).

### 2.4 Separate In-File Procedural Pseudocode from Disclosed Reference Tables
- **Information hierarchy:** Keep **in-file steps** (the primary execution loop) on rung 1, compact **in-file reference** on rung 2, and push branch-specific detail (exact CLI flags, full telemetry schemas, recovery matrices, `agy` swarm wiring) to **disclosed reference** (`references/*.md`) behind sharply worded conditional context pointers (`writing-for-agents/SKILL.md` §Information hierarchy; `https://agentskills.io`).
- **Branching disclosure test:** Inline what *every* branch needs; disclose behind a conditional pointer (`Read references/distributed-gate.md when PR is opened`) what only *some* branches reach (`writing-for-agents/SKILL.md` §Information hierarchy; `https://agentskills.io`).
- **Single source of truth & environment-as-cache:** Never duplicate `loop.yaml` caps/floors or `--help` flags across five `loop-*.md` skills; point to `loop.yaml` or a single shared reference file (`writing-for-agents/SKILL.md` §Pruning; `https://code.claude.com/docs/en/memory`).

### 2.5 Eliminate No-Op Boilerplate & Redundant Verification Loops
- **No-op pruning:** Delete sentences the model already obeys by default ("be thorough", "write clean code", "double-check your work three times")—delete the whole sentence rather than trimming words (`writing-for-agents/SKILL.md` §Pruning; `https://docs.anthropic.com`; `https://code.claude.com/docs/en/memory`).
- **No verbose conversational preambles in autonomous loops:** OpenAI's Codex guidance warns that forcing upfront conversational preambles or mid-loop status chatter can cause long-running autonomous loops to halt prematurely (`https://cookbook.openai.com`). Keep autonomous build/gate loops silent until a real halt, receipt, or human gate.

---

## 3. Tree-Based `/grilling` Accepted Patterns

Grounded directly in `.agents/skills/grilling/SKILL.md` and `writing-for-agents/SKILL.md`, tree-based grilling models requirements/design alignment as a **directed decision tree** traversed in batched rounds rather than ad-hoc one-by-one chat.

### 3.1 Frontier Computation
- **Definition:** Every decision is a node whose children depend on its answer. The **frontier** is the exact set of open decisions whose prerequisites are already settled—questions answerable *now* without guessing unsettled upstream answers (`grilling/SKILL.md` L6–L8, L26).
- **Fact vs. decision boundary:** Finding *facts* (filesystem, git state, configs, external docs) is always the agent's job—dispatch a read-only subagent with a fresh context window to resolve factual prerequisites before presenting a round (`grilling/SKILL.md` L28). Only *subjective decisions* enter the user-facing frontier.

### 3.2 Batching Independent Ready Questions Into One Round
- Ask the **entire current frontier** in a single numbered round (`Q1`, `Q2`, …), each paired with a concrete recommended answer (`➡️ <recommendation>`), then stop and wait (`grilling/SKILL.md` L8–L22).
- Questions that depend on an open question in the current round stay off the current frontier and wait for the next round after the user's answer reshapes the tree (`grilling/SKILL.md` L26).

### 3.3 Yes-Biased Question Wording
- **Rule:** *"Word each question so 'yes' accepts your recommended answer."* (`grilling/SKILL.md` L24).
- **Why it works:** Minimizes human cognitive load (users can confirm an entire 4-question frontier with `"yes to all"` or `"yes except Q3: ..."`) while forcing the agent to do the legwork of forming an opinionated, grounded default before asking (`writing-for-agents/SKILL.md` §The two loads, §Steps and completion criteria).

### 3.4 Handling Tangents Cleanly
- When a user's reply introduces a new constraint, side-concern, or scope tangent, treat it as a **tree reshape**:
  1. Attach the tangent as a new branch (or prune invalidated branches).
  2. If it raises a factual question, resolve it via fresh-context exploration before the next round (`grilling/SKILL.md` L28).
  3. If it is out-of-scope for the current phase floor (e.g., architecture detail during `intent`), record it as a deferred note / downstream seed rather than expanding the current phase's tree (`loop-intent/SKILL.md` L16).
  4. Recompute the frontier so the session converges rather than drifting into unbounded chat (`grilling/SKILL.md` L26).

### 3.5 Explicit Exit Criteria (`frontier_empty AND user_confirmed`)
- **Dual termination predicate:**
  1. `frontier_empty`: Every branch of the design tree has been visited, with nothing silently assumed (`grilling/SKILL.md` L30).
  2. `user_confirmed`: Do not proceed to authoring/execution until the user explicitly confirms shared understanding (`grilling/SKILL.md` L30).
- This dual predicate directly counters premature completion (`writing-for-agents/SKILL.md` §Steps and completion criteria).

**Canonical pseudocode representation of `/grilling`:**
```text
tree = init_decision_tree(topic, scope_floor)
while true:
  frontier = ready_nodes(tree)                 # prerequisites settled, not yet decided
  facts, decisions = partition(frontier)
  if facts:
    resolve_via_fresh_subagent(facts)          # never ask user for lookupable facts
    continue
  if decisions is empty:
    present_settled_summary(tree)
    if user_confirms("shared understanding reached"):
      return tree                              # explicit dual exit criterion
    reshape_tree(tree, user_corrections)
    continue
  present_round(decisions)                     # Q1..Qn, worded so "yes" accepts recommendation
  answers = wait_for_user()
  reshape_tree(tree, answers)                  # settle answered nodes, attach/prune tangents
```

---

## 4. Concrete Recommendations & Open Tradeoffs for `/grilling` (`loop-*.md` & `AGENTS.md`)

### 4.1 Current Friction Observed in `loop-studio`
- **Dense prose walls in `loop-*.md`:** `loop-build/SKILL.md` (12.1 KB, 69 lines) and `loop-intent/SKILL.md` (7.5 KB, 41 lines) pack 150–250-word bullets mixing control flow, CLI flags, `agy` swarm mechanics, telemetry ordering, and recovery rules into single paragraphs.
- **Cross-skill duplication:** The exact same Local Gate lens-review pipeline (`lens-assemble review` → `swarm`/`kill` → `jev-triage --dedupe` → fallback `triage-judge` → `lens-assemble route` → round 1–4/5+ rules) and Distributed Gate `pr-listen` loop are restated in prose across `loop-intent`, `loop-design`, `loop-plan`, `loop-build`, and `loop-improve`—violating single source of truth (`writing-for-agents/SKILL.md` §Pruning).
- **Always-loaded `AGENTS.md` (11.3 KB):** Already well under the 24 KB cap, but still carries prose explanations of gates, branching, and telemetry that duplicate `loop.yaml` and phase skills.

### 4.2 Concrete Refactoring Recommendations
1. **Standardize a repo-wide pseudocode dialect (in `writing-for-agents` or a tiny `harness/` convention):**
   - Use ` ```pseudo ` blocks strictly for phase control flow, gate loops, and state-to-guard contracts.
   - Positive framing by default; `HALT(...)` / `DENY(...)` only for hard safety invariants paired with the recovery path.
   - Exact CLI invocations clearly distinguished from semantic actions (`run("npm run ...")` vs. `Scout`, `Grill`).
2. **Deduplicate shared gate loops via disclosed reference (`references/`):**
   - Extract the shared **Local Gate** (`lens-assemble` + `jev-triage` + `triage-judge` + `route` + round caps) and **Distributed Gate** (`pr-listen` + symmetric loop-back + reconciliation) into canonical disclosed references (e.g., `.agents/skills/loop/references/local-gate.md` and `distributed-gate.md`, or a shared `harness/references/` path) reached via sharp conditional pointers from each `loop-*.md` skill.
   - Keep each `loop-<phase>/SKILL.md` focused on its phase-specific control flow (`<= 5–6 KB`, ~60–120 lines) so the top-level steps are unmissable.
3. **Keep `AGENTS.md` lean & non-duplicative:**
   - Trim `AGENTS.md` toward ~6–8 KB (< 150 lines): keep universal invariants, hard safety boundaries, key commands table, and sharp pointers to `loop.yaml` + phase skills; avoid restating gate round math or `pr-listen` branching rules that live in `loop.yaml` and disclosed references.
4. **Upgrade `/grilling` (`grilling/SKILL.md`) minimally:**
   - `grilling/SKILL.md` (1.9 KB, 30 lines) is already exceptionally crisp and high-signal. Only consider adding an explicit 2-line **tangent-handling rule** (attach to tree vs. park out-of-floor tangents) and optionally a compact pseudocode control loop if evaluation shows agents skipping frontier recomputation or acting before user confirmation.

### 4.3 Open Tradeoffs to Settle in `/grilling`
1. **Shared gate reference location:** Should shared Local Gate / Distributed Gate pseudocode live under `.agents/skills/loop/references/` (portable inside the `loop` skill folder per `agentskills.io`) or a repo-level `harness/references/` path (decoupled from any single skill per `SKILL-MECHANICS.md` §Invocation)?
2. **Pseudocode adoption scope:** Refactor all 6 `loop*.md` skills + `AGENTS.md` in one coordinated pass, or pilot on `loop-build/SKILL.md` + `loop-intent/SKILL.md` first and validate with harness evals before rolling out?
3. **`grilling/SKILL.md` format:** Keep `grilling/SKILL.md` in its current ultra-concise prose (adding only tangent handling), or convert its core loop to a ` ```pseudo ` block?
4. **Enforceable size/lint guardrails:** Should `harness/scripts/` (e.g., `lint:docs-truth` or `harness:check`) enforce a strict `SKILL.md` byte/line ceiling (e.g., `<= 16 KB` / `<= 300 lines`) alongside the existing `AGENTS.md < 24 KB` check?
5. **CLI flag placement:** Keep exact CLI flags inline in each phase's ` ```pseudo ` steps (zero extra file reads per phase) or move full CLI templates into disclosed `references/` (smaller `SKILL.md`, one extra read on demand)?
