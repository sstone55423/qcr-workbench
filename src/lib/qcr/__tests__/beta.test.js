import { describe, it, expect } from 'vitest';
import { betaCdf, betaQuantile } from '@/lib/qcr/beta';
import { pertCdf, pertQuantile, samplePert } from '@/lib/qcr/estimates';
import { RNG, percentile } from '@/lib/qcr/random';

// The Beta distribution function is the ruler interval entry is measured with,
// so it is checked against shapes whose answer is known in closed form.
describe('betaCdf', () => {
  const grid = [0.001, 0.05, 0.2, 0.3, 0.5, 0.7, 0.9, 0.999];

  it('matches Beta(1, 5), where the share below x is 1 − (1 − x)^5', () => {
    for (const x of grid) expect(betaCdf(x, 1, 5)).toBeCloseTo(1 - (1 - x) ** 5, 12);
  });

  it('matches Beta(5, 1), where the share below x is x^5', () => {
    for (const x of grid) expect(betaCdf(x, 5, 1)).toBeCloseTo(x ** 5, 12);
  });

  it('matches Beta(2, 4), a polynomial', () => {
    for (const x of grid) expect(betaCdf(x, 2, 4)).toBeCloseTo(x * x * (10 - 20 * x + 15 * x * x - 4 * x ** 3), 12);
  });

  it('matches Beta(3, 3), a polynomial, and is symmetric about one half', () => {
    for (const x of grid) {
      expect(betaCdf(x, 3, 3)).toBeCloseTo(x ** 3 * (10 - 15 * x + 6 * x * x), 12);
      expect(betaCdf(x, 3, 3) + betaCdf(1 - x, 3, 3)).toBeCloseTo(1, 12);
    }
  });

  it('agrees with a non-integer shape by the reflection identity', () => {
    for (const x of grid) expect(betaCdf(x, 1.7, 4.3) + betaCdf(1 - x, 4.3, 1.7)).toBeCloseTo(1, 12);
  });

  it('is 0 at or below 0 and 1 at or above 1', () => {
    expect(betaCdf(0, 2, 3)).toBe(0);
    expect(betaCdf(-1, 2, 3)).toBe(0);
    expect(betaCdf(1, 2, 3)).toBe(1);
    expect(betaCdf(2, 2, 3)).toBe(1);
    expect(betaCdf(NaN, 2, 3)).toBe(0);
  });
});

describe('betaQuantile', () => {
  it('undoes betaCdf', () => {
    for (const [a, b] of [[3, 3], [1.2, 4.8], [4.6, 1.4], [1, 5]]) {
      for (const p of [0.01, 0.05, 0.5, 0.95, 0.99]) {
        expect(betaCdf(betaQuantile(p, a, b), a, b)).toBeCloseTo(p, 10);
      }
    }
  });

  it('gives the 5th and 95th percentiles of the symmetric shape', () => {
    expect(betaQuantile(0.05, 3, 3)).toBeCloseTo(0.1892553774, 9);
    expect(betaQuantile(0.95, 3, 3)).toBeCloseTo(0.8107446226, 9);
  });

  it('returns the ends of the interval for 0 and 1', () => {
    expect(betaQuantile(0, 2, 3)).toBe(0);
    expect(betaQuantile(1, 2, 3)).toBe(1);
  });
});

describe('percentiles of a three-point estimate', () => {
  const estimate = { minimum: 0, most_likely: 131304, maximum: 535018 };

  it('agree with what the simulator draws from the same estimate', () => {
    const draws = samplePert(estimate, 400_000, new RNG(3));
    for (const p of [5, 50, 95]) {
      const exact = pertQuantile(p / 100, estimate);
      expect(Math.abs(percentile(draws, p) - exact) / exact).toBeLessThan(0.01);
    }
  });

  it('pertCdf and pertQuantile undo each other', () => {
    for (const p of [0.05, 0.5, 0.95]) expect(pertCdf(pertQuantile(p, estimate), estimate)).toBeCloseTo(p, 10);
  });

  it('treat a single-valued estimate as the constant it is', () => {
    const constant = { minimum: 7, most_likely: 7, maximum: 7 };
    expect(pertQuantile(0.05, constant)).toBe(7);
    expect(pertQuantile(0.95, constant)).toBe(7);
    expect(pertCdf(6.9, constant)).toBe(0);
    expect(pertCdf(7, constant)).toBe(1);
  });
});
