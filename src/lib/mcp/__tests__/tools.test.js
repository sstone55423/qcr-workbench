import { describe, it, expect } from 'vitest';
import { QCR_TOOLS, toolByName, MAX_ITERATIONS, REMOTE_MAX_ITERATIONS, MAX_TREATMENTS } from '@/lib/mcp/tools';
import { expectedLoss } from '@/lib/qcr/fair';
import { SIMULATION_MODEL_VERSION, ITERATION_CHOICES, DEFAULT_ITERATIONS, simulateAnnualLoss } from '@/lib/qcr/simulation';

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

  it('compute_ale matches expectedLoss, to the cent', () => {
    expect(toolByName('compute_ale').run({ fair }).ale).toBeCloseTo(expectedLoss(fair).ale, 2);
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

  it('calibrate_estimate turns a 90% range into a three-point estimate', () => {
    const out = toolByName('calibrate_estimate').run({ lower: 1_000_000, upper: 4_000_000 });
    expect(out.most_likely).toBe(2_500_000); // narrow enough for a symmetric estimate
    expect(out.minimum).toBeGreaterThan(0);
    expect(out.maximum).toBeGreaterThan(4_000_000);
    expect(out).toMatchObject({ fitted_range: { lower: 1_000_000, upper: 4_000_000 }, exact: true });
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

describe('calibrate_estimate', () => {
  const calibrate = toolByName('calibrate_estimate').run;

  it('uses the caller\'s most likely value and matches the range', () => {
    const out = calibrate({ lower: 40_000, upper: 350_000, most_likely: 100_000 });
    expect(out.most_likely).toBe(100_000);
    expect(out.fitted_range).toEqual({ lower: 40_000, upper: 350_000 });
    expect(out.exact).toBe(true);
    expect(out).not.toHaveProperty('note');
    // The estimate can go straight into a model.
    const { minimum, most_likely, maximum } = out;
    expect(toolByName('validate_model').run({ fair: { ...fair, primary_loss: { minimum, most_likely, maximum } } }).valid).toBe(true);
  });

  it('says when it had to choose the most likely value itself', () => {
    const narrow = calibrate({ lower: 150_000, upper: 350_000 });
    expect(narrow.most_likely).toBe(250_000);
    expect(narrow.note).toMatch(/midpoint/);

    const wide = calibrate({ lower: 40_000, upper: 350_000 });
    expect(wide.minimum).toBe(0);
    expect(wide.most_likely).toBeLessThan(195_000);
    expect(wide.exact).toBe(true);
    expect(wide.note).toMatch(/off-centre/);
  });

  it('says when the range could not be matched, and what range the estimate really has', () => {
    const out = calibrate({ lower: 40_000, upper: 350_000, most_likely: 195_000 });
    expect(out.exact).toBe(false);
    expect(out.fitted_range.lower).toBeGreaterThan(65_000);
    expect(out.fitted_range.upper).toBeCloseTo(350_000, -1);
    expect(out.note).toContain(String(out.fitted_range.lower));
    expect(out.note).toContain('with that most_likely');
  });

  it('keeps a probability inside 0–1 when told the bound', () => {
    const out = calibrate({ lower: 0.02, upper: 0.15, most_likely: 0.06, upper_bound: 1 });
    expect(out.maximum).toBeLessThanOrEqual(1);
    expect(out.exact).toBe(true);
    expect(calibrate({ lower: 0.1, upper: 0.9, upper_bound: 1 })).toMatchObject({ minimum: 0, maximum: 1, exact: false });
  });

  it('refuses unusable input with a reason, rather than returning nothing', () => {
    expect(() => calibrate({ lower: 5, upper: 5 })).toThrow('0 ≤ lower < upper');
    expect(() => calibrate({ lower: -1, upper: 5 })).toThrow('0 ≤ lower < upper');
    expect(() => calibrate({ lower: 10, upper: 20, most_likely: 25 })).toThrow('most_likely must be a number between lower and upper');
    expect(() => calibrate({ lower: 0.5, upper: 1.5, upper_bound: 1 })).toThrow('upper cannot be greater than upper_bound');
    expect(() => calibrate({ lower: 1, upper: 2, upper_bound: 'one' })).toThrow('upper_bound must be a positive number');
  });

  it('describes the optional inputs so an assistant knows to use them', () => {
    const tool = toolByName('calibrate_estimate');
    expect(Object.keys(tool.inputSchema.properties)).toEqual(['lower', 'upper', 'most_likely', 'upper_bound']);
    expect(tool.inputSchema.required).toEqual(['lower', 'upper']);
    expect(tool.description).toMatch(/most_likely/);
    expect(tool.description).toMatch(/upper_bound/);
  });
});

// What a tool returns is read by an assistant and repeated to a person.
describe('tool output is tidy', () => {
  const treatment = {
    annual_cost: 150000, frequency_reduction: 0.15, vulnerability_reduction: 0.35,
    primary_loss_reduction: 0.2, secondary_loss_reduction: 0.1,
  };
  // Every number at any depth, with the path it was found at.
  function numbers(value, path = '') {
    if (typeof value === 'number') return [[path, value]];
    if (value && typeof value === 'object') {
      return Object.entries(value).flatMap(([key, inner]) => numbers(inner, path ? `${path}.${key}` : key));
    }
    return [];
  }
  const decimals = (x) => (String(x).split('.')[1] || '').length;

  it('money is in cents and rates carry at most six decimals, in every tool', () => {
    const outputs = {
      compute_ale: toolByName('compute_ale').run({ fair }),
      simulate_scenario: toolByName('simulate_scenario').run({ fair, iterations: 2000, seed: 42 }),
      evaluate_treatment: toolByName('evaluate_treatment').run({ fair, treatment }),
      optimize_controls: toolByName('optimize_controls').run({ fair, treatments: [treatment], budget: 1e9 }),
      sensitivity_analysis: toolByName('sensitivity_analysis').run({ fair }),
    };
    for (const [tool, output] of Object.entries(outputs)) {
      for (const [path, value] of numbers(output)) {
        expect(decimals(value), `${tool}.${path} = ${value}`).toBeLessThanOrEqual(6);
        expect(String(value), `${tool}.${path}`).not.toMatch(/e/); // no exponent notation
      }
    }
    for (const key of ['ale', 'lossMagnitude', 'primaryLoss']) {
      expect(decimals(outputs.compute_ale[key]), key).toBeLessThanOrEqual(2);
    }
    for (const key of ['mean', 'percentile_95', 'max_loss']) {
      expect(decimals(outputs.simulate_scenario[key]), key).toBeLessThanOrEqual(2);
    }
    expect(decimals(outputs.evaluate_treatment.netBenefit)).toBeLessThanOrEqual(2);
    expect(decimals(outputs.evaluate_treatment.returnOnControl)).toBeLessThanOrEqual(4);
  });

  it('rounding does not move a figure by more than half a cent', () => {
    const e = expectedLoss(fair);
    const out = toolByName('compute_ale').run({ fair });
    expect(Math.abs(out.ale - e.ale)).toBeLessThanOrEqual(0.005);
    expect(Math.abs(out.lef - e.lef)).toBeLessThanOrEqual(5e-7);
  });

  it('return on control is a ratio, and the description says so', () => {
    const out = toolByName('evaluate_treatment').run({ fair, treatment });
    expect(out.returnOnControl).toBeCloseTo(out.netBenefit / out.annualCost, 4);
    for (const name of ['evaluate_treatment', 'optimize_controls']) {
      expect(toolByName(name).description).toMatch(/ratio, not a percentage/);
    }
  });

  it('a control costing nothing has no return on control rather than a division by zero', () => {
    const out = toolByName('evaluate_treatment').run({ fair, treatment: { annual_cost: 0, vulnerability_reduction: 0.1 } });
    expect(out.returnOnControl).toBeNull();
  });

  it('optimize_controls leaves ids out unless the caller supplied them', () => {
    const optimize = toolByName('optimize_controls').run;
    const worthwhile = { ...treatment, annual_cost: 5000 }; // cheap enough to beat doing nothing
    const unnamed = optimize({ fair, treatments: [worthwhile], budget: 1e9 }).best;
    expect(unnamed.treatments).toEqual([worthwhile]);
    expect(unnamed).not.toHaveProperty('ids');
    expect(optimize({ fair, treatments: [{ ...worthwhile, id: 't-1' }], budget: 1e9 }).best.ids).toEqual(['t-1']);
    // One with an id and one without: still not a usable list of ids.
    const mixed = optimize({ fair, treatments: [{ ...worthwhile, id: 't-1' }, { ...worthwhile, frequency_reduction: 0.5 }], budget: 1e9 }).best;
    expect(mixed.treatments).toHaveLength(2);
    expect(mixed).not.toHaveProperty('ids');
    expect(optimize({ fair, treatments: [worthwhile], budget: 1 })).toEqual({ best: null, affordableExists: false });
  });

  it('sensitivity_analysis returns the factor and its swing, not the app\'s label key', () => {
    const { baseline, rows } = toolByName('sensitivity_analysis').run({ fair });
    expect(baseline).toBeCloseTo(expectedLoss(fair).ale, 2);
    expect(rows).toHaveLength(5);
    for (const row of rows) expect(Object.keys(row)).toEqual(['factor', 'low', 'high']);
    // Still sorted widest swing first.
    for (let i = 1; i < rows.length; i++) {
      expect(rows[i - 1].high - rows[i - 1].low).toBeGreaterThanOrEqual(rows[i].high - rows[i].low);
    }
  });

  it('the loss curve stops at the 99th percentile instead of the single worst year', () => {
    const out = toolByName('simulate_scenario').run({ fair, iterations: 20000, seed: 42 });
    expect(out.exceedance).toHaveLength(20);
    expect(out.exceedance[0].loss).toBe(0);
    expect(out.exceedance[19].loss).toBeCloseTo(out.percentile_99, 2);
    expect(out.exceedance[19].loss).toBeLessThan(out.max_loss);
    expect(out.exceedance[19].probability).toBeGreaterThan(0.005);
    expect(out.exceedance[19].probability).toBeLessThan(0.015);
    // The summary figures are untouched by where the curve ends.
    const direct = simulateAnnualLoss(fair, 20000, 42);
    expect(out.mean).toBe(Math.round(direct.mean * 100) / 100);
    expect(out.percentile_99).toBe(Math.round(direct.percentile_99 * 100) / 100);
  });

  it('the loss curve still has something to show when fewer than 1 year in 100 has a loss', () => {
    const rare = { ...fair, threat_event_frequency: est(0.001, 0.002, 0.003), vulnerability: est(0.1, 0.2, 0.3) };
    const out = toolByName('simulate_scenario').run({ fair: rare, iterations: 20000, seed: 42 });
    expect(out.percentile_99).toBe(0);
    expect(out.exceedance[19].loss).toBeCloseTo(out.max_loss, 2);
    expect(out.max_loss).toBeGreaterThan(0);
  });
});
