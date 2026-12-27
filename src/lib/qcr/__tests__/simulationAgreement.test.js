import { describe, it, expect, beforeAll } from 'vitest';
import { SAMPLE_LIBRARIES } from '@/data/sampleLibraries';
import { expectedLoss } from '@/lib/qcr/fair';
import { simulateAnnualLoss, DEFAULT_ITERATIONS, DEFAULT_SEED } from '@/lib/qcr/simulation';
import { scenarioSeed } from '@/lib/qcr/portfolio';

// The Expected Loss step and the Simulation step are two views of ONE model,
// so the simulated mean has to land on the deterministic ALE, give or take
// sampling error. Nothing compared the two halves before simulation model
// version 2 — which is how a sampler that ran 20–70% high shipped and stayed
// (see SIMULATION_MODEL_VERSION). These tests are that comparison.

const est = (minimum, most_likely, maximum) => ({ minimum, most_likely, maximum });
const SAMPLES = SAMPLE_LIBRARIES.flatMap((library) => library.scenarios);

// Simulated mean against the ALE: the relative gap, and the gap in standard
// errors of the simulated mean (z). An unbiased simulation gives z ~ N(0, 1).
function compare(fair, iterations, seed) {
  const { ale } = expectedLoss(fair);
  const result = simulateAnnualLoss(fair, iterations, seed);
  let squares = 0;
  for (const x of result.annualLosses) squares += (x - result.mean) ** 2;
  const standardError = Math.sqrt(squares / iterations / iterations);
  return { ale, result, relativeGap: result.mean / ale - 1, z: (result.mean - ale) / standardError };
}

const average = (values) => values.reduce((a, b) => a + b, 0) / values.length;

describe('simulated mean agrees with the deterministic ALE for every bundled sample', () => {
  // Each sample gets its own random stream (a seed derived from its id). With
  // one shared seed the samples' errors move together, and the across-sample
  // averages below would stop measuring bias.
  const ITERATIONS = 50000;
  let rows;

  beforeAll(() => {
    rows = SAMPLES.map((sample) => ({
      id: sample.id,
      ...compare(sample.fair, ITERATIONS, scenarioSeed(DEFAULT_SEED, sample)),
    }));
  }, 120000);

  it('checks all of them', () => {
    expect(rows).toHaveLength(SAMPLES.length);
    expect(rows.length).toBeGreaterThan(100);
  });

  it('sample by sample, to within sampling error', () => {
    // Version 1 missed by dozens of standard errors; noise alone stays under 4.
    const off = rows
      .filter((row) => Math.abs(row.z) > 5)
      .map((row) => `${row.id}: simulated ${Math.round(row.result.mean)} vs ALE ${Math.round(row.ale)} (z ${row.z.toFixed(1)})`);
    expect(off).toEqual([]);
  });

  it('with no systematic bias across the samples', () => {
    // Unbiased, the average z is 0 ± 0.1 over 110 independent samples and the
    // average gap is within a few tenths of a percent. A sampler running even
    // 1% high would fail both.
    expect(Math.abs(average(rows.map((row) => row.z)))).toBeLessThan(0.35);
    expect(Math.abs(average(rows.map((row) => row.relativeGap)))).toBeLessThan(0.005);
  });
});

describe('skewed models reported from the field', () => {
  // Real inputs through which the version-1 defect was found: strongly
  // right-skewed ranges, where that sampler ran 22%, 43% and 74% above the ALE.
  const wideLoss = {
    primary_loss: est(286080, 1761000, 8415000),
    secondary_loss: est(75000, 225000, 1250000),
    secondary_loss_probability: est(0.05, 0.20, 0.50),
  };
  const rareEvents = { ...wideLoss, threat_event_frequency: est(0.30, 0.65, 1.00), vulnerability: est(0.20, 0.28, 0.35) };
  const frequentEvents = { ...wideLoss, threat_event_frequency: est(1, 3, 8), vulnerability: est(0.05, 0.15, 0.35) };
  const manySmallEvents = {
    threat_event_frequency: est(1.2, 12.5, 100),
    vulnerability: est(0.01, 0.05, 0.25),
    primary_loss: est(71296, 191624, 321600),
    secondary_loss: est(1000, 35000, 575000),
    secondary_loss_probability: est(0.01, 0.10, 0.40),
  };

  it.each([
    ['rare events, wide loss range', rareEvents, 489853],
    ['frequent events, wide loss range', frequentEvents, 1579444],
    ['many small events', manySmallEvents, 404449],
  ])('%s: the simulated mean lands on the ALE', (_label, fair, ale) => {
    expect(Math.round(expectedLoss(fair).ale)).toBe(ale);
    const { relativeGap, z } = compare(fair, 200000, DEFAULT_SEED);
    expect(Math.abs(relativeGap)).toBeLessThan(0.015);
    expect(Math.abs(z)).toBeLessThan(4);
  });

  it('many small events: about three years in ten have no loss (version 1 said 15.7%)', () => {
    const { result } = compare(manySmallEvents, 200000, DEFAULT_SEED);
    expect(result.probability_of_zero_loss).toBeGreaterThan(0.295);
    expect(result.probability_of_zero_loss).toBeLessThan(0.315);
  });
});

describe('pinned reference numbers', () => {
  // The ransomware sample at the default 20,000 iterations and seed 42: the
  // figures documented in CLAUDE.md and the verify skill, and asserted in the
  // browser by e2e/smoke.spec.js. They move only when the sampling model
  // changes — which requires a SIMULATION_MODEL_VERSION bump and re-pinning
  // all four places together.
  it('ransomware sample, default iterations and seed', () => {
    const { fair } = SAMPLES.find((sample) => sample.id === 'ransomware');
    expect(Math.round(expectedLoss(fair).ale)).toBe(611274);

    const result = simulateAnnualLoss(fair, DEFAULT_ITERATIONS, DEFAULT_SEED);
    expect(result.iterations).toBe(20000);
    expect(Math.round(result.mean)).toBe(607907);
    expect(result.median).toBe(0);
    expect(Math.round(result.percentile_95)).toBe(3357320);
    expect(result.probability_of_zero_loss).toBeCloseTo(0.7519, 10);
  });
});
