// Residual (post-treatment) simulation: the same Monte Carlo as simulation.js,
// run on the model with a treatment applied (or, for insurance, with the policy
// applied to each simulated year's loss).
//
// The baseline and the residual are run from the SAME (iterations, seed) —
// common random numbers — so the gap between them is the control's effect and
// not sampling noise. Like every treatment result, this is recomputed from the
// current FAIR model at render and never persisted (see CLAUDE.md); it is a
// pure function of (fair, treatment, iterations, seed, case).
import {
  simulateAnnualLoss, summarizeAnnualLosses, DEFAULT_ITERATIONS, DEFAULT_SEED,
} from '@/lib/qcr/simulation';
import { applyTreatment, effectivenessFor, insuranceNetLosses } from '@/lib/qcr/treatments';
import { expectedLoss } from '@/lib/qcr/fair';

export const EFFECTIVENESS_CASES = ['low', 'most_likely', 'high'];

// Share of simulated years whose loss strictly exceeds `threshold`.
export function probabilityExceeding(annualLosses, threshold) {
  if (!(annualLosses.length > 0)) return 0;
  let count = 0;
  for (let i = 0; i < annualLosses.length; i++) if (annualLosses[i] > threshold) count += 1;
  return count / annualLosses.length;
}

// Runs both models. Each side keeps its annualLosses array, so the caller can
// ask any threshold question of it (the array is never persisted). `caseName`
// is low / most_likely / high for a control's effectiveness; insurance and
// avoid use their single stated case.
export function simulateResidual(fair, treatment, iterations = DEFAULT_ITERATIONS, seed = DEFAULT_SEED, caseName = 'most_likely') {
  const baseline = simulateAnnualLoss(fair, iterations, seed);
  const type = treatment?.type || 'control';
  if (type === 'insurance') {
    return {
      baseline,
      residual: summarizeAnnualLosses(insuranceNetLosses(baseline.annualLosses, treatment)),
      caseName: 'most_likely',
      effectiveness: 1,
    };
  }
  const effectiveness = type === 'avoid' ? 1 : effectivenessFor(treatment, caseName);
  const residual = simulateAnnualLoss(applyTreatment(fair, treatment, effectiveness), iterations, seed);
  return { baseline, residual, caseName: type === 'avoid' ? 'most_likely' : caseName, effectiveness };
}

// Deterministic residual ALE for each effectiveness case, for the case picker.
// Only controls have low / most-likely / high cases.
export function residualAleCases(fair, treatment) {
  if ((treatment?.type || 'control') !== 'control') return null;
  return EFFECTIVENESS_CASES.map((caseName) => ({
    caseName,
    effectiveness: effectivenessFor(treatment, caseName),
    residualAle: expectedLoss(applyTreatment(fair, treatment, effectivenessFor(treatment, caseName))).ale,
  }));
}

// The measures shown side by side on the Treatments step. `threshold` is
// optional; when it is a non-negative number each side also reports the chance
// of exceeding it. `labelKey` resolves through i18n at render time.
export function residualMeasures(baseline, residual, threshold = null) {
  const money = (labelKey) => (pick) => ({ labelKey, baseline: pick(baseline), residual: pick(residual) });
  const rows = [
    money('simulation.mean')((s) => s.mean),
    money('simulation.median')((s) => s.median),
    money('simulation.p90')((s) => s.percentile_90),
    money('simulation.p95')((s) => s.percentile_95),
    money('simulation.p99')((s) => s.percentile_99),
    money('residual.max')((s) => s.max_loss),
  ];
  if (Number.isFinite(threshold) && threshold >= 0) {
    rows.push({
      labelKey: 'residual.exceedanceRow',
      threshold,
      isProbability: true,
      baseline: probabilityExceeding(baseline.annualLosses, threshold),
      residual: probabilityExceeding(residual.annualLosses, threshold),
    });
  }
  return rows;
}
