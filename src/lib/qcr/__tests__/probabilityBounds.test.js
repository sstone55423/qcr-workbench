import { describe, it, expect } from 'vitest';
import { validateFairModel, PROBABILITY_FACTORS } from '@/lib/qcr/models';
import { calibrateEstimate, calibrationProblem } from '@/lib/qcr/calibration';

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

// Interval entry for a probability must hand validateFairModel something it
// accepts: the fit itself is covered in calibration.test.js.
describe('interval entry for a probability factor', () => {
  it.each([
    ['a typical range', { lower: 0.02, upper: 0.15 }],
    ['a range with its own most likely value', { lower: 0.02, upper: 0.15, mostLikely: 0.06 }],
    ['a range too wide to fit under 1', { lower: 0.1, upper: 0.9 }],
    ['a range close to 1', { lower: 0.6, upper: 0.97 }],
    ['a range ending exactly at 1', { lower: 0.8, upper: 1 }],
  ])('%s yields an estimate a model accepts', (_label, input) => {
    const { estimate } = calibrateEstimate({ ...input, upperBound: 1 });
    expect(estimate.maximum).toBeLessThanOrEqual(1);
    expect(() => validateFairModel(fair({ vulnerability: estimate }))).not.toThrow();
  });

  it('refuses a range that reaches past 1', () => {
    expect(calibrationProblem({ lower: 0.5, upper: 1.5, upperBound: 1 })).toBe('upperBound');
    expect(calibrateEstimate({ lower: 0.5, upper: 1.5, upperBound: 1 })).toBeNull();
  });
});
