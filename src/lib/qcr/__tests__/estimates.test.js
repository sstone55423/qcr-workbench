import { describe, it, expect } from 'vitest';
import { pertMean, samplePert, pertSampler } from '@/lib/qcr/estimates';
import { validateEstimate } from '@/lib/qcr/models';
import { RNG } from '@/lib/qcr/random';

const est = (minimum, most_likely, maximum, unit = '') => ({ minimum, most_likely, maximum, unit });

describe('validateEstimate', () => {
  it('rejects out-of-order values', () => {
    expect(() => validateEstimate(est(10, 5, 20))).toThrow(/minimum/);
  });
  it('rejects negative minimum', () => {
    expect(() => validateEstimate(est(-1, 0, 1))).toThrow(/at least 0/);
  });
  it('accepts a valid estimate', () => {
    expect(validateEstimate(est(1, 4, 10))).toBeTruthy();
  });
});

describe('pertMean', () => {
  it('matches (min + 4·mode + max) / 6', () => {
    expect(pertMean(est(1, 4, 10))).toBeCloseTo(4.5, 12);
  });
});

describe('samplePert', () => {
  it('throws for size < 1', () => {
    expect(() => samplePert(est(1, 2, 3), 0, new RNG(1))).toThrow(/at least 1/);
  });
  it('returns constants when min === max', () => {
    const s = samplePert(est(5, 5, 5), 100, new RNG(1));
    expect(Array.from(s).every((x) => x === 5)).toBe(true);
  });
  it('stays within bounds', () => {
    const s = samplePert(est(1, 4, 10), 2000, new RNG(7));
    for (const x of s) {
      expect(x).toBeGreaterThanOrEqual(1);
      expect(x).toBeLessThanOrEqual(10);
    }
  });

  // The sampled distribution must BE the modified PERT that the deterministic
  // math describes: mean (min + 4·mode + max)/6, variance
  // (mean − min)(max − mean)/7. Simulation model version 1 built the Beta shape
  // from the PERT mean instead of the most likely value; the skewed cases here
  // are the ones it got wrong (by up to 20% of the mean).
  it.each([
    ['right-skewed', est(1, 4, 10)],
    ['strongly right-skewed', est(350000, 1300000, 4800000)],
    ['left-skewed', est(0, 900, 1000)],
    ['symmetric', est(10, 20, 30)],
    ['most likely at the minimum', est(2, 2, 9)],
    ['most likely at the maximum', est(2, 9, 9)],
  ])('sample mean and variance match the PERT formulas (%s)', (_label, e) => {
    const s = samplePert(e, 200000, new RNG(42));
    const n = s.length;
    const mean = s.reduce((a, b) => a + b, 0) / n;
    const variance = s.reduce((a, b) => a + (b - mean) ** 2, 0) / n;
    const expectedMean = pertMean(e);
    const expectedVariance = ((expectedMean - e.minimum) * (e.maximum - expectedMean)) / 7;
    // Five standard errors of the mean: tight enough to catch a 1% bias,
    // loose enough never to trip on sampling noise.
    expect(Math.abs(mean - expectedMean)).toBeLessThan(5 * Math.sqrt(expectedVariance / n));
    expect(Math.abs(variance - expectedVariance) / expectedVariance).toBeLessThan(0.02);
  });

  it('a left-skewed 0 / 900 / 1000 estimate averages 767, not the 677 version 1 produced', () => {
    const s = samplePert(est(0, 900, 1000), 200000, new RNG(7));
    const mean = s.reduce((a, b) => a + b, 0) / s.length;
    expect(mean).toBeGreaterThan(763);
    expect(mean).toBeLessThan(771);
  });

  it('is most dense at the most likely value', () => {
    const e = est(0, 2, 10);
    const bins = 25;
    const width = (e.maximum - e.minimum) / bins;
    const counts = new Array(bins).fill(0);
    for (const x of samplePert(e, 400000, new RNG(42))) counts[Math.min(Math.floor(x / width), bins - 1)] += 1;
    const peakCenter = (counts.indexOf(Math.max(...counts)) + 0.5) * width;
    // Version 1 peaked at the PERT mean (3.0), 2.5 bins away from the mode.
    expect(Math.abs(peakCenter - e.most_likely)).toBeLessThanOrEqual(width);
  });
});

describe('pertSampler', () => {
  it('draws the same values as samplePert from the same random stream', () => {
    const e = est(1, 4, 10);
    const batch = samplePert(e, 500, new RNG(9));
    const draw = pertSampler(e);
    const rng = new RNG(9);
    for (let i = 0; i < batch.length; i++) expect(draw(rng)).toBe(batch[i]);
  });

  it('returns the constant for a degenerate estimate without using the random stream', () => {
    const draw = pertSampler(est(5, 5, 5));
    const rng = new RNG(3);
    expect(draw(rng)).toBe(5);
    expect(rng.uniform()).toBe(new RNG(3).uniform());
  });
});
