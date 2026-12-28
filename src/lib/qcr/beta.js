// The Beta distribution's cumulative probability and its inverse.
//
// random.js DRAWS from a Beta; this file answers the other question — "what
// share of a Beta lies below x?" — exactly, without sampling. Interval entry
// (calibration.js) needs it to place an estimate's 5th and 95th percentiles
// where the analyst said they are, and to report where they really ended up.
import { logGamma } from '@/lib/qcr/random';

// Continued fraction for the incomplete beta function (modified Lentz's
// method). Converges quickly for x < (a + 1) / (a + b + 2); betaCdf uses the
// symmetry I_x(a, b) = 1 − I_{1−x}(b, a) to stay on that side.
function continuedFraction(x, a, b) {
  const TINY = 1e-300;
  const qab = a + b;
  const qap = a + 1;
  const qam = a - 1;
  let c = 1;
  let d = 1 - (qab * x) / qap;
  if (Math.abs(d) < TINY) d = TINY;
  d = 1 / d;
  let h = d;
  for (let m = 1; m <= 500; m++) {
    const m2 = 2 * m;
    let term = (m * (b - m) * x) / ((qam + m2) * (a + m2));
    d = 1 + term * d;
    if (Math.abs(d) < TINY) d = TINY;
    c = 1 + term / c;
    if (Math.abs(c) < TINY) c = TINY;
    d = 1 / d;
    h *= d * c;
    term = (-(a + m) * (qab + m) * x) / ((a + m2) * (qap + m2));
    d = 1 + term * d;
    if (Math.abs(d) < TINY) d = TINY;
    c = 1 + term / c;
    if (Math.abs(c) < TINY) c = TINY;
    d = 1 / d;
    const step = d * c;
    h *= step;
    if (Math.abs(step - 1) < 1e-15) break;
  }
  return h;
}

// P(X ≤ x) for X ~ Beta(a, b): the regularized incomplete beta function.
export function betaCdf(x, a, b) {
  if (!(x > 0)) return 0;
  if (x >= 1) return 1;
  const front = Math.exp(
    logGamma(a + b) - logGamma(a) - logGamma(b) + a * Math.log(x) + b * Math.log1p(-x),
  );
  return x < (a + 1) / (a + b + 2)
    ? (front * continuedFraction(x, a, b)) / a
    : 1 - (front * continuedFraction(1 - x, b, a)) / b;
}

// The value below which a share p of a Beta(a, b) lies. Bisection: the
// distribution function is monotone, so this cannot fail to converge, and 60
// halvings of [0, 1] reach the limit of double precision.
export function betaQuantile(p, a, b) {
  if (p <= 0) return 0;
  if (p >= 1) return 1;
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    if (betaCdf(mid, a, b) < p) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}
