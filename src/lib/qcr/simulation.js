// Monte Carlo loss simulation. One simulated year is built in three steps:
//
//   1. Draw this year's RATES from the analyst's estimates: threat event
//      frequency, vulnerability and secondary-loss probability. Each of those
//      ranges expresses uncertainty about a rate, so it is drawn once a year.
//   2. Draw the number of loss events: Poisson(TEF × vulnerability).
//   3. Give EVERY event its own primary loss, its own secondary-loss outcome
//      (a Bernoulli trial at this year's probability) and, when that trial
//      hits, its own secondary loss. The year's loss is the sum over events.
//
// The expected annual loss of this process is exactly the deterministic ALE
// (expectedLoss in fair.js): both use the same modified-PERT means. The test
// suite enforces that agreement for every bundled sample scenario.
import { samplePert, pertSampler, pertMean } from '@/lib/qcr/estimates';
import { RNG, percentile } from '@/lib/qcr/random';

export const ITERATION_CHOICES = [1000, 5000, 10000, 20000, 50000, 100000, 1000000];
export const MIN_ITERATIONS = 100;
export const DEFAULT_ITERATIONS = 20000;
export const DEFAULT_SEED = 42;

// Version of the sampling model. A simulation result is a pure function of
// (fair, iterations, seed, model version), so the version is stamped into every
// saved result (scenarioStore.saveSimulation) and a result produced by any
// other version is out of date — see currentSimulation() below.
//
// Bump this whenever a change alters the numbers a given (fair, iterations,
// seed) produces, and re-pin the reference numbers in the same change:
// CLAUDE.md, the verify skill, e2e/smoke.spec.js and simulationAgreement.test.js.
//
//   1  The v0 port. Two defects: the Beta shape was built from the PERT mean
//      instead of the most likely value, which overstated every right-skewed
//      factor (simulated mean 20–70% above the ALE); and one loss draw was
//      shared by every event in a year, which overstated bad years. Results
//      saved by version 1 carry no version stamp.
//   2  True modified-PERT sampling; a separate loss draw for every event.
export const SIMULATION_MODEL_VERSION = 2;

// The scenario's saved simulation, or null when there is none OR when another
// model version produced it. Every reader of a saved simulation goes through
// this: a result from a superseded model must never be shown, reported,
// snapshotted or handed to the AI narrative as if it were current. The stored
// record itself is left alone — re-running the simulation replaces it.
export function currentSimulation(scenario) {
  const saved = scenario?.simulation;
  return saved && saved.params?.model_version === SIMULATION_MODEL_VERSION ? saved : null;
}

// True when a saved simulation exists but is out of date (see above), so the
// UI can say "run it again" rather than "nothing has been run".
export function hasOutdatedSimulation(scenario) {
  return !!scenario?.simulation && !currentSimulation(scenario);
}

// Events drawn individually per simulated year. Typical FAIR scenarios have a
// handful of loss events a year and never reach this; it exists so a
// high-frequency scenario (thousands of events a year) cannot freeze the page,
// since the work is otherwise proportional to iterations × events.
//
// In a year with more events than this, the first EXACT_EVENTS_PER_YEAR are
// drawn individually and their deviation from the expected per-event loss is
// scaled up to the full count:
//
//   loss = n·m + sqrt(n / k)·(sum of k draws − k·m),   m = E[loss per event]
//
// which keeps the year's expected loss (n·m) and variance (n·Var) exactly and
// stays inside the feasible range [n·min, n·max]. Only the shape is
// approximate — that of a k-event sum instead of an n-event sum. Measured
// against drawing every event (hundreds of events a year, 200,000 years):
// within about 0.1% from the median to the 99th percentile for ordinary loss
// ranges. The one weak spot is a secondary loss that is both rare (about 1%
// of events) and far larger than the primary loss, where the 99th percentile
// read up to 6% HIGH — on the cautious side.
export const EXACT_EVENTS_PER_YEAR = 100;

const clamp01 = (x) => Math.min(Math.max(x, 0), 1);

export function simulateAnnualLoss(fair, iterations = DEFAULT_ITERATIONS, seed = DEFAULT_SEED) {
  if (iterations < MIN_ITERATIONS) throw new Error(`iterations must be at least ${MIN_ITERATIONS}`);
  const rng = new RNG(seed);

  // Step 1 — this year's rates. Validation keeps probabilities within [0, 1];
  // the clamp only matters for models saved before that rule existed.
  const tef = samplePert(fair.threat_event_frequency, iterations, rng);
  const vulnerability = samplePert(fair.vulnerability, iterations, rng);
  const secondaryProbability = samplePert(fair.secondary_loss_probability, iterations, rng);

  const drawPrimary = pertSampler(fair.primary_loss);
  const drawSecondary = pertSampler(fair.secondary_loss);
  const meanPrimary = pertMean(fair.primary_loss);
  const meanSecondary = pertMean(fair.secondary_loss);

  const annualLosses = new Float64Array(iterations);
  for (let i = 0; i < iterations; i++) {
    const pSecondary = clamp01(secondaryProbability[i]);
    // Step 2 — how many loss events this year.
    const events = rng.poisson(tef[i] * clamp01(vulnerability[i]));
    // Step 3 — a separate loss for each event.
    const drawn = Math.min(events, EXACT_EVENTS_PER_YEAR);
    let loss = 0;
    for (let e = 0; e < drawn; e++) {
      loss += drawPrimary(rng);
      if (rng.uniform() < pSecondary) loss += drawSecondary(rng);
    }
    if (events > drawn) {
      const perEvent = meanPrimary + pSecondary * meanSecondary;
      loss = Math.max(0, events * perEvent + Math.sqrt(events / drawn) * (loss - drawn * perEvent));
    }
    annualLosses[i] = loss;
  }

  return summarizeAnnualLosses(annualLosses);
}

// Summary statistics for a set of simulated annual losses. Separated from
// simulateAnnualLoss so a loss transformation (e.g. insurance cover applied
// year by year) can reuse the same definitions and agree with the baseline.
export function summarizeAnnualLosses(annualLosses) {
  const iterations = annualLosses.length;
  let sum = 0;
  let zeroCount = 0;
  for (let i = 0; i < iterations; i++) {
    const x = annualLosses[i];
    sum += x;
    if (x === 0) zeroCount += 1;
  }
  const mean = sum / iterations;
  let squares = 0;
  for (let i = 0; i < iterations; i++) squares += (annualLosses[i] - mean) ** 2;

  return {
    annualLosses,
    mean,
    standard_error: iterations > 1 ? Math.sqrt(squares / (iterations - 1) / iterations) : 0,
    median: percentile(annualLosses, 50),
    percentile_90: percentile(annualLosses, 90),
    percentile_95: percentile(annualLosses, 95),
    percentile_99: percentile(annualLosses, 99),
    probability_of_zero_loss: zeroCount / iterations,
    max_loss: annualLosses.reduce((m, x) => (x > m ? x : m), 0),
    iterations,
  };
}

// The simulated mean and the deterministic ALE estimate the same quantity, so a
// gap wider than sampling error means a defect. Shown beside every result so a
// user never has to explain two different averages. Null when the summary has no
// standard error (saved before app version 1.3): there is nothing to judge by.
const AGREEMENT_STANDARD_ERRORS = 5;

export function agreementWithAle(summary, ale) {
  if (!Number.isFinite(summary?.standard_error)) return null;
  const difference = Math.abs(summary.mean - ale);
  const limit = Math.max(AGREEMENT_STANDARD_ERRORS * summary.standard_error, Math.abs(ale) * 0.001, 1);
  return { ok: difference <= limit, relative: ale ? difference / ale : 0 };
}

// Loss thresholds and the probability that annual loss strictly exceeds each.
// The thresholds run from zero to `upTo`, which is the largest simulated loss
// unless the caller gives a lower one: the app's chart and saved curve use the
// default, while the MCP tool stops at the 99th percentile so its few points
// are not spent on the rarest years.
export function exceedanceCurve(annualLosses, points = 100, upTo = null) {
  const n = annualLosses.length;
  let max = 0;
  for (let i = 0; i < n; i++) if (annualLosses[i] > max) max = annualLosses[i];
  const top = Math.max(upTo ?? max, 1);
  const thresholds = [];
  const probabilities = [];
  for (let p = 0; p < points; p++) {
    const threshold = (top * p) / (points - 1);
    let count = 0;
    for (let i = 0; i < n; i++) if (annualLosses[i] > threshold) count += 1;
    thresholds.push(threshold);
    probabilities.push(count / n);
  }
  return { thresholds, probabilities };
}

// Equal-width histogram over the loss years only; returns bin width and
// counts so the persisted summary stays a few KB instead of the raw loss
// array. Zero-loss years are excluded (their share is reported separately as
// probability_of_zero_loss) and the domain is capped at the 99th percentile
// of loss years, with the last bin collecting everything above the cap —
// otherwise the zero spike and a single outlier year squash every other bin
// into an unreadable sliver on the far left.
export function histogramBins(annualLosses, bins = 60) {
  const losses = annualLosses.filter((x) => x > 0);
  const n = losses.length;
  if (n === 0) return { binWidth: 1, counts: new Array(bins).fill(0) };
  const top = Math.max(percentile(losses, 99), 1);
  const binWidth = top / bins;
  const counts = new Array(bins).fill(0);
  for (let i = 0; i < n; i++) {
    const idx = Math.min(Math.floor(losses[i] / binWidth), bins - 1);
    counts[idx] += 1;
  }
  return { binWidth, counts };
}
