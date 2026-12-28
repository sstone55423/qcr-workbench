import { describe, it, expect } from 'vitest';
import { agreementWithAle,
  simulateAnnualLoss, exceedanceCurve, histogramBins, currentSimulation, hasOutdatedSimulation,
  SIMULATION_MODEL_VERSION, EXACT_EVENTS_PER_YEAR,
} from '@/lib/qcr/simulation';
import { expectedLoss } from '@/lib/qcr/fair';

const est = (minimum, most_likely, maximum) => ({ minimum, most_likely, maximum, unit: '' });

const fixed = (value) => est(value, value, value);

// Sample mean, variance and the standard error of the mean.
function moments(values) {
  const n = values.length;
  let sum = 0;
  for (const x of values) sum += x;
  const mean = sum / n;
  let squares = 0;
  for (const x of values) squares += (x - mean) ** 2;
  const variance = squares / n;
  return { mean, variance, standardError: Math.sqrt(variance / n) };
}

const model = {
  threat_event_frequency: est(0.5, 1, 3),
  vulnerability: est(0.1, 0.3, 0.6),
  primary_loss: est(50000, 150000, 600000),
  secondary_loss: est(10000, 40000, 200000),
  secondary_loss_probability: est(0.1, 0.3, 0.5),
};

describe('simulateAnnualLoss', () => {
  it('throws for fewer than 100 iterations', () => {
    expect(() => simulateAnnualLoss(model, 50)).toThrow(/at least 100/);
  });

  it('is reproducible for the same seed and differs across seeds', () => {
    const a = simulateAnnualLoss(model, 1000, 42);
    const b = simulateAnnualLoss(model, 1000, 42);
    const c = simulateAnnualLoss(model, 1000, 7);
    expect(Array.from(a.annualLosses)).toEqual(Array.from(b.annualLosses));
    expect(a.mean).not.toBe(c.mean);
  });

  it('produces ordered, sane summary statistics', () => {
    const r = simulateAnnualLoss(model, 5000, 42);
    expect(r.median).toBeLessThanOrEqual(r.percentile_90);
    expect(r.percentile_90).toBeLessThanOrEqual(r.percentile_95);
    expect(r.percentile_95).toBeLessThanOrEqual(r.percentile_99);
    expect(r.probability_of_zero_loss).toBeGreaterThanOrEqual(0);
    expect(r.probability_of_zero_loss).toBeLessThanOrEqual(1);
    expect(r.max_loss).toBeGreaterThanOrEqual(r.percentile_99);
    for (const x of r.annualLosses) expect(x).toBeGreaterThanOrEqual(0);
  });

  it('has a mean that agrees with the deterministic ALE', () => {
    // The two halves of the tool describe the same model, so they must agree
    // to within sampling error. (Model version 1 failed this by 20–70%.)
    const r = simulateAnnualLoss(model, 200000, 42);
    const { standardError } = moments(r.annualLosses);
    const { ale } = expectedLoss(model);
    expect(Math.abs(r.mean - ale)).toBeLessThan(4 * standardError);
    expect(Math.abs(r.mean - ale) / ale).toBeLessThan(0.02);
  });

  // With a fixed event rate the annual loss is a compound Poisson sum, whose
  // variance is rate × E[loss²] — but ONLY if every event gets its own loss.
  // Sharing one draw across the year's events (model version 1) multiplies the
  // variance several times over; these cases pin the per-event behaviour.
  it.each([
    // primary 0/100/1000: mean 233.33, variance 25,555.6 → E[loss²] = 80,000
    ['primary loss only', fixed(0), fixed(0), 2333.33, 800000, 3355556],
    // plus a 50% chance of a fixed 1,000 secondary loss: E[loss²] = 813,333.3
    ['with a secondary loss on half the events', fixed(1000), fixed(0.5), 7333.33, 8133333, 35688889],
  ])('gives every event its own loss (%s)', (_label, secondary, probability, mean, variance, sharedDrawVariance) => {
    const r = simulateAnnualLoss({
      threat_event_frequency: fixed(10),
      vulnerability: fixed(1),
      primary_loss: est(0, 100, 1000),
      secondary_loss: secondary,
      secondary_loss_probability: probability,
    }, 200000, 42);
    const m = moments(r.annualLosses);
    expect(Math.abs(m.mean - mean)).toBeLessThan(4 * m.standardError);
    expect(Math.abs(m.variance - variance) / variance).toBeLessThan(0.03);
    expect(m.variance).toBeLessThan(sharedDrawVariance / 3);
  });

  it('keeps the mean and variance right when a year has more events than it draws one by one', () => {
    // 5,000 events a year is 50× EXACT_EVENTS_PER_YEAR, so every year takes the
    // scaled shortcut. Its mean (n·m) and variance (n·E[loss²]) are exact.
    const rate = 50 * EXACT_EVENTS_PER_YEAR;
    const r = simulateAnnualLoss({
      threat_event_frequency: fixed(rate),
      vulnerability: fixed(1),
      primary_loss: est(0, 100, 1000),
      secondary_loss: fixed(0),
      secondary_loss_probability: fixed(0),
    }, 20000, 42);
    const m = moments(r.annualLosses);
    expect(Math.abs(m.mean - rate * 233.3333)).toBeLessThan(4 * m.standardError);
    expect(Math.abs(m.variance - rate * 80000) / (rate * 80000)).toBeLessThan(0.05);
    for (const x of r.annualLosses) {
      expect(x).toBeGreaterThanOrEqual(0);
      expect(Number.isFinite(x)).toBe(true);
    }
  });

  it('agrees with the ALE for a high-frequency scenario with uncertain rates', () => {
    const busy = {
      threat_event_frequency: est(200, 600, 1500),
      vulnerability: est(0.2, 0.4, 0.7),
      primary_loss: est(100, 800, 9000),
      secondary_loss: est(1000, 5000, 60000),
      secondary_loss_probability: est(0.05, 0.2, 0.5),
    };
    const r = simulateAnnualLoss(busy, 50000, 42);
    const { standardError } = moments(r.annualLosses);
    expect(Math.abs(r.mean - expectedLoss(busy).ale)).toBeLessThan(4 * standardError);
  });
});

describe('simulation model version', () => {
  // A tripwire, not a formality: bumping the version marks every saved
  // simulation out of date, so it must be a deliberate act — and the reference
  // numbers (CLAUDE.md, the verify skill, e2e/smoke.spec.js,
  // simulationAgreement.test.js) have to be re-pinned in the same change.
  it('is 2', () => {
    expect(SIMULATION_MODEL_VERSION).toBe(2);
  });

  const saved = (params) => ({ simulation: { params, summary: { mean: 1 } } });

  it('treats a result stamped with the current version as current', () => {
    const scenario = saved({ iterations: 20000, seed: 42, model_version: SIMULATION_MODEL_VERSION });
    expect(currentSimulation(scenario)).toBe(scenario.simulation);
    expect(hasOutdatedSimulation(scenario)).toBe(false);
  });

  it('treats an unstamped result (saved by model version 1) as out of date', () => {
    const scenario = saved({ iterations: 20000, seed: 42 });
    expect(currentSimulation(scenario)).toBeNull();
    expect(hasOutdatedSimulation(scenario)).toBe(true);
  });

  it('treats a result from any other version as out of date', () => {
    const scenario = saved({ iterations: 20000, seed: 42, model_version: SIMULATION_MODEL_VERSION + 1 });
    expect(currentSimulation(scenario)).toBeNull();
    expect(hasOutdatedSimulation(scenario)).toBe(true);
  });

  it('reports neither current nor out of date when nothing was saved', () => {
    for (const scenario of [{ simulation: null }, {}, null, undefined]) {
      expect(currentSimulation(scenario)).toBeNull();
      expect(hasOutdatedSimulation(scenario)).toBe(false);
    }
  });
});

describe('exceedanceCurve', () => {
  it('starts at threshold 0 and is monotone non-increasing over 100 points', () => {
    const r = simulateAnnualLoss(model, 2000, 42);
    const { thresholds, probabilities } = exceedanceCurve(r.annualLosses);
    expect(thresholds).toHaveLength(100);
    expect(thresholds[0]).toBe(0);
    for (let i = 1; i < probabilities.length; i++) {
      expect(probabilities[i]).toBeLessThanOrEqual(probabilities[i - 1]);
    }
  });

  it('runs to the largest simulated loss by default — the app\'s chart and saved curve rely on it', () => {
    const r = simulateAnnualLoss(model, 2000, 42);
    const { thresholds, probabilities } = exceedanceCurve(r.annualLosses, 20);
    expect(thresholds[19]).toBeCloseTo(r.max_loss, 6);
    expect(probabilities[19]).toBe(0); // nothing exceeds the largest loss
  });

  it('stops where the caller says, with the same probabilities at the same thresholds', () => {
    const r = simulateAnnualLoss(model, 2000, 42);
    const { thresholds, probabilities } = exceedanceCurve(r.annualLosses, 20, r.percentile_99);
    expect(thresholds[0]).toBe(0);
    expect(thresholds[19]).toBeCloseTo(r.percentile_99, 6);
    // About 1 year in 100 is worse than the 99th percentile.
    expect(probabilities[19]).toBeGreaterThan(0.005);
    expect(probabilities[19]).toBeLessThan(0.015);
    // Each point is the true share of years above its threshold.
    for (const i of [0, 7, 19]) {
      let above = 0;
      for (const x of r.annualLosses) if (x > thresholds[i]) above += 1;
      expect(probabilities[i]).toBe(above / r.annualLosses.length);
    }
  });
});

describe('histogramBins', () => {
  it('buckets every loss year exactly once, excluding zero-loss years', () => {
    const r = simulateAnnualLoss(model, 2000, 42);
    const { binWidth, counts } = histogramBins(r.annualLosses, 60);
    expect(counts).toHaveLength(60);
    expect(binWidth).toBeGreaterThan(0);
    const lossYears = Array.from(r.annualLosses).filter((x) => x > 0).length;
    expect(lossYears).toBeLessThan(2000); // the model produces zero-loss years
    expect(counts.reduce((a, b) => a + b, 0)).toBe(lossYears);
  });

  it('caps the domain at P99 so one outlier year cannot squash the bins', () => {
    const losses = new Float64Array(1000);
    for (let i = 0; i < 999; i++) losses[i] = 100 + i; // dense cluster ~100–1099
    losses[999] = 1e9; // single extreme outlier
    const { binWidth, counts } = histogramBins(losses, 60);
    expect(binWidth * 60).toBeLessThan(2000); // domain tracks the cluster, not the outlier
    expect(counts.at(-1)).toBeGreaterThanOrEqual(1); // outlier lands in the overflow bin
    expect(counts.reduce((a, b) => a + b, 0)).toBe(1000);
  });

  it('returns empty bins when no year has a loss', () => {
    const { binWidth, counts } = histogramBins(new Float64Array(500), 60);
    expect(binWidth).toBe(1);
    expect(counts.every((c) => c === 0)).toBe(true);
  });
});

describe('agreementWithAle', () => {
  it('flags a gap that sampling error cannot explain', () => {
    // The gap students reported from model 1: $597,380 against a $489,853 ALE.
    expect(agreementWithAle({ mean: 597380, standard_error: 15000 }, 489853).ok).toBe(false);
    expect(agreementWithAle({ mean: 495000, standard_error: 15000 }, 489853).ok).toBe(true);
  });
  it('says nothing about a result saved without a standard error', () => {
    expect(agreementWithAle({ mean: 1 }, 2)).toBeNull();
  });
});
