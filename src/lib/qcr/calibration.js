// Calibrated-estimator entry: convert a 90% confidence interval ("I'm 90%
// sure the value is between L and U") into the three-point estimate the PERT
// model stores. For the symmetric modified-PERT (shape 4, mode centered) the
// underlying Beta(3,3) has its 5th/95th percentiles at these fixed fractions
// of the [min, max] range, so the inversion is exact — the resulting
// distribution's 5th–95th percentile range is exactly [L, U].
const P05 = 0.1892553774; // Beta(3,3) 5th percentile
const P95 = 0.8107446226; // Beta(3,3) 95th percentile

// Returns {minimum, most_likely, maximum} or null when the bounds are not a
// usable interval. When the computed minimum would be negative it is clamped
// to 0 (estimates are non-negative); the interval is then slightly wider than
// 90% on the low side — the filled three points are shown for review anyway.
// `upperBound` (1 for probability factors) works the same way on the high
// side: an interval reaching past it is unusable, and a computed maximum past
// it is clamped. The mode is the interval's own midpoint (the same point as
// the midpoint of the unclamped range, computed without its rounding noise),
// so it never needs clamping.
export function ciToEstimate(lower, upper, upperBound = Infinity) {
  if (!Number.isFinite(lower) || !Number.isFinite(upper)) return null;
  if (lower < 0 || upper <= lower || upper > upperBound) return null;
  const span = (upper - lower) / (P95 - P05);
  const rawMin = lower - P05 * span;
  const rawMax = rawMin + span;
  return {
    minimum: Math.max(0, rawMin),
    most_likely: (lower + upper) / 2,
    maximum: Math.min(upperBound, rawMax),
  };
}
