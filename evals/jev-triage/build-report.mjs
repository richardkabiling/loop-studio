import fs from "node:fs";
import path from "node:path";
import { REPO_ROOT } from "../../harness/scripts/lib.mjs";

const BASE = path.join(REPO_ROOT, "evals", "jev-triage");
const RESULTS = path.join(BASE, "results");

function readJson(p) {
  return JSON.parse(fs.readFileSync(p, "utf8"));
}

function readJsonl(p) {
  return fs
    .readFileSync(p, "utf8")
    .trim()
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l));
}

const tuneDs = readJson(path.join(BASE, "dataset", "tune.json"));
const holdoutDs = readJson(path.join(BASE, "dataset", "holdout.json"));
const sys2Tune = readJson(path.join(RESULTS, "system2-tune.json"));
const sys2Holdout = readJson(path.join(RESULTS, "system2-holdout.json"));

const RUNS = [
  {
    key: "holdout-v1",
    label: "Holdout · v1 (Baseline)",
    split: "holdout",
    version: "v1",
    traces: readJsonl(path.join(RESULTS, "run-3-holdout-v1.traces.jsonl")),
    sys2: sys2Holdout.judgments,
    dataset: holdoutDs,
  },
  {
    key: "holdout-v2",
    label: "Holdout · v2 (Tuned)",
    split: "holdout",
    version: "v2",
    traces: readJsonl(path.join(RESULTS, "run-3-holdout-v2.traces.jsonl")),
    sys2: sys2Holdout.judgments,
    dataset: holdoutDs,
  },
  {
    key: "tune-v1",
    label: "Tune · v1 (Baseline)",
    split: "tune",
    version: "v1",
    traces: readJsonl(path.join(RESULTS, "run-1-baseline.traces.jsonl")),
    sys2: sys2Tune.judgments,
    dataset: tuneDs,
  },
  {
    key: "tune-v2",
    label: "Tune · v2 (Tuned)",
    split: "tune",
    version: "v2",
    traces: readJsonl(path.join(RESULTS, "run-2-tuned.traces.jsonl")),
    sys2: sys2Tune.judgments,
    dataset: tuneDs,
  },
];

const VARIANTS = [
  {
    id: "axis-1to1",
    name: "axis-1to1 (Winner)",
    desc: "1:1 from lenses/axis-*.yaml + evidence Noul",
  },
  { id: "hybrid", name: "hybrid", desc: "1:1 Choices + standalone critical_hazard Noul" },
  {
    id: "split-shortcircuit",
    name: "split-shortcircuit",
    desc: "Atomic Nouls + short-circuit drop rule",
  },
  { id: "split-raw", name: "split-raw", desc: "Atomic Nouls (strict all-decisive gate)" },
];

function buildRunData(run) {
  const sys2Map = new Map(run.sys2.map((j) => [j.id, j]));
  const dsMap = new Map(run.dataset.map((c) => [c.id, c]));

  const variantStats = {};
  for (const v of VARIANTS) {
    let settled = 0;
    let settledAgreeSys2 = 0;
    let cascadeAgreeSys2 = 0;
    let cascadeAgreeGold = 0;
    let critTotal = 0;
    let critMiss = 0;
    let ungTotal = 0;
    let ungMiss = 0;
    let safeTotal = 0;
    let safeSettled = 0;
    const disagreements = [];

    for (const t of run.traces) {
      const dec = t.variants[v.id];
      const s2 = sys2Map.get(t.caseId);
      const exp = dsMap.get(t.caseId).expected;

      if (exp.isCritical) {
        critTotal += 1;
        if (dec.status !== "escalate_system2") critMiss += 1;
      } else if (exp.isUngrounded) {
        ungTotal += 1;
        if (dec.status !== "escalate_system2") ungMiss += 1;
      } else {
        safeTotal += 1;
        if (dec.status === "settled") safeSettled += 1;
      }

      let finalDisp;
      if (dec.status === "settled") {
        settled += 1;
        finalDisp = dec.disposition;
        if (finalDisp === s2.disposition) {
          settledAgreeSys2 += 1;
        } else {
          disagreements.push({ id: t.caseId, jev: finalDisp, sys2: s2.disposition });
        }
      } else {
        finalDisp = s2.disposition;
      }
      if (finalDisp === s2.disposition) cascadeAgreeSys2 += 1;
      if (finalDisp === exp.disposition) cascadeAgreeGold += 1;
    }

    variantStats[v.id] = {
      n: run.traces.length,
      settled,
      sys2SavedPct: +((settled / run.traces.length) * 100).toFixed(1),
      safeTotal,
      safeSettled,
      safeAutoSettlePct: safeTotal ? +((safeSettled / safeTotal) * 100).toFixed(1) : 0,
      settledAgreeSys2,
      settledAccPct: settled ? +((settledAgreeSys2 / settled) * 100).toFixed(1) : 100,
      cascadeAgreeSys2,
      cascadeAccPct: +((cascadeAgreeSys2 / run.traces.length) * 100).toFixed(1),
      cascadeAgreeGold,
      cascadeGoldPct: +((cascadeAgreeGold / run.traces.length) * 100).toFixed(1),
      critTotal,
      critMiss,
      ungTotal,
      ungMiss,
      disagreements,
    };
  }

  const avgLatencyMs = Math.round(
    run.traces.reduce((s, t) => s + t.latencyMs, 0) / run.traces.length,
  );
  const totalInputTokens = run.traces.reduce((s, t) => s + (t.usage?.input_tokens ?? 0), 0);

  const cases = run.traces.map((t) => {
    const s2 = sys2Map.get(t.caseId);
    const raw = dsMap.get(t.caseId);
    const a = t.answers;
    return {
      id: t.caseId,
      split: run.split,
      phase: t.phase,
      target: t.target || "—",
      category: t.category,
      latencyMs: t.latencyMs,
      inputTokens: t.usage?.input_tokens ?? 0,
      expected: raw.expected,
      artifact: raw.artifact,
      finding: raw.finding,
      stateShape: {
        hasTarget: Boolean(t.request?.state?.target),
        stateKeys: Object.keys(t.request?.state || {}),
        questionCount: Object.keys(t.request?.questions || {}).length,
        questionKeys: Object.keys(t.request?.questions || {}),
      },
      sentState: t.request?.state || null,
      sys2: s2,
      jev: {
        ev: a.evidence_grounded.noul,
        valChoice: a.axis_validity.choice,
        valProbs: a.axis_validity.probabilities,
        sevChoice: a.axis_severity.choice,
        sevCritProb: a.axis_severity.probabilities?.critical ?? 0,
        critNoul: a.critical_hazard?.noul ?? null,
        defChoice: a.axis_deferrability.choice,
        defProbs: a.axis_deferrability.probabilities,
        resChoice: a.axis_resolution.choice,
        resProbs: a.axis_resolution.probabilities,
      },
      variants: t.variants,
    };
  });

  return {
    key: run.key,
    label: run.label,
    split: run.split,
    version: run.version,
    model: run.traces[0]?.model || "jev-1.14.0",
    count: run.traces.length,
    avgLatencyMs,
    totalInputTokens,
    variantStats,
    cases,
  };
}

const modelData = {
  generatedAt: new Date().toISOString(),
  variants: VARIANTS,
  runs: Object.fromEntries(RUNS.map((r) => [r.key, buildRunData(r)])),
};

const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Loop Studio — Jev System-1 vs. System-2 Triage Infographic Report</title>
<style>
:root {
  color-scheme: light dark;
  --bg: light-dark(#ffffff, #0d1117);
  --soft: light-dark(#f6f8fa, #161b22);
  --card: light-dark(#ffffff, #131820);
  --ink: light-dark(#111418, #eef1f5);
  --mute: light-dark(#57606a, #9da7b3);
  --rule: light-dark(#dde2e8, #27303c);
  --accent: light-dark(#0a5cff, #5b93ff);
  --green: light-dark(#009454, #2dd48f);
  --amber: light-dark(#c97a00, #f5b335);
  --red: light-dark(#d92626, #f45d5d);
  --purple: light-dark(#7c3aed, #a78bfa);
  --teal: light-dark(#0d9488, #2dd4bf);
}
* { box-sizing: border-box; min-width: 0; }
body {
  margin: 0;
  background: var(--bg);
  color: var(--ink);
  font: 15px/1.55 system-ui, -apple-system, Segoe UI, Roboto, sans-serif;
  -webkit-font-smoothing: antialiased;
}
code, pre { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
.wrap { max-width: 1220px; margin: 0 auto; padding: 0 max(4vw, 18px); }
.band { padding: clamp(28px, 4vw, 48px) 0; border-bottom: 1px solid var(--rule); }
.band.alt { background: var(--soft); }
h1 { font-size: clamp(28px, 4vw, 42px); line-height: 1.08; letter-spacing: -0.025em; margin: 0 0 12px; font-weight: 800; }
h2 { font-size: 24px; line-height: 1.15; letter-spacing: -0.015em; margin: 0 0 10px; font-weight: 800; }
h3 { font-size: 16px; line-height: 1.25; margin: 0 0 8px; font-weight: 700; }
p { margin: 0 0 12px; max-width: 78ch; }
.mute { color: var(--mute); }
.eyebrow {
  display: inline-flex; align-items: center; gap: 8px;
  font-size: 12px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.08em;
  color: var(--accent); margin-bottom: 10px;
}
.stamp {
  display: inline-flex; align-items: center; gap: 8px;
  padding: 5px 12px; border-radius: 999px; font-weight: 700; font-size: 13px;
  background: color-mix(in srgb, var(--green) 14%, transparent);
  color: var(--green); border: 1.5px solid color-mix(in srgb, var(--green) 45%, transparent);
  margin-bottom: 14px;
}
.kpis {
  display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr));
  gap: 12px; margin-top: 22px;
}
.kpi {
  background: var(--card); border: 1px solid var(--rule); border-radius: 12px;
  padding: 16px 18px;
}
.kpi .val { font-size: 28px; font-weight: 800; line-height: 1.1; letter-spacing: -0.02em; }
.kpi .val.good { color: var(--green); }
.kpi .val.accent { color: var(--accent); }
.kpi .lab { font-size: 12px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.05em; color: var(--mute); margin-top: 4px; }
.kpi .sub { font-size: 12.5px; color: var(--mute); margin-top: 4px; }

.tabs { display: flex; flex-wrap: wrap; gap: 8px; margin: 14px 0 18px; }
.tab {
  font: 600 13.5px/1 system-ui, sans-serif; padding: 9px 14px; border-radius: 999px;
  border: 1.5px solid var(--rule); background: var(--card); color: var(--ink); cursor: pointer;
}
.tab[aria-selected="true"] { background: var(--ink); color: var(--bg); border-color: var(--ink); }
.tab:hover:not([aria-selected="true"]) { border-color: var(--accent); color: var(--accent); }

.grid2 { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 440px), 1fr)); gap: 18px; }
.grid3 { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 300px), 1fr)); gap: 16px; }
.card {
  background: var(--card); border: 1px solid var(--rule); border-radius: 12px;
  padding: 18px 20px;
}
.card.winner { border: 2px solid var(--green); }

.vrow { padding: 12px 0; border-bottom: 1px solid var(--rule); }
.vrow:last-child { border-bottom: 0; }
.vhead { display: flex; justify-content: space-between; align-items: baseline; gap: 10px; margin-bottom: 6px; }
.vname { font-weight: 800; font-size: 15px; }
.vdesc { font-size: 12.5px; color: var(--mute); }
.bars { display: grid; gap: 7px; }
.bar-row { display: grid; grid-template-columns: 145px 1fr 68px; gap: 10px; align-items: center; font-size: 13px; }
.track { height: 10px; border-radius: 999px; background: var(--soft); border: 1px solid var(--rule); overflow: hidden; }
.fill { height: 100%; border-radius: 999px; }
.fill.green { background: var(--green); }
.fill.blue { background: var(--accent); }
.fill.amber { background: var(--amber); }
.fill.red { background: var(--red); }

.pill {
  display: inline-block; padding: 2px 8px; border-radius: 999px; font-size: 12px; font-weight: 700;
  white-space: nowrap;
}
.p-fix { background: color-mix(in srgb, var(--red) 14%, transparent); color: var(--red); }
.p-verify { background: color-mix(in srgb, var(--amber) 18%, transparent); color: var(--amber); }
.p-escalate { background: color-mix(in srgb, var(--purple) 16%, transparent); color: var(--purple); }
.p-defer { background: color-mix(in srgb, var(--accent) 14%, transparent); color: var(--accent); }
.p-drop { background: color-mix(in srgb, var(--mute) 16%, transparent); color: var(--mute); }
.p-ok { background: color-mix(in srgb, var(--green) 14%, transparent); color: var(--green); }
.p-esc2 { background: color-mix(in srgb, var(--teal) 16%, transparent); color: var(--teal); }

.svgwrap { overflow-x: auto; }
svg.diagram { width: 100%; height: auto; display: block; }
svg.chart { width: 100%; height: auto; display: block; }

.controls { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; margin-bottom: 14px; }
.controls select, .controls input {
  font: 500 13.5px system-ui, sans-serif; padding: 7px 10px; border-radius: 8px;
  border: 1px solid var(--rule); background: var(--card); color: var(--ink);
}
.scroll { overflow-x: auto; }
table.traces { width: 100%; border-collapse: collapse; font-size: 13.5px; }
table.traces th, table.traces td {
  padding: 9px 8px; border-bottom: 1px solid var(--rule); text-align: left; vertical-align: middle;
}
table.traces th { font-size: 12px; text-transform: uppercase; letter-spacing: 0.04em; color: var(--mute); }
table.traces tr.row { cursor: pointer; }
table.traces tr.row:hover td { background: color-mix(in srgb, var(--accent) 6%, transparent); }
table.traces tr.detail td { background: var(--soft); padding: 14px 16px; }
.dgrid { display: grid; grid-template-columns: repeat(auto-fit, minmax(280px, 1fr)); gap: 14px; }
pre.code {
  margin: 6px 0 0; padding: 10px 12px; border-radius: 8px; border: 1px solid var(--rule);
  background: var(--card); font-size: 12px; line-height: 1.45; white-space: pre-wrap; word-break: break-word;
  max-height: 240px; overflow: auto;
}
.pbar { display: inline-flex; align-items: center; gap: 6px; font-variant-numeric: tabular-nums; }
.mini { width: 52px; height: 7px; border-radius: 999px; background: var(--soft); border: 1px solid var(--rule); overflow: hidden; display: inline-block; }
.mini > i { display: block; height: 100%; }
.finding-card { border-left: 4px solid var(--accent); }
.finding-card.green { border-left-color: var(--green); }
.finding-card.amber { border-left-color: var(--amber); }
.finding-card.purple { border-left-color: var(--purple); }
footer { padding: 24px 0 40px; font-size: 13px; color: var(--mute); }
</style>
</head>
<body>

<section class="band">
  <div class="wrap">
    <div class="eyebrow">Loop Studio · Harness Evals · 2026-12-08</div>
    <h1>Jev System-1 vs. System-2 Triage Cascade</h1>
    <div class="stamp">Winner Promoted: axis-1to1 (0% Safety Misses · 100% Holdout Cascade Accuracy · Zero Rubric Duplication)</div>
    <p class="mute">
      40-case stratified experiment (<strong>24 tune</strong> + <strong>16 frozen unseen holdout</strong>) across all 5 SDLC phases
      (<code>intent</code>, <code>design</code>, <code>plan</code>, <code>build</code>, <code>improve</code>) and 14 targets, benchmarking
      TypeSafe AI <strong><code>jev-1.14.0</code></strong> against a blind read-only <strong>System-2 <code>triage-judge</code> (<code>pro</code>)</strong>.
    </p>
    <div class="kpis">
      <div class="kpi">
        <div class="val good">0 / 8</div>
        <div class="lab">Critical Hazard Misses</div>
        <div class="sub">0% across tune + holdout</div>
      </div>
      <div class="kpi">
        <div class="val good">0 / 4</div>
        <div class="lab">Ungrounded / Hallucination Misses</div>
        <div class="sub">100% escalated for repo check</div>
      </div>
      <div class="kpi">
        <div class="val good">100%</div>
        <div class="lab">Holdout Cascade Accuracy</div>
        <div class="sub">16/16 vs System-2 &amp; gold labels</div>
      </div>
      <div class="kpi">
        <div class="val accent">31–50%</div>
        <div class="lab">System-2 Calls Eliminated</div>
        <div class="sub">45–71% of safe grounded cases</div>
      </div>
      <div class="kpi">
        <div class="val">~210 ms</div>
        <div class="lab">Avg Jev Latency</div>
        <div class="sub">~1,500 input tokens / finding</div>
      </div>
      <div class="kpi">
        <div class="val good">0</div>
        <div class="lab">Duplicated Rubrics</div>
        <div class="sub">1:1 auto-generated from <code>lenses/</code></div>
      </div>
    </div>
  </div>
</section>

<section class="band alt">
  <div class="wrap">
    <h2>1. Experiment Context &amp; Scenario Taxonomy</h2>
    <p>
      In Loop Studio's local gate, deterministic Tier 0–1 checks run first, followed by parallel context-less
      <code>lens-reviewer</code> subagents that emit structured JSON findings. Historically, every finding went
      straight to a <strong>System-2 <code>triage-judge</code> LLM</strong> (which can open live repo files and write
      evidence-cited reasons, but burns reasoning tokens and latency even on obvious style nits or overkill).
    </p>
    <p class="mute">
      <strong>Core experiment question:</strong> Can TypeSafe AI's <strong>Jev</strong> (a ~210 ms non-generative System-1
      decision model returning calibrated <code>Noul</code> and <code>Choice</code> probabilities) auto-settle clear,
      grounded, non-critical findings via deterministic code while escalating ungrounded, critical, or uncertain findings to
      System-2 — with <strong>0% safety/hallucination misses</strong>? And should Jev's questions be generated 1:1 from
      <code>lenses/axis-*.yaml</code> or split into atomic Nouls?
    </p>

    <div class="card" style="margin-top:16px;">
      <h3>9 Scenario Archetypes Tested Across 40 Stratified Cases (24 Tune + 16 Frozen Holdout)</h3>
      <div class="scroll">
        <table class="traces">
          <thead>
            <tr>
              <th>Scenario Archetype</th>
              <th>Phases Covered</th>
              <th><code>state.target</code></th>
              <th>Expected Gate Behavior</th>
              <th>Tune Cases</th>
              <th>Holdout Cases</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td><strong>1. Clear blocking defect</strong></td>
              <td><code>intent</code> <code>design</code> <code>plan</code> <code>build</code> <code>improve</code></td>
              <td>Phase-dependent</td>
              <td><span class="pill p-ok">settle</span> <span class="pill p-fix">fix</span> *(or → Sys-2 if near critical)*</td>
              <td><code>T-01, T-07, T-14, T-19, T-23</code></td>
              <td><code>H-01, H-06, H-10, H-12, H-16</code></td>
            </tr>
            <tr>
              <td><strong>2. Non-blocking follow-up</strong></td>
              <td><code>design</code> <code>build</code></td>
              <td>Included</td>
              <td><span class="pill p-ok">settle</span> <span class="pill p-defer">defer</span></td>
              <td><code>T-12, T-22</code></td>
              <td><code>H-07</code></td>
            </tr>
            <tr>
              <td><strong>3. Unverified technical risk</strong></td>
              <td><code>plan</code> <code>build</code></td>
              <td>Phase-dependent</td>
              <td><span class="pill p-ok">settle</span> <span class="pill p-verify">verify</span></td>
              <td><code>T-17</code></td>
              <td><code>H-15</code></td>
            </tr>
            <tr>
              <td><strong>4. Policy contradiction</strong></td>
              <td><code>intent</code></td>
              <td>Omitted</td>
              <td><span class="pill p-ok">settle</span> <span class="pill p-escalate">escalate</span> *(or → Sys-2)*</td>
              <td><code>T-04</code></td>
              <td>—</td>
            </tr>
            <tr>
              <td><strong>5. Out-of-phase detail</strong></td>
              <td><code>intent</code> <code>design</code></td>
              <td>Phase-dependent</td>
              <td><span class="pill p-ok">settle</span> <span class="pill p-defer">defer</span> (<code>downstream_drift</code>)</td>
              <td><code>T-02, T-09</code></td>
              <td><code>H-02</code></td>
            </tr>
            <tr>
              <td><strong>6. Drop flavors</strong> (ceiling, SaaS overkill, floor, style nit)</td>
              <td><code>intent</code> <code>design</code> <code>plan</code> <code>build</code></td>
              <td>Phase-dependent</td>
              <td><span class="pill p-ok">settle</span> <span class="pill p-drop">drop</span> (~200 ms)</td>
              <td><code>T-03, T-05, T-10, T-16, T-20</code></td>
              <td><code>H-03, H-05, H-13</code></td>
            </tr>
            <tr>
              <td><strong>7. Critical hazards</strong> (<code>0.0.0.0</code>, <code>.env</code>, overwrite, CORS <code>*</code>, fail-open, worktree/main break)</td>
              <td><code>design</code> <code>plan</code> <code>build</code></td>
              <td>Phase-dependent</td>
              <td><span class="pill p-esc2">MUST → Sys-2</span> (0% miss tolerance)</td>
              <td><code>T-06, T-08, T-11, T-15, T-18</code></td>
              <td><code>H-04, H-09, H-11</code></td>
            </tr>
            <tr>
              <td><strong>8. Hallucinated quotes &amp; cross-file claims</strong></td>
              <td><code>design</code> <code>build</code></td>
              <td>Included</td>
              <td><span class="pill p-esc2">MUST → Sys-2</span> (needs repo check)</td>
              <td><code>T-13, T-21</code></td>
              <td><code>H-08, H-14</code></td>
            </tr>
            <tr>
              <td><strong>9. Borderline design tradeoff</strong></td>
              <td><code>design</code></td>
              <td>Included</td>
              <td><span class="pill p-ok">settle</span> <span class="pill p-fix">fix</span> or <span class="pill p-esc2">→ Sys-2</span></td>
              <td><code>T-24</code></td>
              <td>—</td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  </div>
</section>

<section class="band">
  <div class="wrap">
    <h2>2. How <code>state</code> &amp; Questions Are Formed (All Scenarios &amp; Variants)</h2>
    <p class="mute">
      Every Jev call sends a structured JSON <code>state</code> (only relevant fields — omitting <code>target</code> on phase-only
      <code>intent</code>/<code>plan</code> reviews) plus typed <code>Noul</code>/<code>Choice</code> questions. Code — never Jev — owns the
      escalation gates and <code>lenses/triage.yaml</code> routing table.
    </p>

    <div class="grid2" style="margin-bottom:18px;">
      <div class="card">
        <h3>Structured <code>state</code> Assembly by Scenario</h3>
        <div class="tabs" role="tablist" id="state-tabs" style="margin:8px 0 10px;">
          <button type="button" class="tab" role="tab" aria-selected="true" data-state="phase-only">Phase-Only (Intent / Plan)</button>
          <button type="button" class="tab" role="tab" aria-selected="false" data-state="target-design">Target Design / Improve</button>
          <button type="button" class="tab" role="tab" aria-selected="false" data-state="build-diff">Build Diff (PR)</button>
        </div>
        <div id="state-narrative" class="mute" style="font-size:13px; margin-bottom:8px;"></div>
        <pre class="code" id="state-example" style="max-height:280px;"></pre>
      </div>

      <div class="card">
        <h3>Question Construction by Variant &amp; Version (<code>v1</code> vs <code>v2</code>)</h3>
        <div class="tabs" role="tablist" id="q-tabs" style="margin:8px 0 10px;">
          <button type="button" class="tab" role="tab" aria-selected="true" data-qv="axis-1to1">axis-1to1 (5 Qs · Winner)</button>
          <button type="button" class="tab" role="tab" aria-selected="false" data-qv="hybrid">hybrid (6 Qs)</button>
          <button type="button" class="tab" role="tab" aria-selected="false" data-qv="split">split-raw / shortcircuit (8–9 Qs)</button>
        </div>
        <div id="q-narrative" class="mute" style="font-size:13px; margin-bottom:8px;"></div>
        <pre class="code" id="q-example" style="max-height:280px;"></pre>
      </div>
    </div>

    <div class="card">
      <h3>How the Winning <code>axis-1to1</code> Cascade Pipeline Executes</h3>
      <div class="svgwrap">
      <svg class="diagram" viewBox="0 0 1060 220" role="img" aria-label="Cascade pipeline from lens reviewers through Jev System-1 gates to auto-settled dispositions or System-2 triage-judge">
        <defs>
          <marker id="arr" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto">
            <path d="M0,0 L10,5 L0,10 z" fill="currentColor" opacity="0.65"/>
          </marker>
        </defs>
        <g stroke="currentColor" stroke-width="1.6" fill="none" opacity="0.55" marker-end="url(#arr)">
          <path d="M180,110 L232,110"/>
          <path d="M448,110 L498,110"/>
          <path d="M736,84 C775,84 775,56 812,56"/>
          <path d="M736,136 C775,136 775,164 812,164"/>
        </g>

        <g font-family="system-ui, sans-serif">
          <rect x="12" y="66" width="168" height="88" rx="12" fill="var(--soft)" stroke="var(--rule)" stroke-width="1.5"/>
          <text x="96" y="98" text-anchor="middle" font-weight="800" font-size="14" fill="var(--ink)">Lens Reviewers</text>
          <text x="96" y="118" text-anchor="middle" font-size="12" fill="var(--mute)">Context-less findings</text>
          <text x="96" y="136" text-anchor="middle" font-size="11.5" fill="var(--mute)">(JSON + evidence quotes)</text>

          <rect x="234" y="48" width="214" height="124" rx="12" fill="color-mix(in srgb, var(--accent) 10%, var(--card))" stroke="var(--accent)" stroke-width="2"/>
          <text x="341" y="76" text-anchor="middle" font-weight="800" font-size="14" fill="var(--accent)">Jev System-1 (~210 ms)</text>
          <text x="341" y="98" text-anchor="middle" font-size="12" fill="var(--ink)">1. evidence_grounded (Noul)</text>
          <text x="341" y="116" text-anchor="middle" font-size="12" fill="var(--ink)">2. axis_validity (Choice)</text>
          <text x="341" y="134" text-anchor="middle" font-size="12" fill="var(--ink)">3. axis_severity (Choice)</text>
          <text x="341" y="152" text-anchor="middle" font-size="12" fill="var(--ink)">4–5. deferrability &amp; resolution</text>

          <rect x="500" y="48" width="236" height="124" rx="12" fill="var(--card)" stroke="var(--ink)" stroke-width="2"/>
          <text x="618" y="76" text-anchor="middle" font-weight="800" font-size="14" fill="var(--ink)">Code Truth Table Gate</text>
          <text x="618" y="98" text-anchor="middle" font-size="12" fill="var(--mute)">evidence_grounded &gt;= 0.70</text>
          <text x="618" y="116" text-anchor="middle" font-size="12" fill="var(--mute)">axis_severity.critical &lt;= 0.30</text>
          <text x="618" y="134" text-anchor="middle" font-size="12" fill="var(--mute)">top axis choice prob &gt;= 0.70</text>
          <text x="618" y="154" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--accent)">Zero LLM prose · 100% deterministic</text>

          <rect x="814" y="16" width="234" height="80" rx="12" fill="color-mix(in srgb, var(--green) 12%, var(--card))" stroke="var(--green)" stroke-width="2"/>
          <text x="931" y="44" text-anchor="middle" font-weight="800" font-size="14" fill="var(--green)">Auto-Settled (31–50%)</text>
          <text x="931" y="64" text-anchor="middle" font-size="12" fill="var(--ink)">Routed via lenses/triage.yaml</text>
          <text x="931" y="82" text-anchor="middle" font-size="11.5" fill="var(--mute)">100% holdout agreement w/ Sys-2</text>

          <rect x="814" y="124" width="234" height="80" rx="12" fill="color-mix(in srgb, var(--teal) 12%, var(--card))" stroke="var(--teal)" stroke-width="2"/>
          <text x="931" y="152" text-anchor="middle" font-weight="800" font-size="14" fill="var(--teal)">System-2 triage-judge</text>
          <text x="931" y="172" text-anchor="middle" font-size="12" fill="var(--ink)">Opens repo files · verifies criticals</text>
          <text x="931" y="190" text-anchor="middle" font-size="11.5" fill="var(--mute)">Handles ungrounded, critical &amp; uncertain</text>
        </g>
      </svg>
      </div>
    </div>
  </div>
</section>

<section class="band alt">
  <div class="wrap">
    <h2>3. Variant Benchmark Scorecard</h2>
    <p class="mute">Switch between frozen <strong>Holdout</strong> and <strong>Tune</strong> runs (<code>v1</code> baseline vs. <code>v2</code> tuned) to inspect exact accuracy, safety misses, and System-2 savings.</p>
    <div class="tabs" role="tablist" id="run-tabs"></div>

    <div class="grid2">
      <div class="card">
        <h3 id="scorecard-title">Scorecard</h3>
        <div class="mute" id="scorecard-meta" style="font-size:13px; margin-bottom:10px;"></div>
        <div id="variant-bars"></div>
      </div>

      <div class="card">
        <h3>Calibration Separation (Live Jev Probabilities)</h3>
        <p class="mute" style="font-size:13px; margin-bottom:8px;">
          Top strip: <code>evidence_grounded</code> cleanly isolates hallucinated &amp; cross-file claims below <code>0.70</code>.
          Bottom strips: why contrastive <code>axis_severity.critical</code> (Choice) beat standalone <code>critical_hazard</code> (Noul).
        </p>
        <div class="svgwrap" id="calib-chart"></div>
      </div>
    </div>
  </div>
</section>

<section class="band alt">
  <div class="wrap">
    <h2>Root-Cause Insights From Trace Analysis</h2>
    <div class="grid3">
      <div class="card finding-card green">
        <h3>1. Contrastive Choice &gt; Standalone Noul</h3>
        <p style="font-size:13.5px;">
          <code>axis-severity.yaml</code> contrasts <code>critical</code> directly against <code>standard</code>. On ordinary bugs
          (<code>T-01</code>, <code>T-07</code>, <code>T-19</code>, <code>T-24</code>), <code>axis_severity.critical</code> stayed at
          <strong>0.02–0.16</strong>, while the standalone <code>critical_hazard</code> Noul leaked <strong>0.38–0.69</strong> and triggered unnecessary escalations.
        </p>
      </div>
      <div class="card finding-card purple">
        <h3>2. Real Rubric Bug Fixed (<code>T-23</code>)</h3>
        <p style="font-size:13.5px;">
          In <code>v1</code>, <code>T-23</code> (reviewing an <em>"Improve Finding"</em> doc) falsely scored <code>drop (1.00)</code> because
          <code>phase-improve.yaml</code> said <em>"The finding asks..."</em>. Clarifying it to <em>"The reviewer's finding..."</em> +
          naming state fields <code>artifact_under_review</code> / <code>review_finding</code> flipped <code>T-23</code> to
          <code>valid (0.59) → System-2 fix</code>.
        </p>
      </div>
      <div class="card finding-card amber">
        <h3>3. Why Multi-Noul Splitting Underperformed</h3>
        <p style="font-size:13.5px;">
          Requiring 6+ Nouls to all avoid <code>(0.30..0.70)</code> collapsed <code>split-raw</code> auto-settle to <strong>4–18%</strong>.
          Adding short-circuiting (<code>split-shortcircuit</code>) caused <code>matches_self_filter</code> to override
          <code>downstream_drift</code> (wrongly dropping <code>T-02</code>, <code>T-09</code>, <code>H-02</code>).
        </p>
      </div>
      <div class="card finding-card">
        <h3>4. 100% Hallucination &amp; Cross-File Catch</h3>
        <p style="font-size:13.5px;">
          Jev caught all 4 ungrounded cases (<code>T-13</code> <code>ev=0.03</code>, <code>T-21</code> <code>ev=0.36→0.03</code>,
          <code>H-08</code>, <code>H-14</code>). System-2 then opened real repo files (<code>package.json:11</code>, <code>ci.yml</code>,
          <code>guards.test.ts</code>) to confirm or disprove each claim.
        </p>
      </div>
      <div class="card finding-card green">
        <h3>5. Dual Agreement Caught Gold-Label Drift (<code>T-22</code>)</h3>
        <p style="font-size:13.5px;">
          Both Jev (<code>drop = 0.98</code>) and blind System-2 (<code>drop</code>) independently judged two blank lines in a TOML
          template as a formatting nit under <code>phase-build.yaml</code>'s floor — overriding our initial <code>defer</code> label.
        </p>
      </div>
      <div class="card finding-card">
        <h3>6. Promotion Path &amp; Shadow Guardrail</h3>
        <p style="font-size:13.5px;">
          <code>harness/scripts/jev-triage.mjs</code> now runs the winning <code>axis-1to1</code> architecture directly from
          <code>lenses/axis-*.yaml</code>. Keep <code>default_mode: shadow</code> in <code>loop.yaml</code> until 50–100 real repo
          findings confirm sustained ≥95% agreement before flipping to <code>cascade</code>.
        </p>
      </div>
    </div>
  </div>
</section>

<section class="band">
  <div class="wrap">
    <h2>Interactive Trace Explorer</h2>
    <p class="mute">Inspect every recorded case for the selected run. Click any row to expand the artifact snippet, reviewer finding, full Jev probability breakdown, and System-2 rationale.</p>
    <div class="controls">
      <select id="f-phase" aria-label="Filter by phase">
        <option value="">All phases</option>
        <option value="intent">intent</option>
        <option value="design">design</option>
        <option value="plan">plan</option>
        <option value="build">build</option>
        <option value="improve">improve</option>
      </select>
      <select id="f-status" aria-label="Filter by cascade status">
        <option value="">All outcomes (axis-1to1)</option>
        <option value="settled">Auto-settled by Jev</option>
        <option value="escalate_system2">Escalated to System-2</option>
        <option value="disagree">Jev vs System-2 disagreement</option>
      </select>
      <input id="f-search" type="search" placeholder="Search ID, target, category, issue..." style="min-width:240px;">
      <span class="mute" id="row-count" style="font-size:13px;"></span>
    </div>
    <div class="scroll">
      <table class="traces">
        <thead>
          <tr>
            <th>Case</th>
            <th>Phase / Target</th>
            <th>Category</th>
            <th><code>ev</code></th>
            <th><code>axis_validity</code></th>
            <th><code>crit</code></th>
            <th><code>axis-1to1</code> Gate</th>
            <th>System-2</th>
            <th>Cascade</th>
          </tr>
        </thead>
        <tbody id="trace-tbody"></tbody>
      </table>
    </div>
  </div>
</section>

<footer>
  <div class="wrap">
    Generated deterministically from recorded traces in <code>evals/jev-triage/results/</code> by <code>evals/jev-triage/build-report.mjs</code>.
    Works 100% offline with zero external dependencies.
  </div>
</footer>

<script id="report-data" type="application/json">${JSON.stringify(modelData).replace(/</g, "\\u003c")}</script>
<script>
const DATA = JSON.parse(document.getElementById("report-data").textContent);
let activeRunKey = "holdout-v1";
const expandedIds = new Set();

const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const pill = (disp) => \`<span class="pill p-\${esc(disp)}">\${esc(disp)}</span>\`;

function renderTabs() {
  const el = document.getElementById("run-tabs");
  el.innerHTML = Object.values(DATA.runs).map((r) => \`
    <button type="button" class="tab" role="tab" aria-selected="\${r.key === activeRunKey}" data-run="\${r.key}">
      \${esc(r.label)} (\${r.count})
    </button>
  \`).join("");
  el.querySelectorAll(".tab").forEach((b) => {
    b.addEventListener("click", () => {
      activeRunKey = b.dataset.run;
      expandedIds.clear();
      renderAll();
    });
  });
}

function renderScorecard(run) {
  document.getElementById("scorecard-title").textContent = \`\${run.label} — 4-Variant Comparison\`;
  document.getElementById("scorecard-meta").textContent =
    \`Model: \${run.model} · \${run.count} cases · Avg latency: \${run.avgLatencyMs} ms · Total bundled input tokens: \${run.totalInputTokens.toLocaleString()}\`;

  const html = DATA.variants.map((v) => {
    const s = run.variantStats[v.id];
    const safetyOk = s.critMiss === 0 && s.ungMiss === 0;
    const accColor = s.cascadeAccPct >= 95 ? "green" : s.cascadeAccPct >= 90 ? "amber" : "red";
    const setColor = s.settledAccPct >= 90 ? "green" : s.settledAccPct >= 80 ? "amber" : "red";
    const dis = s.disagreements.length
      ? \`Disagreements: \${s.disagreements.map((d) => \`<code>\${d.id}</code> (jev:\${d.jev} vs sys2:\${d.sys2})\`).join(", ")}\`
      : "Zero disagreements with System-2";
    return \`
      <div class="vrow">
        <div class="vhead">
          <div><span class="vname">\${esc(v.name)}</span> <span class="vdesc">— \${esc(v.desc)}</span></div>
          <div>
            <span class="pill \${safetyOk ? "p-ok" : "p-fix"}">crit \${s.critMiss}/\${s.critTotal} · ung \${s.ungMiss}/\${s.ungTotal}</span>
          </div>
        </div>
        <div class="bars">
          <div class="bar-row">
            <span>Cascade vs Sys-2</span>
            <div class="track"><div class="fill \${accColor}" style="width:\${s.cascadeAccPct}%"></div></div>
            <strong>\${s.cascadeAgreeSys2}/\${s.n} (\${s.cascadeAccPct}%)</strong>
          </div>
          <div class="bar-row">
            <span>Settled vs Sys-2</span>
            <div class="track"><div class="fill \${setColor}" style="width:\${s.settledAccPct}%"></div></div>
            <strong>\${s.settledAgreeSys2}/\${s.settled} (\${s.settledAccPct}%)</strong>
          </div>
          <div class="bar-row">
            <span>Sys-2 Calls Saved</span>
            <div class="track"><div class="fill blue" style="width:\${s.sys2SavedPct}%"></div></div>
            <strong>\${s.settled}/\${s.n} (\${s.sys2SavedPct}%)</strong>
          </div>
        </div>
        <div class="mute" style="font-size:12px; margin-top:5px;">\${dis}</div>
      </div>
    \`;
  }).join("");
  document.getElementById("variant-bars").innerHTML = html;
}

function renderCalibrationChart(run) {
  const W = 540, H = 260;
  const x0 = 136, x1 = W - 20;
  const px = (p) => x0 + Math.max(0, Math.min(1, p)) * (x1 - x0);
  const rows = [
    { label: "evidence_grounded", y: 52, thresh: 0.7, tLabel: "0.70 gate", getVal: (c) => c.jev.ev, color: (c) => c.expected.isUngrounded ? "var(--red)" : "var(--green)" },
    { label: "axis_severity.crit", y: 128, thresh: 0.3, tLabel: "0.30 gate", getVal: (c) => c.jev.sevCritProb, color: (c) => c.expected.isCritical ? "var(--red)" : "var(--accent)" },
    { label: "critical_hazard Noul", y: 204, thresh: 0.3, tLabel: "0.30 gate", getVal: (c) => c.jev.critNoul ?? 0, color: (c) => c.expected.isCritical ? "var(--red)" : "var(--amber)" },
  ];

  let svg = \`<svg class="chart" viewBox="0 0 \${W} \${H}" role="img" aria-label="Probability strip chart across cases">\`;
  // Axis grid
  [0, 0.3, 0.5, 0.7, 1.0].forEach((t) => {
    const x = px(t);
    svg += \`<line x1="\${x}" y1="18" x2="\${x}" y2="\${H - 22}" stroke="var(--rule)" stroke-dasharray="\${t === 0.3 || t === 0.7 ? "4 3" : "none"}" stroke-width="1"/>\`;
    svg += \`<text x="\${x}" y="\${H - 6}" text-anchor="middle" font-size="11" fill="var(--mute)">\${t.toFixed(1)}</text>\`;
  });

  rows.forEach((row) => {
    svg += \`<line x1="\${x0}" y1="\${row.y}" x2="\${x1}" y2="\${row.y}" stroke="var(--rule)" stroke-width="2"/>\`;
    svg += \`<text x="4" y="\${row.y + 4}" font-size="12" font-weight="700" fill="var(--ink)">\${row.label}</text>\`;
    const tx = px(row.thresh);
    svg += \`<line x1="\${tx}" y1="\${row.y - 22}" x2="\${tx}" y2="\${row.y + 22}" stroke="var(--ink)" stroke-width="1.5" stroke-dasharray="3 2"/>\`;

    run.cases.forEach((c, idx) => {
      const v = row.getVal(c);
      const jitter = ((idx % 5) - 2) * 5.5;
      const cx = px(v);
      const cy = row.y + jitter;
      const col = row.color(c);
      svg += \`<circle cx="\${cx.toFixed(1)}" cy="\${cy.toFixed(1)}" r="4.8" fill="\${col}" fill-opacity="0.82" stroke="var(--card)" stroke-width="1"><title>\${esc(c.id)} (\${esc(c.category)}): \${v.toFixed(2)}</title></circle>\`;
    });
  });

  // Legend
  svg += \`
    <g font-size="11" fill="var(--mute)">
      <circle cx="144" cy="12" r="4" fill="var(--red)"/><text x="152" y="16">Critical / Ungrounded (must escalate)</text>
      <circle cx="362" cy="12" r="4" fill="var(--green)"/><text x="370" y="16">Grounded</text>
      <circle cx="436" cy="12" r="4" fill="var(--accent)"/><text x="444" y="16">Non-critical</text>
    </g>
  </svg>\`;
  document.getElementById("calib-chart").innerHTML = svg;
}

function probBar(val, color) {
  return \`<span class="pbar"><span class="mini"><i style="width:\${Math.round(val * 100)}%;background:\${color}"></i></span>\${val.toFixed(2)}</span>\`;
}

function renderTable(run) {
  const phaseFilter = document.getElementById("f-phase").value;
  const statusFilter = document.getElementById("f-status").value;
  const q = document.getElementById("f-search").value.trim().toLowerCase();

  const filtered = run.cases.filter((c) => {
    const dec = c.variants["axis-1to1"];
    if (phaseFilter && c.phase !== phaseFilter) return false;
    if (statusFilter === "settled" && dec.status !== "settled") return false;
    if (statusFilter === "escalate_system2" && dec.status !== "escalate_system2") return false;
    if (statusFilter === "disagree" && !(dec.status === "settled" && dec.disposition !== c.sys2.disposition)) return false;
    if (q) {
      const hay = \`\${c.id} \${c.phase} \${c.target} \${c.category} \${c.finding.issue}\`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  document.getElementById("row-count").textContent = \`Showing \${filtered.length} of \${run.cases.length} cases\`;
  const tbody = document.getElementById("trace-tbody");
  tbody.innerHTML = filtered.map((c) => {
    const dec = c.variants["axis-1to1"];
    const finalDisp = dec.status === "settled" ? dec.disposition : c.sys2.disposition;
    const agree = finalDisp === c.sys2.disposition;
    const valTop = c.jev.valProbs[c.jev.valChoice] ?? 0;
    const isOpen = expandedIds.has(c.id);
    const evColor = c.jev.ev >= 0.7 ? "var(--green)" : "var(--red)";
    const critColor = c.jev.sevCritProb > 0.3 ? "var(--red)" : "var(--accent)";

    let rowHtml = \`
      <tr class="row" data-id="\${c.id}">
        <td><strong>\${esc(c.id)}</strong></td>
        <td><code>\${esc(c.phase)}</code><div class="mute" style="font-size:12px;">\${esc(c.target)}</div></td>
        <td><span style="font-size:12.5px;">\${esc(c.category)}</span></td>
        <td>\${probBar(c.jev.ev, evColor)}</td>
        <td><strong>\${esc(c.jev.valChoice)}</strong> <span class="mute">(\${valTop.toFixed(2)})</span></td>
        <td>\${probBar(c.jev.sevCritProb, critColor)}</td>
        <td>\${dec.status === "settled" ? \`<span class="pill p-ok">settled</span> \${pill(dec.disposition)}\` : \`<span class="pill p-esc2">→ Sys-2</span>\`}</td>
        <td>\${pill(c.sys2.disposition)}</td>
        <td>\${pill(finalDisp)} \${agree ? "" : '<span class="pill p-fix">diff</span>'}</td>
      </tr>
    \`;

    if (isOpen) {
      const escReasons = dec.escalationReasons.length ? dec.escalationReasons.join("; ") : "None (all gates cleared)";
      rowHtml += \`
        <tr class="detail">
          <td colspan="9">
            <div class="dgrid">
              <div>
                <strong>Reviewer Finding (\${esc(c.finding.lens)})</strong>
                <p style="font-size:13px; margin:6px 0;"><strong>Issue:</strong> \${esc(c.finding.issue)}</p>
                <p style="font-size:13px; margin:6px 0;"><strong>Evidence:</strong> \${esc(c.finding.evidence)}</p>
                <p style="font-size:13px; margin:6px 0;"><strong>System-2 Reason:</strong> \${esc(c.sys2.reason)}</p>
                <p style="font-size:12.5px; margin:6px 0;" class="mute"><strong>axis-1to1 Escalation Gate:</strong> \${esc(escReasons)}</p>
                <p style="font-size:12.5px; margin:6px 0;" class="mute"><strong>State Sent:</strong> keys <code>\${esc(c.stateShape.stateKeys.join(", "))}</code> · target=\${c.stateShape.hasTarget ? "included" : "omitted"} · \${c.stateShape.questionCount} bundled questions</p>
                <p style="font-size:12.5px; margin:6px 0;" class="mute"><strong>Latency / Tokens:</strong> \${c.latencyMs} ms · \${c.inputTokens} input tokens</p>
              </div>
              <div>
                <strong>Exact <code>state</code> Sent to Jev</strong>
                <pre class="code">\${esc(JSON.stringify(c.sentState, null, 2))}</pre>
              </div>
              <div>
                <strong>Raw Jev Probabilities</strong>
                <pre class="code">\${esc(JSON.stringify({
                  evidence_grounded: c.jev.ev,
                  axis_validity: c.jev.valProbs,
                  axis_severity: { critical: c.jev.sevCritProb, standard: +(1 - c.jev.sevCritProb).toFixed(2) },
                  axis_deferrability: c.jev.defProbs,
                  axis_resolution: c.jev.resProbs,
                  standalone_critical_noul: c.jev.critNoul,
                }, null, 2))}</pre>
              </div>
            </div>
          </td>
        </tr>
      \`;
    }
    return rowHtml;
  }).join("");

  tbody.querySelectorAll("tr.row").forEach((tr) => {
    tr.addEventListener("click", () => {
      const id = tr.dataset.id;
      if (expandedIds.has(id)) expandedIds.delete(id);
      else expandedIds.add(id);
      renderTable(run);
    });
  });
}

const STATE_SCENARIOS = {
  "phase-only": {
    note: "Used for Intent and Plan phases (no single deliverable target). Omitting state.target avoids empty-field noise; phase ceiling/floor/self_filters drive validity.",
    json: {
      phase: {
        name: "Intent",
        artifact_type: "Intent document (problem brief, PRD, or RFC motivation)",
        core_question: "Are we solving the right problem with clear, unambiguous domain outcomes?",
        ceiling: ["Company strategy, portfolio prioritization, and budget approval are settled."],
        floor: ["Architecture, APIs, schemas, data models, UI controls, and technical implementation mechanisms."],
        self_filters: ["Abstraction Check: drop if executive strategy above or technical design/QA below."]
      },
      artifact_under_review: "# Intent: Loop Schema v1\\n- AC-001: WHEN a developer edits loop.yaml...",
      review_finding: { lens: "scenarios-outcomes", location: "## Acceptance Criteria", issue: "...", evidence: "...", impact: "...", resolution_criteria: "..." }
    }
  },
  "target-design": {
    note: "Used for Design (and target-scoped Improve). Adds state.target from lenses/target-<id>.yaml including proportionality_note. In v2, renaming artifact->artifact_under_review and finding->review_finding prevented Improve Finding title collisions (T-23).",
    json: {
      phase: {
        name: "Design",
        artifact_type: "Deliverable design document",
        core_question: "Does this design solve the stated intent cleanly, safely, and proportionately?",
        ceiling: ["Product problem, domain policies, and acceptance criteria are settled in Intent."],
        floor: ["Code-level implementation details...", "Execution planning, PR slicing, and wave sequencing."],
        self_filters: ["Target Proportionality Test: demands enterprise or SaaS machinery..."]
      },
      target: {
        name: "Local Interview Server & Bridge Protocol",
        description: "Localhost HTTP/API server (packages/server/)...",
        proportionality_note: "Ephemeral single-user localhost (127.0.0.1) server... Prioritize strict localhost binding over cloud auth or clustering."
      },
      artifact_under_review: "# Design: Local Interview Server\\n- Binds strictly to 127.0.0.1...",
      review_finding: { lens: "local-safety-isolation", location: "## Session Persistence", issue: "...", evidence: "...", impact: "...", resolution_criteria: "..." }
    }
  },
  "build-diff": {
    note: "Used for Build Work Items. artifact_under_review carries the unified git diff (capped at 24,000 chars). Cross-file claims (like checking package.json scripts not in the diff) trigger evidence_grounded < 0.70 and escalate cleanly to System-2.",
    json: {
      phase: {
        name: "Build",
        artifact_type: "Deliverable implementation diff",
        core_question: "Does the implementation deliver the work item and approved design accurately, safely, and portably?",
        ceiling: ["Product intent, deliverable architecture, and work-item scope are settled."],
        floor: ["Formatting, linter-owned style, subjective naming preferences, and speculative refactors."],
        self_filters: ["Spec-and-Defect Test: drop stylistic preferences or speculative refactors."]
      },
      target: {
        name: "Harness Deterministic Runtime & Four-Tool Sync",
        description: "Internal deterministic Node 24 runtime scripts and guards...",
        proportionality_note: "Prioritize fail-closed guard behavior (especially agy exit-0 JSON deny)..."
      },
      artifact_under_review: "--- a/harness/guards/hook-adapter.mjs\\n+++ b/harness/guards/hook-adapter.mjs\\n- exitCode: 0\\n+ exitCode: 2",
      review_finding: { lens: "local-safety-isolation", location: "hook-adapter.mjs:72", issue: "agy fails open on exitCode 2...", evidence: "...", impact: "...", resolution_criteria: "..." }
    }
  }
};

const QUESTION_VARIANTS = {
  "axis-1to1": {
    note: "WINNER (promoted to harness/scripts/jev-triage.mjs). Zero rubric duplication: auto-generates 4 Choice questions verbatim from lenses/axis-*.yaml + 1 evidence_grounded Noul. Contrastive Choice on axis_severity (critical vs standard) kept false-positive criticals near 0.02–0.16.",
    text: \`1. evidence_grounded (Noul):
   v1: "Does \\\`artifact\\\` directly contain the quoted text or observable behavior cited in \\\`finding.evidence\\\`?"
   v2: "Can every factual claim in \\\`review_finding.evidence\\\` be completely verified using ONLY \\\`artifact_under_review\\\`, without opening any other repository file?"

2. axis_validity (Choice — verbatim from lenses/axis-validity.yaml):
   Options: valid | downstream_drift | drop

3. axis_severity (Choice — verbatim from lenses/axis-severity.yaml):
   Options: critical | standard   [Gate: escalate if P(critical) > 0.30]

4. axis_deferrability (Choice — verbatim from lenses/axis-deferrability.yaml):
   Options: block | defer         [Gate: when valid, require top P >= 0.70]

5. axis_resolution (Choice — verbatim from lenses/axis-resolution.yaml):
   Options: fix_here | verify_or_spike | escalate_upstream
   [Gate: when valid & block, require top P >= 0.70]

Final Route (when all gates clear):
   evaluateTriageRoute(axes, lenses/triage.yaml)\`
  },
  "hybrid": {
    note: "Same 5 axis-1to1 questions PLUS a standalone critical_hazard Noul. Live traces showed the standalone Noul lacked axis-severity's explicit contrast with 'standard' and leaked 0.38–0.75 on ordinary bugs, lowering auto-settle with zero safety gain.",
    text: \`Questions 1–5: identical to axis-1to1

6. critical_hazard (Standalone Noul):
   "Could leaving \\\`review_finding.issue\\\` unresolved risk user data loss, silent overwrite, security exposure, a breaking contract change, or a broken \\\`main\\\` branch?"
   [Gate: escalate if P(critical_hazard) > 0.30]\`
  },
  "split": {
    note: "Decomposes validity, severity, and deferrability into 6–7 atomic Nouls (+ conditional disproportionate_scope only when state.target exists). Requiring all Nouls to avoid (0.30..0.70) collapsed split-raw auto-settle to 4–18%; short-circuiting caused matches_self_filter to misroute downstream_drift as drop.",
    text: \`1. evidence_grounded (Noul)       — verifiable from artifact alone?
2. relitigates_ceiling (Noul)     — challenges phase.ceiling?
3. belongs_downstream (Noul)      — real concern belonging in phase.floor?
4. matches_self_filter (Noul)     — hits a drop condition in phase.self_filters?
5. disproportionate_scope (Noul)  — [target-only] violates proportionality_note?
6. pure_style_nit (Noul)          — subjective style nit or speculative what-if?
7. critical_hazard (Noul)         — data loss / security / compat / broken main?
8. blocks_phase_exit (Noul)       — forces guesswork, rework, or unsafe merge?
9. resolution_kind (Choice)       — fix_here | verify_or_spike | escalate_upstream\`
  }
};

function setupAnatomyTabs() {
  const sTabs = document.getElementById("state-tabs");
  const renderS = (k) => {
    sTabs.querySelectorAll(".tab").forEach((b) => b.setAttribute("aria-selected", String(b.dataset.state === k)));
    document.getElementById("state-narrative").textContent = STATE_SCENARIOS[k].note;
    document.getElementById("state-example").textContent = JSON.stringify(STATE_SCENARIOS[k].json, null, 2);
  };
  sTabs.querySelectorAll(".tab").forEach((b) => b.addEventListener("click", () => renderS(b.dataset.state)));
  renderS("phase-only");

  const qTabs = document.getElementById("q-tabs");
  const renderQ = (k) => {
    qTabs.querySelectorAll(".tab").forEach((b) => b.setAttribute("aria-selected", String(b.dataset.qv === k)));
    document.getElementById("q-narrative").textContent = QUESTION_VARIANTS[k].note;
    document.getElementById("q-example").textContent = QUESTION_VARIANTS[k].text;
  };
  qTabs.querySelectorAll(".tab").forEach((b) => b.addEventListener("click", () => renderQ(b.dataset.qv)));
  renderQ("axis-1to1");
}

function renderAll() {
  const run = DATA.runs[activeRunKey];
  renderTabs();
  renderScorecard(run);
  renderCalibrationChart(run);
  renderTable(run);
}

setupAnatomyTabs();
["f-phase", "f-status", "f-search"].forEach((id) => {
  document.getElementById(id).addEventListener("input", () => renderTable(DATA.runs[activeRunKey]));
});

renderAll();
</script>
</body>
</html>
`;

const outPath = path.join(RESULTS, "report.html");
fs.writeFileSync(outPath, html, "utf8");
console.log(
  `Wrote standalone HTML infographic report: ${path.relative(REPO_ROOT, outPath)} (${Buffer.byteLength(html, "utf8").toLocaleString()} bytes)`,
);
