# AI Harness Primary Sources Research

> Research compiled for the `loop-studio` cross-tool AI harness project. Every claim cites its primary source (official vendor documentation, open specifications, or first-party local documentation).

---

## 1. The AI-Native SDLC Playbook (Anthropic)

**Primary sources:**
- Anthropic, *The AI-Native SDLC Playbook*: `https://claude.com/resources/articles/the-ai-native-sdlc-playbook`
- Claude Academy (*The AI-Native SDLC Playbook* learning path): `https://academy.claude.com`

### 1.1 Core Premise & Principles
1. **Code generation is no longer the bottleneck.** Traditional SDLCs were optimized for slow, expensive human code authoring. With agentic coding tools, bottlenecks shift to requirements alignment, human-speed handoffs, security/compliance review, verification, and deployment gates (`https://claude.com/resources/articles/the-ai-native-sdlc-playbook`).
2. **Version-controlled Markdown artifacts over ephemeral chat.** Instead of losing decisions in chat logs or ticket bureaucracy, each SDLC stage commits a structured, Git-tracked Markdown artifact that deterministically seeds the next stage (`https://claude.com/resources/articles/the-ai-native-sdlc-playbook`):
   ```text
   intent.md -> spec.md -> plan.md -> diff + tests/evals -> REVIEW.md / PR -> incident record -> next intent.md
   ```
3. **Separation of advisory guidance vs. deterministic guardrails.**
   - **Standing instructions (`CLAUDE.md` / `AGENTS.md`) and Skills** are *advisory*—they encode institutional knowledge, conventions, and workflows, but cannot serve as hard security boundaries (`https://claude.com/resources/articles/the-ai-native-sdlc-playbook`, `https://code.claude.com/docs/en/memory`).
   - **Hooks, permissions, and CI gates** are *deterministic*—programmatic policy enforcement points (`allow` / `ask` / `deny`) that block unsafe commands, protect sensitive paths, and gate deployments regardless of model output (`https://claude.com/resources/articles/the-ai-native-sdlc-playbook`, `https://code.claude.com/docs/en/hooks`).
4. **Humans shift from execution to judgment and accountability.** Humans own intent definition, architectural conflict resolution, policy/eval authoring, exception review, and high-blast-radius approval gates rather than line-by-line manual transcription or routine syntax review (`https://claude.com/resources/articles/the-ai-native-sdlc-playbook`).

### 1.2 The Six Stages & Committed Artifacts

| Stage | Artifact | Mechanism & Gate |
| :--- | :--- | :--- |
| **1. Plan** | `intent.md` | Originator collaborates with the agent to capture *what* is wanted, *why*, and *constraints* in plain language before heavy design (`https://claude.com/resources/articles/the-ai-native-sdlc-playbook`). |
| **2. Design** | `spec.md` | Agent expands `intent.md` into requirements and architecture while applying organizational UX, security, and brand rules and proactively flagging conflicts for human resolution (`https://claude.com/resources/articles/the-ai-native-sdlc-playbook`). |
| **3. Build** | `plan.md` | Engineer launches the agent in read-only **Plan mode** against `spec.md`; agent inspects the repo, interviews the engineer, and commits a granular `plan.md` (files to change, sequence, verification tests). Execution proceeds via `CLAUDE.md`, skills, hooks, Auto mode, and parallel sessions (`https://claude.com/resources/articles/the-ai-native-sdlc-playbook`). |
| **4. Test** | Diff + Automated Tests | Agent runs inside a self-verifying feedback loop with deterministic hooks and continuous evaluations (evals) in CI (`https://claude.com/resources/articles/the-ai-native-sdlc-playbook`). |
| **5. Deploy** | Reviewed PR + `REVIEW.md` | `REVIEW.md` encodes review policies, autonomy boundaries, and paths requiring human sign-off; diffs are audited against `plan.md`; hooks and CI/CD serve as approval gates (`https://claude.com/resources/articles/the-ai-native-sdlc-playbook`). |
| **6. Maintain** | Incident Record | Deterministic telemetry monitors **control bands**; metric breaches trigger an agentic diagnostic loop (e.g., via Claude Tag) that creates the next `intent.md` and converts production regressions into permanent evals (`https://claude.com/resources/articles/the-ai-native-sdlc-playbook`). |

### 1.3 Tiered Autonomy, Human-in-the-Loop, and Evals
- **Environment-tiered autonomy:**
  - *Development:* High agent autonomy to iterate, test, and deploy freely.
  - *Staging:* Hybrid zone with integration verification and rehearsed automated rollbacks.
  - *Production:* Agents prepare release PRs (never direct pushes to main) and cannot cross the production gate without explicit human release authorization (`https://claude.com/resources/articles/the-ai-native-sdlc-playbook`).
- **Continuous Evals:**
  - *Harness/Config Evals:* Run benchmark suites whenever instructions, skills, or underlying models change to catch behavioral regressions.
  - *Incident-Driven Evals:* Every production failure becomes a new regression eval case so the harness prevents repeat classes of bugs (`https://claude.com/resources/articles/the-ai-native-sdlc-playbook`).

---

## 2. Claude Code Primitives

**Primary sources:**
- Subagents: `https://code.claude.com/docs/en/sub-agents` (and `https://code.claude.com/docs/en/agents`)
- Skills: `https://code.claude.com/docs/en/skills`
- Hooks: `https://code.claude.com/docs/en/hooks`
- Memory (`CLAUDE.md` / `AGENTS.md`): `https://code.claude.com/docs/en/memory`
- Settings & Permissions: `https://code.claude.com/docs/en/settings`
- Plugins: `https://code.claude.com/docs/en/plugins`
- MCP: `https://code.claude.com/docs/en/mcp`
- Agent Teams: `https://code.claude.com/docs/en/agent-teams`

### 2.1 Memory, Instructions, and Path-Scoped Rules
- **`CLAUDE.md` hierarchy:** Loaded globally (`~/.claude/CLAUDE.md`), per-project (`./CLAUDE.md` or `.claude/CLAUDE.md`), in nested subdirectories, and via gitignored personal overrides (`CLAUDE.local.md`) (`https://code.claude.com/docs/en/memory`).
- **`AGENTS.md` native support & `@` imports:** Claude Code natively reads `AGENTS.md` as a fallback when no `CLAUDE.md` exists (introduced in v2.1.277; configurable under `/config` → *Project instructions* to read `CLAUDE.md` only, `AGENTS.md` only, or merge both). `CLAUDE.md` also supports inline file imports via `@AGENTS.md` (`https://code.claude.com/docs/en/memory`).
- **Path-specific rules:** `.claude/rules/*.md` supports scoped rules applied conditionally to matching directories/globs (`https://code.claude.com/docs/en/memory`).
- **Auto Memory:** Cross-session notes automatically persisted per repository across worktrees (`https://code.claude.com/docs/en/memory`).
- **Non-enforcement caveat:** Memory/instruction files are advisory context, not security boundaries (`https://code.claude.com/docs/en/memory`).

### 2.2 Skills & Slash Commands
- **Format:** Conforms to the open Agent Skills standard (`SKILL.md` + optional `scripts/`, `references/`, `assets/`). Supports `$ARGUMENTS` substitution and inline shell output expansion (`!`command``) (`https://code.claude.com/docs/en/skills`, `https://agentskills.io`).
- **Discovery locations:**
  - Project: `.claude/skills/<skill-name>/SKILL.md` (plus nested `<subdir>/.claude/skills/`)
  - User: `~/.claude/skills/<skill-name>/SKILL.md`
  - Plugins: `<plugin-dir>/skills/<skill-name>/SKILL.md` (namespaced `/plugin-name:skill-name`)
  - *Portability caveat:* Claude Code natively scans `.claude/skills/`, **not** `.agents/skills/` by default (`https://code.claude.com/docs/en/skills`).
- **Claude-specific frontmatter extensions:**
  - `disable-model-invocation: true` — prevents auto-triggering; allows manual `/skill-name` invocation only (essential for side-effecting/deploy workflows).
  - `context: fork` — executes the skill in an isolated subagent context (`https://code.claude.com/docs/en/skills`).
- **Slash command convergence:** Legacy `.claude/commands/` has been merged into the Skills system; `.claude/commands/` remains supported for backwards compatibility, while `.claude/skills/` is the recommended standard (`https://code.claude.com/docs/en/skills`).

### 2.3 Subagents & Agent Teams
- **Subagent locations:** `.claude/agents/*.md` (project), `~/.claude/agents/*.md` (user), and `<plugin>/agents/*.md` (`https://code.claude.com/docs/en/sub-agents`).
- **Format:** Markdown with YAML frontmatter + Markdown system prompt body. Supported frontmatter fields (`https://code.claude.com/docs/en/sub-agents`):
  - Required: `name`, `description`
  - Optional: `model` (`haiku`, `sonnet`, `opus`, `inherit`, or full model ID), `tools` (allowlist, e.g., `Read, Grep, Glob`), `disallowedTools` (denylist), `permissionMode` (`default`, `acceptEdits`, `plan`, `bypassPermissions`), `isolation` (`worktree` for isolated git worktree), `memory` (`project` or user scope), `hooks` (subagent-scoped hooks), `mcpServers`, `skills`, `background` (boolean), `maxTurns` (integer), `effort` (`low`, `medium`, `high`).
- **Context isolation:** Each subagent runs in a fresh context window and returns only its distilled result to the parent (`https://code.claude.com/docs/en/sub-agents`).
- **Agent Teams (experimental):** Enabled via `CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS=1`. Unlike hierarchical subagents (which report only to the parent), Agent Teams coordinate a team lead with independent peer teammates sharing a task list and exchanging direct peer-to-peer messages (`https://code.claude.com/docs/en/agent-teams`).

### 2.4 Hooks
- **Configuration locations:** `.claude/settings.json`, `.claude/settings.local.json`, `~/.claude/settings.json`, plugin `hooks/hooks.json`, and subagent/skill frontmatter `hooks:` (`https://code.claude.com/docs/en/hooks`).
- **Lifecycle events:** `SessionStart`, `SessionEnd`, `UserPromptSubmit`, `PreToolUse`, `PostToolUse`, `Stop`, `StopFailure`, `SubagentStop`, `WorktreeCreate`, among others (`https://code.claude.com/docs/en/hooks`).
- **Handler types (`type`):** `command` (local shell script), `http` (POST JSON payload), `prompt` (LLM prompt evaluation), `agent` (spawns subagent evaluator), and `mcp_tool` (`https://code.claude.com/docs/en/hooks`).
- **Tool matching & payload dialect:** Matcher regexes match PascalCase tool names (`Bash`, `Edit|Write`, `Read`). Payloads delivered on `stdin` use **snake_case** (`tool_name`, `tool_input`, etc.); `${CLAUDE_PROJECT_DIR}` is available in commands, and `SessionStart` can persist env vars via `$CLAUDE_ENV_FILE` (`https://code.claude.com/docs/en/hooks`).
- **Blocking & decision contract:**
  - **Exit code `0`**: Success; optional JSON on `stdout` can control decisions (e.g., `{"hookSpecificOutput": {"permissionDecision": "allow"|"deny"|"ask"|"defer", "permissionDecisionReason": "..."}}`) or rewrite tool inputs (`updatedInput`).
  - **Exit code `2`**: Hard blocking error on block-capable events (`PreToolUse`, `Stop`); `stderr` is fed back to Claude for self-correction.
  - **Other non-zero exit codes**: Non-blocking (fail open), *except* `WorktreeCreate` where any non-zero exit aborts worktree creation (`https://code.claude.com/docs/en/hooks`).

### 2.5 Settings, Permissions, Plugins, and MCP
- **Permissions (`settings.json`):** Evaluated in strict precedence order **`deny` → `ask` → `allow`** (`https://code.claude.com/docs/en/settings`). Supports tool pattern matchers (e.g., `Bash(npm test)`, `Read(./.env)`, `Edit(src/config/**)`, `WebFetch(domain:github.com)`), `permissions.defaultMode` (`default`, `auto`, `acceptEdits`, `plan`, `dontAsk`), `blockReadsOutsideWorkingDirectories`, `blockWritesOutsideWorkingDirectories`, and enterprise `disableBypassPermissionsMode` (`https://code.claude.com/docs/en/settings`).
- **Plugins:** Bundles defined by `.claude-plugin/plugin.json` (or `plugin.json`) packaging skills, subagents, hooks, MCP servers, and LSP servers; managed via `/plugin` with automatic namespacing (`/plugin:skill`) (`https://code.claude.com/docs/en/plugins`).
- **MCP:** Project-scoped `.mcp.json` at repo root (requires workspace trust approval on clone) using top-level `mcpServers` with `command`/`args`/`env` (Stdio) or `type: "http"` / `"streamable-http"` + `url` (`https://code.claude.com/docs/en/mcp`).

---

## 3. Antigravity (`agy`) Primitives

**Primary sources (local first-party docs & official sitemap):**
- Customization overview: `/home/richard/.gemini/antigravity-cli/builtin/skills/agy-customizations/SKILL.md`
- Rules: `/home/richard/.gemini/antigravity-cli/builtin/skills/agy-customizations/docs/rules.md`
- Skills: `/home/richard/.gemini/antigravity-cli/builtin/skills/agy-customizations/docs/skills.md`
- Hooks: `/home/richard/.gemini/antigravity-cli/builtin/skills/agy-customizations/docs/hooks.md`
- Plugins: `/home/richard/.gemini/antigravity-cli/builtin/skills/agy-customizations/docs/plugins.md`
- MCP Servers: `/home/richard/.gemini/antigravity-cli/builtin/skills/agy-customizations/docs/mcp_servers.md`
- JSON Configs: `/home/richard/.gemini/antigravity-cli/builtin/skills/agy-customizations/docs/json_configs.md`
- CLI & Sitemap: `/home/richard/.gemini/antigravity-cli/builtin/skills/antigravity_guide/SKILL.md`, `/home/richard/.gemini/antigravity-cli/builtin/skills/antigravity_guide/references/cli.md`
- Subagents & Permissions: `https://antigravity.google/docs/subagents`, `https://antigravity.google/docs/permissions`

### 3.1 Discovery, Precedence, and Rules
- **Workspace customization roots:** `.agents/` (also `.agent/`, `_agents/`, `_agent/`), discovered hierarchically by walking up from CWD to the repo root (`.git`) (`agy-customizations/SKILL.md`). Global root: `~/.gemini/config/`.
- **Precedence (highest → lowest):** (1) Workspace project (CWD → repo root), (2) Declared JSON configs (`skills.json`, `plugins.json`), (3) Global discovery (`~/.gemini/config/`), (4) Built-in customizations (mounted by name), (5) Global declared configs (`agy-customizations/SKILL.md`).
- **Rules (`AGENTS.md` / `GEMINI.md` / `.agents/rules/*.md`):**
  - Standalone `AGENTS.md` and `GEMINI.md` are always active for their directory and subdirectories; optional YAML frontmatter (`description`/`summary`) is parsed without altering content (`docs/rules.md`).
  - Deduplicated by resolved file path per turn (`docs/rules.md`).
  - **Hard budgets:** Per-file cap of **24,000 bytes (24 KB)** (after expanding `@[label](path)` includes, truncated on line boundaries) and an aggregate **20,000-token** `defaultRulesBudget` (over-budget rules demote from inline text to file path pointers; separate from the 20,000-token customization budget shared by skills, workflows, subagents, and MCP tools) (`docs/rules.md`, `https://antigravity.google/docs/rules`).

### 3.2 Skills & JSON Manifests
- **Location & format:** `.agents/skills/<skill_name>/SKILL.md` (with optional `scripts/`, `examples/`, `resources/`, `references/`). YAML frontmatter requires `name` (lowercase hyphenated) and `description` (`docs/skills.md`).
- **Progressive disclosure:** Only `name` and `description` are injected upfront; full `SKILL.md` is loaded on activation (`agy-customizations/SKILL.md`, `docs/skills.md`).
- **Explicit registration (`skills.json`, `plugins.json`):** Supports `entries` (scanned one level deep) and `inherits`, with `include_only` / `exclude` regex filters and workspace-relative / home-relative / absolute paths (`docs/json_configs.md`).

### 3.3 Hooks (`.agents/hooks.json`)
- **Structure:** Top-level JSON object keyed by **hook name** (not `"hooks"` wrapper), each containing optional `"enabled": true|false` and event arrays (`docs/hooks.md`):
  - **Grouped events** (require `{"matcher": "<regex>", "hooks": [...]}`): `PreToolUse`, `PostToolUse`. Tool names are lowercase (`run_command`, `edit_file`, `write_file`, `read_file`, `browser_.*`).
  - **Flat events** (array of handlers directly): `SessionStart`, `PreInvocation`, `PostInvocation`, `Stop`.
- **Handler limits:** Only `type: "command"` is supported (no HTTP or prompt hooks yet); hooks run synchronously (`sh -c` / `cmd /c`) with CWD set to the directory containing `hooks.json` and default 30s timeout (`docs/hooks.md`).
- **I/O contract:** **camelCase** protojson on `stdin` (`conversationId`, `workspacePaths`, `transcriptPath`, `artifactDirectoryPath`, `modelName`, `lastUserInput`, `hookEventName`, `cwd`, plus `toolCall: {id, name, args}` for tool events) and JSON on `stdout` (`docs/hooks.md`).
  - `PreToolUse` stdout: `{"decision": "allow"|"deny"|"ask"|"force_ask", "reason": "...", "permissionOverrides": [...], "overwrite": {...}}` (shallow top-level arg rewrite).
  - `PostToolUse` stdout: `{"overwriteResult": "..."}`.
  - `SessionStart` / `PreInvocation` / `PostInvocation` stdout: `{"injectSteps": [...], "terminationBehavior": ""|"terminate"|"force_continue"}`.
  - `Stop` stdout: `{"decision": "continue", "reason": "..."}` (inspect `continuationActive` boolean to prevent infinite loops).
- **CRITICAL fail-open semantics:** User and workspace `hooks.json` execution errors (non-zero exit code, timeout, invalid JSON) **fail open**. To block a tool call, the hook **must exit `0`** and emit `{"decision": "deny", "reason": "..."}` on `stdout` (`docs/hooks.md`). (Org-required hooks and sandbox refusals remain fail-closed.)

### 3.4 Subagents, Plugins, Permissions, and MCP
- **Subagents:** Programmatic/runtime tool-driven via `define_subagent`, `invoke_subagent` (with workspace modes `inherit`, `branch`, `share`), and `manage_subagents`, plus built-in types (`self`, `research`, `image-generator`) and SDK `SubagentConfig` (`https://antigravity.google/docs/subagents`). Antigravity does **not** auto-discover static `.agents/agents/*.md` files.
- **Plugins:** `.agents/plugins/<name>/` containing `plugin.json` plus optional `hooks.json` (must sit at plugin root for native plugins; `agy plugin install` stages `hooks/hooks.json` only when importing Claude Code `.claude-plugin/plugin.json` or Gemini CLI extensions), `mcp_config.json`, `rules/AGENTS.md`, and `skills/` (`docs/plugins.md`).
- **MCP (`mcp_config.json`):** Configured globally (`~/.gemini/config/mcp_config.json`) or inside a plugin (`plugins/<name>/mcp_config.json`)—no standalone workspace-root `.mcp.json` discovery. Supports **Stdio** (`command`, `args`, `env`) and **Streamable HTTP** (`url`); legacy HTTP+SSE (2024-11-05) is **not** supported (`docs/mcp_servers.md`).
- **Permissions & CLI config:** CLI configured via `~/.gemini/antigravity-cli/settings.json`; enterprise policies via `admin_settings.json` (`antigravity_guide/references/cli.md`, `https://antigravity.google/docs/permissions`).

---

## 4. Cursor Primitives

**Primary sources:**
- Rules & `AGENTS.md`: `https://cursor.com/docs/context/rules`
- Skills: `https://cursor.com/docs/context/skills`
- Subagents: `https://cursor.com/docs/agent/subagents` (and `https://cursor.com/docs/context/subagents`)
- Hooks: `https://cursor.com/docs/agent/hooks`
- Commands: `https://cursor.com/docs/context/commands`
- MCP: `https://cursor.com/docs/context/mcp`

### 4.1 Rules & `AGENTS.md`
- **Project rules (`.cursor/rules/*.mdc` or `.md`):** Markdown with YAML frontmatter controlling injection (`https://cursor.com/docs/context/rules`):
  - `alwaysApply: true` — always injected (overrides `globs`/`description`).
  - `globs: "src/**/*.ts"` — auto-attached when matching files are in context.
  - `description: "..."` — agent-selected dynamically when relevant; otherwise invokable manually via `@-mention`.
- **`AGENTS.md`:** Natively supported as a simpler, frontmatter-free Markdown instruction file at repo root and subdirectories; applies automatically when working in that directory (`https://cursor.com/docs/context/rules`).

### 4.2 Skills & Commands
- **Skills (`SKILL.md`):** Follows the Agent Skills open standard (`SKILL.md` + `scripts/`, `references/`, `assets/`), loaded progressively on demand or via `/skill-name` (`https://cursor.com/docs/context/skills`).
- **Discovery locations:** Natively scans `.cursor/skills/`, **`.agents/skills/`**, and compatible directories such as `.claude/skills/` (plus user-level equivalents `~/.cursor/skills/`, `~/.agents/skills/`) (`https://cursor.com/docs/context/skills`).
- **Commands (`.cursor/commands/`):** User-triggered slash shortcuts mapping directly to prompt templates (`https://cursor.com/docs/context/commands`).

### 4.3 Subagents
- **Locations:** `.cursor/agents/*.md` (project, highest precedence), `~/.cursor/agents/*.md` (user), and natively discovers **`.claude/agents/`** and **`.codex/agents/`** for cross-tool interoperability (`https://cursor.com/docs/agent/subagents`).
- **Format:** Markdown with YAML frontmatter + system prompt body (`https://cursor.com/docs/agent/subagents`):
  - `name`, `description`, `model` (`inherit` or model ID), `readonly: true|false` (enforces read-only auditor boundary), `is_background: true|false` (or `run_in_background` for async background execution).

### 4.4 Hooks & MCP
- **Hooks (`.cursor/hooks.json`, `~/.cursor/hooks.json`, `/etc/cursor/hooks.json`):**
  - Schema requires `"version": 1` and `"hooks": { "<event>": [{ "command": "..." }] }` (`https://cursor.com/docs/agent/hooks`).
  - **camelCase lifecycle events:** Includes `beforeShellExecution`, `afterFileEdit`, `preToolUse`, `postToolUse`, `stop`, etc. (`https://cursor.com/docs/agent/hooks`).
  - **I/O contract:** JSON payload via `stdin`; block via exit code `2` or `stdout` JSON specifying `"permission": "deny"` (or `"permissionDecision": "deny"`) (`https://cursor.com/docs/agent/hooks`).
  - **Third-party compatibility:** Cursor supports compatibility settings to ingest Claude Code hook configurations (`https://cursor.com/docs/agent/hooks`).
- **MCP:** Project-scoped `.cursor/mcp.json` and global `~/.cursor/mcp.json` using standard JSON `mcpServers` (`https://cursor.com/docs/context/mcp`).

---

## 5. OpenAI Codex Primitives

**Primary sources:**
- `AGENTS.md` discovery: `https://developers.openai.com/codex/guides/agents-md`
- Skills: `https://developers.openai.com/codex/skills`
- Subagents / Multi-agent: `https://developers.openai.com/codex/subagents` (and `https://developers.openai.com/codex/multi-agent`)
- Hooks: `https://developers.openai.com/codex/hooks`
- Execution Policy / Rules: `https://developers.openai.com/codex/rules`
- Config & MCP: `https://developers.openai.com/codex/config-reference`, `https://developers.openai.com/codex/mcp`, `https://github.com/openai/codex`

### 5.1 `AGENTS.md` Discovery & Budgets
- **Global scope:** `$CODEX_HOME` (default `~/.codex`): reads `AGENTS.override.md` first, falling back to `AGENTS.md` (first non-empty file wins) (`https://developers.openai.com/codex/guides/agents-md`).
- **Project scope:** Walks from Git root down to CWD, checking per directory in strict precedence order:
  1. `AGENTS.override.md`
  2. `AGENTS.md`
  3. Configured `project_doc_fallback_filenames` (at most **one** file per directory) (`https://developers.openai.com/codex/guides/agents-md`).
- **Merge & cap:** Files concatenate root-to-leaf (closer directories override earlier ones) up to `project_doc_max_bytes` (default **32 KiB** combined); once reached, further files are truncated/omitted (`https://developers.openai.com/codex/guides/agents-md`, `https://github.com/openai/codex`).

### 5.2 Skills (`.agents/skills/`)
- **Locations:** `.agents/skills/<name>/SKILL.md` (project) and `~/.agents/skills/<name>/SKILL.md` (user), conforming to the `agentskills.io` open standard with progressive disclosure (`https://developers.openai.com/codex/skills`, `https://agentskills.io`).
- **Codex extension (`agents/openai.yaml`):** Optional product-specific manifest inside a skill directory declaring tool/MCP dependencies (`dependencies.tools`) and UI metadata (`https://developers.openai.com/codex/skills`).

### 5.3 Subagents (`.codex/agents/*.toml`)
- **Built-in roles:** `default`, `worker`, `explorer` (`https://developers.openai.com/codex/subagents`).
- **Custom subagents:** Defined as **TOML** files in `.codex/agents/*.toml` (not Markdown) with keys `name`, `description`, `developer_instructions`, `model`, `model_reasoning_effort` (`https://developers.openai.com/codex/subagents`).
- **Concurrency & recursion guardrails (`config.toml`):** `[agents]` table enforces `max_threads` (concurrent active threads) and `max_depth` (max recursive nesting depth, root = 0, direct subagents = 1) (`https://developers.openai.com/codex/subagents`).

### 5.4 Hooks, Execpolicy Rules, Config, and MCP
- **Hooks (`.codex/hooks.json` or `[hooks]` in `config.toml`):**
  - Scopes: `/etc/codex/hooks.json` (system), `~/.codex/hooks.json` (user), `.codex/hooks.json` (trusted project) (`https://developers.openai.com/codex/hooks`).
  - **14 PascalCase events:** `SessionStart`, `SessionEnd`, `UserPromptSubmit`, `PreToolUse`, `PermissionRequest`, `PostToolUse`, `PreCompact`, `PostCompact`, `PreModelRequest`, `PostModelRequest`, `SubagentStart`, `SubagentStop`, `Stop`, `Interrupt` (`https://developers.openai.com/codex/hooks`).
  - Handler types: `command`, `mcp_tool` (`https://developers.openai.com/codex/hooks`).
- **Declarative Execpolicy (`.codex/rules/*.rules` / `~/.codex/rules/default.rules`):**
  - Starlark-style `prefix_rule(pattern=[...], decision="allow"|"prompt"|"block", justification="...", match=[...], not_match=[...])` governing commands executed outside the sandbox—uniquely includes inline unit-test cases (`match` / `not_match`) (`https://developers.openai.com/codex/rules`).
- **`config.toml` (`~/.codex/config.toml` / `.codex/config.toml`):**
  - `sandbox_mode`: `read-only` | `workspace-write` | `danger-full-access`.
  - `approval_policy`: `on-request` | `never` | `granular`.
  - **Permission profiles (`[permissions.<profile>.filesystem]` / `.network`)**: Reusable sandbox profiles applicable to commands and MCP servers (`https://developers.openai.com/codex/config-reference`).
  - **MCP (`[mcp_servers.<name>]`):** TOML-configured Stdio or remote MCP servers (can be wrapped with `codex sandbox --permission-profile ...`) (`https://developers.openai.com/codex/mcp`).

---

## 6. Cross-Tool Portability Matrix (`agy` × Claude Code × Cursor × Codex)

### 6.1 Side-by-Side Comparison

| Primitive | Antigravity (`agy`) | Claude Code | Cursor | OpenAI Codex | Native Portability |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Root Instructions** | `AGENTS.md` / `GEMINI.md` (24 KB file / 20k tok cap) | `CLAUDE.md` (native `AGENTS.md` fallback ≥v2.1.277 or `@AGENTS.md`) | `AGENTS.md` | `AGENTS.md` / `AGENTS.override.md` (32 KiB chain cap) | **High (Native + 1-line `CLAUDE.md` shim)** |
| **Scoped / Path Rules** | Subdir `AGENTS.md`; `.agents/rules/*.md` | Subdir `CLAUDE.md`; `.claude/rules/*.md` | Subdir `AGENTS.md`; `.cursor/rules/*.mdc` (`globs`, `alwaysApply`) | Subdir `AGENTS.md` | **Subdir `AGENTS.md` = Native**; glob-matched rules = **Adapter needed** |
| **Skills (`SKILL.md`)** | `.agents/skills/<name>/SKILL.md` | `.claude/skills/<name>/SKILL.md` *(not `.agents/skills/` by default)* | `.agents/skills/` & `.cursor/skills/` & `.claude/skills/` | `.agents/skills/<name>/SKILL.md` (+ optional `agents/openai.yaml`) | **Format = Native (`agentskills.io`)**; path needs `.claude/skills` symlink/mirror |
| **Slash Commands** | Built-in + Skills | Merged into `.claude/skills/` (`.claude/commands/` legacy) | `.cursor/skills/` + `.cursor/commands/` | Skills (`$skill` / `/skills`) | **Converged on Skills (`SKILL.md`)** |
| **Subagents** | Runtime (`define_subagent` / `invoke_subagent`) & SDK; no static `.md` discovery | `.claude/agents/*.md` (YAML frontmatter + prompt) | `.cursor/agents/*.md` (also reads `.claude/agents/` & `.codex/agents/`) | `.codex/agents/*.toml` + `config.toml` `max_threads`/`max_depth` | **Adapter required** (4 formats/mechanisms) |
| **Lifecycle Hooks** | `.agents/hooks.json` (named map; camelCase stdin; exit `0` + JSON `deny`; non-zero **fails open**; `command` only) | `.claude/settings.json` (`"hooks"` map; snake_case stdin; exit `2` stderr or JSON `permissionDecision`; 5 types) | `.cursor/hooks.json` (`version: 1`; camelCase events like `beforeShellExecution`; exit `2` or JSON `deny`; Claude compat) | `.codex/hooks.json` (14 PascalCase events; `command`/`mcp_tool`) + `.codex/rules/*.rules` (`prefix_rule`) | **Adapter required** (core guard scripts portable; wiring manifests + I/O shims tool-specific) |
| **Permissions / Sandbox** | `~/.gemini/antigravity-cli/settings.json`, `admin_settings.json`, `PreToolUse` hooks | `.claude/settings.json` (`deny`→`ask`→`allow` rules + `defaultMode`) | Cursor settings + `.cursor/hooks.json` | `config.toml` (`sandbox_mode`, `approval_policy`, `[permissions.*]`) + `.codex/rules/*.rules` | **Adapter required** |
| **MCP Servers** | `~/.gemini/config/mcp_config.json` or `.agents/plugins/<p>/mcp_config.json` (Stdio & Streamable HTTP only; no SSE) | `.mcp.json` (repo root, JSON `mcpServers`) | `.cursor/mcp.json` (JSON `mcpServers`) | `.codex/config.toml` (TOML `[mcp_servers.*]`) | **Protocol = Native** (Stdio / Streamable HTTP); **4 config files** need generation |
| **Plugin Packaging** | `.agents/plugins/<name>/plugin.json` (`hooks.json` at plugin root) | `.claude-plugin/plugin.json` (`hooks/hooks.json`) | Cursor plugins/rules | Skills + `.codex/` configs | **Tool-specific** (`agy plugin install` can stage Claude plugins) |

### 6.2 Portability Architecture Recommendations for `loop-studio`
1. **Single Canonical Instruction Source (`AGENTS.md`):**
   - Maintain canonical project instructions in root `AGENTS.md` (and subdirectory `AGENTS.md` files for module-scoped guidance).
   - Keep root `AGENTS.md` well under **24 KB** (satisfies Antigravity's 24 KB per-file cap while leaving ample room under Codex's 32 KiB root-to-leaf budget).
   - Commit a minimal `CLAUDE.md` shim containing `@AGENTS.md` so all Claude Code versions (including pre-2.1.277 or repos that add Claude-only notes) load the exact same instructions without drift.
2. **Single Canonical Skill Source (`.agents/skills/`):**
   - Author all skills in `.agents/skills/<name>/SKILL.md` strictly using the `agentskills.io` common frontmatter (`name`, `description`, optional `license`, `compatibility`, `metadata`) plus `scripts/`, `references/`, `assets/`.
   - Bridge Claude Code via a tracked symlink `.claude/skills -> ../.agents/skills` (or a generator/sync step if Windows symlink compatibility is required).
   - Never rely solely on tool-specific frontmatter (`disable-model-invocation`, `context: fork`, `agents/openai.yaml`) for safety-critical gates.
3. **Artifact-First SDLC State (100% Tool-Agnostic):**
   - Store SDLC stage artifacts (`intent.md`, `spec.md`, `plan.md`, `REVIEW.md`, eval fixtures) as plain Git-tracked Markdown/YAML files. Every tool reads and writes them identically with zero vendor lock-in.
4. **Canonical Policy Scripts + Thin Hook/Permission Adapters:**
   - Write every deterministic guardrail (e.g., blocking destructive git commands, protecting `.env`/secrets, enforcing lint/typecheck/evals before stop) as a **tool-agnostic executable script** under a shared directory (e.g., `harness/guards/`).
   - Wrap it with tiny dialect adapters or generated manifests for each tool:
     - `.agents/hooks.json` (Antigravity: translate camelCase `toolCall`, match `run_command`/`edit_file`/`write_file`, **always exit `0`** with `{"decision":"deny"}` because non-zero fails open!)
     - `.claude/settings.json` (Claude Code: snake_case `tool_input`, match `Bash`/`Edit|Write`, exit `2` + stderr or `hookSpecificOutput.permissionDecision`, plus static `permissions.deny`/`ask`/`allow`)
     - `.cursor/hooks.json` (Cursor: `version: 1`, `beforeShellExecution`/`afterFileEdit`/`stop`)
     - `.codex/hooks.json` + `.codex/rules/default.rules` (Codex: `PreToolUse`/`Stop` + Starlark `prefix_rule` with inline `match`/`not_match` tests)
   - Backstop all tool hooks with **Git pre-commit/pre-push hooks and CI checks** so safety invariants hold even if a user runs an unsupported client or disables local hooks.
5. **Canonical Subagent Role Specs + Generated Definitions:**
   - Author agent role specs once (name, purpose, read-only vs. write capability, system prompt) and generate:
     - `.claude/agents/*.md` (consumed natively by **both** Claude Code and Cursor; optionally add `.cursor/agents/*.md` if Cursor-specific `readonly`/`is_background` overrides are needed)
     - `.codex/agents/*.toml` (for Codex)
     - Skill-embedded instructions referencing the canonical role prompt for Antigravity (`define_subagent` / `invoke_subagent`).
6. **Canonical MCP Registry + Generated Configs:**
   - Standardize exclusively on **Stdio** or **Streamable HTTP (`/mcp`)** transports (avoid legacy HTTP+SSE since Antigravity rejects it).
   - Render `.mcp.json` (Claude Code), `.cursor/mcp.json` (Cursor), `.codex/config.toml` `[mcp_servers]` (Codex), and `.agents/plugins/<harness>/mcp_config.json` (Antigravity) from one source of truth.
