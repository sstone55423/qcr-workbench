import { describe, it, expect } from 'vitest';
import {
  applyTreatment, compareTreatment, combineTreatments, compareTreatmentSet, optimizeTreatments,
  effectivenessFor, insuranceNetLosses, alternativesConflict, hasConflictingAlternatives,
} from '@/lib/qcr/treatments';
import { validateTreatment } from '@/lib/qcr/models';

const fixed = (v) => ({ minimum: v, most_likely: v, maximum: v, unit: '' });

// v0 test_treatments.py reference: baseline ALE 100k; halving vulnerability
// gives residual 50k; cost 10k → net benefit 40k, return on control 4.0.
const model = {
  threat_event_frequency: fixed(2),
  vulnerability: fixed(0.5),
  primary_loss: fixed(100000),
  secondary_loss: fixed(0),
  secondary_loss_probability: fixed(0),
};

describe('compareTreatment', () => {
  it('reproduces the v0 reference economics', () => {
    const r = compareTreatment(model, {
      name: 'MFA', annual_cost: 10000,
      frequency_reduction: 0, vulnerability_reduction: 0.5,
      primary_loss_reduction: 0, secondary_loss_reduction: 0,
    });
    expect(r.baselineAle).toBeCloseTo(100000, 6);
    expect(r.residualAle).toBeCloseTo(50000, 6);
    expect(r.riskReduction).toBeCloseTo(50000, 6);
    expect(r.netBenefit).toBeCloseTo(40000, 6);
    expect(r.returnOnControl).toBeCloseTo(4.0, 10);
  });

  it('returns null return-on-control at zero cost', () => {
    const r = compareTreatment(model, {
      name: 'Free', annual_cost: 0,
      frequency_reduction: 0, vulnerability_reduction: 0.5,
      primary_loss_reduction: 0, secondary_loss_reduction: 0,
    });
    expect(r.returnOnControl).toBeNull();
    expect(r.netBenefit).toBeCloseTo(50000, 6);
  });
});

const treatment = (id, cost, vulnReduction, freqReduction = 0) => ({
  id, name: id, annual_cost: cost,
  frequency_reduction: freqReduction, vulnerability_reduction: vulnReduction,
  primary_loss_reduction: 0, secondary_loss_reduction: 0,
});

describe('combineTreatments', () => {
  it('adds costs and compounds same-factor reductions with diminishing returns', () => {
    const combined = combineTreatments([treatment('a', 10000, 0.5), treatment('b', 20000, 0.5)]);
    expect(combined.annual_cost).toBe(30000);
    expect(combined.vulnerability_reduction).toBeCloseTo(0.75, 10); // not 1.0
    expect(combined.frequency_reduction).toBe(0);
  });

  it('never exceeds a 100% reduction', () => {
    const combined = combineTreatments([treatment('a', 0, 1), treatment('b', 0, 0.9)]);
    expect(combined.vulnerability_reduction).toBeCloseTo(1, 10);
  });

  it('a set of one equals the treatment itself', () => {
    const single = treatment('a', 10000, 0.5);
    expect(compareTreatmentSet(model, [single])).toEqual(compareTreatment(model, single));
  });
});

describe('optimizeTreatments', () => {
  // Baseline ALE 100k. a: 50% vuln cut for 10k (net 40k). b: 30% for 5k
  // (net 25k). Together: 65% cut for 15k (net 50k) — better than either.
  const a = treatment('a', 10000, 0.5);
  const b = treatment('b', 5000, 0.3);

  it('picks the combination when it beats every single treatment', () => {
    const { best } = optimizeTreatments(model, [a, b], 20000);
    expect(best.ids.sort()).toEqual(['a', 'b']);
    expect(best.comparison.netBenefit).toBeCloseTo(100000 * 0.65 - 15000, 6);
  });

  it('respects the budget cap', () => {
    const { best, affordableExists } = optimizeTreatments(model, [a, b], 9000);
    expect(affordableExists).toBe(true);
    expect(best.ids).toEqual(['b']); // only b fits 9k
  });

  it('reports when nothing fits the budget', () => {
    const { best, affordableExists } = optimizeTreatments(model, [a, b], 1000);
    expect(best).toBeNull();
    expect(affordableExists).toBe(false);
  });

  it('returns no set when doing nothing is better', () => {
    const wasteful = treatment('w', 500000, 0.1); // costs far more than it saves
    const { best, affordableExists } = optimizeTreatments(model, [wasteful], 1e9);
    expect(best).toBeNull();
    expect(affordableExists).toBe(true);
  });
});

describe('applyTreatment', () => {
  it('scales all three estimate points and leaves untouched factors alone', () => {
    const slp = { minimum: 0.1, most_likely: 0.2, maximum: 0.4, unit: 'probability' };
    const fair = { ...model, secondary_loss_probability: slp };
    const reduced = applyTreatment(fair, {
      annual_cost: 0, frequency_reduction: 0.5,
      vulnerability_reduction: 0, primary_loss_reduction: 0, secondary_loss_reduction: 0,
    });
    expect(reduced.threat_event_frequency.minimum).toBeCloseTo(1, 10);
    expect(reduced.threat_event_frequency.most_likely).toBeCloseTo(1, 10);
    expect(reduced.threat_event_frequency.maximum).toBeCloseTo(1, 10);
    expect(reduced.secondary_loss_probability).toEqual(slp);
  });

  it('reduces secondary-loss probability (a factor the old model left out)', () => {
    const fair = {
      ...model,
      secondary_loss: fixed(100000),
      secondary_loss_probability: fixed(0.4),
    };
    // Baseline ALE = 2 × 0.5 × (100k + 0.4 × 100k) = 140k.
    // Halving SLP leaves 100k + 0.2 × 100k = 120k → ALE 120k.
    const reduced = applyTreatment(fair, {
      annual_cost: 0, frequency_reduction: 0, vulnerability_reduction: 0,
      primary_loss_reduction: 0, secondary_loss_reduction: 0,
      secondary_loss_probability_reduction: 0.5,
    });
    expect(reduced.secondary_loss_probability.most_likely).toBeCloseTo(0.2, 10);
    expect(compareTreatment(fair, {
      annual_cost: 0, secondary_loss_probability_reduction: 0.5,
    }).residualAle).toBeCloseTo(120000, 6);
  });

  it('scales every reduction by the effectiveness case', () => {
    const t = {
      annual_cost: 0, type: 'control', vulnerability_reduction: 0.5,
      secondary_loss_probability_reduction: 0.4,
      effectiveness_low: 0.5, effectiveness_most_likely: 1, effectiveness_high: 1.5,
    };
    expect(effectivenessFor(t, 'low')).toBe(0.5);
    expect(effectivenessFor(t, 'high')).toBe(1.5);
    expect(effectivenessFor({}, 'low')).toBe(1);
    expect(applyTreatment(model, t, effectivenessFor(t, 'low')).vulnerability.most_likely).toBeCloseTo(0.375, 10);
    expect(applyTreatment(model, t, effectivenessFor(t, 'high')).vulnerability.most_likely).toBeCloseTo(0.125, 10);
    const fairSlp = { ...model, secondary_loss_probability: fixed(0.5) };
    expect(applyTreatment(fairSlp, t, effectivenessFor(t, 'low')).secondary_loss_probability.most_likely).toBeCloseTo(0.4, 10);
    expect(applyTreatment(fairSlp, t, effectivenessFor(t, 'high')).secondary_loss_probability.most_likely).toBeCloseTo(0.2, 10);
  });

  it('treats avoid as removing all residual loss', () => {
    const r = compareTreatment(model, { name: 'Exit', type: 'avoid', annual_cost: 20000 });
    expect(r.residualAle).toBe(0);
    expect(r.riskReduction).toBeCloseTo(100000, 6);
    expect(r.netBenefit).toBeCloseTo(80000, 6);
    const avoided = applyTreatment(model, { type: 'avoid', annual_cost: 0 });
    expect(avoided.threat_event_frequency.maximum).toBe(0);
    expect(avoided.primary_loss.maximum).toBe(0);
  });

  it('insurance pays losses above retention up to the limit', () => {
    const losses = new Float64Array([0, 5000, 15000, 50000]);
    const net = insuranceNetLosses(losses, { retention: 10000, limit: 20000 });
    expect(Array.from(net)).toEqual([0, 5000, 10000, 30000]);
  });

  it('insurance leaves the FAIR factors alone and lowers residual ALE by expected recovery', () => {
    const fair = {
      ...model,
      threat_event_frequency: fixed(10),
      vulnerability: fixed(0.5),
      primary_loss: fixed(100000),
      secondary_loss: fixed(0),
      secondary_loss_probability: fixed(0),
    };
    const policy = { name: 'Cyber policy', type: 'insurance', annual_cost: 30000, retention: 200000, limit: 300000 };
    expect(applyTreatment(fair, policy)).toBe(fair);
    const r = compareTreatment(fair, policy);
    expect(r.riskReduction).toBeGreaterThan(0);
    expect(r.residualAle).toBeGreaterThanOrEqual(0);
    expect(r.netBenefit).toBeCloseTo(r.riskReduction - 30000, 6);
    expect(r.netBenefit).toBeLessThan(r.riskReduction);
  });
});

describe('treatment alternatives', () => {
  const cautious = { ...treatment('cautious', 10000, 0.4), alternative_to: 'optimistic' };
  const optimistic = treatment('optimistic', 10000, 0.6);

  it('detects when two treatments are alternatives', () => {
    expect(alternativesConflict(optimistic, cautious)).toBe(true);
    expect(alternativesConflict(optimistic, treatment('other', 1000, 0.1))).toBe(false);
    expect(hasConflictingAlternatives([optimistic, cautious])).toBe(true);
    expect(hasConflictingAlternatives([optimistic, treatment('other', 1000, 0.1)])).toBe(false);
  });

  it('refuses to combine alternatives or insurance, and the optimizer skips them', () => {
    expect(() => combineTreatments([optimistic, cautious])).toThrow(/alternative/i);
    const policy = { id: 'p', name: 'policy', type: 'insurance', annual_cost: 1000, retention: 0, limit: 1e9 };
    expect(() => combineTreatments([optimistic, policy])).toThrow(/insurance/i);
    const { best } = optimizeTreatments(model, [optimistic, cautious], 1e9);
    expect(best.ids).toHaveLength(1);
    expect(best.ids[0]).toBe('optimistic'); // higher net benefit, alone
  });
});

describe('validateTreatment', () => {
  it('accepts the extended fields and rejects out-of-range values', () => {
    expect(() => validateTreatment({
      annual_cost: 0, type: 'control', secondary_loss_probability_reduction: 0.5,
      effectiveness_low: 0.5, effectiveness_most_likely: 1, effectiveness_high: 1.2,
      alternative_to: 'x',
    })).not.toThrow();
    expect(() => validateTreatment({ annual_cost: 0, type: 'unknown' })).toThrow(/type/);
    expect(() => validateTreatment({ annual_cost: 0, secondary_loss_probability_reduction: 1.2 })).toThrow(/between 0 and 1/);
    expect(() => validateTreatment({ annual_cost: 0, effectiveness_high: 2 })).toThrow(/between 0 and 1.5/);
    expect(() => validateTreatment({ annual_cost: 0, type: 'insurance', retention: -1 })).toThrow(/retention/);
    expect(() => validateTreatment({ annual_cost: 0, type: 'insurance', limit: 'lots' })).toThrow(/limit/);
    expect(() => validateTreatment({ annual_cost: 0, alternative_to: 7 })).toThrow(/alternative_to/);
  });
});
