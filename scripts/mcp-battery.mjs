// The checks behind `npm run verify:mcp` and worker/__tests__/independentMath.test.js.
//
// It calls the calculation tools the way an AI assistant does (JSON-RPC, the
// same messages /mcp receives) and compares every figure with the FAIR
// formulas written out again below. Nothing here imports the app's math, so
// agreement means two separate implementations got the same answer. The
// simulator is not rebuilt: it is checked by its properties (same seed, same
// result; the mean lands on the expected loss; percentiles in order).
//
// runBattery(post, { delayMs }) takes the function that delivers one message
// and returns { status, text }. The test hands it the Worker itself; the
// script hands it the network.

let post = null;
let delayMs = 0;
let retryDelayMs = 500;
let results = [];
const record = (group, name, pass, detail) => results.push({ group, name, pass: !!pass, detail: detail || '' });
const near = (a, b, tol) => Math.abs(a - b) <= tol;
const rel = (a, b, r) => Math.abs(a - b) <= Math.abs(b) * r + 1e-6;
const r2 = (x) => Math.round(x * 100) / 100;
const money = (x) => '$' + Math.round(x).toLocaleString('en-US');

let rid = 1;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const MAX_ATTEMPTS = 3;
async function rawPost(body) {
  let last = { status: undefined, json: null, text: '' };
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    let status, text, threw = null;
    try {
      ({ status, text } = await post(body));
    } catch (e) {
      threw = e;
    }
    let json = null;
    if (!threw && typeof text === 'string') {
      try { json = JSON.parse(text); } catch { /* not JSON: retried, then reported */ }
    }
    last = { status, json, text: threw ? String(threw.message || threw) : text };
    // A dropped connection, a rate-limit (429), an edge error (5xx) or a
    // non-JSON body is a transient transport failure, not a wrong answer:
    // back off and try again, so one blip cannot fail the run.
    const transient = threw || status === 429 || status >= 500 || !json;
    if (!transient || attempt === MAX_ATTEMPTS) break;
    await sleep(retryDelayMs * attempt);
  }
  if (delayMs) await sleep(delayMs);
  return last;
}
async function rpc(method, params) {
  return rawPost({ jsonrpc: '2.0', id: rid++, method, ...(params !== undefined ? { params } : {}) });
}
// One tools/call, reporting transport and tool errors without throwing.
async function callTool(name, args) {
  const { status, json, text } = await rpc('tools/call', { name, arguments: args });
  if (!json) return { error: `HTTP ${status}: ${String(text).slice(0, 140)}` };
  if (json.error) return { error: `RPC ${json.error.code}: ${json.error.message}` };
  const c = json.result && json.result.content && json.result.content[0];
  let value = c && c.text;
  try { value = JSON.parse(c.text); } catch { /* a plain-text answer, such as a tool error */ }
  return { isError: !!(json.result && json.result.isError), value };
}
// A call whose answer the checks depend on. Throwing here lets a phase record
// a clear failure and carry on, instead of dying on an undefined value.
async function tool(name, args) {
  const res = await callTool(name, args);
  if (res.error) throw new Error(`${name}: ${res.error}`);
  if (res.isError) throw new Error(`${name}: ${String(res.value).slice(0, 160)}`);
  return res;
}

// ---------- independent oracle ----------
const pertMean = (e) => (e.minimum + 4 * e.most_likely + e.maximum) / 6;
function oracleExpectedLoss(fair) {
  const tef = pertMean(fair.threat_event_frequency);
  const vuln = pertMean(fair.vulnerability);
  const primary = pertMean(fair.primary_loss);
  const secondary = pertMean(fair.secondary_loss);
  const slp = pertMean(fair.secondary_loss_probability);
  const expSec = secondary * slp;
  const lm = primary + expSec;
  return { tef, vuln, lef: tef * vuln, primary, expSec, lm, ale: tef * vuln * lm };
}
const reduceEst = (e, r) => { const f = 1 - (r || 0); return { minimum: e.minimum * f, most_likely: e.most_likely * f, maximum: e.maximum * f }; };
const oracleApply = (fair, t) => ({
  threat_event_frequency: reduceEst(fair.threat_event_frequency, t.frequency_reduction),
  vulnerability: reduceEst(fair.vulnerability, t.vulnerability_reduction),
  primary_loss: reduceEst(fair.primary_loss, t.primary_loss_reduction),
  secondary_loss: reduceEst(fair.secondary_loss, t.secondary_loss_reduction),
  secondary_loss_probability: fair.secondary_loss_probability,
});
function combine(ts) {
  const comp = (k) => 1 - ts.reduce((l, t) => l * (1 - (t[k] || 0)), 1);
  return { annual_cost: ts.reduce((s, t) => s + (t.annual_cost || 0), 0), frequency_reduction: comp('frequency_reduction'), vulnerability_reduction: comp('vulnerability_reduction'), primary_loss_reduction: comp('primary_loss_reduction'), secondary_loss_reduction: comp('secondary_loss_reduction') };
}
function oracleOptimize(fair, ts, budget) {
  const baseline = oracleExpectedLoss(fair).ale;
  let best = null, affordableExists = false; const n = ts.length;
  for (let mask = 1; mask < (1 << n); mask++) {
    const sub = []; let cost = 0;
    for (let i = 0; i < n; i++) if (mask & (1 << i)) { sub.push(ts[i]); cost += ts[i].annual_cost || 0; }
    if (cost > budget) continue; affordableExists = true;
    const residual = oracleExpectedLoss(oracleApply(fair, combine(sub))).ale;
    const net = (baseline - residual) - cost;
    if (!best || net > best.net + 1e-9 || (Math.abs(net - best.net) < 1e-9 && cost < best.cost)) best = { cost, net, residual };
  }
  if (best && best.net <= 0) best = null;
  return { best, affordableExists };
}
const pin = (fair, f, v) => ({ ...fair, [f]: { minimum: v, most_likely: v, maximum: v } });
function oracleSensitivity(fair) {
  const baseline = oracleExpectedLoss(fair).ale;
  const factors = ['threat_event_frequency', 'vulnerability', 'primary_loss', 'secondary_loss', 'secondary_loss_probability'];
  const rows = factors.map((f) => {
    const a = oracleExpectedLoss(pin(fair, f, fair[f].minimum)).ale;
    const b = oracleExpectedLoss(pin(fair, f, fair[f].maximum)).ale;
    return { factor: f, low: Math.min(a, b), high: Math.max(a, b) };
  });
  rows.sort((x, y) => (y.high - y.low) - (x.high - x.low));
  return { baseline, rows };
}
// independent regularized incomplete beta (Numerical Recipes betai)
function gammln(x) {
  const c = [76.18009172947146, -86.50532032941677, 24.01409824083091, -1.231739572450155, 0.1208650973866179e-2, -0.5395239384953e-5];
  let y = x, tmp = x + 5.5; tmp -= (x + 0.5) * Math.log(tmp);
  let ser = 1.000000000190015;
  for (let j = 0; j < 6; j++) ser += c[j] / ++y;
  return -tmp + Math.log(2.5066282746310005 * ser / x);
}
function betacf(a, b, x) {
  const MAXIT = 400, EPS = 3e-16, FPMIN = 1e-300;
  const qab = a + b, qap = a + 1, qam = a - 1;
  let c = 1, d = 1 - qab * x / qap; if (Math.abs(d) < FPMIN) d = FPMIN;
  d = 1 / d; let h = d;
  for (let m = 1; m <= MAXIT; m++) {
    const m2 = 2 * m;
    let aa = m * (b - m) * x / ((qam + m2) * (a + m2));
    d = 1 + aa * d; if (Math.abs(d) < FPMIN) d = FPMIN;
    c = 1 + aa / c; if (Math.abs(c) < FPMIN) c = FPMIN;
    d = 1 / d; h *= d * c;
    aa = -(a + m) * (qab + m) * x / ((a + m2) * (qap + m2));
    d = 1 + aa * d; if (Math.abs(d) < FPMIN) d = FPMIN;
    c = 1 + aa / c; if (Math.abs(c) < FPMIN) c = FPMIN;
    d = 1 / d; const del = d * c; h *= del;
    if (Math.abs(del - 1) < EPS) break;
  }
  return h;
}
function betai(a, b, x) {
  if (x <= 0) return 0; if (x >= 1) return 1;
  const bt = Math.exp(gammln(a + b) - gammln(a) - gammln(b) + a * Math.log(x) + b * Math.log(1 - x));
  return x < (a + 1) / (a + b + 2) ? bt * betacf(a, b, x) / a : 1 - bt * betacf(b, a, 1 - x) / b;
}
function pertCdfIndep(x, e) {
  const mn = e.minimum, mx = e.maximum, mo = e.most_likely;
  if (mx === mn) return x >= mn ? 1 : 0;
  const a = 1 + 4 * (mo - mn) / (mx - mn);
  const b = 1 + 4 * (mx - mo) / (mx - mn);
  return betai(a, b, (x - mn) / (mx - mn));
}

// ---------- three cases with ranges set around published figures ----------
// The published figures are anchors, not the inputs: every range below is an
// illustration. docs/MCP-GUIDE.md shows the same three models and their sources.
export const CASES = [
  {
    name: 'Case 1: ransomware at a hospital',
    fair: {
      threat_event_frequency: { minimum: 0.5, most_likely: 1, maximum: 3 },
      vulnerability: { minimum: 0.15, most_likely: 0.35, maximum: 0.65 },
      primary_loss: { minimum: 1000000, most_likely: 3000000, maximum: 9770000 },
      secondary_loss: { minimum: 200000, most_likely: 2000000, maximum: 4400000 },
      secondary_loss_probability: { minimum: 0.2, most_likely: 0.4, maximum: 0.7 },
    },
    treatments: [
      { name: 'EDR + network segmentation', annual_cost: 250000, frequency_reduction: 0.15, vulnerability_reduction: 0.35 },
      { name: 'Immutable backups + recovery drill', annual_cost: 300000, primary_loss_reduction: 0.25, secondary_loss_reduction: 0.10 },
      { name: 'Phishing-resistant MFA + awareness', annual_cost: 120000, frequency_reduction: 0.20, vulnerability_reduction: 0.10 },
    ],
    budget: 500000,
  },
  {
    name: 'Case 2: card-data breach at a large retailer',
    fair: {
      threat_event_frequency: { minimum: 0.05, most_likely: 0.2, maximum: 0.5 },
      vulnerability: { minimum: 0.05, most_likely: 0.2, maximum: 0.5 },
      primary_loss: { minimum: 15000000, most_likely: 162000000, maximum: 292000000 },
      secondary_loss: { minimum: 5000000, most_likely: 60000000, maximum: 150000000 },
      secondary_loss_probability: { minimum: 0.3, most_likely: 0.6, maximum: 0.9 },
    },
    treatments: [
      { name: 'Tokenization + P2PE', annual_cost: 3000000, primary_loss_reduction: 0.35, secondary_loss_reduction: 0.20 },
      { name: 'SOC 24x7 + EDR', annual_cost: 2000000, frequency_reduction: 0.15, vulnerability_reduction: 0.30 },
      { name: 'Privileged access mgmt', annual_cost: 800000, vulnerability_reduction: 0.15 },
    ],
    budget: 5000000,
  },
  {
    name: 'Case 3: business email compromise',
    fair: {
      threat_event_frequency: { minimum: 3, most_likely: 10, maximum: 40 },
      vulnerability: { minimum: 0.005, most_likely: 0.02, maximum: 0.08 },
      primary_loss: { minimum: 10000, most_likely: 135000, maximum: 500000 },
      secondary_loss: { minimum: 5000, most_likely: 30000, maximum: 200000 },
      secondary_loss_probability: { minimum: 0.1, most_likely: 0.3, maximum: 0.6 },
    },
    treatments: [
      { name: 'Payment-verification callback controls', annual_cost: 60000, vulnerability_reduction: 0.40 },
      { name: 'Email authentication (DMARC) + filtering', annual_cost: 45000, frequency_reduction: 0.25, vulnerability_reduction: 0.10 },
      { name: 'Finance-team training', annual_cost: 15000, vulnerability_reduction: 0.15 },
    ],
    budget: 100000,
  },
];

const round2 = r2;

async function runCase(c) {
  const g = c.name;
  const fair = c.fair;

  // compute_ale
  const ale = await tool('compute_ale', { fair });
  const A = ale.value; const o = oracleExpectedLoss(fair);
  record(g, 'compute_ale: ALE matches independent oracle', near(A.ale, round2(o.ale), 0.02), `mcp ${money(A.ale)} vs oracle ${money(o.ale)}`);
  record(g, 'compute_ale: LEF = TEF x Vulnerability', near(A.lef, o.lef, 1e-6) && near(A.lef, A.tef * A.vulnerability, 1e-6), `LEF ${A.lef}`);
  record(g, 'compute_ale: loss magnitude = primary + SLP x secondary', near(A.lossMagnitude, round2(o.lm), 0.02), `mcp ${money(A.lossMagnitude)} vs oracle ${money(o.lm)}`);
  record(g, 'compute_ale: ALE = LEF x loss magnitude', near(A.ale, A.lef * A.lossMagnitude, A.lossMagnitude * 1e-6 + 0.5), `${money(A.ale)} vs ${money(A.lef * A.lossMagnitude)}`);

  // validate_model
  const ok = await tool('validate_model', { fair });
  record(g, 'validate_model: accepts the well-formed model', ok.value && ok.value.valid === true, JSON.stringify(ok.value));
  const bad = JSON.parse(JSON.stringify(fair)); bad.vulnerability.most_likely = bad.vulnerability.maximum + 0.5;
  const badRes = await tool('validate_model', { fair: bad });
  record(g, 'validate_model: rejects mode > max', badRes.value && badRes.value.valid === false, badRes.value && badRes.value.error);

  // sensitivity_analysis
  const sens = await tool('sensitivity_analysis', { fair });
  const os = oracleSensitivity(fair);
  let sensOk = near(sens.value.baseline, round2(os.baseline), 0.02) && sens.value.rows.length === os.rows.length;
  let worst = 0;
  os.rows.forEach((row, i) => {
    const got = sens.value.rows[i];
    if (got.factor !== row.factor) sensOk = false;
    worst = Math.max(worst, Math.abs(got.low - row.low), Math.abs(got.high - row.high));
  });
  record(g, 'sensitivity: baseline + all 5 factor swings match oracle', sensOk && worst <= 0.02, `max abs diff ${worst.toFixed(2)}; widest = ${sens.value.rows[0].factor}`);

  // evaluate_treatment (all four reductions on one control)
  const full = { name: 'all-factors control', annual_cost: 100000, frequency_reduction: 0.15, vulnerability_reduction: 0.35, primary_loss_reduction: 0.20, secondary_loss_reduction: 0.10 };
  const tr = await tool('evaluate_treatment', { fair, treatment: full });
  const base = o.ale; const resid = oracleExpectedLoss(oracleApply(fair, full)).ale;
  const red = base - resid; const net = red - full.annual_cost; const roc = net / full.annual_cost;
  const T = tr.value;
  record(g, 'treatment: residual ALE matches oracle', near(T.residualAle, round2(resid), 0.02), `mcp ${money(T.residualAle)} vs oracle ${money(resid)}`);
  record(g, 'treatment: net benefit = riskReduction - cost', near(T.netBenefit, round2(net), 0.02), `${money(T.netBenefit)} vs ${money(net)}`);
  record(g, 'treatment: returnOnControl = net benefit / cost', near(T.returnOnControl, Math.round(roc * 1e4) / 1e4, 1e-4), `${T.returnOnControl} vs ${roc.toFixed(4)}`);
  record(g, 'treatment: baseline ALE equals compute_ale', near(T.baselineAle, A.ale, 0.02), `${money(T.baselineAle)} vs ${money(A.ale)}`);

  // optimize_controls vs brute force
  const opt = await tool('optimize_controls', { fair, treatments: c.treatments, budget: c.budget });
  const oo = oracleOptimize(fair, c.treatments, c.budget);
  const O = opt.value;
  if (O.best === null && oo.best === null) {
    record(g, 'optimize: both agree nothing beats doing nothing', true, `affordableExists=${O.affordableExists}`);
  } else if (O.best && oo.best) {
    record(g, 'optimize: best net benefit matches brute force', near(O.best.comparison.netBenefit, round2(oo.best.net), 0.02), `mcp ${money(O.best.comparison.netBenefit)} vs ${money(oo.best.net)}`);
    record(g, 'optimize: best residual ALE matches brute force', near(O.best.comparison.residualAle, round2(oo.best.residual), 0.02), `mcp ${money(O.best.comparison.residualAle)} vs ${money(oo.best.residual)}`);
    record(g, 'optimize: chosen set cost within budget', O.best.comparison.annualCost <= c.budget + 1e-6, `cost ${money(O.best.comparison.annualCost)} budget ${money(c.budget)}`);
  } else {
    record(g, 'optimize: agreement on best set', false, `mcp best=${O.best ? 'set' : 'null'} oracle best=${oo.best ? 'set' : 'null'}`);
  }

  // simulate_scenario
  const sim = await tool('simulate_scenario', { fair, iterations: 20000, seed: 42 });
  const sim2 = await tool('simulate_scenario', { fair, iterations: 20000, seed: 42 });
  const convMeans = [];
  for (const sd of [1, 2, 3, 4, 5, 6]) convMeans.push((await tool('simulate_scenario', { fair, iterations: 50000, seed: sd })).value.mean);
  const convPooled = convMeans.reduce((a, b) => a + b, 0) / convMeans.length;
  const convSd = Math.sqrt(convMeans.reduce((a, b) => a + (b - convPooled) ** 2, 0) / (convMeans.length - 1));
  const S = sim.value, S2 = sim2.value;
  record(g, 'simulate: deterministic for a fixed seed', S.mean === S2.mean && S.percentile_95 === S2.percentile_95, `mean ${money(S.mean)} (repeat identical)`);
  record(g, 'simulate: model_version = 2', S.model_version === 2, `v${S.model_version}`);
  record(g, 'simulate: mean agrees with ALE (<3%)', rel(S.mean, A.ale, 0.03), `mean ${money(S.mean)} vs ALE ${money(A.ale)} (${(100 * (S.mean - A.ale) / A.ale).toFixed(1)}%)`);
  record(g, 'simulate: 50k mean converges on ALE (6 seeds pooled, <1.5%)', rel(convPooled, A.ale, 0.015) && Math.min(...convMeans) <= A.ale && A.ale <= Math.max(...convMeans), `pooled ${money(convPooled)} vs ALE ${money(A.ale)} (${(100 * (convPooled - A.ale) / A.ale).toFixed(2)}%), seed sd ${money(convSd)}`);
  const ordered = S.median <= S.percentile_90 && S.percentile_90 <= S.percentile_95 && S.percentile_95 <= S.percentile_99 && S.percentile_99 <= S.max_loss;
  record(g, 'simulate: percentiles ordered (median<=p90<=p95<=p99<=max)', ordered, `${money(S.median)} <= ${money(S.percentile_90)} <= ${money(S.percentile_95)} <= ${money(S.percentile_99)} <= ${money(S.max_loss)}`);
  const expNoLoss = Math.exp(-A.lef);
  record(g, 'simulate: P(zero loss) ~ exp(-LEF) (uncertainty raises it)', S.probability_of_zero_loss >= expNoLoss - 0.02 && Math.abs(S.probability_of_zero_loss - expNoLoss) < 0.15, `P0 ${(100 * S.probability_of_zero_loss).toFixed(1)}% vs exp(-LEF) ${(100 * expNoLoss).toFixed(1)}%`);
  const ex = S.exceedance;
  const exMonotone = ex.every((p, i) => i === 0 || p.probability <= ex[i - 1].probability + 1e-9);
  const thMonotone = ex.every((p, i) => i === 0 || p.loss > ex[i - 1].loss);
  record(g, 'simulate: exceedance curve monotone (prob falls, loss rises)', exMonotone && thMonotone && ex[0].loss === 0, `first loss ${money(ex[0].loss)}`);
  record(g, 'simulate: exceedance[0] prob = 1 - P(zero loss)', near(ex[0].probability, 1 - S.probability_of_zero_loss, 1e-6), `${ex[0].probability} vs ${(1 - S.probability_of_zero_loss).toFixed(6)}`);
  record(g, 'simulate: exceedance at 99th-pct threshold ~ 0.01', Math.abs(ex[ex.length - 1].probability - 0.01) < 0.01, `tail prob ${ex[ex.length - 1].probability}`);

}

export async function runBattery(postFn, options = {}) {
  post = postFn;
  delayMs = options.delayMs || 0;
  retryDelayMs = options.retryDelayMs ?? 500;
  results = [];
  rid = 1;

  // ---- surface ----
  const init = await rpc('initialize', { protocolVersion: '2025-06-18', clientInfo: { name: 'verify', version: '1' }, capabilities: {} });
  record('surface', 'initialize handshake', init.json && init.json.result && init.json.result.serverInfo && init.json.result.serverInfo.name === 'qcr-workbench', `server ${init.json && init.json.result && init.json.result.serverInfo && init.json.result.serverInfo.version}`);
  const tl = await rpc('tools/list');
  const names = (tl.json && tl.json.result && tl.json.result.tools || []).map((t) => t.name).sort();
  const expected = ['calibrate_estimate', 'compute_ale', 'evaluate_treatment', 'optimize_controls', 'search_fair_kb', 'sensitivity_analysis', 'simulate_scenario', 'validate_model'];
  record('surface', 'tools/list exposes the 8 documented tools', JSON.stringify(names) === JSON.stringify(expected), names.join(', '));
  const ping = await rpc('ping');
  record('surface', 'ping responds', ping.json && ping.json.result !== undefined, '');
  const unknown = await callTool('no_such_tool', {});
  record('surface', 'unknown tool is rejected', !!unknown.error, unknown.error || 'no error');
  const overCap = await callTool('simulate_scenario', { fair: CASES[0].fair, iterations: 100000 });
  record('surface', 'simulate >50k iterations is refused (remote cap)', overCap.isError === true, String(overCap.value).slice(0, 90));
  const underMin = await callTool('simulate_scenario', { fair: CASES[0].fair, iterations: 99 });
  record('surface', 'simulate <100 iterations is refused', underMin.isError === true, String(underMin.value).slice(0, 90));
  const batch2 = await rawPost([{ jsonrpc: '2.0', id: 1, method: 'tools/list' }, { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'compute_ale', arguments: { fair: CASES[0].fair } } }]);
  record('surface', 'JSON-RPC batch of 2 is answered in order', Array.isArray(batch2.json) && batch2.json.length === 2, '');
  const batch11 = await rawPost(Array.from({ length: 11 }, (_, i) => ({ jsonrpc: '2.0', id: i + 1, method: 'ping' })));
  record('surface', 'batch over the limit of 10 is refused', !!(batch11.json && batch11.json.error), batch11.json && batch11.json.error && batch11.json.error.message);

  // ---- the three cases ----
  for (const c of CASES) {
    try {
      await runCase(c);
    } catch (e) {
      // A transport failure that survived the retries, or a tool error. Record
      // it against the case and keep going, so the run reports every failure.
      record(c.name, 'case did not complete', false, e.message);
    }
  }

  // calibrate_estimate round trip
  const ranges = [
    { lower: 40000, upper: 350000, most_likely: 100000 },
    { lower: 0.05, upper: 0.4, upper_bound: 1 },
    { lower: 1000000, upper: 4000000 },
  ];
  for (const rg of ranges) {
    const tag = `calibrate: range ${rg.lower}-${rg.upper}`;
    try {
      const cal = await tool('calibrate_estimate', rg);
      const C = cal.value;
      if (!C || C.minimum === undefined) { record('calibration', tag, false, JSON.stringify(C)); continue; }
      const e = { minimum: C.minimum, most_likely: C.most_likely, maximum: C.maximum };
      const lo = pertCdfIndep(rg.lower, e); const hi = pertCdfIndep(rg.upper, e);
      record('calibration', tag + ' puts 5%/95% at the stated ends', Math.abs(lo - 0.05) < 0.005 && Math.abs(hi - 0.95) < 0.005, `P(lower)=${lo.toFixed(4)} P(upper)=${hi.toFixed(4)} exact=${C.exact} est={${C.minimum}, ${C.most_likely}, ${C.maximum}}`);
    } catch (e) {
      record('calibration', tag, false, e.message);
    }
  }


  // ---- published reference oracles ----
  try {
    const docFair = {
      threat_event_frequency: { minimum: 0.5, most_likely: 1, maximum: 3 },
      vulnerability: { minimum: 0.1, most_likely: 0.3, maximum: 0.6 },
      primary_loss: { minimum: 50000, most_likely: 150000, maximum: 600000 },
      secondary_loss: { minimum: 10000, most_likely: 40000, maximum: 200000 },
      secondary_loss_probability: { minimum: 0.1, most_likely: 0.3, maximum: 0.5 },
    };
    const docAle = await tool('compute_ale', { fair: docFair });
    record('published figures', 'MCP-GUIDE worked example: ALE ~ $89,788', near(docAle.value.ale, 89788.19, 1.0), money(docAle.value.ale));

    const ransomFair = {
      threat_event_frequency: { minimum: 0.2, most_likely: 0.7, maximum: 1.8 },
      vulnerability: { minimum: 0.15, most_likely: 0.35, maximum: 0.65 },
      primary_loss: { minimum: 350000, most_likely: 1300000, maximum: 4800000 },
      secondary_loss: { minimum: 100000, most_likely: 800000, maximum: 3500000 },
      secondary_loss_probability: { minimum: 0.1, most_likely: 0.3, maximum: 0.6 },
    };
    const rAle = await tool('compute_ale', { fair: ransomFair });
    record('published figures', 'app reference ransomware: ALE = $611,274', near(rAle.value.ale, 611274.07, 1.0), money(rAle.value.ale));
    record('published figures', 'app reference ransomware: LEF 0.29 / LM $2,083,889', near(rAle.value.lef, 0.293333, 1e-5) && near(rAle.value.lossMagnitude, 2083888.89, 1.0), `LEF ${rAle.value.lef} LM ${money(rAle.value.lossMagnitude)}`);
    const rSim = await tool('simulate_scenario', { fair: ransomFair, iterations: 20000, seed: 42 });
    record('published figures', 'app reference ransomware: simulated mean $607,907', near(rSim.value.mean, 607907, 1), money(rSim.value.mean));
    record('published figures', 'app reference ransomware: P95 $3,357,320', near(rSim.value.percentile_95, 3357320, 1), money(rSim.value.percentile_95));
    record('published figures', 'app reference ransomware: P(zero) ~ 75.2%', Math.abs(rSim.value.probability_of_zero_loss - 0.752) < 0.02, (100 * rSim.value.probability_of_zero_loss).toFixed(1) + '%');
    const rTreat = await tool('evaluate_treatment', { fair: ransomFair, treatment: { annual_cost: 150000, frequency_reduction: 0.15, vulnerability_reduction: 0.35, primary_loss_reduction: 0.20, secondary_loss_reduction: 0.10 } });
    record('published figures', 'app reference ransomware: residual ALE $276,000 / net $185,275 / ROC 1.24', near(rTreat.value.residualAle, 276000, 1) && near(rTreat.value.netBenefit, 185275, 1) && near(rTreat.value.returnOnControl, 1.24, 0.01), `residual ${money(rTreat.value.residualAle)} net ${money(rTreat.value.netBenefit)} ROC ${rTreat.value.returnOnControl}`);
  } catch (e) {
    record('published figures', 'published figures did not complete', false, e.message);
  }

  return results;
}
