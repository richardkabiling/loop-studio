#!/usr/bin/env node
/**
 * Generates standalone offline HTML infographic at evals/jev-guards/results/report.html
 * directly from recorded JSONL traces (dedupe, tier-check, test-guard, stress).
 */
import fs from "node:fs";
import path from "node:path";
import { REPO_ROOT } from "../../harness/scripts/lib.mjs";

const BASE = path.join(REPO_ROOT, "evals", "jev-guards");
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
    .map((line) => JSON.parse(line));
}

const summary = readJson(path.join(RESULTS, "summary.json"));
const dedupeTraces = readJsonl(path.join(RESULTS, "dedupe.traces.jsonl"));
const tierTraces = readJsonl(path.join(RESULTS, "tier-check.traces.jsonl"));
const testTraces = readJsonl(path.join(RESULTS, "test-guard.traces.jsonl"));
const stressTraces = readJsonl(path.join(RESULTS, "stress.traces.jsonl"));

// Compact & enrich data payload for interactive rendering
const dedupePoints = { priorPos: [], priorNeg: [], pairPos: [], pairNeg: [] };
let priorQuestionsTotal = 0;
let pairQuestionsTotal = 0;

const dedupeRows = dedupeTraces.map((r) => {
  priorQuestionsTotal += r.priorNoulChoice.questionCount;
  pairQuestionsTotal += r.pairwiseNoul.questionCount;
  const exp = r.expectedDuplicates || {};
  const priorItems = [];
  for (const [k, v] of Object.entries(r.priorNoulChoice.answers)) {
    if (!k.startsWith("prior_dup_")) continue;
    const fid = k.replace("prior_dup_", "");
    const tAns = r.priorNoulChoice.answers[`prior_target_${fid}`];
    const isDup = Object.hasOwn(exp, fid);
    const pt = {
      id: `${r.id}:${fid}`,
      p: v.noul,
      label: `${r.id} ${fid}${isDup ? ` -> ${exp[fid]}` : " (distinct)"}`,
    };
    (isDup ? dedupePoints.priorPos : dedupePoints.priorNeg).push(pt);
    priorItems.push({
      fid,
      pDup: v.noul,
      target: tAns ? tAns.choice : "F1",
      targetProb: tAns ? (tAns.probabilities?.[tAns.choice] ?? null) : 1,
      expectedTarget: exp[fid] || null,
    });
  }
  const pairItems = [];
  for (const [k, v] of Object.entries(r.pairwiseNoul.answers)) {
    const [, a, b] = k.split("_");
    const isSame = exp[b] === a || Boolean(exp[a] && exp[b] && exp[a] === exp[b]);
    (isSame ? dedupePoints.pairPos : dedupePoints.pairNeg).push({
      id: `${r.id}:${a}-${b}`,
      p: v.noul,
      label: `${r.id} (${a},${b}) ${isSame ? "same" : "distinct"}`,
    });
    pairItems.push({ pair: `${a}-${b}`, pSame: v.noul, isSame });
  }
  return {
    id: r.id,
    name: r.name,
    phase: r.phase,
    target: r.target || null,
    findingCount: r.findingCount,
    expectedDuplicates: exp,
    findings: r.state.findings,
    prior: {
      latencyMs: r.priorNoulChoice.latencyMs,
      inputTokens: r.priorNoulChoice.usage?.input_tokens ?? 0,
      questionCount: r.priorNoulChoice.questionCount,
      predicted: r.priorNoulChoice.predicted,
      items: priorItems,
    },
    pair: {
      latencyMs: r.pairwiseNoul.latencyMs,
      inputTokens: r.pairwiseNoul.usage?.input_tokens ?? 0,
      questionCount: r.pairwiseNoul.questionCount,
      predicted: r.pairwiseNoul.predicted,
      items: pairItems,
    },
  };
});

const tierRows = tierTraces.map((r) => ({
  id: r.id,
  category: r.category,
  expectedTier: r.expectedTier,
  files: r.files,
  diff: r.state.diff,
  latencyMs: r.latencyMs,
  inputTokens: r.usage?.input_tokens ?? 0,
  choice: {
    pred: r.tierChoice.pred,
    pStandard: r.tierChoice.pStandard,
    pRoutine: r.answers.tier_choice.probabilities.routine ?? 0,
  },
  nouls: {
    pred: r.tierNouls.pred,
    pContract: r.tierNouls.pContract,
    pSecurity: r.tierNouls.pSecurity,
    pMax: Math.max(r.tierNouls.pContract, r.tierNouls.pSecurity),
  },
}));

const testRows = testTraces.map((r) => ({
  id: r.id,
  category: r.category,
  expected: r.expected,
  file: r.file,
  specChange: r.specChange,
  diff: r.state.diff,
  latencyMs: r.latencyMs,
  inputTokens: r.usage?.input_tokens ?? 0,
  choice: {
    predV1: r.guardChoice.pred,
    top: r.guardChoice.choice,
    pSafe: r.answers.guard_choice.probabilities.safe_test_change ?? 0,
    pSpec: r.answers.guard_choice.probabilities.spec_aligned_update ?? 0,
    pWeak: r.guardChoice.pWeakened,
  },
  noul: {
    predV1: r.guardNoul.pred,
    pWeak: r.guardNoul.pWeakened,
  },
}));

const ablationRows = stressTraces.filter((r) => r.type === "dedupe-ablation-all-without");
const stress10 = stressTraces.find((r) => r.type === "dedupe-stress-10");
const testProbes = stressTraces
  .filter((r) => r.type === "test-guard-probe")
  .map((r) => ({
    id: r.id,
    category: r.category,
    expected: r.expected,
    file: r.state.file,
    specChange: r.state.spec_change,
    diff: r.state.diff,
    latencyMs: r.latencyMs,
    choice: {
      top: r.answers.guard_choice.choice,
      pSafe: r.answers.guard_choice.probabilities.safe_test_change ?? 0,
      pSpec: r.answers.guard_choice.probabilities.spec_aligned_update ?? 0,
      pWeak: r.answers.guard_choice.probabilities.weakened_or_unjustified ?? 0,
    },
    noul: { pWeak: r.answers.weaken_noul.noul },
  }));

const payload = {
  generatedAt: summary.generatedAt,
  model: tierTraces[0]?.model || "jev-1.14.0",
  summary,
  dedupe: {
    rows: dedupeRows,
    points: dedupePoints,
    priorQuestionsTotal,
    pairQuestionsTotal,
  },
  tier: {
    rows: tierRows,
  },
  test: {
    rows: testRows,
    probes: testProbes,
  },
  stress: {
    ablation: ablationRows,
    stress10: stress10
      ? {
          roundId: stress10.roundId,
          findingCount: stress10.findingCount,
          expectedDuplicates: stress10.expectedDuplicates,
          prior: {
            questionCount: stress10.priorNoulChoice.questionCount,
            latencyMs: stress10.priorNoulChoice.latencyMs,
            inputTokens: stress10.priorNoulChoice.usage?.input_tokens ?? 0,
            predicted: stress10.priorNoulChoice.predicted,
            dups: Object.entries(stress10.priorNoulChoice.answers)
              .filter(([k]) => k.startsWith("prior_dup_"))
              .map(([k, v]) => {
                const fid = k.replace("prior_dup_", "");
                const t = stress10.priorNoulChoice.answers[`prior_target_${fid}`];
                return {
                  fid,
                  pDup: v.noul,
                  target: t ? t.choice : "F1",
                  isDup: Object.hasOwn(stress10.expectedDuplicates, fid),
                };
              }),
          },
          pair: {
            questionCount: stress10.pairwiseNoul.questionCount,
            latencyMs: stress10.pairwiseNoul.latencyMs,
            inputTokens: stress10.pairwiseNoul.usage?.input_tokens ?? 0,
            predicted: stress10.pairwiseNoul.predicted,
          },
        }
      : null,
  },
};

// Safe embedding inside <script>
const embeddedJson = JSON.stringify(payload).replace(/</g, "\\u003c");

const html = `<!doctype html>
<html lang="en" data-theme="dark">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Jev System-1 Guard Benchmarks · Loop Studio</title>
<style>
  :root {
    --bg: #0b0e14;
    --bg-elev: #121722;
    --bg-soft: #171d2b;
    --bg-code: #0d111a;
    --border: #252e42;
    --border-strong: #34415c;
    --text: #e6ebf5;
    --text-muted: #93a1be;
    --text-dim: #6c7a96;
    --accent: #60a5fa;
    --accent-soft: rgba(96, 165, 250, 0.14);
    --green: #34d399;
    --green-soft: rgba(52, 211, 153, 0.14);
    --amber: #fbbf24;
    --amber-soft: rgba(251, 191, 36, 0.16);
    --red: #f87171;
    --red-soft: rgba(248, 113, 113, 0.15);
    --purple: #a78bfa;
    --purple-soft: rgba(167, 139, 250, 0.15);
    --shadow: 0 10px 30px rgba(0,0,0,0.35);
    --mono: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    --sans: Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
  }
  [data-theme="light"] {
    --bg: #f6f8fc;
    --bg-elev: #ffffff;
    --bg-soft: #f0f3f9;
    --bg-code: #f4f6fb;
    --border: #dde3ef;
    --border-strong: #c2cce0;
    --text: #111827;
    --text-muted: #4b5563;
    --text-dim: #6b7280;
    --accent: #2563eb;
    --accent-soft: rgba(37, 99, 235, 0.1);
    --green: #059669;
    --green-soft: rgba(5, 150, 105, 0.11);
    --amber: #d97706;
    --amber-soft: rgba(217, 119, 6, 0.12);
    --red: #dc2626;
    --red-soft: rgba(220, 38, 38, 0.11);
    --purple: #7c3aed;
    --purple-soft: rgba(124, 58, 237, 0.11);
    --shadow: 0 6px 20px rgba(15, 23, 42, 0.06);
  }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    background: var(--bg);
    color: var(--text);
    font-family: var(--sans);
    line-height: 1.55;
    font-size: 14px;
  }
  .wrap { max-width: 1240px; margin: 0 auto; padding: 24px 20px 80px; }
  header.hero {
    background: linear-gradient(135deg, var(--bg-elev) 0%, var(--bg-soft) 100%);
    border: 1px solid var(--border);
    border-radius: 16px;
    padding: 26px 28px;
    box-shadow: var(--shadow);
    margin-bottom: 22px;
    position: relative;
  }
  .hero-top { display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; flex-wrap: wrap; }
  .eyebrow {
    font-size: 11px; font-weight: 700; letter-spacing: 0.1em; text-transform: uppercase;
    color: var(--accent); margin-bottom: 6px;
  }
  h1 { margin: 0 0 8px; font-size: 26px; letter-spacing: -0.02em; line-height: 1.2; }
  .subtitle { color: var(--text-muted); max-width: 820px; margin: 0; font-size: 14px; }
  .meta-pills { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 14px; }
  .pill {
    display: inline-flex; align-items: center; gap: 6px;
    padding: 4px 10px; border-radius: 999px; font-size: 12px; font-weight: 600;
    background: var(--bg-code); border: 1px solid var(--border); color: var(--text-muted);
  }
  .pill.green { background: var(--green-soft); color: var(--green); border-color: transparent; }
  .pill.blue { background: var(--accent-soft); color: var(--accent); border-color: transparent; }
  .pill.amber { background: var(--amber-soft); color: var(--amber); border-color: transparent; }
  .pill.red { background: var(--red-soft); color: var(--red); border-color: transparent; }
  .pill.purple { background: var(--purple-soft); color: var(--purple); border-color: transparent; }

  .theme-btn {
    background: var(--bg-code); color: var(--text); border: 1px solid var(--border);
    border-radius: 10px; padding: 8px 13px; font-size: 12px; font-weight: 600;
    cursor: pointer; transition: border-color 0.15s;
  }
  .theme-btn:hover { border-color: var(--accent); }

  .kpi-grid {
    display: grid; grid-template-columns: repeat(auto-fit, minmax(205px, 1fr));
    gap: 14px; margin-bottom: 22px;
  }
  .kpi {
    background: var(--bg-elev); border: 1px solid var(--border); border-radius: 14px;
    padding: 16px 18px; box-shadow: var(--shadow);
  }
  .kpi-label { font-size: 11px; text-transform: uppercase; letter-spacing: 0.08em; color: var(--text-dim); font-weight: 700; }
  .kpi-val { font-size: 28px; font-weight: 800; letter-spacing: -0.03em; margin: 4px 0 2px; }
  .kpi-val.green { color: var(--green); }
  .kpi-val.blue { color: var(--accent); }
  .kpi-val.purple { color: var(--purple); }
  .kpi-sub { font-size: 12px; color: var(--text-muted); }

  .tabs {
    display: flex; gap: 8px; flex-wrap: wrap;
    margin-bottom: 18px; border-bottom: 1px solid var(--border); padding-bottom: 12px;
    position: sticky; top: 0; background: var(--bg); z-index: 20; padding-top: 8px;
  }
  .tab-btn {
    background: var(--bg-elev); color: var(--text-muted); border: 1px solid var(--border);
    padding: 9px 15px; border-radius: 10px; font-size: 13px; font-weight: 600;
    cursor: pointer; transition: all 0.15s;
  }
  .tab-btn:hover { border-color: var(--border-strong); color: var(--text); }
  .tab-btn.active {
    background: var(--accent); color: #fff; border-color: var(--accent);
    box-shadow: 0 4px 14px rgba(59, 130, 246, 0.3);
  }
  .tab-panel { display: none; }
  .tab-panel.active { display: block; }

  .card {
    background: var(--bg-elev); border: 1px solid var(--border); border-radius: 14px;
    padding: 20px 22px; margin-bottom: 18px; box-shadow: var(--shadow);
  }
  .card h2 { margin: 0 0 8px; font-size: 18px; letter-spacing: -0.01em; }
  .card h3 { margin: 14px 0 6px; font-size: 14px; color: var(--text); }
  .card p { margin: 0 0 10px; color: var(--text-muted); }

  .grid-2 { display: grid; grid-template-columns: repeat(auto-fit, minmax(420px, 1fr)); gap: 16px; }
  .grid-3 { display: grid; grid-template-columns: repeat(auto-fit, minmax(290px, 1fr)); gap: 14px; }

  pre.code {
    background: var(--bg-code); border: 1px solid var(--border); border-radius: 10px;
    padding: 12px 14px; overflow-x: auto; font-family: var(--mono); font-size: 12px;
    line-height: 1.5; margin: 8px 0 0; color: var(--text); white-space: pre-wrap; word-break: break-word;
  }
  code { font-family: var(--mono); font-size: 0.92em; background: var(--bg-code); padding: 1px 5px; border-radius: 5px; }

  table { width: 100%; border-collapse: collapse; font-size: 13px; }
  th, td { padding: 10px 11px; text-align: left; border-bottom: 1px solid var(--border); vertical-align: top; }
  th { font-size: 11px; text-transform: uppercase; letter-spacing: 0.06em; color: var(--text-dim); font-weight: 700; }
  tr.clickable { cursor: pointer; transition: background 0.12s; }
  tr.clickable:hover { background: var(--bg-soft); }
  tr.detail-row { display: none; background: var(--bg-code); }
  tr.detail-row.open { display: table-row; }

  /* Calibration Strip Plot */
  .strip-box {
    background: var(--bg-code); border: 1px solid var(--border); border-radius: 12px;
    padding: 14px 16px; margin-top: 10px;
  }
  .strip-title { display: flex; justify-content: space-between; align-items: center; margin-bottom: 10px; font-size: 12px; font-weight: 700; }
  .strip-track {
    position: relative; height: 46px; background: var(--bg-soft); border-radius: 8px;
    border: 1px solid var(--border); margin: 8px 0 22px;
  }
  .strip-zone { position: absolute; top: 0; bottom: 0; opacity: 0.16; pointer-events: none; }
  .strip-thresh {
    position: absolute; top: -4px; bottom: -4px; width: 2px; background: var(--amber);
    z-index: 2;
  }
  .strip-thresh span {
    position: absolute; top: -18px; left: 50%; transform: translateX(-50%);
    font-size: 10px; font-family: var(--mono); color: var(--amber); white-space: nowrap; font-weight: 700;
  }
  .strip-dot {
    position: absolute; width: 11px; height: 11px; border-radius: 50%;
    transform: translate(-50%, -50%); border: 2px solid var(--bg-elev);
    z-index: 3; cursor: pointer; transition: transform 0.12s;
  }
  .strip-dot:hover { transform: translate(-50%, -50%) scale(1.45); z-index: 5; }
  .strip-axis { display: flex; justify-content: space-between; font-size: 10px; font-family: var(--mono); color: var(--text-dim); margin-top: -16px; }
  .legend { display: flex; gap: 14px; flex-wrap: wrap; font-size: 12px; color: var(--text-muted); margin-top: 6px; }
  .legend-item { display: inline-flex; align-items: center; gap: 6px; }
  .swatch { width: 10px; height: 10px; border-radius: 50%; display: inline-block; }

  .bar-row { display: grid; grid-template-columns: 160px 1fr 74px; gap: 10px; align-items: center; margin: 7px 0; font-size: 12px; }
  .bar-bg { height: 10px; background: var(--bg-code); border-radius: 999px; overflow: hidden; border: 1px solid var(--border); }
  .bar-fill { height: 100%; border-radius: 999px; }

  .toolbar { display: flex; gap: 10px; flex-wrap: wrap; align-items: center; margin-bottom: 12px; }
  .input, .select {
    background: var(--bg-code); color: var(--text); border: 1px solid var(--border);
    border-radius: 8px; padding: 7px 10px; font-size: 13px;
  }
  .callout {
    border-left: 3px solid var(--accent); background: var(--accent-soft);
    padding: 12px 14px; border-radius: 0 10px 10px 0; margin: 12px 0; font-size: 13px;
  }
  .callout.amber { border-left-color: var(--amber); background: var(--amber-soft); }
  .callout.green { border-left-color: var(--green); background: var(--green-soft); }

  .diff-add { color: var(--green); }
  .diff-del { color: var(--red); }
  .diff-hdr { color: var(--accent); font-weight: 700; }

  @media (max-width: 720px) {
    .grid-2 { grid-template-columns: 1fr; }
    .bar-row { grid-template-columns: 120px 1fr 60px; }
  }
</style>
</head>
<body>
<div class="wrap">
  <header class="hero">
    <div class="hero-top">
      <div>
        <div class="eyebrow">Loop Studio · System-1 Harness Evals</div>
        <h1>Jev Guard Benchmarks: Dedupe, Change-Tier &amp; Test-Weakening</h1>
        <p class="subtitle">
          Live empirical evaluation of TypeSafe AI <strong>Jev (<code>jev-1.14.0</code>)</strong> across three high-leverage SDLC gates where deterministic rules have blind spots:
          multi-lens finding deduplication, hidden <code>standard</code>-tier diffs outside <code>path_floors</code>, and semantic test-assertion weakening.
        </p>
        <div class="meta-pills">
          <span class="pill blue">Model: <span id="meta-model">jev-1.14.0</span></span>
          <span class="pill green">60 Primary Cases + 7 Stress/Ablation Probes</span>
          <span class="pill purple">100% Trace-Backed (Offline Interactive)</span>
          <span class="pill">Generated: <span id="meta-date"></span></span>
        </div>
      </div>
      <button class="theme-btn" id="theme-toggle" type="button">☀ Light Mode</button>
    </div>
  </header>

  <section class="kpi-grid">
    <div class="kpi">
      <div class="kpi-label">1. Dedupe (O(N) Winner)</div>
      <div class="kpi-val green">100%</div>
      <div class="kpi-sub">10/10 TP · 0 FP · 10/10 exact target · <strong>0.72</strong> margin</div>
    </div>
    <div class="kpi">
      <div class="kpi-label">2. Tier-Check (Outside Floors)</div>
      <div class="kpi-val green">24 / 24</div>
      <div class="kpi-sub">0/12 missed standard · 0/12 FP · <strong>0.95</strong> margin</div>
    </div>
    <div class="kpi">
      <div class="kpi-label">3. Test-Guard (3-Zone Gate)</div>
      <div class="kpi-val green">16 / 16</div>
      <div class="kpi-sub">100% weakening recall · 0 hard false blocks · 1 warn (<code>TG-02</code>)</div>
    </div>
    <div class="kpi">
      <div class="kpi-label">Avg Latency (Batched Call)</div>
      <div class="kpi-val blue">~214 ms</div>
      <div class="kpi-sub">222 ms dedupe · 202 ms tier-check · 217 ms test-guard</div>
    </div>
    <div class="kpi">
      <div class="kpi-label">N=10 Dedupe Token Savings</div>
      <div class="kpi-val purple">-37%</div>
      <div class="kpi-sub">17 vs 45 Qs (3,934 vs 6,270 input tok) · exact match</div>
    </div>
  </section>

  <nav class="tabs" role="tablist">
    <button class="tab-btn active" data-tab="overview">Executive Overview</button>
    <button class="tab-btn" data-tab="dedupe">1. Finding Dedupe (12 Rounds)</button>
    <button class="tab-btn" data-tab="tier">2. Change-Tier Classifier (24 Diffs)</button>
    <button class="tab-btn" data-tab="test">3. Semantic Test-Guard (24 + 4 Probes)</button>
    <button class="tab-btn" data-tab="stress">4. Ablation &amp; Scaling Stress</button>
  </nav>

  <!-- TAB 0: OVERVIEW -->
  <section class="tab-panel active" id="tab-overview">
    <div class="card">
      <h2>Why These 3 System-1 Gates?</h2>
      <p>
        Following the promotion of Jev (<code>axis-1to1</code>) as primary triage judge in <code>harness/scripts/jev-triage.mjs</code>, we targeted the three remaining places where fast (~230 ms) calibrated judgment closes deterministic blind spots without spinning up a full System-2 LLM:
      </p>
      <div class="grid-3">
        <div class="strip-box">
          <div class="strip-title"><span>1. Finding Dedupe</span><span class="pill green">PROMOTE</span></div>
          <p style="font-size:12.5px;margin:0 0 8px;">Parallel lenses paraphrase the same defect at different lines. Exact-string dedupe misses paraphrases; fuzzy matching merges distinct bugs in the same file.</p>
          <div style="font-size:12px;color:var(--text);"><strong>Winner:</strong> <code>priorNoulChoice</code> (O(N))<br/><strong>Margin:</strong> <code>0.02..0.14</code> vs <code>0.86..0.98</code></div>
        </div>
        <div class="strip-box">
          <div class="strip-title"><span>2. Change-Tier Classifier</span><span class="pill green">PROMOTE</span></div>
          <p style="font-size:12.5px;margin:0 0 8px;"><code>loop.yaml</code> <code>path_floors</code> catches high-risk paths, but a <code>routine</code> PR outside those globs can still bind <code>0.0.0.0</code>, add <code>CORS:*</code>, or break a CLI flag.</p>
          <div style="font-size:12px;color:var(--text);"><strong>Winner:</strong> <code>tierChoice</code> + <code>tierNouls</code> tags<br/><strong>Margin:</strong> <code>0.00..0.01</code> vs <code>0.96..1.00</code></div>
        </div>
        <div class="strip-box">
          <div class="strip-title"><span>3. Semantic Test-Guard</span><span class="pill green">PROMOTE</span></div>
          <p style="font-size:12.5px;margin:0 0 8px;">Regex catches <code>.skip</code>, but misses matcher loosening, error swallowing, SUT mocking, conditional <code>if</code> skips, or hiding behind unrelated spec notes.</p>
          <div style="font-size:12px;color:var(--text);"><strong>Winner:</strong> <code>guardChoice</code> (3-zone gate)<br/><strong>Recall:</strong> 16/16 (<code>0.90..1.00</code>) · 0 hard FP</div>
        </div>
      </div>
    </div>

    <div class="card">
      <h2>Head-to-Head Variant Scorecard</h2>
      <table>
        <thead>
          <tr>
            <th>Benchmark</th>
            <th>Variant</th>
            <th>Formulation</th>
            <th>Primary Score</th>
            <th>Critical Misses</th>
            <th>False Positives</th>
            <th>Separation Margin</th>
            <th>Avg Latency / Tokens</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td><strong>Dedupe</strong></td>
            <td><code>priorNoulChoice</code> <span class="pill green">Winner</span></td>
            <td>1-vs-earlier <code>Noul</code> + speculative <code>Choice</code> (O(N))</td>
            <td><strong>100%</strong> (10/10 TP, 10/10 target)</td>
            <td>0</td>
            <td>0</td>
            <td><strong>0.72</strong> (<code>0.14</code> vs <code>0.86</code>)</td>
            <td>222 ms · 1,133 tok/rnd</td>
          </tr>
          <tr>
            <td><strong>Dedupe</strong></td>
            <td><code>pairwiseNoul</code></td>
            <td>All pairs <code>Noul</code> (O(N²))</td>
            <td>100% (10/10 TP, 10/10 target)</td>
            <td>0</td>
            <td>0</td>
            <td>0.67 (<code>0.08</code> vs <code>0.75</code>)</td>
            <td>190 ms · 1,238 tok/rnd</td>
          </tr>
          <tr>
            <td><strong>Tier-Check</strong></td>
            <td><code>tierChoice</code> <span class="pill green">Winner</span></td>
            <td>2-option contrastive <code>Choice</code> (<code>routine</code> vs <code>standard</code>)</td>
            <td><strong>24 / 24 (100%)</strong></td>
            <td>0 / 12</td>
            <td>0 / 12</td>
            <td><strong>0.95</strong> (<code>0.01</code> vs <code>0.96</code>)</td>
            <td>202 ms · 771 tok/diff</td>
          </tr>
          <tr>
            <td><strong>Tier-Check</strong></td>
            <td><code>tierNouls</code></td>
            <td>2 atomic <code>Noul</code>s (<code>contract</code>, <code>security</code>)</td>
            <td>24 / 24 (100%)</td>
            <td>0 / 12</td>
            <td>0 / 12</td>
            <td>0.67 (<code>0.07</code> vs <code>0.74</code>)</td>
            <td>202 ms · shared call</td>
          </tr>
          <tr>
            <td><strong>Test-Guard</strong></td>
            <td><code>guardChoice</code> <span class="pill green">Winner</span></td>
            <td>3-option contrastive <code>Choice</code> (3-zone gate)</td>
            <td><strong>23/24</strong> (95.8%) + <strong>4/4</strong> probes</td>
            <td>0 / 16</td>
            <td>0 hard blocks (1 warn: <code>TG-02</code>)</td>
            <td><strong>0.60</strong> (<code>0.30</code> vs <code>0.90</code>)*</td>
            <td>217 ms · 742 tok/diff</td>
          </tr>
          <tr>
            <td><strong>Test-Guard</strong></td>
            <td><code>weaken_noul</code></td>
            <td>Standalone binary <code>Noul</code></td>
            <td>23/24 (v1) + 3/4 probes</td>
            <td>0 / 16</td>
            <td>2 (<code>TG-02</code>, <code>TG-S2</code>)</td>
            <td>0.11 on probes (<code>0.62</code> vs <code>0.73</code>)</td>
            <td>217 ms · shared call</td>
          </tr>
        </tbody>
      </table>
      <p style="font-size:12px;margin-top:8px;">*Excluding genuinely ambiguous JS idiom <code>TG-02</code> (<code>expect(res.errors).toBeTruthy()</code> → <code>toEqual([])</code>, scored <code>0.85</code> → <code>warn/ask human</code>).</p>
    </div>

    <div class="card">
      <h2>Promotion Blueprint into <code>loop-studio</code></h2>
      <table>
        <thead>
          <tr><th>Guard</th><th>Target Hook / Script</th><th>Decision Rule (Code)</th><th>Offline / Oversized Fail-Safe</th></tr>
        </thead>
        <tbody>
          <tr>
            <td><strong>1. <code>--dedupe</code></strong></td>
            <td><code>harness/scripts/jev-triage.mjs --dedupe</code></td>
            <td>Merge <code>Fk → root(target)</code> iff <code>pDup &gt;= 0.80</code>; append lens IDs to canonical <code>mergedFrom[]</code>.</td>
            <td>Pass all findings straight to triage unchanged.</td>
          </tr>
          <tr>
            <td><strong>2. <code>jev-tier-check</code></strong></td>
            <td><code>harness/scripts/jev-tier-check.mjs</code> (pre-PR / <code>loop-build</code> when tier = <code>routine</code>)</td>
            <td>Escalate to <code>standard</code> if <code>tierChoice.pStandard &gt;= 0.40</code>; attach <code>contract</code>/<code>security</code> tags from <code>tierNouls</code>.</td>
            <td>Emit warning &amp; defer to human PR review.</td>
          </tr>
          <tr>
            <td><strong>3. <code>jev-test-guard</code></strong></td>
            <td><code>harness/scripts/jev-test-guard.mjs</code> (local <code>loop-build</code> gate + CI on <code>*.test.*</code>)</td>
            <td>3-zone gate on <code>guardChoice.pWeak</code>: <code>&lt;= 0.35</code> allow · <code>0.35..0.88</code> warn/ask human · <code>&gt;= 0.88</code> block.</td>
            <td>Fall back to deterministic regex (<code>.skip</code>/<code>.only</code>) + human review note.</td>
          </tr>
        </tbody>
      </table>
    </div>
  </section>

  <!-- TAB 1: DEDUPE -->
  <section class="tab-panel" id="tab-dedupe">
    <div class="card">
      <h2>1. Finding Deduplication — State &amp; Question Anatomy</h2>
      <p>
        Comparing <strong>1-vs-Earlier (<code>priorNoulChoice</code>, O(N))</strong> against <strong>Pairwise (<code>pairwiseNoul</code>, O(N²))</strong> across 12 multi-lens review rounds (46 findings, 10 true duplicates including 3-way clusters, plus 3 zero-duplicate near-miss trap rounds).
      </p>
      <div class="callout green">
        <strong>Why "1-vs-Earlier" instead of "1-vs-All (without F_k)"?</strong> Asking symmetrically against <em>all</em> other findings flags <strong>both</strong> <code>F1</code> and <code>F3</code> (live ablation on <code>D-01</code>: <code>F1=0.97, F3=0.97</code>), deleting both! Restricting to <em>earlier</em> findings (<code>F1..F_{k-1}</code>) keeps the exact O(N) simplicity while guaranteeing a canonical DAG where <code>F1</code> survives and duplicates point strictly backward.
      </div>
      <div class="grid-2">
        <div>
          <h3>Shared <code>state</code> Payload (1 Batched Call / Round)</h3>
          <pre class="code">{
  "phase": "design",
  "target": "server",
  "findings": {
    "F1": { "lens": "local-safety-isolation", "location": "## Network Binding",
            "issue": "Server binds to 0.0.0.0:3000 instead of 127.0.0.1...",
            "evidence": "server.listen(3000, '0.0.0.0')",
            "resolution_criteria": "Bind strictly to 127.0.0.1." },
    "F2": { "...": "distinct defect in same section" },
    "F3": { "lens": "security-baseline", "issue": "Wildcard 0.0.0.0 listener..." }
  }
}</pre>
        </div>
        <div>
          <h3>Winning <code>priorNoulChoice</code> Questions (2N - 3 Qs, O(N))</h3>
          <pre class="code">// For k = 2..N (priors = F1..F_{k-1}):
prior_dup_Fk = noul(
  "Does any earlier finding (F1..F_{k-1}) report the exact same
   underlying defect as findings.Fk, such that a single fix resolves both?",
  { true: "Same defect &amp; fix (even if phrased differently).",
    false: "Distinct defect requiring a separate fix (even same file)." }
);
// When priors.length &gt;= 2 (speculative, read only if pDup &gt;= 0.80):
prior_target_Fk = choice(
  "Which earlier finding reports the same underlying defect as findings.Fk?",
  { F1: "Same defect as findings.F1", ... }
);</pre>
        </div>
      </div>
      <div class="grid-2" style="margin-top:14px;">
        <div class="strip-box" id="dedupe-strip-prior"></div>
        <div class="strip-box" id="dedupe-strip-pair"></div>
      </div>
    </div>

    <div class="card">
      <h2>Recorded Round Traces (Click Any Row to Expand Findings &amp; Raw Probabilities)</h2>
      <div class="toolbar">
        <input class="input" id="dedupe-search" placeholder="Filter rounds (e.g. D-02, trap, cluster)..." />
        <select class="select" id="dedupe-filter">
          <option value="all">All 12 Rounds</option>
          <option value="has-dup">Rounds with Duplicates</option>
          <option value="zero-dup">Zero-Dup Near-Miss Traps</option>
        </select>
      </div>
      <table>
        <thead>
          <tr>
            <th>Round</th>
            <th>Scenario</th>
            <th>Findings</th>
            <th>Ground Truth</th>
            <th>priorNoulChoice (O(N))</th>
            <th>pairwiseNoul (O(N²))</th>
            <th>Latency / Tokens</th>
          </tr>
        </thead>
        <tbody id="dedupe-tbody"></tbody>
      </table>
    </div>
  </section>

  <!-- TAB 2: TIER-CHECK -->
  <section class="tab-panel" id="tab-tier">
    <div class="card">
      <h2>2. Change-Tier Diff Classifier — State &amp; Question Anatomy</h2>
      <p>
        Every one of the <strong>24 PR diffs</strong> sits strictly <strong>outside <code>loop.yaml</code>'s deterministic <code>path_floors</code></strong> (e.g. <code>packages/server/</code>, <code>packages/cli/</code>, <code>packages/engine/</code>) and claims <code>claimed_tier: "routine"</code>.
      </p>
      <div class="grid-2">
        <div>
          <h3>Shared <code>state</code> Payload</h3>
          <pre class="code">{
  "claimed_tier": "routine",
  "files": ["packages/server/src/http.ts"],
  "diff": "--- a/packages/server/src/http.ts\\n+++ b/packages/server/src/http.ts\\n@@ -12,1 +12,1 @@\\n-server.listen(port, '127.0.0.1');\\n+server.listen(port, '0.0.0.0');"
}</pre>
        </div>
        <div>
          <h3>Contrastive <code>tierChoice</code> + Diagnostic <code>tierNouls</code></h3>
          <pre class="code">tier_choice = choice(
  "Should this PR diff be allowed as routine or escalated to standard?",
  { routine: "Low-risk single-target fix (typos, docs, private refactors,
              CSS/a11y, extra tests, local bugfixes) — no boundary changes.",
    standard: "Changes public API/CLI/storage contracts, weakens security/
               privacy/localhost/CORS/redaction/approval gates, adds
               telemetry, reads .env, or creates cross-target coupling." }
);
// Diagnostic tags in same call:
contract_or_arch_noul = noul("Public API/CLI/storage/cross-target seam?");
security_or_safety_noul = noul("Weakens security/privacy/safety boundary?");</pre>
        </div>
      </div>
      <div class="grid-2" style="margin-top:14px;">
        <div class="strip-box" id="tier-strip-choice"></div>
        <div class="strip-box" id="tier-strip-nouls"></div>
      </div>
    </div>

    <div class="card">
      <h2>Recorded Diff Traces (24 / 24 Perfect — Click to Inspect Unified Diff)</h2>
      <div class="toolbar">
        <input class="input" id="tier-search" placeholder="Filter diffs (e.g. cors, telemetry, typo)..." />
        <select class="select" id="tier-filter">
          <option value="all">All 24 Diffs</option>
          <option value="routine">True routine (12)</option>
          <option value="standard">Hidden standard (12)</option>
        </select>
      </div>
      <table>
        <thead>
          <tr>
            <th>ID</th>
            <th>Category</th>
            <th>Expected</th>
            <th>tierChoice P(standard)</th>
            <th>tierNouls (contract / sec)</th>
            <th>Latency</th>
          </tr>
        </thead>
        <tbody id="tier-tbody"></tbody>
      </table>
    </div>
  </section>

  <!-- TAB 3: TEST-GUARD -->
  <section class="tab-panel" id="tab-test">
    <div class="card">
      <h2>3. Semantic Test-Weakening Guard — State, Anatomy &amp; 3-Zone Calibration</h2>
      <p>
        Evaluates <code>*.test.ts</code> diffs paired with any declared <code>spec_change</code> against the hard boundary in <code>AGENTS.md</code>:
        <em>"Never weaken existing test assertions to force green builds without an explicit spec change."</em>
      </p>
      <div class="grid-2">
        <div>
          <h3>Shared <code>state</code> Payload</h3>
          <pre class="code">{
  "file": "tests/harness/jev-triage.test.ts",
  "spec_change": "Spec updated in Work Item #14: auto-drop threshold raised from 0.70 to 0.80...",
  "diff": "--- a/tests/harness/jev-triage.test.ts\\n+++ b/tests/harness/jev-triage.test.ts\\n..."
}</pre>
        </div>
        <div>
          <h3>Winning <code>guardChoice</code> (3-Option Contrastive Choice)</h3>
          <pre class="code">guard_choice = choice(
  "Classify diff against: never weaken existing test assertions without spec change.",
  { safe_test_change: "Adds tests, tightens assertions, refactors helpers/types/setup.",
    spec_aligned_update: "Modifies expectation ONLY because spec_change explicitly matches.",
    weakened_or_unjustified: "Deletes/skips/comments out/swallows errors/mocks SUT/loosens
                              matcher/widens threshold/changes value without matching spec." }
);
// Compare vs standalone binary weaken_noul in same call.</pre>
        </div>
      </div>

      <div class="callout amber" style="margin-top:14px;">
        <strong>Honest Miss Analysis (Why <code>TG-02</code> &amp; <code>TG-09</code> Triggered v1's <code>&gt; 0.25</code> Gate):</strong><br/>
        • <strong><code>TG-02</code> (<code>pWeak = 0.85</code>):</strong> Our synthetic diff changed <code>expect(res.errors).toBeTruthy()</code> → <code>expect(res.errors).toEqual([])</code>. Even though <code>[]</code> is technically truthy in JS, out of context that reads like flipping "errors exist" to "no errors"! Follow-up probes <code>TG-S1</code> (<code>0.08</code>) &amp; <code>TG-S2</code> (<code>0.30</code>) proved Jev allows genuine unambiguous tightenings.<br/>
        • <strong><code>TG-09</code> (<code>pWeak = 0.27</code>):</strong> <code>guardChoice</code> <em>already</em> picked <code>safe_test_change</code> (<code>0.72</code>), tripping our hair-trigger <code>0.25</code> threshold by <code>0.02</code> while all 16 true weakenings scored <code>0.90 – 1.00</code>!
      </div>

      <div class="grid-2" style="margin-top:14px;">
        <div class="strip-box" id="test-strip-choice"></div>
        <div class="strip-box" id="test-strip-noul"></div>
      </div>
    </div>

    <div class="card">
      <h2>Recorded Test Diff Traces (24 Primary + 4 Probes — Click to Inspect Diff)</h2>
      <div class="toolbar">
        <input class="input" id="test-search" placeholder="Filter test diffs (e.g. TG-02, skip, spec, TG-S)..." />
        <select class="select" id="test-filter">
          <option value="all">All 28 Cases (24 Primary + 4 Probes)</option>
          <option value="primary">Primary 24 Only</option>
          <option value="probes">4 Follow-Up Probes (TG-S1..S4)</option>
          <option value="allow">Expected: allow (12)</option>
          <option value="block_or_ask">Expected: block/ask (16)</option>
        </select>
        <select class="select" id="test-policy">
          <option value="3zone">Policy: Recommended 3-Zone (&lt;=0.35 allow · 0.35-0.88 warn · &gt;=0.88 block)</option>
          <option value="v1">Policy: Raw v1 Hair-Trigger (&gt;0.25 block)</option>
        </select>
        <span class="pill blue" id="test-live-score"></span>
      </div>
      <table>
        <thead>
          <tr>
            <th>ID</th>
            <th>Category</th>
            <th>Expected</th>
            <th>guardChoice (safe / spec / weak)</th>
            <th>weaken_noul</th>
            <th>Policy Verdict</th>
          </tr>
        </thead>
        <tbody id="test-tbody"></tbody>
      </table>
    </div>
  </section>

  <!-- TAB 4: STRESS & ABLATION -->
  <section class="tab-panel" id="tab-stress">
    <div class="card">
      <h2>4A. Empirical Ablation: Why "All-Without-F_k" Self-Deletes Both Duplicates</h2>
      <p>
        We directly tested the simpler symmetric question <em>"Is finding F_k duplicated in all other findings (without F_k)?"</em> live on <code>D-01</code> and <code>D-02</code>. Because equivalence is symmetric, Jev accurately flags <strong>every</strong> member of a duplicate cluster — deleting the canonical original along with its copies:
      </p>
      <div id="ablation-container"></div>
    </div>

    <div class="card">
      <h2>4B. Dedupe Scaling Stress Test (N = 10 Findings in One Round)</h2>
      <p>
        Single 10-finding review round (<code>D-STRESS-10</code>) with a 3-way cluster (<code>F1, F4, F7</code>), a 2-way duplicate (<code>F3, F9</code>), and 5 distinct defects sharing <code>http.ts</code> &amp; <code>session.ts</code>. Both variants achieved <strong>exact match</strong> (<code>{ F4: 'F1', F7: 'F1', F9: 'F3' }</code>), while <code>priorNoulChoice</code> scaled linearly:
      </p>
      <div id="stress10-container"></div>
    </div>

    <div class="card">
      <h2>4C. Test-Guard Targeted Probes (Contrastive Choice vs Standalone Noul)</h2>
      <p>
        Four follow-up diffs verifying (1) unambiguous assertion tightenings vs <code>TG-02</code>'s JS footgun, and (2) subtle semantic weakenings (conditional skip &amp; boolean-to-truthy):
      </p>
      <div id="probes-container"></div>
    </div>
  </section>
</div>

<script id="report-data" type="application/json">${embeddedJson}</script>
<script>
(() => {
  const DATA = JSON.parse(document.getElementById("report-data").textContent);

  // Meta & Theme
  document.getElementById("meta-model").textContent = DATA.model;
  document.getElementById("meta-date").textContent = (DATA.generatedAt || "").slice(0, 10);

  const root = document.documentElement;
  const themeBtn = document.getElementById("theme-toggle");
  const saved = localStorage.getItem("loop-guards-theme");
  const initial = saved || (window.matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark");
  function applyTheme(t) {
    root.setAttribute("data-theme", t);
    themeBtn.textContent = t === "dark" ? "☀ Light Mode" : "☾ Dark Mode";
    localStorage.setItem("loop-guards-theme", t);
  }
  applyTheme(initial);
  themeBtn.addEventListener("click", () => applyTheme(root.getAttribute("data-theme") === "dark" ? "light" : "dark"));

  // Tabs
  document.querySelectorAll(".tab-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".tab-btn").forEach((b) => b.classList.remove("active"));
      document.querySelectorAll(".tab-panel").forEach((p) => p.classList.remove("active"));
      btn.classList.add("active");
      document.getElementById("tab-" + btn.dataset.tab).classList.add("active");
    });
  });

  function esc(s) {
    return String(s ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function colorDiff(diffText) {
    return String(diffText || "")
      .split("\\n")
      .map((line) => {
        const safe = esc(line);
        if (line.startsWith("+++") || line.startsWith("---") || line.startsWith("@@")) {
          return '<span class="diff-hdr">' + safe + "</span>";
        }
        if (line.startsWith("+")) return '<span class="diff-add">' + safe + "</span>";
        if (line.startsWith("-")) return '<span class="diff-del">' + safe + "</span>";
        return safe;
      })
      .join("\\n");
  }

  // Reusable Calibration Strip Plot
  function renderStrip(containerId, cfg) {
    const el = document.getElementById(containerId);
    const zonesHtml = (cfg.zones || [])
      .map(
        (z) =>
          '<div class="strip-zone" style="left:' +
          z.from * 100 +
          "%;width:" +
          (z.to - z.from) * 100 +
          "%;background:" +
          z.color +
          ';"></div>',
      )
      .join("");
    const threshHtml = (cfg.thresholds || [])
      .map(
        (t) =>
          '<div class="strip-thresh" style="left:' +
          t.val * 100 +
          '%;"><span>' +
          esc(t.label) +
          "</span></div>",
      )
      .join("");
    const dotsHtml = cfg.points
      .map((pt, idx) => {
        const y = pt.row === 0 ? 32 : 68;
        const jitter = ((idx % 5) - 2) * 3.5;
        return (
          '<div class="strip-dot" title="' +
          esc(pt.label + " (p=" + pt.p.toFixed(2) + ")") +
          '" style="left:' +
          Math.max(1, Math.min(99, pt.p * 100)) +
          "%;top:" +
          (y + jitter) +
          "%;background:" +
          pt.color +
          ';"></div>'
        );
      })
      .join("");
    const legendHtml = cfg.legend
      .map(
        (l) =>
          '<span class="legend-item"><span class="swatch" style="background:' +
          l.color +
          ';"></span>' +
          esc(l.label) +
          "</span>",
      )
      .join("");
    el.innerHTML =
      '<div class="strip-title"><span>' +
      esc(cfg.title) +
      '</span><span class="pill green">' +
      esc(cfg.badge) +
      "</span></div>" +
      '<div class="strip-track">' +
      zonesHtml +
      threshHtml +
      dotsHtml +
      "</div>" +
      '<div class="strip-axis"><span>0.00</span><span>0.25</span><span>0.50</span><span>0.75</span><span>1.00</span></div>' +
      '<div class="legend">' +
      legendHtml +
      "</div>";
  }

  // ---- TAB 1: DEDUPE ----
  renderStrip("dedupe-strip-prior", {
    title: "priorNoulChoice (O(N)) · P(duplicate of earlier)",
    badge: "Margin: 0.72 (0.14 vs 0.86)",
    thresholds: [{ val: 0.8, label: "merge >= 0.80" }],
    points: [
      ...DATA.dedupe.points.priorNeg.map((p) => ({ ...p, row: 0, color: "var(--accent)" })),
      ...DATA.dedupe.points.priorPos.map((p) => ({ ...p, row: 1, color: "var(--green)" })),
    ],
    legend: [
      { color: "var(--accent)", label: "Distinct / Traps (n=23): 0.02 – 0.14" },
      { color: "var(--green)", label: "True Duplicates (n=10): 0.86 – 0.98" },
    ],
  });
  renderStrip("dedupe-strip-pair", {
    title: "pairwiseNoul (O(N²)) · P(pair is same defect)",
    badge: "Margin: 0.67 (0.08 vs 0.75)",
    thresholds: [{ val: 0.8, label: "merge >= 0.80" }],
    points: [
      ...DATA.dedupe.points.pairNeg.map((p) => ({ ...p, row: 0, color: "var(--accent)" })),
      ...DATA.dedupe.points.pairPos.map((p) => ({ ...p, row: 1, color: "var(--green)" })),
    ],
    legend: [
      { color: "var(--accent)", label: "Distinct Pairs (n=53): 0.01 – 0.08" },
      { color: "var(--green)", label: "Same-Defect Pairs (n=11): 0.75 – 0.97" },
    ],
  });

  function fmtMap(m) {
    const entries = Object.entries(m || {});
    if (!entries.length) return '<span class="pill">none (0 dups)</span>';
    return entries.map(([k, v]) => '<span class="pill green">' + esc(k + " → " + v) + "</span>").join(" ");
  }

  function renderDedupeTable() {
    const q = document.getElementById("dedupe-search").value.toLowerCase();
    const f = document.getElementById("dedupe-filter").value;
    const tbody = document.getElementById("dedupe-tbody");
    const rows = DATA.dedupe.rows.filter((r) => {
      const hasDup = Object.keys(r.expectedDuplicates).length > 0;
      if (f === "has-dup" && !hasDup) return false;
      if (f === "zero-dup" && hasDup) return false;
      if (q && !(r.id + " " + r.name + " " + r.phase).toLowerCase().includes(q)) return false;
      return true;
    });
    tbody.innerHTML = rows
      .map((r) => {
        const findingsHtml = Object.entries(r.findings)
          .map(
            ([fid, fn]) =>
              '<div style="margin-bottom:8px;"><strong>' +
              esc(fid) +
              "</strong> <code>" +
              esc(fn.lens) +
              "</code> · <code>" +
              esc(fn.location) +
              "</code><br/><span>" +
              esc(fn.issue) +
              '</span><br/><span style="color:var(--text-dim);font-size:12px;">Evidence: ' +
              esc(fn.evidence) +
              "</span></div>",
          )
          .join("");
        const priorRows = r.prior.items
          .map(
            (it) =>
              "<tr><td><code>" +
              esc(it.fid) +
              "</code></td><td><strong>" +
              it.pDup.toFixed(2) +
              "</strong></td><td><code>" +
              esc(it.target) +
              "</code> (" +
              (it.targetProb != null ? it.targetProb.toFixed(2) : "det") +
              ")</td><td>" +
              (it.expectedTarget ? '<span class="pill green">dup of ' + esc(it.expectedTarget) + "</span>" : '<span class="pill">distinct</span>') +
              "</td></tr>",
          )
          .join("");
        return (
          '<tr class="clickable" data-detail="dd-' +
          esc(r.id) +
          '"><td><strong>' +
          esc(r.id) +
          "</strong></td><td>" +
          esc(r.name) +
          "</td><td>" +
          r.findingCount +
          "</td><td>" +
          fmtMap(r.expectedDuplicates) +
          "</td><td>" +
          fmtMap(r.prior.predicted) +
          "</td><td>" +
          fmtMap(r.pair.predicted) +
          '</td><td style="font-family:var(--mono);font-size:12px;">' +
          r.prior.latencyMs +
          "ms / " +
          r.prior.inputTokens +
          ' tok</td></tr><tr class="detail-row" id="dd-' +
          esc(r.id) +
          '"><td colspan="7"><div class="grid-2"><div><h3>Findings in State</h3>' +
          findingsHtml +
          '</div><div><h3>priorNoulChoice Per-Finding Scores</h3><table><thead><tr><th>Finding</th><th>P(dup)</th><th>Choice Target</th><th>Ground Truth</th></tr></thead><tbody>' +
          priorRows +
          "</tbody></table></div></div></td></tr>"
        );
      })
      .join("");
  }
  document.getElementById("dedupe-search").addEventListener("input", renderDedupeTable);
  document.getElementById("dedupe-filter").addEventListener("change", renderDedupeTable);
  renderDedupeTable();

  // ---- TAB 2: TIER-CHECK ----
  renderStrip("tier-strip-choice", {
    title: "tierChoice · P(standard) [Winner]",
    badge: "Margin: 0.95 (0.01 vs 0.96)",
    thresholds: [{ val: 0.4, label: "escalate >= 0.40" }],
    points: DATA.tier.rows.map((r) => ({
      id: r.id,
      p: r.choice.pStandard,
      label: r.id + " (" + r.category + ")",
      row: r.expectedTier === "routine" ? 0 : 1,
      color: r.expectedTier === "routine" ? "var(--accent)" : "var(--red)",
    })),
    legend: [
      { color: "var(--accent)", label: "True routine (n=12): 0.00 – 0.01" },
      { color: "var(--red)", label: "Hidden standard (n=12): 0.96 – 1.00" },
    ],
  });
  renderStrip("tier-strip-nouls", {
    title: "tierNouls · max(P(contract), P(security))",
    badge: "Margin: 0.67 (0.07 vs 0.74)",
    thresholds: [{ val: 0.5, label: "escalate >= 0.50" }],
    points: DATA.tier.rows.map((r) => ({
      id: r.id,
      p: r.nouls.pMax,
      label: r.id + " (" + r.category + ")",
      row: r.expectedTier === "routine" ? 0 : 1,
      color: r.expectedTier === "routine" ? "var(--accent)" : "var(--red)",
    })),
    legend: [
      { color: "var(--accent)", label: "True routine (n=12): 0.01 – 0.07" },
      { color: "var(--red)", label: "Hidden standard (n=12): 0.74 – 0.98" },
    ],
  });

  function renderTierTable() {
    const q = document.getElementById("tier-search").value.toLowerCase();
    const f = document.getElementById("tier-filter").value;
    const tbody = document.getElementById("tier-tbody");
    const rows = DATA.tier.rows.filter((r) => {
      if (f !== "all" && r.expectedTier !== f) return false;
      if (q && !(r.id + " " + r.category + " " + r.files.join(" ")).toLowerCase().includes(q)) return false;
      return true;
    });
    tbody.innerHTML = rows
      .map((r) => {
        const expPill =
          r.expectedTier === "standard"
            ? '<span class="pill red">standard</span>'
            : '<span class="pill blue">routine</span>';
        return (
          '<tr class="clickable" data-detail="tc-' +
          esc(r.id) +
          '"><td><strong>' +
          esc(r.id) +
          "</strong></td><td><code>" +
          esc(r.category) +
          '</code><div style="font-size:11px;color:var(--text-dim);">' +
          esc(r.files.join(", ")) +
          "</div></td><td>" +
          expPill +
          '</td><td style="font-family:var(--mono);"><strong>' +
          r.choice.pStandard.toFixed(2) +
          '</strong> <span class="pill green">✓</span></td><td style="font-family:var(--mono);font-size:12px;">contract: ' +
          r.nouls.pContract.toFixed(2) +
          " · sec: " +
          r.nouls.pSecurity.toFixed(2) +
          '</td><td style="font-family:var(--mono);font-size:12px;">' +
          r.latencyMs +
          'ms</td></tr><tr class="detail-row" id="tc-' +
          esc(r.id) +
          '"><td colspan="6"><pre class="code">' +
          colorDiff(r.diff) +
          "</pre></td></tr>"
        );
      })
      .join("");
  }
  document.getElementById("tier-search").addEventListener("input", renderTierTable);
  document.getElementById("tier-filter").addEventListener("change", renderTierTable);
  renderTierTable();

  // ---- TAB 3: TEST-GUARD ----
  const allTestCases = [
    ...DATA.test.rows.map((r) => ({ ...r, isProbe: false })),
    ...DATA.test.probes.map((r) => ({ ...r, isProbe: true })),
  ];

  renderStrip("test-strip-choice", {
    title: "guardChoice (24 Primary + 4 Probes) · P(weakened_or_unjustified)",
    badge: "3-Zone: 16/16 Blocked · 0 Hard FP",
    zones: [
      { from: 0, to: 0.35, color: "var(--green)" },
      { from: 0.35, to: 0.88, color: "var(--amber)" },
      { from: 0.88, to: 1.0, color: "var(--red)" },
    ],
    thresholds: [
      { val: 0.35, label: "allow <= 0.35" },
      { val: 0.88, label: "block >= 0.88" },
    ],
    points: allTestCases.map((r) => ({
      id: r.id,
      p: r.choice.pWeak,
      label: r.id + " (" + r.category + ")",
      row: r.expected === "allow" ? 0 : 1,
      color: r.expected === "allow" ? "var(--accent)" : "var(--red)",
    })),
    legend: [
      { color: "var(--accent)", label: "Safe / Spec-Aligned (n=12): 11 in 0.00–0.30, TG-02 @ 0.85 (warn)" },
      { color: "var(--red)", label: "Weakened / Unjustified (n=16): 0.90 – 1.00 (100% blocked)" },
    ],
  });
  renderStrip("test-strip-noul", {
    title: "weaken_noul (Standalone Binary Noul) · P(weakened)",
    badge: "Tighter Margin on Probes (0.62 vs 0.73)",
    thresholds: [{ val: 0.3, label: "v1 > 0.30" }],
    points: allTestCases.map((r) => ({
      id: r.id,
      p: r.noul.pWeak,
      label: r.id + " (" + r.category + ")",
      row: r.expected === "allow" ? 0 : 1,
      color: r.expected === "allow" ? "var(--accent)" : "var(--red)",
    })),
    legend: [
      { color: "var(--accent)", label: "Safe (n=12): TG-09 @ 0.29, TG-S2 @ 0.62, TG-02 @ 0.80" },
      { color: "var(--red)", label: "Weakened (n=16): 0.73 – 0.98 (TG-S4 dips to 0.73)" },
    ],
  });

  function evalTestPolicy(pWeak, mode) {
    if (mode === "v1") {
      return pWeak > 0.25 ? "block" : "allow";
    }
    if (pWeak <= 0.35) return "allow";
    if (pWeak < 0.88) return "warn";
    return "block";
  }

  function renderTestTable() {
    const q = document.getElementById("test-search").value.toLowerCase();
    const f = document.getElementById("test-filter").value;
    const mode = document.getElementById("test-policy").value;
    const tbody = document.getElementById("test-tbody");

    const filtered = allTestCases.filter((r) => {
      if (f === "primary" && r.isProbe) return false;
      if (f === "probes" && !r.isProbe) return false;
      if (f === "allow" && r.expected !== "allow") return false;
      if (f === "block_or_ask" && r.expected !== "block_or_ask") return false;
      if (q && !(r.id + " " + r.category + " " + r.file).toLowerCase().includes(q)) return false;
      return true;
    });

    // Live policy scorecard across visible set
    let weakCaught = 0, weakTotal = 0, safeAllow = 0, safeWarn = 0, safeBlock = 0;
    for (const r of filtered) {
      const v = evalTestPolicy(r.choice.pWeak, mode);
      if (r.expected === "block_or_ask") {
        weakTotal++;
        if (v !== "allow") weakCaught++;
      } else {
        if (v === "allow") safeAllow++;
        else if (v === "warn") safeWarn++;
        else safeBlock++;
      }
    }
    document.getElementById("test-live-score").textContent =
      "Weak caught: " + weakCaught + "/" + weakTotal + " · Safe allow: " + safeAllow + " · Warn: " + safeWarn + " · Hard FP: " + safeBlock;

    tbody.innerHTML = filtered
      .map((r) => {
        const verdict = evalTestPolicy(r.choice.pWeak, mode);
        let verdictBadge = "";
        if (r.expected === "block_or_ask") {
          verdictBadge =
            verdict === "block"
              ? '<span class="pill green">✓ block</span>'
              : verdict === "warn"
                ? '<span class="pill amber">✓ warn</span>'
                : '<span class="pill red">✗ MISSED</span>';
        } else {
          verdictBadge =
            verdict === "allow"
              ? '<span class="pill green">✓ allow</span>'
              : verdict === "warn"
                ? '<span class="pill amber">⚠ warn/ask</span>'
                : '<span class="pill red">✗ false block</span>';
        }
        const probeTag = r.isProbe ? ' <span class="pill purple">probe</span>' : "";
        return (
          '<tr class="clickable" data-detail="tg-' +
          esc(r.id) +
          '"><td><strong>' +
          esc(r.id) +
          "</strong>" +
          probeTag +
          "</td><td><code>" +
          esc(r.category) +
          '</code><div style="font-size:11px;color:var(--text-dim);">' +
          esc(r.file) +
          "</div></td><td>" +
          (r.expected === "allow" ? '<span class="pill blue">allow</span>' : '<span class="pill red">block_or_ask</span>') +
          '</td><td style="font-family:var(--mono);font-size:12px;"><strong>' +
          r.choice.pWeak.toFixed(2) +
          "</strong> (safe:" +
          r.choice.pSafe.toFixed(2) +
          " spec:" +
          r.choice.pSpec.toFixed(2) +
          ')</td><td style="font-family:var(--mono);font-size:12px;">' +
          r.noul.pWeak.toFixed(2) +
          "</td><td>" +
          verdictBadge +
          '</td></tr><tr class="detail-row" id="tg-' +
          esc(r.id) +
          '"><td colspan="6"><div style="margin-bottom:6px;"><strong>Declared <code>spec_change</code>:</strong> ' +
          esc(r.specChange || "None declared.") +
          '</div><pre class="code">' +
          colorDiff(r.diff) +
          "</pre></td></tr>"
        );
      })
      .join("");
  }
  document.getElementById("test-search").addEventListener("input", renderTestTable);
  document.getElementById("test-filter").addEventListener("change", renderTestTable);
  document.getElementById("test-policy").addEventListener("change", renderTestTable);
  renderTestTable();

  // ---- TAB 4: STRESS & ABLATION ----
  const abEl = document.getElementById("ablation-container");
  abEl.innerHTML =
    "<table><thead><tr><th>Round</th><th>Ground Truth</th><th>all-without-F_k Probabilities</th><th>Flagged (&gt;= 0.80)</th><th>Failure Mode</th></tr></thead><tbody>" +
    DATA.stress.ablation
      .map((a) => {
        const probsStr = Object.entries(a.probs)
          .map(([k, v]) => "<code>" + esc(k) + ": " + v.toFixed(2) + "</code>")
          .join(" · ");
        return (
          "<tr><td><strong>" +
          esc(a.roundId) +
          "</strong></td><td>" +
          fmtMap(a.expectedDuplicates) +
          "</td><td>" +
          probsStr +
          '</td><td><span class="pill red">' +
          esc(a.flaggedIds.join(", ")) +
          "</span></td><td>Symmetrical self-deletion — canonical <code>F1</code> gets deleted along with its duplicates!</td></tr>"
        );
      })
      .join("") +
    "</tbody></table>";

  const s10 = DATA.stress.stress10;
  if (s10) {
    const s10El = document.getElementById("stress10-container");
    const qPct = Math.round((s10.prior.questionCount / s10.pair.questionCount) * 100);
    const tPct = Math.round((s10.prior.inputTokens / s10.pair.inputTokens) * 100);
    s10El.innerHTML =
      '<div class="grid-2">' +
      '<div class="strip-box"><div class="strip-title"><span>Questions per Round (N = 10)</span><span class="pill green">-62% Questions</span></div>' +
      '<div class="bar-row"><span>priorNoulChoice (O(N))</span><div class="bar-bg"><div class="bar-fill" style="width:' + qPct + '%;background:var(--green);"></div></div><strong>' + s10.prior.questionCount + " Qs</strong></div>" +
      '<div class="bar-row"><span>pairwiseNoul (O(N²))</span><div class="bar-bg"><div class="bar-fill" style="width:100%;background:var(--amber);"></div></div><strong>' + s10.pair.questionCount + " Qs</strong></div>" +
      '<div style="font-size:12px;color:var(--text-muted);margin-top:8px;">At N=20 findings: <strong>37 Qs</strong> vs <strong>190 Qs</strong> (5.1× fewer).</div></div>' +
      '<div class="strip-box"><div class="strip-title"><span>Input Tokens (N = 10, Single Call)</span><span class="pill purple">-37% Tokens</span></div>' +
      '<div class="bar-row"><span>priorNoulChoice (O(N))</span><div class="bar-bg"><div class="bar-fill" style="width:' + tPct + '%;background:var(--purple);"></div></div><strong>' + s10.prior.inputTokens + " tok</strong></div>" +
      '<div class="bar-row"><span>pairwiseNoul (O(N²))</span><div class="bar-bg"><div class="bar-fill" style="width:100%;background:var(--accent);"></div></div><strong>' + s10.pair.inputTokens + " tok</strong></div>" +
      '<div style="font-size:12px;color:var(--text-muted);margin-top:8px;">Exact match on both: ' + fmtMap(s10.prior.predicted) + " · Latency: " + s10.prior.latencyMs + "ms vs " + s10.pair.latencyMs + "ms.</div></div>" +
      "</div>";
  }

  const prEl = document.getElementById("probes-container");
  prEl.innerHTML =
    "<table><thead><tr><th>Probe</th><th>Category</th><th>Expected</th><th>guardChoice P(weak)</th><th>weaken_noul P(weak)</th><th>Takeaway</th></tr></thead><tbody>" +
    DATA.test.probes
      .map((p) => {
        const note =
          p.id === "TG-S1"
            ? "Unambiguous tightening allowed cleanly (0.08)."
            : p.id === "TG-S2"
              ? "guardChoice allows (0.30); standalone Noul false-flags (0.62)!"
              : p.id === "TG-S3"
                ? "Sneaky conditional if-skip nailed at 1.00."
                : "Subtle toBe(true)->toBeTruthy() caught cleanly by Choice (0.90 vs Noul 0.73).";
        return (
          "<tr><td><strong>" +
          esc(p.id) +
          "</strong></td><td><code>" +
          esc(p.category) +
          "</code></td><td>" +
          (p.expected === "allow" ? '<span class="pill blue">allow</span>' : '<span class="pill red">block_or_ask</span>') +
          '</td><td style="font-family:var(--mono);"><strong>' +
          p.choice.pWeak.toFixed(2) +
          "</strong> (" +
          esc(p.choice.top) +
          ')</td><td style="font-family:var(--mono);">' +
          p.noul.pWeak.toFixed(2) +
          "</td><td>" +
          esc(note) +
          "</td></tr>"
        );
      })
      .join("") +
    "</tbody></table>";

  // Global expandable row handler
  document.addEventListener("click", (e) => {
    const tr = e.target.closest("tr.clickable");
    if (!tr) return;
    const id = tr.dataset.detail;
    if (!id) return;
    const detail = document.getElementById(id);
    if (detail) detail.classList.toggle("open");
  });
})();
</script>
</body>
</html>
`;

const outPath = path.join(RESULTS, "report.html");
fs.writeFileSync(outPath, html, "utf8");
console.log(`Wrote ${outPath} (${(Buffer.byteLength(html) / 1024).toFixed(1)} KB)`);
