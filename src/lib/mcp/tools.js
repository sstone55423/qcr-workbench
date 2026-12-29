// Framework-agnostic QCR tool registry — the single source of truth shared by
// the remote MCP server (worker/mcp.js, wraps run() into MCP content) and the
// in-page WebMCP provider (src/lib/mcp/webmcp.js, registers run() directly).
// Every tool is a pure function over src/lib/qcr, so it's deterministic, needs
// no app state, and upholds AI-GOVERNANCE ("AI never computes numbers"): a
// client gets real, audited figures by calling the math instead of guessing.

import { expectedLoss } from '@/lib/qcr/fair';
import { searchDocs, excerptBody } from '@/lib/qcr/retrieval';
import { COMPROMISE_TYPES } from '@/lib/qcr/compromiseTypes';
import { kbForType } from '@/lib/qcr/knowledgeBase';
import { CONTROL_CATALOG } from '@/data/controlCatalog';
import { SAMPLE_LIBRARIES } from '@/data/sampleLibraries';
import {
  simulateAnnualLoss, exceedanceCurve, ITERATION_CHOICES, MIN_ITERATIONS, DEFAULT_ITERATIONS, DEFAULT_SEED,
  SIMULATION_MODEL_VERSION,
} from '@/lib/qcr/simulation';
import { compareTreatment, optimizeTreatments } from '@/lib/qcr/treatments';
import { sensitivityRows } from '@/lib/qcr/sensitivity';
import { calibrateEstimate, calibrationProblem } from '@/lib/qcr/calibration';
import { validateFairModel, validateTreatment, FAIR_FACTORS } from '@/lib/qcr/models';

// ── Work limits ─────────────────────────────────────────────────────────────
// run(args, limits) takes the host's limits as its second argument. In the
// page (WebMCP) the work happens on the user's own machine, so the only cap is
// the app's own largest simulation. The hosted /mcp endpoint is public and has
// no login, so worker/mcp.js passes the lower REMOTE cap together with a
// spendIterations() hook that applies it to one HTTP request as a whole.
export const MAX_ITERATIONS = Math.max(...ITERATION_CHOICES);
export const REMOTE_MAX_ITERATIONS = 50_000;
// optimize_controls searches every subset of the treatments: 2^16 is quick,
// and each further treatment doubles the work.
export const MAX_TREATMENTS = 16;

const count = (n) => n.toLocaleString('en-US');

function resolveIterations(iterations, { maxIterations = MAX_ITERATIONS, spendIterations } = {}) {
  const n = iterations ?? DEFAULT_ITERATIONS;
  if (!Number.isInteger(n) || n < MIN_ITERATIONS || n > maxIterations) {
    throw new Error(`iterations must be a whole number from ${count(MIN_ITERATIONS)} to ${count(maxIterations)}`);
  }
  spendIterations?.(n);
  return n;
}

// A seed that is not a whole number would be coerced silently (to 0 for text),
// and the result would then be reported against a seed that did not produce it.
function resolveSeed(seed) {
  const s = seed ?? DEFAULT_SEED;
  if (!Number.isSafeInteger(s)) throw new Error('seed must be a whole number');
  return s;
}

// ── Tidy output ─────────────────────────────────────────────────────────────
// A result reaches a person by way of an assistant, and sixteen-digit floats
// help neither. Money is rounded to cents, rates and probabilities to six
// decimals and the return-on-control ratio to four — all far finer than the
// estimates the figures are computed from.
const cents = (x) => Math.round(x * 100) / 100;
const rate = (x) => Math.round(x * 1e6) / 1e6;
const tidyComparison = (c) => ({
  baselineAle: cents(c.baselineAle),
  residualAle: cents(c.residualAle),
  riskReduction: cents(c.riskReduction),
  annualCost: cents(c.annualCost),
  netBenefit: cents(c.netBenefit),
  returnOnControl: c.returnOnControl === null ? null : Math.round(c.returnOnControl * 1e4) / 1e4,
});
const ROC_NOTE = 'returnOnControl is a ratio, not a percentage: 1.24 means the net benefit is 124% of the control\'s annual cost.';

const CALIBRATION_PROBLEMS = {
  bounds: 'lower and upper must be numbers with 0 ≤ lower < upper',
  upperBound: 'upper cannot be greater than upper_bound',
  mostLikely: 'most_likely must be a number between lower and upper',
};

// ── JSON Schema fragments for tool inputs ───────────────────────────────────
const estimate = (description) => ({
  type: 'object',
  description,
  properties: {
    minimum: { type: 'number' },
    most_likely: { type: 'number' },
    maximum: { type: 'number' },
  },
  required: ['minimum', 'most_likely', 'maximum'],
});

export const fairSchema = {
  type: 'object',
  description: 'FAIR estimate model; each factor is a PERT estimate {minimum, most_likely, maximum} with minimum ≤ most_likely ≤ maximum.',
  properties: {
    threat_event_frequency: estimate('Threat event frequency (events per year)'),
    vulnerability: estimate('Vulnerability (probability 0–1 that an event becomes a loss)'),
    primary_loss: estimate('Primary loss per event (currency)'),
    secondary_loss: estimate('Secondary loss per event (currency)'),
    secondary_loss_probability: estimate('Probability (0–1) an event has secondary loss'),
  },
  required: FAIR_FACTORS,
};

export const treatmentSchema = {
  type: 'object',
  description: 'A treatment: a control (default; fractional 0–1 reductions of each FAIR factor), an insurance policy (retention, limit, annual premium as annual_cost), or avoid (residual loss zero; annual_cost is the cost of avoiding). Controls may give effectiveness_low / effectiveness_most_likely / effectiveness_high as multipliers (0–1.5) on the stated reductions; most_likely is used for the deterministic comparison. alternative_to marks a treatment as an alternative case of another (they are never combined).',
  properties: {
    name: { type: 'string' },
    type: { type: 'string', enum: ['control', 'insurance', 'avoid'] },
    annual_cost: { type: 'number', description: 'Annual cost (or insurance premium / cost of avoiding) (currency)' },
    frequency_reduction: { type: 'number', description: 'Fractional TEF reduction, 0–1' },
    vulnerability_reduction: { type: 'number', description: 'Fractional vulnerability reduction, 0–1' },
    primary_loss_reduction: { type: 'number', description: 'Fractional primary-loss reduction, 0–1' },
    secondary_loss_reduction: { type: 'number', description: 'Fractional secondary-loss reduction, 0–1' },
    secondary_loss_probability_reduction: { type: 'number', description: 'Fractional secondary-loss probability reduction, 0–1' },
    effectiveness_low: { type: 'number', description: 'Multiplier on the stated reductions in the low-effectiveness case, 0–1.5 (default 1)' },
    effectiveness_most_likely: { type: 'number', description: 'Multiplier in the most-likely case, 0–1.5 (default 1)' },
    effectiveness_high: { type: 'number', description: 'Multiplier in the high-effectiveness case, 0–1.5 (default 1)' },
    retention: { type: 'number', description: 'Insurance retention (deductible) (currency)' },
    limit: { type: 'number', description: 'Insurance coverage limit (currency)' },
    alternative_to: { type: 'string', description: 'Id of another treatment this one is an alternative to (excluded from combined sets)' },
  },
  required: ['annual_cost'],
};

// ── Knowledge-base corpora for search_fair_kb ──────────────────────────────
// Built once at module load from the same bundled reference content the app
// itself uses (compromise-type knowledge base, control catalog, sample
// scenarios), so remote MCP and in-page WebMCP search identical corpora and
// the tool stays a pure sync function like every other entry here.
const KB_CORPORA = {
  compromise_types: COMPROMISE_TYPES.map((type) => {
    const kb = kbForType(type.id);
    return {
      id: type.id,
      title: type.name,
      body: [
        type.brief,
        ...(kb?.inDepth || []),
        ...(kb?.incidents || []).map((x) => `${x.name} (${x.year}): ${x.summary}`),
      ].join('\n\n'),
    };
  }),
  controls: CONTROL_CATALOG.map((control) => ({
    id: control.id,
    title: control.name,
    body: [
      control.keywords.join(' '),
      control.description,
      `Frameworks: ${control.frameworks.join('; ')}.`,
      control.effectiveness_notes,
      `Cost drivers: ${control.cost_notes}`,
    ].join('\n\n'),
  })),
  sample_scenarios: SAMPLE_LIBRARIES.flatMap((library) =>
    library.scenarios.map((sample) => ({
      id: sample.id,
      title: sample.name,
      body: [
        `${sample.description} Asset: ${sample.asset}. Threat: ${sample.threat}. Effect: ${sample.effect}.`,
        `Assumptions: ${(sample.assumptions || []).join(' | ')}`,
      ].join('\n\n'),
    }))),
};
const KB_CORPUS_NAMES = Object.keys(KB_CORPORA);

// ── Tools: { name, description, inputSchema, readOnly, run(args) → plain obj } ─
export const QCR_TOOLS = [
  {
    name: 'compute_ale',
    description: 'Deterministic FAIR annualized loss expectancy (ALE) with its decomposition: TEF, vulnerability, loss event frequency, and loss magnitude.',
    inputSchema: { type: 'object', properties: { fair: fairSchema }, required: ['fair'] },
    readOnly: true,
    run: ({ fair }) => {
      validateFairModel(fair);
      const e = expectedLoss(fair);
      return {
        tef: rate(e.tef),
        vulnerability: rate(e.vulnerability),
        lef: rate(e.lef),
        primaryLoss: cents(e.primaryLoss),
        expectedSecondaryLoss: cents(e.expectedSecondaryLoss),
        lossMagnitude: cents(e.lossMagnitude),
        ale: cents(e.ale),
      };
    },
  },
  {
    name: 'simulate_scenario',
    description: 'Monte Carlo simulation of annual loss for a FAIR model: each simulated year draws a Poisson number of loss events and a separate loss for every event. Returns summary statistics (mean, median, P90/P95/P99, probability of a zero-loss year, max) and a 20-point loss-exceedance curve from zero to the 99th percentile. The mean converges on the deterministic ALE from compute_ale. Deterministic for a given seed and model_version.',
    inputSchema: {
      type: 'object',
      properties: {
        fair: fairSchema,
        iterations: {
          type: 'integer',
          minimum: MIN_ITERATIONS,
          description: `Simulated years (default ${DEFAULT_ITERATIONS}). The hosted MCP server runs at most ${REMOTE_MAX_ITERATIONS} per request; inside the app the limit is ${MAX_ITERATIONS}.`,
        },
        seed: { type: 'integer', description: `RNG seed (default ${DEFAULT_SEED})` },
      },
      required: ['fair'],
    },
    readOnly: true,
    run: ({ fair, iterations, seed }, limits) => {
      validateFairModel(fair);
      const s = resolveSeed(seed);
      const sim = simulateAnnualLoss(fair, resolveIterations(iterations, limits), s);
      // Stop the curve at the 99th percentile: run to the largest simulated
      // year, half of its 20 points describe outcomes rarer than 1 in 100.
      // (When fewer than 1 year in 100 has any loss, that percentile is zero
      // and the largest year is all there is to show.)
      const ex = exceedanceCurve(sim.annualLosses, 20, sim.percentile_99 > 0 ? sim.percentile_99 : null);
      return {
        mean: cents(sim.mean),
        median: cents(sim.median),
        percentile_90: cents(sim.percentile_90),
        percentile_95: cents(sim.percentile_95),
        percentile_99: cents(sim.percentile_99),
        probability_of_zero_loss: rate(sim.probability_of_zero_loss),
        max_loss: cents(sim.max_loss),
        iterations: sim.iterations,
        seed: s,
        model_version: SIMULATION_MODEL_VERSION,
        exceedance: ex.thresholds.map((loss, i) => ({ loss: cents(loss), probability: rate(ex.probabilities[i]) })),
      };
    },
  },
  {
    name: 'evaluate_treatment',
    description: `Cost-benefit of one control against a FAIR model: baseline vs residual ALE, risk reduction, net benefit, and return on control (ROC). ${ROC_NOTE}`,
    inputSchema: { type: 'object', properties: { fair: fairSchema, treatment: treatmentSchema }, required: ['fair', 'treatment'] },
    readOnly: true,
    run: ({ fair, treatment }) => {
      validateFairModel(fair);
      validateTreatment(treatment);
      return tidyComparison(compareTreatment(fair, treatment));
    },
  },
  {
    name: 'optimize_controls',
    description: `Pick the control subset maximizing net benefit under an annual budget (exhaustive search; up to ${MAX_TREATMENTS} treatments). Returns the best set or null if nothing affordable beats doing nothing. ${ROC_NOTE}`,
    inputSchema: {
      type: 'object',
      properties: { fair: fairSchema, treatments: { type: 'array', items: treatmentSchema }, budget: { type: 'number' } },
      required: ['fair', 'treatments', 'budget'],
    },
    readOnly: true,
    run: ({ fair, treatments, budget }) => {
      validateFairModel(fair);
      if (!Array.isArray(treatments)) throw new Error('treatments must be a list');
      if (treatments.length > MAX_TREATMENTS) throw new Error(`at most ${MAX_TREATMENTS} treatments can be compared at once`);
      treatments.forEach(validateTreatment);
      if (typeof budget !== 'number' || !Number.isFinite(budget) || budget < 0) {
        throw new Error('budget must be a non-negative number');
      }
      const { best, affordableExists } = optimizeTreatments(fair, treatments, budget);
      if (!best) return { best: null, affordableExists };
      // The app's treatments carry ids; a caller's usually do not, and a list
      // of nulls says nothing.
      const identified = best.ids.every((id) => id !== undefined && id !== null);
      return {
        best: {
          treatments: best.treatments,
          ...(identified ? { ids: best.ids } : {}),
          comparison: tidyComparison(best.comparison),
        },
        affordableExists,
      };
    },
  },
  {
    name: 'sensitivity_analysis',
    description: 'One-at-a-time tornado sensitivity: how far the ALE swings when each FAIR factor moves to its min/max while others hold at their means. Rows sorted widest-swing first.',
    inputSchema: { type: 'object', properties: { fair: fairSchema }, required: ['fair'] },
    readOnly: true,
    run: ({ fair }) => {
      validateFairModel(fair);
      // labelKey is the app's translation key for the factor — no use to a caller.
      const { baseline, rows } = sensitivityRows(fair);
      return {
        baseline: cents(baseline),
        rows: rows.map(({ factor, low, high }) => ({ factor, low: cents(low), high: cents(high) })),
      };
    },
  },
  {
    name: 'calibrate_estimate',
    description: 'Turn a 90% range — "I am 90% sure the value is between lower and upper" — into a three-point estimate {minimum, most_likely, maximum} usable as a FAIR factor, placed so that 5% of the estimate lies below lower and 5% above upper. Pass most_likely whenever the person has one: losses are usually lopsided, with the most likely value well below the midpoint, and without it the estimate is made as symmetric as the range allows. Pass upper_bound: 1 for a probability. fitted_range is the 90% range the returned estimate really has; exact is false when no three-point estimate could match what was asked, and note then says why.',
    inputSchema: {
      type: 'object',
      properties: {
        lower: { type: 'number', description: 'Low end of the 90% range (the 5th percentile); at least 0' },
        upper: { type: 'number', description: 'High end of the 90% range (the 95th percentile)' },
        most_likely: { type: 'number', description: 'Optional: the most likely value, between lower and upper' },
        upper_bound: { type: 'number', description: 'Optional: the largest value the quantity can take — 1 for a probability' },
      },
      required: ['lower', 'upper'],
    },
    readOnly: true,
    run: ({ lower, upper, most_likely, upper_bound }) => {
      if (upper_bound !== undefined && upper_bound !== null && !(typeof upper_bound === 'number' && upper_bound > 0)) {
        throw new Error('upper_bound must be a positive number');
      }
      const input = { lower, upper, mostLikely: most_likely ?? null, upperBound: upper_bound ?? Infinity };
      const problem = calibrationProblem(input);
      if (problem) throw new Error(CALIBRATION_PROBLEMS[problem]);
      const { estimate, range, exact, assumedMostLikely, shifted } = calibrateEstimate(input);
      let note;
      if (!exact) {
        note = `No three-point estimate within the limits matches this range${assumedMostLikely ? '' : ' with that most_likely'}. ` +
          `The estimate returned puts 90% of outcomes between ${range.lower} and ${range.upper}.`;
      } else if (shifted) {
        note = 'No most_likely was given. A symmetric estimate could not match this range within the limits, so the most likely value was placed off-centre to fit.';
      } else if (assumedMostLikely) {
        note = 'No most_likely was given, so the midpoint was used (a symmetric estimate).';
      }
      return { ...estimate, fitted_range: range, exact, ...(note ? { note } : {}) };
    },
  },
  {
    name: 'search_fair_kb',
    description: 'Search the bundled FAIR knowledge base: compromise-type write-ups with real-world incident references, a curated control catalog (framework citations and typical effectiveness ranges — planning heuristics, not measurements), and the sample scenario library. Lexical keyword search; returns excerpted matches best-first.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Free-text query, e.g. "ransomware backups" or "payment fraud verification"' },
        corpus: { type: 'string', enum: [...KB_CORPUS_NAMES, 'all'], description: 'Which corpus to search (default: all)' },
        max_results: { type: 'integer', description: 'Maximum matches to return (default 5)' },
      },
      required: ['query'],
    },
    readOnly: true,
    run: ({ query, corpus, max_results }) => {
      if (typeof query !== 'string') throw new Error('query must be text');
      if (corpus && corpus !== 'all' && !KB_CORPUS_NAMES.includes(corpus)) {
        throw new Error(`corpus must be one of: ${[...KB_CORPUS_NAMES, 'all'].join(', ')}`);
      }
      const names = corpus && corpus !== 'all' ? [corpus] : KB_CORPUS_NAMES;
      const max = Math.min(Math.max(max_results || 5, 1), 20);
      const matches = names
        .flatMap((name) => searchDocs(KB_CORPORA[name], query, max)
          .map(({ doc, score }) => ({ corpus: name, id: doc.id, title: doc.title, score, excerpt: excerptBody(doc.body, query) })))
        .sort((a, b) => b.score - a.score)
        .slice(0, max);
      return { query, corpora_searched: names, matches };
    },
  },
  {
    name: 'validate_model',
    description: 'Validate a FAIR model (0 ≤ minimum ≤ most_likely ≤ maximum for every factor, and no probability above 1). Returns {valid:true} or {valid:false, error}.',
    inputSchema: { type: 'object', properties: { fair: fairSchema }, required: ['fair'] },
    readOnly: true,
    run: ({ fair }) => {
      try { validateFairModel(fair); return { valid: true }; }
      catch (e) { return { valid: false, error: e.message }; }
    },
  },
];

export const toolByName = (name) => QCR_TOOLS.find((t) => t.name === name);
