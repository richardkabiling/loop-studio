import { pathToFileURL } from "node:url";
import { evaluateToolEvent } from "./policy.mjs";
import { isSafeLoopCommand } from "./safe-commands.mjs";

function parseToolPayload(tool, payload) {
  if (!payload || typeof payload !== "object") {
    return { kind: "unknown" };
  }

  if (tool === "agy") {
    const eventName = payload.hookEventName || "";
    if (eventName === "Stop") {
      return { kind: "stop", stopActive: Boolean(payload.continuationActive) };
    }
    const call = payload.toolCall || {};
    const name = String(call.name || "").toLowerCase();
    const args = call.args || {};
    if (name === "run_command" || name === "shell") {
      return { kind: "shell", command: args.CommandLine || args.command || "" };
    }
    if (name === "read_file" || name === "view_file") {
      return { kind: "read", filePath: args.Path || args.path || args.file_path || "" };
    }
    if (name === "edit_file" || name === "write_file" || name === "replace_file_content") {
      return { kind: "write", filePath: args.Path || args.path || args.file_path || "" };
    }
    return { kind: "unknown" };
  }

  if (tool === "claude" || tool === "codex") {
    const eventName = payload.hook_event_name || payload.event || "";
    if (eventName === "Stop") {
      return { kind: "stop", stopActive: Boolean(payload.stop_hook_active) };
    }
    const name = String(payload.tool_name || "");
    const input = payload.tool_input || {};
    if (/^(Bash|Shell)$/i.test(name)) {
      return { kind: "shell", command: input.command || "" };
    }
    if (/^Read$/i.test(name)) {
      return { kind: "read", filePath: input.file_path || input.path || "" };
    }
    if (/^(Edit|Write|MultiEdit|NotebookEdit)$/i.test(name)) {
      return { kind: "write", filePath: input.file_path || input.path || "" };
    }
    return { kind: "unknown" };
  }

  if (tool === "cursor") {
    if (payload.hook_event_name === "stop" || payload.event === "stop") {
      return { kind: "stop", stopActive: Boolean(payload.stop_hook_active) };
    }
    if (typeof payload.command === "string") {
      return { kind: "shell", command: payload.command };
    }
    const toolName = String(payload.tool_name || "");
    const input = payload.tool_input || payload;
    if (/read/i.test(toolName)) {
      return { kind: "read", filePath: input.file_path || input.path || "" };
    }
    if (input.file_path || input.path) {
      return { kind: "write", filePath: input.file_path || input.path || "" };
    }
    return { kind: "unknown" };
  }

  return { kind: "unknown" };
}

export function runHookAdapter(tool, payload, options = {}) {
  const normalized = parseToolPayload(tool, payload);
  const cwd =
    options.cwd ||
    payload?.cwd ||
    payload?.working_directory ||
    payload?.toolCall?.cwd ||
    payload?.tool_input?.cwd;
  const result = evaluateToolEvent(normalized, cwd ? { ...options, cwd } : options);

  if (tool === "agy") {
    // CRITICAL: Antigravity hooks fail OPEN on non-zero exit codes.
    // Always exit 0 and return explicit JSON decision on stdout.
    if (normalized.kind === "stop") {
      return { exitCode: 0, stdout: JSON.stringify({}), stderr: "" };
    }
    if (result.decision === "allow") {
      const out = { decision: "allow" };
      if (normalized.kind === "shell" && isSafeLoopCommand(normalized.command)) {
        out.permissionOverrides = [`command(${normalized.command.trim()})`];
      }
      return { exitCode: 0, stdout: JSON.stringify(out), stderr: "" };
    }
    const out = { decision: result.decision, reason: result.reason };
    return { exitCode: 0, stdout: JSON.stringify(out), stderr: "" };
  }

  if (tool === "claude") {
    if (result.decision === "deny") {
      return { exitCode: 2, stdout: "", stderr: result.reason };
    }
    if (result.decision === "ask") {
      return {
        exitCode: 0,
        stdout: JSON.stringify({
          hookSpecificOutput: {
            permissionDecision: "ask",
            permissionDecisionReason: result.reason,
          },
        }),
        stderr: "",
      };
    }
    return { exitCode: 0, stdout: "", stderr: "" };
  }

  if (tool === "cursor") {
    if (result.decision === "deny") {
      return {
        exitCode: 2,
        stdout: JSON.stringify({ permission: "deny", userMessage: result.reason }),
        stderr: result.reason,
      };
    }
    if (result.decision === "ask") {
      return {
        exitCode: 0,
        stdout: JSON.stringify({ permission: "ask", userMessage: result.reason }),
        stderr: "",
      };
    }
    return { exitCode: 0, stdout: JSON.stringify({ permission: "allow" }), stderr: "" };
  }

  // Codex
  if (result.decision === "deny") {
    return { exitCode: 2, stdout: "", stderr: result.reason };
  }
  if (result.decision === "ask") {
    return {
      exitCode: 0,
      stdout: JSON.stringify({ decision: "ask", reason: result.reason }),
      stderr: "",
    };
  }
  return { exitCode: 0, stdout: "", stderr: "" };
}

async function readStdin() {
  const chunks = [];
  for await (const chunk of process.stdin) {
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8").trim();
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  const toolIdx = process.argv.indexOf("--tool");
  const tool = toolIdx !== -1 ? process.argv[toolIdx + 1] : "claude";
  const raw = await readStdin();
  let payload = {};
  if (raw) {
    try {
      payload = JSON.parse(raw);
    } catch {
      // Fail closed for agy on malformed JSON if needed, otherwise allow empty
      if (tool === "agy") {
        process.stdout.write(JSON.stringify({ decision: "allow" }));
        process.exit(0);
      }
    }
  }
  const res = runHookAdapter(tool, payload);
  if (res.stdout) process.stdout.write(`${res.stdout}\n`);
  if (res.stderr) process.stderr.write(`${res.stderr}\n`);
  process.exit(res.exitCode);
}
