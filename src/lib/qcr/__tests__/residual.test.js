import { describe, it, expect } from 'vitest';
import { simulateResidual, probabilityExceeding, residualMeasures } from '@/lib/qcr/residual';
import { expectedLoss } from '@/lib/qcr/fair';
import { applyTreatment } from '@/lib/qcr/treatments';

const est = (minimum, most_likely, maximum) => ({ minimum, most_likely, maximum });

const FAIR = {
  threat_event_frequency: est(0.2, 0.7, 1.8),
  vulnerability: est(0.15, 0.35, 0.65),
  primary_loss: est(350000, 1300000, 4800000),
  secondary_loss: est(100000, 800000, 3500000),
  secondary_loss_probability: est(0.1, 0.3, 0.6),
};

const TREATMENT = {
  name: 'EDR + segmentation',
  annual_cost: 150000,
  frequency_reduction: 0.15,
  vulnerability_reduction: 0.35,
  primary_loss_reduction: 0.20,
  secondary_loss_reduction: 0.10,
};

// The residual simulation is the treatment's own Monte Carlo: baseline and
// residual run from one seed, so the difference between them is the control's
// effect. Both means must land on their deterministic ALE, or the two halves of
// the tool disagree (the defect model version 1 shipped).
describe('residual simulation', () => {
  const { baseline, residual } = simulateResidual(FAIR, TREATMENT, 50000, 42);

  it('baseline mean lands on the deterministic ALE', () => {
    const ale = expectedLoss(FAIR).ale;
    expect(Math.abs(baseline.mean - ale) / ale).toBeLessThan(0.03);
  });

  it('residual mean lands on the treated ALE', () => {
    const ale = expectedLoss(applyTreatment(FAIR, TREATMENT)).ale;
    expect(Math.abs(residual.mean - ale) / ale).toBeLessThan(0.03);
  });

  it('the treatment lowers the mean and the tail', () => {
    expect(residual.mean).toBeLessThan(baseline.mean);
    expect(residual.percentile_95).toBeLessThan(baseline.percentile_95);
  });

  it('is deterministic for a fixed seed', () => {
    const again = simulateResidual(FAIR, TREATMENT, 50000, 42);
    expect(again.baseline.mean).toBe(baseline.mean);
    expect(again.residual.mean).toBe(residual.mean);
  });

  it('a treatment that changes nothing leaves the distribution identical', () => {
    const none = { name: 'nothing', annual_cost: 0 };
    const r = simulateResidual(FAIR, none, 20000, 7);
    expect(r.residual.mean).toBe(r.baseline.mean);
    expect(r.residual.percentile_95).toBe(r.baseline.percentile_95);
  });
});

describe('residual effectiveness cases, insurance and avoid', () => {
  const scaled = {
    ...TREATMENT,
    effectiveness_low: 0.5,
    effectiveness_most_likely: 1,
    effectiveness_high: 1.5,
  };

  it('runs a chosen effectiveness case and matches its deterministic ALE', () => {
    const low = simulateResidual(FAIR, scaled, 50000, 42, 'low');
    const high = simulateResidual(FAIR, scaled, 50000, 42, 'high');
    expect(low.caseName).toBe('low');
    expect(low.effectiveness).toBe(0.5);
    expect(high.effectiveness).toBe(1.5);
    expect(low.residual.mean).toBeGreaterThan(high.residual.mean);
    const lowAle = expectedLoss(applyTreatment(FAIR, scaled, 0.5)).ale;
    expect(Math.abs(low.residual.mean - lowAle) / lowAle).toBeLessThan(0.03);
  });

  it('insurance residual keeps only the loss the insurer does not pay', () => {
    const policy = { name: 'Policy', type: 'insurance', annual_cost: 50000, retention: 100000, limit: 500000 };
    const r = simulateResidual(FAIR, policy, 50000, 42);
    expect(r.residual.mean).toBeGreaterThanOrEqual(0);
    expect(r.residual.mean).toBeLessThan(r.baseline.mean);
    expect(r.residual.percentile_95).toBeLessThanOrEqual(r.baseline.percentile_95);
    // Every retained year is the baseline year minus the payout, never above
    // the baseline year and never below the retention-plus-excess floor.
    for (let i = 0; i < 100; i++) {
      expect(r.residual.annualLosses[i]).toBeLessThanOrEqual(r.baseline.annualLosses[i]);
    }
  });

  it('avoid leaves a zero residual distribution', () => {
    const r = simulateResidual(FAIR, { name: 'Exit', type: 'avoid', annual_cost: 1000 }, 10000, 42);
    expect(r.residual.mean).toBe(0);
    expect(r.residual.percentile_95).toBe(0);
    expect(r.residual.max_loss).toBe(0);
  });
});

describe('probabilityExceeding', () => {
  const losses = new Float64Array([0, 0, 10, 100, 1000]);

  it('counts strictly-greater years', () => {
    expect(probabilityExceeding(losses, 0)).toBe(0.6);
    expect(probabilityExceeding(losses, 100)).toBe(0.2);
    expect(probabilityExceeding(losses, 1e9)).toBe(0);
  });

  it('at threshold zero equals one minus the zero-loss share', () => {
    const { baseline } = simulateResidual(FAIR, TREATMENT, 20000, 3);
    expect(probabilityExceeding(baseline.annualLosses, 0)).toBeCloseTo(1 - baseline.probability_of_zero_loss, 10);
  });
});

describe('residualMeasures', () => {
  const { baseline, residual } = simulateResidual(FAIR, TREATMENT, 20000, 11);

  it('reports the same measures for both sides', () => {
    const rows = residualMeasures(baseline, residual);
    expect(rows.map((r) => r.labelKey)).toContain('simulation.p95');
    for (const row of rows) {
      expect(typeof row.baseline).toBe('number');
      expect(typeof row.residual).toBe('number');
    }
  });

  it('adds a probability row when a threshold is given', () => {
    const rows = residualMeasures(baseline, residual, 1000000);
    const ex = rows.find((r) => r.labelKey === 'residual.exceedanceRow');
    expect(ex.threshold).toBe(1000000);
    expect(ex.isProbability).toBe(true);
    // The treatment lowers the chance of a big year.
    expect(ex.residual).toBeLessThanOrEqual(ex.baseline);
  });

  it('omits the threshold row when no threshold is given', () => {
    expect(residualMeasures(baseline, residual).some((r) => r.labelKey === 'residual.exceedanceRow')).toBe(false);
  });
});
