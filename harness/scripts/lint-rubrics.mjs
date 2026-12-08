import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import addFormats from "ajv-formats";
import Ajv2020 from "ajv/dist/2020.js";
import { REPO_ROOT, readYaml, relPath, walkFiles } from "./lib.mjs";

export function lintRubrics(root = REPO_ROOT) {
  const errors = [];
  const warnings = [];
  const lensesDir = path.join(root, "lenses");
  const schemaPath = path.join(lensesDir, "lens-review.schema.yaml");

  if (!fs.existsSync(schemaPath)) {
    return { errors: ["Missing lenses/lens-review.schema.yaml"], warnings };
  }

  const schema = readYaml(schemaPath);
  const ajv = new Ajv2020({ allErrors: true, strict: false });
  addFormats(ajv);
  const validate = ajv.compile(schema);

  const allFiles = walkFiles(lensesDir);
  const nonYaml = allFiles.filter((f) => !f.endsWith(".yaml") && !f.endsWith(".yml"));
  for (const f of nonYaml) {
    errors.push(
      `${relPath(f, root)}: non-YAML file inside lenses/ (prompts and agent templates belong in harness/prompts/ or harness/agents/)`,
    );
  }

  const phases = new Map();
  const targets = new Map();
  const lenses = new Map();
  const axes = new Map();
  let triage = null;

  for (const file of allFiles) {
    if (!file.endsWith(".yaml") && !file.endsWith(".yml")) continue;
    const base = path.basename(file);
    if (base === "lens-review.schema.yaml" || base.endsWith(".example.yaml")) continue;

    let doc;
    try {
      doc = readYaml(file);
    } catch (err) {
      errors.push(`${relPath(file, root)}: invalid YAML (${err.message})`);
      continue;
    }

    if (!validate(doc)) {
      const detail = (validate.errors || [])
        .slice(0, 3)
        .map((e) => `${e.instancePath || "/"} ${e.message}`)
        .join("; ");
      errors.push(`${relPath(file, root)}: schema validation failed (${detail})`);
      continue;
    }

    if (base.startsWith("phase-")) {
      phases.set(doc.id, { file: relPath(file, root), doc });
    } else if (base.startsWith("target-")) {
      const expectedId = base.replace(/^target-/, "").replace(/\.ya?ml$/, "");
      if (doc.id !== expectedId) {
        errors.push(
          `${relPath(file, root)}: target id '${doc.id}' does not match filename '${expectedId}'`,
        );
      }
      targets.set(doc.id, { file: relPath(file, root), doc });
    } else if (base.startsWith("lens-")) {
      const expectedId = base.replace(/^lens-/, "").replace(/\.ya?ml$/, "");
      if (doc.id !== expectedId) {
        errors.push(
          `${relPath(file, root)}: lens id '${doc.id}' does not match filename '${expectedId}'`,
        );
      }
      lenses.set(doc.id, { file: relPath(file, root), doc });
    } else if (base.startsWith("axis-")) {
      axes.set(doc.id, { file: relPath(file, root), doc });
    } else if (base === "triage.yaml") {
      triage = { file: relPath(file, root), doc };
    }
  }

  // Referential integrity: phases -> lenses & targets
  const referencedLenses = new Set();
  for (const [phaseId, { file, doc }] of phases) {
    for (const lid of doc.lenses || []) {
      referencedLenses.add(lid);
      if (!lenses.has(lid)) {
        errors.push(`${file}: phase '${phaseId}' references missing lens '${lid}'`);
      }
    }
    for (const tid of doc.targets || []) {
      if (!targets.has(tid)) {
        errors.push(`${file}: phase '${phaseId}' references missing target '${tid}'`);
      }
    }
  }

  // Referential integrity: targets -> lenses
  for (const [targetId, { file, doc }] of targets) {
    for (const lid of doc.lenses || []) {
      referencedLenses.add(lid);
      if (!lenses.has(lid)) {
        errors.push(`${file}: target '${targetId}' references missing lens '${lid}'`);
      }
    }
  }

  // Orphan lenses check
  for (const [lensId, { file }] of lenses) {
    if (!referencedLenses.has(lensId)) {
      errors.push(`${file}: orphan lens '${lensId}' is not attached to any phase or target`);
    }
  }

  // Triage referential integrity
  if (!triage) {
    errors.push("Missing lenses/triage.yaml");
  } else {
    const dispositionKeys = new Set((triage.doc.dispositions || []).map((d) => d.key));
    for (const axisId of triage.doc.axes || []) {
      if (!axes.has(axisId)) {
        errors.push(`${triage.file}: references missing axis '${axisId}'`);
      }
    }
    for (const [idx, rule] of (triage.doc.routing_rules || []).entries()) {
      if (!dispositionKeys.has(rule.disposition)) {
        errors.push(
          `${triage.file}: routing_rules[${idx}] uses unknown disposition '${rule.disposition}'`,
        );
      }
      for (const [axisId, values] of Object.entries(rule.when || {})) {
        const axis = axes.get(axisId);
        if (!axis) {
          errors.push(`${triage.file}: routing_rules[${idx}] uses unknown axis '${axisId}'`);
          continue;
        }
        const allowed = new Set((axis.doc.values || []).map((v) => v.key));
        for (const val of values) {
          if (!allowed.has(val)) {
            errors.push(
              `${triage.file}: routing_rules[${idx}] axis '${axisId}' uses unknown value '${val}'`,
            );
          }
        }
      }
    }
  }

  // Cross-check loop.yaml targets match lenses/target-*.yaml 1:1
  const loopPath = path.join(root, "loop.yaml");
  if (fs.existsSync(loopPath)) {
    const loopDoc = readYaml(loopPath);
    const loopTargetIds = new Set((loopDoc.targets || []).map((t) => t.id));
    for (const tid of loopTargetIds) {
      if (!targets.has(tid)) {
        errors.push(`loop.yaml: target '${tid}' has no matching lenses/target-${tid}.yaml`);
      }
    }
    for (const tid of targets.keys()) {
      if (!loopTargetIds.has(tid)) {
        errors.push(`lenses/target-${tid}.yaml: target '${tid}' is missing from loop.yaml`);
      }
    }
  }

  return { errors, warnings };
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  const { errors, warnings } = lintRubrics();
  for (const w of warnings) console.warn(`[warn] ${w}`);
  for (const e of errors) console.error(`[error] ${e}`);
  if (errors.length > 0) {
    console.error(`lint:rubrics failed with ${errors.length} error(s).`);
    process.exit(1);
  }
  console.log("lint:rubrics passed.");
}
