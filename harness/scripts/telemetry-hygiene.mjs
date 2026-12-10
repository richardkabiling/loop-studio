import Ajv from "ajv";
import addFormats from "ajv-formats";

export const HYGIENE_EXIT_CODE = 3;

export const DEFAULT_TELEMETRY_CONFIG = {
  schema_version: "1.0",
  canonical_precedence: "issue_first",
  queue_dir: ".loop-studio/publish-queue",
  pending_prs_dir: ".loop-studio/pending-prs",
  max_telemetry_comment_bytes: 16384,
  max_evidence_comment_bytes: 24576,
  ticket_filing_policy: {
    epic_after_intent_approval: true,
    work_items_after_plan_approval: true,
  },
};

/**
 * Canonical secret patterns shared between `lint-secrets.mjs` and outbound
 * GitHub telemetry/evidence hygiene checks.
 */
export const CANONICAL_SECRET_PATTERNS = [
  {
    id: "secret_private_key_header",
    name: "Private key header",
    re: /-----BEGIN (RSA |EC |DSA |OPENSSH )?PRIVATE KEY-----/,
  },
  {
    id: "secret_github_token",
    name: "GitHub token",
    re: /\bgh[pousr]_[A-Za-z0-9_]{30,}\b/,
  },
  {
    id: "secret_github_fine_grained_token",
    name: "GitHub fine-grained token",
    re: /\bgithub_pat_[A-Za-z0-9_]{20,}\b/,
  },
  {
    id: "secret_aws_access_key",
    name: "AWS access key",
    re: /\bAKIA[0-9A-Z]{16}\b/,
  },
  {
    id: "secret_provider_api_key_assignment",
    name: "Generic API key assignment",
    re: /\b(OPENAI|ANTHROPIC|GEMINI|TYPESAFE)_API_KEY\s*=\s*["']?[A-Za-z0-9_-]{20,}/,
  },
];

/**
 * Extended secret patterns applied specifically to outbound GitHub telemetry
 * and PR review evidence payloads (`AC-010`).
 */
export const TELEMETRY_SECRET_PATTERNS = [
  ...CANONICAL_SECRET_PATTERNS,
  {
    id: "secret_bearer_token",
    name: "Bearer token",
    re: /\bBearer\s+[A-Za-z0-9._~+/=-]{20,}\b/i,
  },
  {
    id: "secret_jwt_token",
    name: "JWT token",
    re: /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/,
  },
  {
    id: "secret_generic_credential_assignment",
    name: "Generic secret/token assignment",
    re: /\b[A-Za-z0-9_]*(?:API_KEY|SECRET_KEY|ACCESS_TOKEN|AUTH_TOKEN|PRIVATE_TOKEN|CLIENT_SECRET|PASSWORD|TOKEN)\s*[:=]\s*["']?[A-Za-z0-9._+/=-]{16,}["']?/i,
  },
  {
    id: "secret_provider_key_prefix",
    name: "Provider API key prefix",
    re: /\b(?:sk-(?:proj-|ant-)?[A-Za-z0-9_-]{20,}|AIza[0-9A-Za-z_-]{35})\b/,
  },
];

const LOCAL_PATH_PATTERNS = [
  {
    id: "local_user_path_unix",
    name: "Machine-local Unix user path",
    re: /(?:^|[\s"'`(,=])\/(?:home|Users)\/[A-Za-z0-9._-]+\//,
  },
  {
    id: "local_user_path_windows",
    name: "Machine-local Windows user path",
    re: /(?:^|[\s"'`(,=])[A-Za-z]:(?:\\{1,2}|\/)Users(?:\\{1,2}|\/)[A-Za-z0-9._-]+(?:\\{1,2}|\/)/,
  },
];

const RAW_DIFF_PATTERNS = [
  {
    id: "raw_diff_header",
    name: "Raw unified diff header",
    re: /(?:^|\n)diff --git a\/\S+ b\/\S+/m,
  },
  {
    id: "raw_diff_hunk",
    name: "Raw unified diff hunk",
    re: /(?:^|\n)@@ -\d+(?:,\d+)? \+\d+(?:,\d+)? @@/m,
  },
];

const JSONL_TRACE_LINE_RE =
  /^\s*\{.*"timestamp"\s*:.*"(?:answers|latencyMs|decisions?|usage|probabilities)"\s*:.*\}\s*$/;

function containsRawJsonlTrace(text) {
  if (!text.includes("\n")) return false;
  let consecutive = 0;
  for (const line of text.split(/\r?\n/)) {
    if (JSONL_TRACE_LINE_RE.test(line)) {
      consecutive += 1;
      if (consecutive >= 3) return true;
    } else if (line.trim().length > 0) {
      consecutive = 0;
    }
  }
  return false;
}

/**
 * Scan a single string value and push non-echoed violations.
 *
 * @param {string} value
 * @param {string} field
 * @param {Array<{ field: string; rule: string; category: string; detail: string }>} violations
 */
function scanStringValue(value, field, violations) {
  for (const pat of TELEMETRY_SECRET_PATTERNS) {
    if (pat.re.test(value)) {
      violations.push({
        field,
        rule: pat.id,
        category: "secret",
        detail: `Matched prohibited secret pattern: ${pat.name}`,
      });
    }
  }
  for (const pat of LOCAL_PATH_PATTERNS) {
    if (pat.re.test(value)) {
      violations.push({
        field,
        rule: pat.id,
        category: "local_path",
        detail: `Matched prohibited path pattern: ${pat.name} (use repo-relative paths only)`,
      });
    }
  }
  for (const pat of RAW_DIFF_PATTERNS) {
    if (pat.re.test(value)) {
      violations.push({
        field,
        rule: pat.id,
        category: "bulk_dump",
        detail: `Matched prohibited bulk dump pattern: ${pat.name}`,
      });
    }
  }
  if (containsRawJsonlTrace(value)) {
    violations.push({
      field,
      rule: "raw_jsonl_trace_dump",
      category: "bulk_dump",
      detail: "Matched prohibited raw JSONL trace dump",
    });
  }
}

function walkPayloadStrings(value, field, violations, seen) {
  if (typeof value === "string") {
    scanStringValue(value, field, violations);
    return;
  }
  if (!value || typeof value !== "object") return;
  if (seen.has(value)) return;
  seen.add(value);

  if (Array.isArray(value)) {
    value.forEach((item, idx) => {
      walkPayloadStrings(item, `${field}[${idx}]`, violations, seen);
    });
    return;
  }

  for (const [key, child] of Object.entries(value)) {
    const childPath = field ? `${field}.${key}` : key;
    walkPayloadStrings(child, childPath, violations, seen);
  }
}

/**
 * Fail-closed payload hygiene check (`AC-010`).
 * Never echoes matched secret values or sensitive substrings in diagnostics.
 *
 * @param {unknown} payload
 * @param {{ renderedMarkdown?: string | null; kind?: "telemetry" | "evidence"; maxBytes?: number }} [opts]
 * @returns {{ ok: boolean; exitCode: number; byteLength: number; maxBytes: number; violations: Array<{ field: string; rule: string; category: string; detail: string }> }}
 */
export function scanPayloadForHygiene(
  payload,
  { renderedMarkdown = null, kind = "telemetry", maxBytes } = {},
) {
  const effectiveMaxBytes =
    typeof maxBytes === "number" && maxBytes > 0
      ? maxBytes
      : kind === "evidence"
        ? DEFAULT_TELEMETRY_CONFIG.max_evidence_comment_bytes
        : DEFAULT_TELEMETRY_CONFIG.max_telemetry_comment_bytes;

  /** @type {Array<{ field: string; rule: string; category: string; detail: string }>} */
  const violations = [];
  const seen = new Set();

  if (payload !== undefined && payload !== null) {
    walkPayloadStrings(payload, "", violations, seen);
  }

  if (typeof renderedMarkdown === "string") {
    const existingRules = new Set(violations.map((v) => v.rule));
    /** @type {Array<{ field: string; rule: string; category: string; detail: string }>} */
    const mdViolations = [];
    scanStringValue(renderedMarkdown, "rendered_markdown", mdViolations);
    for (const v of mdViolations) {
      if (!existingRules.has(v.rule)) {
        violations.push(v);
      }
    }
  }

  const serializedForSize =
    typeof renderedMarkdown === "string"
      ? renderedMarkdown
      : typeof payload === "string"
        ? payload
        : JSON.stringify(payload ?? "");
  const byteLength = Buffer.byteLength(serializedForSize, "utf8");
  if (byteLength > effectiveMaxBytes) {
    violations.push({
      field: typeof renderedMarkdown === "string" ? "rendered_markdown" : "payload",
      rule: "max_comment_bytes_exceeded",
      category: "size_cap",
      detail: `Payload size ${byteLength} bytes exceeds configured cap of ${effectiveMaxBytes} bytes`,
    });
  }

  return {
    ok: violations.length === 0,
    exitCode: violations.length === 0 ? 0 : HYGIENE_EXIT_CODE,
    byteLength,
    maxBytes: effectiveMaxBytes,
    violations,
  };
}

const THREE_STATE_INT = {
  anyOf: [{ type: "integer", minimum: 0 }, { const: "n/a" }, { type: "null" }],
};

const THREE_STATE_NUMBER = {
  anyOf: [{ type: "number", minimum: 0 }, { const: "n/a" }, { type: "null" }],
};

const THREE_STATE_STRING = {
  anyOf: [{ type: "string" }, { type: "null" }],
};

const THREE_STATE_STRING_ARRAY = {
  anyOf: [{ type: "array", items: { type: "string" } }, { const: "n/a" }, { type: "null" }],
};

const DISPOSITION_COUNTS_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["fix", "verify", "escalate", "defer", "drop"],
  properties: {
    fix: { type: "integer", minimum: 0 },
    verify: { type: "integer", minimum: 0 },
    escalate: { type: "integer", minimum: 0 },
    defer: { type: "integer", minimum: 0 },
    drop: { type: "integer", minimum: 0 },
  },
};

const DISTRIBUTED_GATE_SCHEMA = {
  anyOf: [
    { type: "null" },
    {
      type: "object",
      additionalProperties: false,
      required: [
        "findings_collected",
        "dispositions",
        "cycles_used",
        "open_items",
        "deferred_items",
        "exit_reason",
      ],
      properties: {
        findings_collected: { type: "integer", minimum: 0 },
        dispositions: DISPOSITION_COUNTS_SCHEMA,
        cycles_used: {
          type: "object",
          additionalProperties: false,
          required: ["ci_retries", "review_cycles", "total_pushes"],
          properties: {
            ci_retries: { type: "integer", minimum: 0 },
            review_cycles: { type: "integer", minimum: 0 },
            total_pushes: { type: "integer", minimum: 0 },
          },
        },
        open_items: {
          anyOf: [
            { type: "integer", minimum: 0 },
            { type: "array", items: { type: "string" } },
          ],
        },
        deferred_items: {
          anyOf: [
            { type: "integer", minimum: 0 },
            { type: "array", items: { type: "string" } },
          ],
        },
        exit_reason: { anyOf: [{ type: "string", minLength: 1 }, { type: "null" }] },
      },
    },
  ],
};

const GUARD_OUTCOME_SCHEMA = {
  anyOf: [
    { const: "n/a" },
    { type: "null" },
    {
      type: "object",
      additionalProperties: false,
      required: ["verdict", "model", "latency_ms", "fallback_reason"],
      properties: {
        verdict: { type: "string", minLength: 1 },
        model: { anyOf: [{ type: "string" }, { type: "null" }] },
        latency_ms: { anyOf: [{ type: "number", minimum: 0 }, { type: "null" }] },
        fallback_reason: { anyOf: [{ type: "string" }, { type: "null" }] },
      },
    },
  ],
};

/**
 * JSON Schema for Loop Studio Telemetry Record v1 (`schema_version: "1.0"`).
 */
export const TELEMETRY_SCHEMA_V1 = {
  type: "object",
  additionalProperties: false,
  required: [
    "schema_version",
    "milestone_id",
    "timestamp",
    "epic_id",
    "slug",
    "phase",
    "gate",
    "tier",
    "target",
    "work_item_id",
    "canonical_target",
    "links",
    "environment",
    "deterministic_checks",
    "lens_review",
    "triage",
    "system1_guards",
    "timing_and_usage",
    "deferred_items",
    "approval",
  ],
  properties: {
    schema_version: { const: "1.0" },
    milestone_id: { type: "string", minLength: 1 },
    timestamp: { type: "string", format: "date-time" },
    epic_id: THREE_STATE_STRING,
    slug: THREE_STATE_STRING,
    phase: { enum: ["intent", "design", "plan", "build", "improve"] },
    gate: { enum: ["local", "distributed"] },
    tier: { enum: ["routine", "expedited", "standard", "emergency"] },
    target: THREE_STATE_STRING,
    work_item_id: THREE_STATE_STRING,
    canonical_target: {
      type: "object",
      additionalProperties: false,
      required: ["kind", "number"],
      properties: {
        kind: { enum: ["issue", "pr"] },
        number: { type: "integer", minimum: 1 },
      },
    },
    links: {
      type: "object",
      additionalProperties: false,
      required: ["artifact_path", "pr_number", "commit_sha"],
      properties: {
        artifact_path: THREE_STATE_STRING,
        pr_number: { anyOf: [{ type: "integer", minimum: 1 }, { type: "null" }] },
        commit_sha: THREE_STATE_STRING,
      },
    },
    environment: {
      type: "object",
      additionalProperties: false,
      required: ["tool", "models"],
      properties: {
        tool: THREE_STATE_STRING,
        models: {
          type: "object",
          additionalProperties: false,
          required: ["session", "reviewers", "triage"],
          properties: {
            session: THREE_STATE_STRING,
            reviewers: THREE_STATE_STRING_ARRAY,
            triage: THREE_STATE_STRING,
          },
        },
      },
    },
    deterministic_checks: {
      anyOf: [
        { const: "n/a" },
        {
          type: "object",
          additionalProperties: false,
          required: ["status", "commands", "retries"],
          properties: {
            status: { enum: ["pass", "fail", "n/a", null] },
            commands: THREE_STATE_STRING_ARRAY,
            retries: THREE_STATE_INT,
            unavailable_reason: THREE_STATE_STRING,
          },
        },
      ],
    },
    lens_review: {
      anyOf: [
        { const: "n/a" },
        {
          type: "object",
          additionalProperties: false,
          required: ["rounds_used", "lenses", "reviewer_models", "findings_total"],
          properties: {
            rounds_used: THREE_STATE_INT,
            lenses: THREE_STATE_STRING_ARRAY,
            reviewer_models: THREE_STATE_STRING_ARRAY,
            findings_total: THREE_STATE_INT,
            unavailable_reason: THREE_STATE_STRING,
          },
        },
      ],
    },
    triage: {
      anyOf: [
        { const: "n/a" },
        {
          type: "object",
          additionalProperties: false,
          required: [
            "mode",
            "jev_model",
            "jev_settled",
            "sys2_judged",
            "avg_latency_ms",
            "warnings",
            "fallback_reason",
            "dispositions",
          ],
          properties: {
            mode: { enum: ["primary", "shadow", "system2-only", "n/a", null] },
            jev_model: THREE_STATE_STRING,
            jev_settled: THREE_STATE_INT,
            sys2_judged: THREE_STATE_INT,
            avg_latency_ms: THREE_STATE_NUMBER,
            warnings: THREE_STATE_INT,
            fallback_reason: THREE_STATE_STRING,
            dispositions: {
              anyOf: [{ const: "n/a" }, { type: "null" }, DISPOSITION_COUNTS_SCHEMA],
            },
            unavailable_reason: THREE_STATE_STRING,
          },
        },
      ],
    },
    system1_guards: {
      anyOf: [
        { const: "n/a" },
        {
          type: "object",
          additionalProperties: false,
          required: ["tier_check", "proportionality_guard", "test_guard"],
          properties: {
            tier_check: GUARD_OUTCOME_SCHEMA,
            proportionality_guard: GUARD_OUTCOME_SCHEMA,
            test_guard: GUARD_OUTCOME_SCHEMA,
          },
        },
      ],
    },
    timing_and_usage: {
      type: "object",
      additionalProperties: false,
      required: ["duration_ms", "input_tokens", "output_tokens"],
      properties: {
        duration_ms: THREE_STATE_NUMBER,
        input_tokens: THREE_STATE_INT,
        output_tokens: THREE_STATE_INT,
        unavailable_reason: THREE_STATE_STRING,
      },
    },
    deferred_items: {
      type: "array",
      items: { type: "string" },
    },
    approval: {
      type: "object",
      additionalProperties: false,
      required: ["status", "gate", "timestamp"],
      properties: {
        status: {
          enum: ["approved", "approved_with_pr", "merged", "pr_opened", "plan_authorized"],
        },
        gate: { enum: ["local", "distributed"] },
        timestamp: { anyOf: [{ type: "string", format: "date-time" }, { type: "null" }] },
      },
    },
    distributed_gate: DISTRIBUTED_GATE_SCHEMA,
  },
};

const ajv = new Ajv({ allErrors: true });
addFormats(ajv);
const compiledTelemetryValidator = ajv.compile(TELEMETRY_SCHEMA_V1);

/**
 * Validate a telemetry v1 record against `TELEMETRY_SCHEMA_V1`.
 *
 * @param {unknown} record
 * @returns {{ ok: boolean; errors: string[] }}
 */
export function validateTelemetryRecord(record) {
  const valid = compiledTelemetryValidator(record);
  if (valid) return { ok: true, errors: [] };
  const errors = (compiledTelemetryValidator.errors || []).map((err) => {
    const loc = err.instancePath || "(root)";
    return `${loc}: ${err.message || "schema violation"}`;
  });
  return { ok: false, errors };
}
