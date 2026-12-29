// Risk-treatment modeling and economic comparison — port of v0 treatments.py,
// extended with secondary-loss-probability reduction, insurance and avoid.
// Control results use the DETERMINISTIC ALE; insurance is the one type whose
// effect depends on the loss distribution, so its expected recovery is measured
// from a fixed-seed Monte Carlo of the current model. Like every treatment
// result, nothing here is persisted: it is recomputed at render.
import { expectedLoss } from '@/lib/qcr/fair';
import { REDUCTION_FIELDS, MAX_EFFECTIVENESS } from '@/lib/qcr/models';
import { simulateAnnualLoss, DEFAULT_ITERATIONS, DEFAULT_SEED } from '@/lib/qcr/simulation';

const typeOf = (treatment) => treatment?.type || 'control';

const clamp01 = (x) => Math.min(1, Math.max(0, x));

// Effectiveness is a multiplier on the treatment's stated reductions. Missing
// fields mean 100% — the reductions the user entered apply in full.
export function effectivenessFor(treatment, which = 'most_likely') {
  const field = `effectiveness_${which}`;
  const value = treatment?.[field];
  if (typeof value !== 'number' || !Number.isFinite(value)) return 1;
  return Math.min(MAX_EFFECTIVENESS, Math.max(0, value));
}

function effectiveReduction(treatment, field, scale) {
  return clamp01((treatment?.[field] || 0) * scale);
}

function reduceEstimate(estimate, reduction) {
  const factor = 1 - reduction;
  return {
    ...estimate,
    minimum: estimate.minimum * factor,
    most_likely: estimate.most_likely * factor,
    maximum: estimate.maximum * factor,
  };
}

function zeroEstimate(estimate) {
  return { ...estimate, minimum: 0, most_likely: 0, maximum: 0 };
}

// Applies a control or avoid treatment to the FAIR model. `effectiveness`
// overrides the treatment's most-likely effectiveness multiplier (used by the
// residual simulation's low / most-likely / high cases).
//
// Insurance does not change the FAIR factors: it pays part of each year's
// aggregate loss. applyTreatment therefore returns the model unchanged for
// insurance; use insuranceNetLosses() for its loss distribution.
export function applyTreatment(fair, treatment, effectiveness = undefined) {
  const type = typeOf(treatment);
  if (type === 'avoid') {
    return {
      threat_event_frequency: zeroEstimate(fair.threat_event_frequency),
      vulnerability: zeroEstimate(fair.vulnerability),
      primary_loss: zeroEstimate(fair.primary_loss),
      secondary_loss: zeroEstimate(fair.secondary_loss),
      secondary_loss_probability: zeroEstimate(fair.secondary_loss_probability),
    };
  }
  if (type === 'insurance') return fair;
  const scale = effectiveness ?? effectivenessFor(treatment, 'most_likely');
  return {
    threat_event_frequency: reduceEstimate(fair.threat_event_frequency, effectiveReduction(treatment, 'frequency_reduction', scale)),
    vulnerability: reduceEstimate(fair.vulnerability, effectiveReduction(treatment, 'vulnerability_reduction', scale)),
    primary_loss: reduceEstimate(fair.primary_loss, effectiveReduction(treatment, 'primary_loss_reduction', scale)),
    secondary_loss: reduceEstimate(fair.secondary_loss, effectiveReduction(treatment, 'secondary_loss_reduction', scale)),
    secondary_loss_probability: reduceEstimate(
      fair.secondary_loss_probability,
      effectiveReduction(treatment, 'secondary_loss_probability_reduction', scale),
    ),
  };
}

// One policy year's retained loss: the year's loss minus what the insurer pays
// above the retention, capped at the limit. The premium is NOT subtracted here
// — it is the treatment's annual cost, so net benefit = expected recovery −
// premium without counting it twice.
export function insuranceNetLosses(annualLosses, treatment) {
  const retention = Math.max(0, treatment?.retention || 0);
  const limit = Math.max(0, treatment?.limit || 0);
  const retained = new Float64Array(annualLosses.length);
  for (let i = 0; i < annualLosses.length; i++) {
    const loss = annualLosses[i];
    const recovery = Math.min(Math.max(loss - retention, 0), limit);
    retained[i] = loss - recovery;
  }
  return retained;
}

// Expected insurer payout for the year, measured from a fixed-seed simulation
// of the baseline loss distribution.
export function expectedRecovery(fair, treatment, iterations = DEFAULT_ITERATIONS, seed = DEFAULT_SEED) {
  const baseline = simulateAnnualLoss(fair, iterations, seed);
  const net = insuranceNetLosses(baseline.annualLosses, treatment);
  let paid = 0;
  for (let i = 0; i < baseline.annualLosses.length; i++) paid += baseline.annualLosses[i] - net[i];
  return paid / baseline.annualLosses.length;
}

export function compareTreatment(fair, treatment) {
  const baselineAle = expectedLoss(fair).ale;
  let residualAle;
  if (typeOf(treatment) === 'insurance') {
    residualAle = Math.max(0, baselineAle - expectedRecovery(fair, treatment));
  } else {
    residualAle = expectedLoss(applyTreatment(fair, treatment)).ale;
  }
  const riskReduction = baselineAle - residualAle;
  const netBenefit = riskReduction - treatment.annual_cost;
  return {
    baselineAle,
    residualAle,
    riskReduction,
    annualCost: treatment.annual_cost,
    netBenefit,
    returnOnControl: treatment.annual_cost ? netBenefit / treatment.annual_cost : null,
  };
}

// Two treatments conflict when one is marked as an alternative to the other:
// they are cases or options for the same control, so adding both would count
// the same package twice.
export function alternativesConflict(a, b) {
  return !!a?.id && !!b?.id && (a.alternative_to === b.id || b.alternative_to === a.id);
}

export function hasConflictingAlternatives(treatments) {
  for (let i = 0; i < treatments.length; i++) {
    for (let j = i + 1; j < treatments.length; j++) {
      if (alternativesConflict(treatments[i], treatments[j])) return true;
    }
  }
  return false;
}

// Combines several controls (or an avoid) into one virtual treatment: costs
// add, and reductions of the same factor compound on the residual (two 50%
// reductions leave 25%, not 0%) — the independent-controls assumption, which
// builds in diminishing returns and can never exceed 100%. Each treatment
// contributes its most-likely reduction. Insurance is evaluated on its own,
// because a policy applies to the aggregate annual loss, not to a FAIR factor.
export function combineTreatments(treatments) {
  if (treatments.some((t) => typeOf(t) === 'insurance')) {
    throw new Error('Insurance treatments are evaluated on their own and cannot be combined with other treatments.');
  }
  if (hasConflictingAlternatives(treatments)) {
    throw new Error('Treatments marked as alternatives to one another cannot be combined.');
  }
  const effective = (t, key) => {
    if (typeOf(t) === 'avoid') return 1;
    return effectiveReduction(t, key, effectivenessFor(t, 'most_likely'));
  };
  const compound = (key) => 1 - treatments.reduce((left, t) => left * (1 - effective(t, key)), 1);
  return {
    type: 'control',
    annual_cost: treatments.reduce((sum, t) => sum + (t.annual_cost || 0), 0),
    frequency_reduction: compound('frequency_reduction'),
    vulnerability_reduction: compound('vulnerability_reduction'),
    primary_loss_reduction: compound('primary_loss_reduction'),
    secondary_loss_reduction: compound('secondary_loss_reduction'),
    secondary_loss_probability_reduction: compound('secondary_loss_probability_reduction'),
    effectiveness_low: 1,
    effectiveness_most_likely: 1,
    effectiveness_high: 1,
  };
}

// Economics of a treatment SET, using the combined virtual treatment.
export function compareTreatmentSet(fair, treatments) {
  return compareTreatment(fair, combineTreatments(treatments));
}

// Best treatment set under an annual budget, by exhaustive subset search —
// treatment interactions (compounding reductions) make greedy selection
// unsound, and per-scenario treatment counts are small, so 2^n is cheap.
// Maximizes net benefit; ties break toward the cheaper set. `best` is null
// when no affordable combination beats doing nothing. Subsets that combine
// alternatives are skipped. Insurance is only considered on its own.
export function optimizeTreatments(fair, treatments, budget) {
  const n = treatments.length;
  if (n === 0) return { best: null, affordableExists: false };
  if (n > 16) throw new Error('optimizeTreatments supports at most 16 treatments');
  let best = null;
  let affordableExists = false;
  for (let mask = 1; mask < (1 << n); mask++) {
    const subset = [];
    let cost = 0;
    for (let i = 0; i < n; i++) {
      if (mask & (1 << i)) {
        subset.push(treatments[i]);
        cost += treatments[i].annual_cost || 0;
      }
    }
    if (cost > budget) continue;
    if (hasConflictingAlternatives(subset)) continue;
    const hasInsurance = subset.some((t) => typeOf(t) === 'insurance');
    if (hasInsurance && subset.length > 1) continue;
    affordableExists = true;
    const comparison = hasInsurance
      ? compareTreatment(fair, subset[0])
      : compareTreatmentSet(fair, subset);
    if (
      !best ||
      comparison.netBenefit > best.comparison.netBenefit ||
      (comparison.netBenefit === best.comparison.netBenefit && comparison.annualCost < best.comparison.annualCost)
    ) {
      best = { treatments: subset, ids: subset.map((t) => t.id), comparison };
    }
  }
  if (best && best.comparison.netBenefit <= 0) best = null;
  return { best, affordableExists };
}

export { REDUCTION_FIELDS };
