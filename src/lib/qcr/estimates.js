// Three-point (modified PERT) estimate utilities.
import { betaCdf, betaQuantile } from '@/lib/qcr/beta';

export const PERT_SHAPE = 4.0;

// Mean of a modified PERT distribution: (min + 4·mode + max) / 6 at shape 4.
export function pertMean(estimate, shape = PERT_SHAPE) {
  return (estimate.minimum + shape * estimate.most_likely + estimate.maximum) / (shape + 2);
}

// Beta shape parameters of the modified PERT on [minimum, maximum]:
//
//   alpha = 1 + shape·(mode − min) / (max − min)
//   beta  = 1 + shape·(max − mode) / (max − min)
//
// They are built from the MOST LIKELY value. The resulting distribution peaks
// at the most likely value and has mean pertMean() exactly, so sampling it and
// computing the deterministic ALE describe the same distribution.
//
// (Simulation model version 1 — the v0 port — built these from the PERT mean
// instead. That flattened the curve and pulled every skewed factor toward the
// middle of its range; see SIMULATION_MODEL_VERSION in simulation.js.)
//
// Returns null for a degenerate estimate (min === max), which is a constant.
function pertBeta(estimate, shape) {
  const low = estimate.minimum;
  const range = estimate.maximum - low;
  if (range === 0) return null;
  return {
    low,
    range,
    alpha: 1 + (shape * (estimate.most_likely - low)) / range,
    beta: 1 + (shape * (estimate.maximum - estimate.most_likely)) / range,
  };
}

// The share of an estimate's outcomes at or below x — exact, no sampling.
export function pertCdf(x, estimate, shape = PERT_SHAPE) {
  const params = pertBeta(estimate, shape);
  if (!params) return x >= estimate.minimum ? 1 : 0;
  return betaCdf((x - params.low) / params.range, params.alpha, params.beta);
}

// The value a share p of an estimate's outcomes fall at or below: p = 0.95
// gives its 95th percentile.
export function pertQuantile(p, estimate, shape = PERT_SHAPE) {
  const params = pertBeta(estimate, shape);
  if (!params) return estimate.minimum;
  return params.low + betaQuantile(p, params.alpha, params.beta) * params.range;
}

// Sample a bounded modified PERT distribution into a Float64Array.
export function samplePert(estimate, size, rng, shape = PERT_SHAPE) {
  if (size < 1) throw new Error('size must be at least 1');
  const out = new Float64Array(size);
  const params = pertBeta(estimate, shape);
  if (!params) {
    out.fill(estimate.minimum);
    return out;
  }
  const { low, range, alpha, beta } = params;
  for (let i = 0; i < size; i++) {
    out[i] = low + rng.beta(alpha, beta) * range;
  }
  return out;
}

// One-draw-at-a-time form of samplePert, for callers that need a number of
// draws that isn't known up front (one loss per simulated event). Returns a
// function (rng) → value drawing from the same distribution as samplePert.
export function pertSampler(estimate, shape = PERT_SHAPE) {
  const params = pertBeta(estimate, shape);
  if (!params) {
    const constant = estimate.minimum;
    return () => constant;
  }
  const { low, range, alpha, beta } = params;
  return (rng) => low + rng.beta(alpha, beta) * range;
}
