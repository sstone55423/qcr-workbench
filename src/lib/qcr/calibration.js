// Interval entry: turn "I'm 90% sure the value is between L and U" — and, when
// the analyst has one, "and most likely about M" — into the three-point
// estimate the model stores.
//
// The contract is that the returned estimate really does put 5% of its
// outcomes below L and 5% above U. The result always carries the range the
// estimate ACTUALLY has, measured from its final three points, so a caller can
// never be told a match that was not achieved.
//
// How the three points are found:
//
//   1. With a most likely value M, find the minimum and maximum that place the
//      5th and 95th percentiles of the modified PERT with mode M at L and U.
//      There is exactly one such pair.
//   2. Without one, try the symmetric estimate first (M at the midpoint). If
//      that needs a minimum below zero — which it does whenever U is more
//      than about 4.3 × L, i.e. for most loss ranges — keep the minimum at
//      zero and move M down until the range fits. The result is the most
//      symmetric estimate that honours the range without going negative.
//   3. When no three-point estimate inside the limits can match (the stated M
//      would need a negative minimum; a probability range too wide to fit
//      under 1; a range wider than about 38 × its low end, which would need
//      the peak below the low end itself), the limits win, one end of the
//      range is still matched — the high end, for a quantity held at zero —
//      and `exact` is false.
//
// (Before 2026-12-27 this always assumed a symmetric estimate and simply cut a
// negative minimum off at zero. For a range of 40,000–350,000 that returned an
// estimate whose 5th percentile was 70,299, with a mean about a third higher
// than a skewed reading of the same range.)
import { PERT_SHAPE, pertCdf, pertQuantile } from '@/lib/qcr/estimates';
import { betaQuantile } from '@/lib/qcr/beta';

const LOW = 0.05;
const HIGH = 0.95;
const MAX_STEPS = 200;

const isNumber = (x) => typeof x === 'number' && Number.isFinite(x);
const isGiven = (x) => x !== null && x !== undefined;

// Why these inputs cannot be calibrated, or null when they can:
//   'bounds'      lower and upper are not 0 ≤ lower < upper
//   'upperBound'  the range reaches past the quantity's limit (1 for a probability)
//   'mostLikely'  the most likely value is not inside the range
export function calibrationProblem({ lower, upper, mostLikely = null, upperBound = Infinity }) {
  if (!isNumber(lower) || !isNumber(upper) || lower < 0 || upper <= lower) return 'bounds';
  if (upper > upperBound) return 'upperBound';
  if (isGiven(mostLikely) && (!isNumber(mostLikely) || mostLikely < lower || mostLikely > upper)) return 'mostLikely';
  return null;
}

const shareBelow = (x, minimum, mode, maximum) =>
  pertCdf(x, { minimum, most_likely: mode, maximum });

// Halve [left, right] toward the point where `isLeftOf` flips from true to false.
function bisect(left, right, isLeftOf) {
  for (let i = 0; i < MAX_STEPS; i++) {
    const mid = (left + right) / 2;
    if (mid === left || mid === right) break;
    if (isLeftOf(mid)) left = mid;
    else right = mid;
  }
  return (left + right) / 2;
}

// The maximum that puts the 95th percentile at `upper`, for a given minimum
// and mode. As the maximum moves right, the share below `upper` falls from 1
// toward 0, so there is one answer.
function maximumFor(minimum, mode, upper) {
  let reach = upper - minimum;
  let far = upper + reach;
  for (let i = 0; shareBelow(upper, minimum, mode, far) > HIGH; i++) {
    if (i > MAX_STEPS) return far;
    reach *= 2;
    far = upper + reach;
  }
  return bisect(upper, far, (maximum) => shareBelow(upper, minimum, mode, maximum) > HIGH);
}

// Minimum and maximum that put BOTH percentiles in place for a given mode,
// ignoring the quantity's limits. Moving the minimum left raises the share
// below `lower` from 0 toward 0.95, so again there is one answer.
function fitBothEnds(lower, upper, mode) {
  const shareBelowLower = (minimum) =>
    shareBelow(lower, minimum, mode, maximumFor(minimum, mode, upper));
  let reach = upper - lower;
  let far = lower - reach;
  for (let i = 0; shareBelowLower(far) < LOW; i++) {
    if (i > MAX_STEPS) break;
    reach *= 2;
    far = lower - reach;
  }
  const minimum = bisect(far, lower, (candidate) => shareBelowLower(candidate) > LOW);
  return { minimum, most_likely: mode, maximum: maximumFor(minimum, mode, upper) };
}

// The estimate when the minimum has to sit on `floor`. With a mode, only the
// maximum is left to choose, so only the high end can be matched. Without one,
// the mode is free as well: the ratio between the two percentiles depends only
// on where the mode sits in the range, so find the position that gives the
// ratio the stated range needs.
function fitFromFloor(lower, upper, mode, floor) {
  if (mode !== null) return { minimum: floor, most_likely: mode, maximum: maximumFor(floor, mode, upper) };

  const alpha = (position) => 1 + PERT_SHAPE * position;
  const beta = (position) => 1 + PERT_SHAPE * (1 - position);
  const ratioAt = (position) =>
    betaQuantile(HIGH, alpha(position), beta(position)) / betaQuantile(LOW, alpha(position), beta(position));
  const LOWEST = 1e-6; // mode as good as on the minimum: the most lopsided shape there is
  if (lower > floor) {
    const needed = (upper - floor) / (lower - floor);
    if (needed < ratioAt(LOWEST)) {
      // The ratio falls as the mode moves up the range; it is below `needed`
      // at the midpoint, or the minimum would not have had to be held up.
      const position = bisect(LOWEST, 0.5, (candidate) => ratioAt(candidate) > needed);
      const width = (upper - floor) / betaQuantile(HIGH, alpha(position), beta(position));
      // For the very widest ranges the fit only works with the peak pushed
      // below the stated low end. A "most likely" value outside the analyst's
      // own range is not an answer anyone would recognise, so that is treated
      // as not fitting.
      if (floor + position * width >= lower) {
        return { minimum: floor, most_likely: floor + position * width, maximum: floor + width };
      }
    }
  }
  // Wider than a three-point estimate can honestly be, or nothing is known
  // about the low end: use the low end itself as the most likely value (or the
  // midpoint when the low end IS the floor) and match the high end.
  const fallback = lower > floor ? lower : (lower + upper) / 2;
  return { minimum: floor, most_likely: fallback, maximum: maximumFor(floor, fallback, upper) };
}

// Returns null when the inputs are unusable (see calibrationProblem), otherwise
//
//   estimate          { minimum, most_likely, maximum }
//   range             { lower, upper } — the estimate's real 5th and 95th percentiles
//   exact             true when that range is the one asked for
//   assumedMostLikely true when no most likely value was given
//   shifted           true when the assumed one had to leave the midpoint
//
// `upperBound` is the quantity's own limit: 1 for a probability.
export function calibrateEstimate({ lower, upper, mostLikely = null, upperBound = Infinity }) {
  if (calibrationProblem({ lower, upper, mostLikely, upperBound })) return null;
  const floor = 0;
  const ceiling = upperBound;
  const given = isGiven(mostLikely);
  const midpoint = (lower + upper) / 2;
  const mode = given ? mostLikely : midpoint;
  const inside = (candidate) => candidate.minimum >= floor && candidate.maximum <= ceiling;

  let fit = fitBothEnds(lower, upper, mode);
  if (!inside(fit)) {
    // Hold the estimate on the limit it ran past and fit what is left: from the
    // floor, or — the same problem seen from the other end — measuring down
    // from the ceiling. The side matters: fitting from the wrong one matches
    // the far end of the range and lets the near end drift a long way.
    let held;
    if (fit.minimum < floor) {
      held = fitFromFloor(lower, upper, given ? mode : null, floor);
    } else {
      const mirrored = fitFromFloor(ceiling - upper, ceiling - lower, given ? ceiling - mode : null, 0);
      held = {
        minimum: ceiling - mirrored.maximum,
        most_likely: ceiling - mirrored.most_likely,
        maximum: ceiling,
      };
    }
    // If that runs past the other limit too, the estimate spans everything the
    // quantity can be.
    fit = inside(held) ? held : { minimum: floor, most_likely: mode, maximum: ceiling };
  }

  // Tidy the fitted points to six significant digits of the range's width —
  // fine enough to leave the percentiles where they are, coarse enough that a
  // field does not fill with sixteen digits.
  const step = 10 ** (Math.floor(Math.log10(upper - lower)) - 5);
  const tidy = (x) => Number((Math.round(x / step) * step).toPrecision(12));
  const minimum = Math.max(floor, tidy(fit.minimum));
  const maximum = Math.min(ceiling, tidy(fit.maximum));
  const mostLikelyOut = Math.min(Math.max(given ? mode : tidy(fit.most_likely), minimum), maximum);
  const estimate = { minimum, most_likely: mostLikelyOut, maximum };

  // Measured from the final three points, never assumed.
  const fittedLower = pertQuantile(LOW, estimate);
  const fittedUpper = pertQuantile(HIGH, estimate);
  const tolerance = (upper - lower) * 1e-4;
  const exact = Math.abs(fittedLower - lower) <= tolerance && Math.abs(fittedUpper - upper) <= tolerance;
  return {
    estimate,
    range: exact ? { lower, upper } : { lower: tidy(fittedLower), upper: tidy(fittedUpper) },
    exact,
    assumedMostLikely: !given,
    shifted: !given && Math.abs(mostLikelyOut - midpoint) > tolerance,
  };
}
