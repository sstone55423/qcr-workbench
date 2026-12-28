import { describe, it, expect } from 'vitest';
import { calibrateEstimate, calibrationProblem } from '@/lib/qcr/calibration';
import { samplePert, pertQuantile } from '@/lib/qcr/estimates';
import { validateEstimate } from '@/lib/qcr/models';
import { RNG, percentile } from '@/lib/qcr/random';

// Interval entry promises one thing: the estimate it fills really has the 90%
// range the analyst stated — and when it cannot, it says what range it has
// instead. These tests measure that promise with a ruler the fit does not use
// (the exact percentile function), and for a few cases with the simulator's own
// sampler, which is what finally consumes the estimate.

// Where the estimate's 5th and 95th percentiles really are, as fractions of the
// stated range's width away from where they were asked to be.
function miss({ lower, upper }, estimate) {
  const width = upper - lower;
  return {
    low: Math.abs(pertQuantile(0.05, estimate) - lower) / width,
    high: Math.abs(pertQuantile(0.95, estimate) - upper) / width,
  };
}

describe('calibrateEstimate with a most likely value', () => {
  it('fits both ends of a lopsided loss range around the analyst\'s own most likely value', () => {
    const input = { lower: 40_000, upper: 350_000, mostLikely: 100_000 };
    const { estimate, range, exact, assumedMostLikely, shifted } = calibrateEstimate(input);
    expect(estimate.most_likely).toBe(100_000); // never altered
    expect(estimate.minimum).toBeGreaterThan(0);
    expect(estimate.minimum).toBeLessThan(40_000);
    expect(estimate.maximum).toBeGreaterThan(350_000);
    expect(exact).toBe(true);
    expect(range).toEqual({ lower: 40_000, upper: 350_000 });
    expect(assumedMostLikely).toBe(false);
    expect(shifted).toBe(false);
    const { low, high } = miss(input, estimate);
    expect(low).toBeLessThan(1e-4);
    expect(high).toBeLessThan(1e-4);
  });

  it('holds what the simulator will actually draw to the stated range', () => {
    const { estimate } = calibrateEstimate({ lower: 40_000, upper: 350_000, mostLikely: 100_000 });
    const draws = samplePert(estimate, 400_000, new RNG(42));
    expect(Math.abs(percentile(draws, 5) - 40_000) / 40_000).toBeLessThan(0.02);
    expect(Math.abs(percentile(draws, 95) - 350_000) / 350_000).toBeLessThan(0.01);
  });

  it('is exact wherever a non-negative estimate exists, across many ranges and shapes', () => {
    let exactCases = 0;
    for (const lower of [1, 50, 40_000, 2_500_000]) {
      for (const ratio of [1.2, 2, 4, 8, 20, 40]) {
        for (const position of [0, 0.1, 0.3, 0.5, 0.7, 0.9, 1]) {
          const upper = lower * ratio;
          const input = { lower, upper, mostLikely: lower + position * (upper - lower) };
          const { estimate, range, exact } = calibrateEstimate(input);
          const label = JSON.stringify(input);
          expect(() => validateEstimate(estimate), label).not.toThrow();
          const { low, high } = miss(input, estimate);
          // The high end is matched in every case — it is the one that drives risk.
          expect(high, label).toBeLessThan(1e-4);
          if (exact) {
            exactCases += 1;
            expect(low, label).toBeLessThan(1e-4);
            expect(range, label).toEqual({ lower, upper });
          } else {
            // The only reason to miss: the fit wanted a minimum below zero.
            expect(estimate.minimum, label).toBe(0);
            // ...and then the low end really is higher than asked, and reported.
            expect(range.lower, label).toBeGreaterThan(lower);
            expect(Math.abs(range.lower - pertQuantile(0.05, estimate)) / (upper - lower), label).toBeLessThan(1e-4);
          }
        }
      }
    }
    expect(exactCases).toBeGreaterThan(80);
  });

  it('says so when the stated most likely value cannot be honoured without a negative minimum', () => {
    // The midpoint of a wide range: what this function used to assume silently.
    const { estimate, range, exact } = calibrateEstimate({ lower: 40_000, upper: 350_000, mostLikely: 195_000 });
    expect(estimate.minimum).toBe(0);
    expect(estimate.most_likely).toBe(195_000);
    expect(exact).toBe(false);
    expect(range.upper).toBeCloseTo(350_000, -1);
    expect(range.lower).toBeGreaterThan(65_000); // not the 40,000 asked for
    expect(range.lower).toBeLessThan(75_000);
  });

  it('accepts a most likely value on either end of the range', () => {
    for (const mostLikely of [40_000, 350_000]) {
      const { estimate } = calibrateEstimate({ lower: 40_000, upper: 350_000, mostLikely });
      expect(estimate.most_likely).toBe(mostLikely);
      expect(() => validateEstimate(estimate)).not.toThrow();
    }
  });
});

describe('calibrateEstimate without a most likely value', () => {
  it('returns the symmetric estimate when that fits, with the mode on the midpoint', () => {
    const { estimate, exact, assumedMostLikely, shifted } = calibrateEstimate({ lower: 500_000, upper: 900_000 });
    expect(estimate.most_likely).toBe(700_000);
    // The closed form for the symmetric case: the 5th percentile of Beta(3, 3)
    // sits 18.92553774% of the way along.
    const span = 400_000 / (0.8107446226 - 0.1892553774);
    expect(estimate.minimum).toBeCloseTo(500_000 - 0.1892553774 * span, -1);
    expect(estimate.maximum).toBeCloseTo(500_000 + 0.8107446226 * span, -1);
    expect(exact).toBe(true);
    expect(assumedMostLikely).toBe(true);
    expect(shifted).toBe(false);
  });

  it('moves the most likely value down rather than cut a wide loss range off at zero', () => {
    const input = { lower: 40_000, upper: 350_000 };
    const { estimate, range, exact, shifted } = calibrateEstimate(input);
    expect(estimate.minimum).toBe(0);
    expect(estimate.most_likely).toBeLessThan(195_000); // below the midpoint
    expect(estimate.most_likely).toBeGreaterThan(40_000); // but inside the range
    expect(exact).toBe(true);
    expect(shifted).toBe(true);
    expect(range).toEqual(input);
    const { low, high } = miss(input, estimate);
    expect(low).toBeLessThan(1e-4);
    expect(high).toBeLessThan(1e-4);
    // The old behaviour kept the midpoint and left the 5th percentile at 70,299.
    const draws = samplePert(estimate, 400_000, new RNG(7));
    expect(Math.abs(percentile(draws, 5) - 40_000) / 40_000).toBeLessThan(0.02);
  });

  it('switches from symmetric to shifted where a symmetric estimate would go negative (about 4.28 × the low end)', () => {
    expect(calibrateEstimate({ lower: 1000, upper: 4200 }).shifted).toBe(false);
    expect(calibrateEstimate({ lower: 1000, upper: 4200 }).estimate.minimum).toBeGreaterThan(0);
    expect(calibrateEstimate({ lower: 1000, upper: 4400 }).shifted).toBe(true);
    expect(calibrateEstimate({ lower: 1000, upper: 4400 }).estimate.minimum).toBe(0);
  });

  it('is exact up to the widest range whose peak stays inside it (about 38 × the low end)', () => {
    for (const ratio of [1.2, 2, 4, 4.4, 8, 20, 30, 38]) {
      const input = { lower: 1000, upper: 1000 * ratio };
      const { estimate, exact } = calibrateEstimate(input);
      expect(exact, `ratio ${ratio}`).toBe(true);
      expect(estimate.most_likely, `ratio ${ratio}`).toBeGreaterThanOrEqual(1000);
      expect(estimate.most_likely, `ratio ${ratio}`).toBeLessThanOrEqual(1000 * ratio);
    }
  });

  it('beyond that, puts the most likely value on the low end, matches the high end, and reports the rest', () => {
    for (const ratio of [40, 100, 1000]) {
      const input = { lower: 1000, upper: 1000 * ratio };
      const { estimate, range, exact } = calibrateEstimate(input);
      expect(exact, `ratio ${ratio}`).toBe(false);
      expect(estimate, `ratio ${ratio}`).toMatchObject({ minimum: 0, most_likely: 1000 });
      expect(miss(input, estimate).high, `ratio ${ratio}`).toBeLessThan(1e-4);
      expect(range.lower, `ratio ${ratio}`).toBeGreaterThan(1000);
    }
  });

  it('keeps the midpoint when the range starts at zero, since nothing is known about the low end', () => {
    const { estimate, range, exact } = calibrateEstimate({ lower: 0, upper: 100 });
    expect(estimate).toMatchObject({ minimum: 0, most_likely: 50 });
    expect(exact).toBe(false);
    expect(range.upper).toBeCloseTo(100, 2);
    expect(range.lower).toBeGreaterThan(0);
  });
});

describe('calibrateEstimate for a probability (upper bound 1)', () => {
  it('fits a typical vulnerability range exactly, inside 0–1', () => {
    for (const mostLikely of [null, 0.06]) {
      const input = { lower: 0.02, upper: 0.15, mostLikely, upperBound: 1 };
      const { estimate, exact } = calibrateEstimate(input);
      expect(exact).toBe(true);
      expect(estimate.minimum).toBeGreaterThanOrEqual(0);
      expect(estimate.maximum).toBeLessThanOrEqual(1);
      const { low, high } = miss(input, estimate);
      expect(low).toBeLessThan(1e-4);
      expect(high).toBeLessThan(1e-4);
    }
  });

  it('uses the whole 0–1 span, and says the range was not matched, when it is too wide to fit', () => {
    const { estimate, range, exact } = calibrateEstimate({ lower: 0.1, upper: 0.9, upperBound: 1 });
    expect(estimate).toEqual({ minimum: 0, most_likely: 0.5, maximum: 1 });
    expect(exact).toBe(false);
    expect(range.lower).toBeCloseTo(0.189255, 5);
    expect(range.upper).toBeCloseTo(0.810745, 5);
    // Without the bound the same range runs past 1.
    expect(calibrateEstimate({ lower: 0.1, upper: 0.9 }).estimate.maximum).toBeGreaterThan(1);
  });

  it('holds the estimate on the limit it actually ran past, not the far one', () => {
    // A small probability whose stated most likely value sits near the top of
    // its range: the minimum runs into zero. Fitting from 1 instead would match
    // the low end and leave the 95th percentile near 0.5.
    const small = calibrateEstimate({ lower: 0.025, upper: 0.05, mostLikely: 0.04875, upperBound: 1 });
    expect(small.estimate.minimum).toBe(0);
    expect(small.estimate.maximum).toBeLessThan(0.06);
    expect(small.range.upper).toBeCloseTo(0.05, 5);
    expect(small.exact).toBe(false);
    // The mirror image: a probability close to 1 runs into the ceiling.
    const large = calibrateEstimate({ lower: 0.95, upper: 0.975, mostLikely: 0.95125, upperBound: 1 });
    expect(large.estimate.maximum).toBe(1);
    expect(large.estimate.minimum).toBeGreaterThan(0.94);
    expect(large.range.lower).toBeCloseTo(0.95, 5);
    expect(large.exact).toBe(false);
  });

  it('still matches one end when the stated most likely value puts the other out of reach', () => {
    // Most likely value low in a wide range: under 1 the high end cannot be
    // reached, but the low end is put exactly where it was stated.
    const low = calibrateEstimate({ lower: 0.1, upper: 0.9, mostLikely: 0.3, upperBound: 1 });
    expect(low.estimate.maximum).toBe(1);
    expect(low.estimate.minimum).toBeGreaterThan(0);
    expect(low.range.lower).toBeCloseTo(0.1, 4);
    expect(low.range.upper).toBeLessThan(0.9);
    expect(low.exact).toBe(false);
    // And the mirror image.
    const high = calibrateEstimate({ lower: 0.1, upper: 0.9, mostLikely: 0.7, upperBound: 1 });
    expect(high.estimate.minimum).toBe(0);
    expect(high.estimate.maximum).toBeLessThan(1);
    expect(high.range.upper).toBeCloseTo(0.9, 4);
    expect(high.range.lower).toBeGreaterThan(0.1);
    expect(high.exact).toBe(false);
  });

  it('mirrors the lopsided case for a probability near 1', () => {
    const input = { lower: 0.6, upper: 0.97, upperBound: 1 };
    const { estimate, exact, shifted } = calibrateEstimate(input);
    expect(estimate.maximum).toBe(1);
    expect(estimate.most_likely).toBeGreaterThan(0.785); // above the midpoint
    expect(estimate.most_likely).toBeLessThanOrEqual(0.97);
    expect(exact).toBe(true);
    expect(shifted).toBe(true);
  });

  it('accepts a range ending exactly on the bound', () => {
    const { estimate, exact } = calibrateEstimate({ lower: 0.8, upper: 1, upperBound: 1 });
    expect(estimate.maximum).toBe(1);
    expect(estimate.minimum).toBeLessThanOrEqual(estimate.most_likely);
    expect(estimate.most_likely).toBeLessThanOrEqual(1);
    expect(exact).toBe(false); // 95% of outcomes cannot lie below the very top
  });
});

describe('the numbers it fills in', () => {
  it('are tidy enough to read, without disturbing the fit', () => {
    const { estimate } = calibrateEstimate({ lower: 40_000, upper: 350_000, mostLikely: 100_000 });
    expect(Number.isInteger(estimate.minimum)).toBe(true);
    expect(Number.isInteger(estimate.maximum)).toBe(true);
    const probability = calibrateEstimate({ lower: 0.02, upper: 0.15, mostLikely: 0.06, upperBound: 1 }).estimate;
    expect(String(probability.minimum).length).toBeLessThanOrEqual(8);
    expect(String(probability.maximum).length).toBeLessThanOrEqual(8);
  });

  it('stay exact for a narrow range a long way from zero', () => {
    const input = { lower: 1_000_000, upper: 1_000_100 };
    const { estimate, exact } = calibrateEstimate(input);
    expect(exact).toBe(true);
    expect(miss(input, estimate).low).toBeLessThan(1e-4);
  });
});

describe('unusable input', () => {
  it.each([
    ['equal bounds', { lower: 5, upper: 5 }, 'bounds'],
    ['bounds the wrong way round', { lower: 10, upper: 5 }, 'bounds'],
    ['a negative lower bound', { lower: -1, upper: 5 }, 'bounds'],
    ['a bound that is not a number', { lower: NaN, upper: 5 }, 'bounds'],
    ['a missing bound', { lower: 1 }, 'bounds'],
    ['a range reaching past the quantity\'s limit', { lower: 0.5, upper: 1.5, upperBound: 1 }, 'upperBound'],
    ['a most likely value below the range', { lower: 10, upper: 20, mostLikely: 5 }, 'mostLikely'],
    ['a most likely value above the range', { lower: 10, upper: 20, mostLikely: 25 }, 'mostLikely'],
    ['a most likely value that is not a number', { lower: 10, upper: 20, mostLikely: NaN }, 'mostLikely'],
  ])('%s is named and refused', (_label, input, problem) => {
    expect(calibrationProblem(input)).toBe(problem);
    expect(calibrateEstimate(input)).toBeNull();
  });

  it('usable input has no problem', () => {
    expect(calibrationProblem({ lower: 10, upper: 20 })).toBeNull();
    expect(calibrationProblem({ lower: 10, upper: 20, mostLikely: 10 })).toBeNull();
    expect(calibrationProblem({ lower: 0.2, upper: 1, upperBound: 1 })).toBeNull();
  });
});
