import { describe, it, expect } from 'vitest';
import { executiveSummary, formatCurrency, formatRate } from '@/lib/qcr/reporting';
import { APP_VERSION } from '@/lib/citation';

const scenario = {
  name: 'Test', description: 'Test risk.', owner: 'Owner',
  assumptions: ['First assumption', 'Second assumption'],
};
const expected = {
  tef: 1, vulnerability: 0.5, lef: 0.5,
  primaryLoss: 100, expectedSecondaryLoss: 20, lossMagnitude: 120, ale: 60,
};
const simulation = {
  mean: 200, median: 100, percentile_90: 400, percentile_95: 500,
  percentile_99: 600, probability_of_zero_loss: 1 / 3,
};

describe('formatCurrency', () => {
  it('formats like Python "${value:,.0f}"', () => {
    expect(formatCurrency(1234567.4)).toBe('$1,234,567');
    expect(formatCurrency(0)).toBe('$0');
  });
});

describe('executiveSummary', () => {
  // v0 test_reporting.py assertions
  it('explains the ALE vs tail-loss difference when a simulation is present', () => {
    const report = executiveSummary(scenario, expected, simulation);
    expect(report).toContain('How to interpret the difference');
    expect(report).toContain('long-run average');
    expect(report).toContain('tail-risk threshold');
    expect(report).toContain('probability of no loss event');
  });

  it('renders headline exposure and assumptions without a simulation', () => {
    const report = executiveSummary(scenario, expected);
    expect(report).toContain('# Quantitative Cyber Risk Report: Test');
    expect(report).toContain('**$60**');
    expect(report).toContain('- First assumption');
    expect(report).not.toContain('How to interpret');
  });

  it('includes treatment economics when present', () => {
    const report = executiveSummary(scenario, expected, null, {
      riskReduction: 50000, netBenefit: 40000,
    });
    expect(report).toContain('## Proposed treatment');
    expect(report).toContain('**$50,000**');
    expect(report).toContain('**$40,000**');
  });

  it('appends a disclosed AI narrative with provenance', () => {
    const report = executiveSummary(scenario, expected, null, null, {
      text: 'Narrative body.',
      provenance: { label: 'Claude', model: 'claude-x', at: '2026-07-13' },
    });
    expect(report).toContain('## AI-assisted narrative');
    expect(report).toContain('**Disclosure:**');
    expect(report).toContain('Narrative body.');
    expect(report).toContain('Drafted by Claude (claude-x) on 2026-07-13');
  });

  it('states the risk-tolerance verdict when one is supplied with a simulation', () => {
    const within = executiveSummary(scenario, expected, simulation, null, null, undefined,
      { threshold: 400000, probability: 0.1, actual: 0.05, within: true });
    expect(within).toContain('**within appetite**');
    expect(within).toContain('$400,000');
    const outside = executiveSummary(scenario, expected, simulation, null, null, undefined,
      { threshold: 400000, probability: 0.1, actual: 0.2, within: false });
    expect(outside).toContain('**outside appetite**');
    // No tolerance line without a simulation section.
    const noSim = executiveSummary(scenario, expected, null, null, null, undefined,
      { threshold: 400000, probability: 0.1, actual: 0.2, within: false });
    expect(noSim).not.toContain('appetite');
  });

  it('renders through a supplied translator', () => {
    const fakeT = (key) => `«${key}»`;
    const report = executiveSummary(scenario, expected, simulation, null, null, fakeT);
    expect(report).toContain('# «xr.title»');
    expect(report).toContain('## «xr.exposureTitle»');
    expect(report).toContain('| «xr.colMeasure» | «xr.colAnnualLoss» | «xr.colInterpretation» |');
    expect(report).toContain('*«xr.methodology»*');
    expect(report).not.toContain('Financial exposure');
  });

  it('stands alone: sample label, inputs, run settings, treatment and version', () => {
    const e = (minimum, most_likely, maximum) => ({ minimum, most_likely, maximum });
    const full = { ...scenario, fair: {
      threat_event_frequency: e(1, 3, 8), vulnerability: { ...e(0.05, 0.15, 0.35), rationale: 'Line one\nLine two' },
      primary_loss: e(1000, 2000, 9000), secondary_loss: e(0, 10, 20),
      secondary_loss_probability: e(0.01, 0.1, 0.4),
    } };
    const report = executiveSummary(full, expected, simulation,
      { riskReduction: 30, netBenefit: 20, residualAle: 30 }, null, undefined, null, {
        sample: 'untouched', project: 'Project X',
        run: { iterations: 20000, seed: 42, date: 'Jan 1' },
        agreement: { ok: false, relative: 0.22 },
        treatment: { name: 'MFA', annual_cost: 10, vulnerability_reduction: 0.5 },
      });
    expect(report).toContain('Built-in sample');
    expect(report).toContain('Project: Project X');
    expect(report).toContain('| Vulnerability | 5% | 15% | 35% |');
    expect(report).toContain('| Primary Loss | $1,000 | $2,000 | $9,000 |');
    expect(report).toContain('20,000 iterations, seed 42');
    expect(report).toContain('by 22.0%');
    expect(report).toContain('**Vulnerability:** Line one Line two');
    expect(report).toContain(' MFA |');
    expect(report).toContain('| Vulnerability reduction | 50% |');
    expect(report).toContain('| Threat frequency reduction | 0% |');
    expect(report).toContain(`QCR Workbench ${APP_VERSION}`);
  });

  it('prints treatment type, effectiveness cases and the residual distribution', () => {
    const e = (minimum, most_likely, maximum) => ({ minimum, most_likely, maximum });
    const full = { ...scenario, fair: {
      threat_event_frequency: e(1, 3, 8), vulnerability: e(0.05, 0.15, 0.35),
      primary_loss: e(1000, 2000, 9000), secondary_loss: e(0, 10, 20),
      secondary_loss_probability: e(0.01, 0.1, 0.4),
    } };
    const losses = (values) => ({
      annualLosses: new Float64Array(values), mean: 100, median: 100,
      percentile_90: 100, percentile_95: 100, percentile_99: 100, max_loss: 100,
      probability_of_zero_loss: 0,
    });
    const report = executiveSummary(full, expected, simulation,
      { riskReduction: 30, netBenefit: 20, residualAle: 30 }, null, undefined, null, {
        treatment: {
          name: 'MFA', annual_cost: 10, type: 'control',
          frequency_reduction: 0, vulnerability_reduction: 0.5,
          primary_loss_reduction: 0, secondary_loss_reduction: 0,
          secondary_loss_probability_reduction: 0.25,
          effectiveness_low: 0.5, effectiveness_most_likely: 1, effectiveness_high: 1.2,
        },
        residual: {
          baseline: losses([0, 200]), residual: losses([0, 100]),
          caseName: 'low', iterations: 20000, seed: 42,
        },
      });
    expect(report).toContain('**Treatment:** MFA (Control)');
    expect(report).toContain('| Secondary-loss probability reduction | 25% |');
    expect(report).toContain('Low 50% · Most likely 100% · High 120%');
    expect(report).toContain('Residual simulation — MFA');
    expect(report).toContain('Low effectiveness');
    expect(report).toContain('20,000 iterations, seed 42');
  });

  it('describes insurance and avoid treatments in their own terms', () => {
    const ins = executiveSummary(scenario, expected, null, { riskReduction: 5, netBenefit: 1, residualAle: 55 }, null, undefined, null, {
      treatment: { name: 'Policy', annual_cost: 10, type: 'insurance', retention: 100, limit: 500 },
    });
    expect(ins).toContain('**Treatment:** Policy (Insurance)');
    expect(ins).toContain('| Annual premium | $10 |');
    expect(ins).toContain('| Retention (deductible) | $100 |');
    expect(ins).toContain('Insurance residual ALE');
    const avoid = executiveSummary(scenario, expected, null, { riskReduction: 5, netBenefit: 1, residualAle: 0 }, null, undefined, null, {
      treatment: { name: 'Exit', annual_cost: 10, type: 'avoid' },
    });
    expect(avoid).toContain('**Treatment:** Exit (Avoid)');
    expect(avoid).toContain('| Annual cost of avoiding | $10 |');
    expect(avoid).toContain('Avoiding leaves no residual loss');
  });

  it('prints rates so the calculation multiplies out', () => {
    expect(formatRate(0.180916667)).toBe('0.1809');
    expect(formatRate(0.0042)).toBe('0.0042');
    expect(formatRate(3.5)).toBe('3.5');
    expect(formatRate(12345.6)).toBe('12,346');
  });

  it('always credits the FAIR Institute in a methodology footer', () => {
    const report = executiveSummary(scenario, expected);
    expect(report).toContain('FAIR™');
    expect(report).toContain('https://www.fairinstitute.org/');
    // The footer is the last section, after any optional appendix.
    const withNarrative = executiveSummary(scenario, expected, null, null, { text: 'Body.', provenance: {} });
    expect(withNarrative.trim().endsWith('the FAIR Institute.*')).toBe(true);
  });
});
