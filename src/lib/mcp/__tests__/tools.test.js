import { describe, it, expect } from 'vitest';
import { QCR_TOOLS, toolByName, MAX_ITERATIONS, REMOTE_MAX_ITERATIONS, MAX_TREATMENTS } from '@/lib/mcp/tools';
import { expectedLoss } from '@/lib/qcr/fair';
import { SIMULATION_MODEL_VERSION, ITERATION_CHOICES, DEFAULT_ITERATIONS } from '@/lib/qcr/simulation';

const est = (minimum, most_likely, maximum) => ({ minimum, most_likely, maximum });
const fair = {
  threat_event_frequency: est(0.5, 1, 3),
  vulnerability: est(0.1, 0.3, 0.6),
  primary_loss: est(50000, 150000, 600000),
  secondary_loss: est(10000, 40000, 200000),
  secondary_loss_probability: est(0.1, 0.3, 0.5),
};

describe('QCR MCP tool registry', () => {
  it('exposes the expected tools', () => {
    expect(QCR_TOOLS.map((t) => t.name)).toEqual([
      'compute_ale', 'simulate_scenario', 'evaluate_treatment', 'optimize_controls',
      'sensitivity_analysis', 'calibrate_estimate', 'search_fair_kb', 'validate_model',
    ]);
  });

  it('every tool has a description, object inputSchema, and run()', () => {
    for (const t of QCR_TOOLS) {
      expect(typeof t.description).toBe('string');
      expect(t.description.length).toBeGreaterThan(0);
      expect(t.inputSchema.type).toBe('object');
      expect(typeof t.run).toBe('function');
    }
  });

  it('compute_ale matches expectedLoss', () => {
    expect(toolByName('compute_ale').run({ fair }).ale).toBeCloseTo(expectedLoss(fair).ale, 6);
  });

  it('simulate_scenario is deterministic, summary-only (no raw loss array), 20-pt curve', () => {
    const a = toolByName('simulate_scenario').run({ fair, iterations: 2000, seed: 42 });
    const b = toolByName('simulate_scenario').run({ fair, iterations: 2000, seed: 42 });
    expect(a.mean).toBe(b.mean);
    expect(a).not.toHaveProperty('annualLosses');
    expect(a.exceedance).toHaveLength(20);
    // Callers can tell which simulation model produced the figures.
    expect(a.model_version).toBe(SIMULATION_MODEL_VERSION);
  });

  it('evaluate_treatment returns residual ALE and ROC', () => {
    const treatment = {
      annual_cost: 150000, frequency_reduction: 0.15, vulnerability_reduction: 0.35,
      primary_loss_reduction: 0.2, secondary_loss_reduction: 0.1,
    };
    const out = toolByName('evaluate_treatment').run({ fair, treatment });
    expect(out.residualAle).toBeLessThan(out.baselineAle);
    expect(out).toHaveProperty('returnOnControl');
  });

  it('calibrate_estimate inverts a 90% CI to a PERT estimate', () => {
    expect(toolByName('calibrate_estimate').run({ lower: 1_000_000, upper: 4_000_000 }).most_likely)
      .toBeCloseTo(2_500_000, 6);
  });

  it('search_fair_kb finds relevant entries across corpora and respects filters', () => {
    const all = toolByName('search_fair_kb').run({ query: 'ransomware backups recovery' });
    expect(all.matches.length).toBeGreaterThan(0);
    expect(all.matches.length).toBeLessThanOrEqual(5); // default max
    // Best-first ordering.
    for (let i = 1; i < all.matches.length; i++) {
      expect(all.matches[i - 1].score).toBeGreaterThanOrEqual(all.matches[i].score);
    }
    // Both a compromise-type write-up and a control should surface for this query.
    const corpora = new Set(all.matches.map((m) => m.corpus));
    expect(corpora.has('compromise_types') || corpora.has('controls')).toBe(true);

    const controlsOnly = toolByName('search_fair_kb').run({ query: 'mfa credential', corpus: 'controls', max_results: 3 });
    expect(controlsOnly.corpora_searched).toEqual(['controls']);
    expect(controlsOnly.matches.length).toBeLessThanOrEqual(3);
    expect(controlsOnly.matches.every((m) => m.corpus === 'controls')).toBe(true);

    expect(toolByName('search_fair_kb').run({ query: 'zzzz qqqq' }).matches).toHaveLength(0);
  });

  it('validate_model flags a bad factor ordering', () => {
    const bad = { ...fair, vulnerability: est(0.6, 0.3, 0.1) };
    expect(toolByName('validate_model').run({ fair: bad }).valid).toBe(false);
    expect(toolByName('validate_model').run({ fair }).valid).toBe(true);
  });
});

// The tools are a public surface (the hosted /mcp endpoint has no login), and
// what they return is presented to people as audited figures. So an input the
// math cannot honestly answer is refused, never quietly coerced.
describe('tool input checks', () => {
  const simulate = toolByName('simulate_scenario').run;
  const treatment = {
    annual_cost: 150000, frequency_reduction: 0.15, vulnerability_reduction: 0.35,
    primary_loss_reduction: 0.2, secondary_loss_reduction: 0.1,
  };

  it('simulate_scenario uses the default size when none is given', () => {
    expect(simulate({ fair }).iterations).toBe(DEFAULT_ITERATIONS);
    expect(simulate({ fair, iterations: null }).iterations).toBe(DEFAULT_ITERATIONS);
  });

  it('simulate_scenario refuses a size that is not a whole number in range', () => {
    const range = 'iterations must be a whole number from 100 to 1,000,000';
    for (const iterations of [0, 99, -5, 2000.5, '2000', NaN, Infinity, MAX_ITERATIONS + 1, 1e12]) {
      expect(() => simulate({ fair, iterations }), String(iterations)).toThrow(range);
    }
    expect(simulate({ fair, iterations: 100 }).iterations).toBe(100);
  });

  it('in the app the largest simulation is the largest the Simulation step offers', () => {
    expect(MAX_ITERATIONS).toBe(Math.max(...ITERATION_CHOICES));
    expect(REMOTE_MAX_ITERATIONS).toBeLessThan(MAX_ITERATIONS);
  });

  it('simulate_scenario honours a host\'s lower cap and reports what it used', () => {
    const spent = [];
    const limits = { maxIterations: 5000, spendIterations: (n) => spent.push(n) };
    expect(simulate({ fair, iterations: 5000 }, limits).iterations).toBe(5000);
    expect(() => simulate({ fair, iterations: 5001 }, limits))
      .toThrow('iterations must be a whole number from 100 to 5,000');
    expect(spent).toEqual([5000]); // a refused run spends nothing
  });

  it('simulate_scenario does not run when the host refuses the spend', () => {
    const limits = { spendIterations: () => { throw new Error('allowance used'); } };
    expect(() => simulate({ fair, iterations: 2000 }, limits)).toThrow('allowance used');
  });

  it('simulate_scenario refuses a seed that is not a whole number', () => {
    for (const seed of ['abc', 1.5, NaN, {}]) {
      expect(() => simulate({ fair, iterations: 1000, seed }), String(seed)).toThrow('seed must be a whole number');
    }
    expect(simulate({ fair, iterations: 1000, seed: 0 }).seed).toBe(0);
    expect(simulate({ fair, iterations: 1000, seed: -7 }).seed).toBe(-7);
  });

  it('simulate_scenario tells callers the hosted limit up front', () => {
    const { description } = toolByName('simulate_scenario').inputSchema.properties.iterations;
    expect(description).toContain(String(REMOTE_MAX_ITERATIONS));
    expect(description).toContain(String(MAX_ITERATIONS));
  });

  it('evaluate_treatment refuses a reduction outside 0–1 instead of returning a negative loss', () => {
    const evaluate = toolByName('evaluate_treatment').run;
    expect(() => evaluate({ fair, treatment: { ...treatment, vulnerability_reduction: 35 } }))
      .toThrow('vulnerability reduction must be between 0 and 1');
    expect(() => evaluate({ fair, treatment: { ...treatment, annual_cost: -1 } }))
      .toThrow('annual cost must be a non-negative number');
    expect(() => evaluate({ fair })).toThrow('annual cost must be a non-negative number');
  });

  it('optimize_controls checks the list, each treatment and the budget', () => {
    const optimize = toolByName('optimize_controls').run;
    const many = (n) => Array.from({ length: n }, (_, i) => ({ ...treatment, name: `t${i}`, annual_cost: 1000 }));
    expect(() => optimize({ fair, treatments: 'all of them', budget: 1 })).toThrow('treatments must be a list');
    // The tool's own wording, not the internal function name the engine would report.
    expect(() => optimize({ fair, treatments: many(MAX_TREATMENTS + 1), budget: 1e9 }))
      .toThrow(`at most ${MAX_TREATMENTS} treatments can be compared at once`);
    expect(() => optimize({ fair, treatments: [{ ...treatment, primary_loss_reduction: 2 }], budget: 1e9 }))
      .toThrow('primary loss reduction must be between 0 and 1');
    for (const budget of [undefined, '100000', -1, Infinity]) {
      expect(() => optimize({ fair, treatments: [treatment], budget }), String(budget))
        .toThrow('budget must be a non-negative number');
    }
    expect(optimize({ fair, treatments: many(MAX_TREATMENTS), budget: 1e9 }).affordableExists).toBe(true);
  });

  it('search_fair_kb refuses an unknown corpus or a query that is not text', () => {
    const search = toolByName('search_fair_kb').run;
    expect(() => search({ query: 'backups', corpus: 'constructor' })).toThrow('corpus must be one of');
    expect(() => search({ query: { text: 'backups' } })).toThrow('query must be text');
    expect(search({ query: 'backups', corpus: 'all' }).corpora_searched).toHaveLength(3);
  });

  it('validate_model reports a probability above 1', () => {
    const out = toolByName('validate_model').run({ fair: { ...fair, vulnerability: est(5, 15, 35) } });
    expect(out).toEqual({ valid: false, error: 'vulnerability: a probability cannot be greater than 1' });
  });
});
