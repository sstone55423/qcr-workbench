import { describe, it, expect } from 'vitest';
import { validateFairModel, PROBABILITY_FACTORS } from '@/lib/qcr/models';
import { ciToEstimate } from '@/lib/qcr/calibration';

const est = (minimum, most_likely, maximum) => ({ minimum, most_likely, maximum });
const fair = (overrides = {}) => ({
  threat_event_frequency: est(0.2, 0.7, 1.8),
  vulnerability: est(0.15, 0.35, 0.65),
  primary_loss: est(350000, 1300000, 4800000),
  secondary_loss: est(100000, 800000, 3500000),
  secondary_loss_probability: est(0.1, 0.3, 0.6),
  ...overrides,
});

// The simulation clamps probabilities to [0, 1] while the deterministic ALE
// uses them raw, so a value above 1 must never get into a saved model.
describe('probability factors are bounded by 1', () => {
  it.each(PROBABILITY_FACTORS)('rejects %s above 1', (factor) => {
    expect(() => validateFairModel(fair({ [factor]: est(0.5, 0.8, 1.2) }))).toThrow(/cannot be greater than 1/);
  });

  it('accepts a probability of exactly 1', () => {
    expect(() => validateFairModel(fair({ vulnerability: est(1, 1, 1) }))).not.toThrow();
  });

  it('leaves non-probability factors unbounded', () => {
    expect(() => validateFairModel(fair({ threat_event_frequency: est(1, 12, 50) }))).not.toThrow();
  });
});

describe('ciToEstimate with an upper bound', () => {
  it('clamps the implied maximum to the bound', () => {
    const e = ciToEstimate(0.1, 0.9, 1); // unbounded, this gives a maximum ≈ 1.14
    expect(ciToEstimate(0.1, 0.9).maximum).toBeGreaterThan(1);
    expect(e.maximum).toBe(1);
    expect(e.minimum).toBe(0);
    expect(e.most_likely).toBeCloseTo(0.5, 10);
    expect(() => validateFairModel(fair({ vulnerability: e }))).not.toThrow();
  });

  it('rejects an interval that reaches past the bound', () => {
    expect(ciToEstimate(0.5, 1.5, 1)).toBeNull();
  });

  it('accepts an interval ending exactly at the bound', () => {
    const e = ciToEstimate(0.8, 1, 1);
    expect(e.maximum).toBe(1);
    expect(e.most_likely).toBeLessThanOrEqual(1);
    expect(e.minimum).toBeLessThanOrEqual(e.most_likely);
  });
});
