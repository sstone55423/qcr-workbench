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
import { ciToEstimate } from '@/lib/qcr/calibration';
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
  description: 'A control/treatment: an annual cost and fractional (0–1) reductions of each factor.',
  properties: {
    name: { type: 'string' },
    annual_cost: { type: 'number', description: 'Annual cost of the control (currency)' },
    frequency_reduction: { type: 'number', description: 'Fractional TEF reduction, 0–1' },
    vulnerability_reduction: { type: 'number', description: 'Fractional vulnerability reduction, 0–1' },
    primary_loss_reduction: { type: 'number', description: 'Fractional primary-loss reduction, 0–1' },
    secondary_loss_reduction: { type: 'number', description: 'Fractional secondary-loss reduction, 0–1' },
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
    run: ({ fair }) => { validateFairModel(fair); return expectedLoss(fair); },
  },
  {
    name: 'simulate_scenario',
    description: 'Monte Carlo simulation of annual loss for a FAIR model: each simulated year draws a Poisson number of loss events and a separate loss for every event. Returns summary statistics (mean, median, P90/P95/P99, probability of a zero-loss year, max) and a 20-point loss-exceedance curve. The mean converges on the deterministic ALE from compute_ale. Deterministic for a given seed and model_version.',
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
      const ex = exceedanceCurve(sim.annualLosses, 20);
      return {
        mean: sim.mean,
        median: sim.median,
        percentile_90: sim.percentile_90,
        percentile_95: sim.percentile_95,
        percentile_99: sim.percentile_99,
        probability_of_zero_loss: sim.probability_of_zero_loss,
        max_loss: sim.max_loss,
        iterations: sim.iterations,
        seed: s,
        model_version: SIMULATION_MODEL_VERSION,
        exceedance: ex.thresholds.map((loss, i) => ({ loss, probability: ex.probabilities[i] })),
      };
    },
  },
  {
    name: 'evaluate_treatment',
    description: 'Cost-benefit of one control against a FAIR model: baseline vs residual ALE, risk reduction, net benefit, and return on control (ROC).',
    inputSchema: { type: 'object', properties: { fair: fairSchema, treatment: treatmentSchema }, required: ['fair', 'treatment'] },
    readOnly: true,
    run: ({ fair, treatment }) => {
      validateFairModel(fair);
      validateTreatment(treatment);
      return compareTreatment(fair, treatment);
    },
  },
  {
    name: 'optimize_controls',
    description: `Pick the control subset maximizing net benefit under an annual budget (exhaustive search; up to ${MAX_TREATMENTS} treatments). Returns the best set or null if nothing affordable beats doing nothing.`,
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
      return optimizeTreatments(fair, treatments, budget);
    },
  },
  {
    name: 'sensitivity_analysis',
    description: 'One-at-a-time tornado sensitivity: how far the ALE swings when each FAIR factor moves to its min/max while others hold at their means. Rows sorted widest-swing first.',
    inputSchema: { type: 'object', properties: { fair: fairSchema }, required: ['fair'] },
    readOnly: true,
    run: ({ fair }) => { validateFairModel(fair); return sensitivityRows(fair); },
  },
  {
    name: 'calibrate_estimate',
    description: 'Convert a 90% confidence interval [lower, upper] into a PERT estimate {minimum, most_likely, maximum} usable as a FAIR factor. Returns null if the bounds are not a usable interval.',
    inputSchema: {
      type: 'object',
      properties: { lower: { type: 'number' }, upper: { type: 'number' } },
      required: ['lower', 'upper'],
    },
    readOnly: true,
    run: ({ lower, upper }) => ciToEstimate(lower, upper),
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
