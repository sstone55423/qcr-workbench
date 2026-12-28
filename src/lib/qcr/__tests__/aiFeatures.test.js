import { describe, it, expect, vi } from 'vitest';
import { validateTreatment } from '@/lib/qcr/models';

vi.mock('@/lib/ai', () => ({
  invokeAI: vi.fn(),
  getLastAIRun: () => ({ label: 'Mock AI', model: 'mock-1', at: '2026-07-13' }),
}));

import { invokeAI } from '@/lib/ai';
import {
  suggestScenarioTreatments, suggestScenarioAssumptions, similarSampleScenarios, relevantControls,
  draftExecutiveNarrative, narrativeIsStale, inputsHash,
} from '@/lib/qcr/aiFeatures';
import { SIMULATION_MODEL_VERSION } from '@/lib/qcr/simulation';
import { findSampleById } from '@/data/sampleLibraries';

const scenario = {
  name: 'Test scenario', description: 'Test risk.', asset: 'Asset', threat: 'Threat', effect: 'Effect',
  assumptions: ['A1'],
};
const expected = { ale: 100000, lef: 0.5, lossMagnitude: 200000 };

describe('narrativeIsStale', () => {
  const fair = { vulnerability: { minimum: 0.1, most_likely: 0.2, maximum: 0.3 } };
  const base = { ...scenario, fair };
  const v1Params = { iterations: 20000, seed: 42 }; // what model version 1 saved: no version stamp
  const v2Params = { ...v1Params, model_version: SIMULATION_MODEL_VERSION };
  const sim = (params) => ({
    params,
    summary: { mean: 1, median: 0, percentile_95: 2, percentile_99: 3, probability_of_zero_loss: 0.5 },
  });
  const narrative = (hash) => ({ text: 'Narrative.', provenance: {}, inputs_hash: hash });

  it('is false when there is no narrative', () => {
    expect(narrativeIsStale({ ...base, ai_narrative: null })).toBe(false);
    expect(narrativeIsStale(base)).toBe(false);
  });

  it('is false for a narrative drafted from the current simulation', () => {
    const current = { ...base, simulation: sim(v2Params) };
    expect(narrativeIsStale({ ...current, ai_narrative: narrative(inputsHash(current, v2Params)) })).toBe(false);
  });

  it('is true for a narrative drafted from a simulation the earlier model produced', () => {
    // Drafted under model version 1: the stored hash covers the unstamped params.
    const legacy = { ...base, simulation: sim(v1Params), ai_narrative: narrative(inputsHash(base, v1Params)) };
    expect(narrativeIsStale(legacy)).toBe(true);
  });

  it('stays true after re-running with the same iterations and seed', () => {
    // Same settings, different model: the old narrative still quotes the old figures.
    const rerun = { ...base, simulation: sim(v2Params), ai_narrative: narrative(inputsHash(base, v1Params)) };
    expect(narrativeIsStale(rerun)).toBe(true);
  });

  it('is false for a narrative drafted before any simulation, while none is current', () => {
    const noSimHash = inputsHash(base, null);
    expect(narrativeIsStale({ ...base, simulation: null, ai_narrative: narrative(noSimHash) })).toBe(false);
    // An out-of-date simulation counts as none: this narrative never quoted it.
    expect(narrativeIsStale({ ...base, simulation: sim(v1Params), ai_narrative: narrative(noSimHash) })).toBe(false);
  });

  it('is true once the estimates change', () => {
    const drafted = narrative(inputsHash(base, null));
    const edited = { ...base, fair: { vulnerability: { minimum: 0.1, most_likely: 0.25, maximum: 0.3 } }, ai_narrative: drafted };
    expect(narrativeIsStale(edited)).toBe(true);
  });

  it('a freshly drafted narrative is not stale against the scenario it was drafted from', async () => {
    invokeAI.mockResolvedValue({ narrative: 'Body.', key_risks: [], recommended_actions: [] });
    const current = { ...base, owner: 'CISO', simulation: sim(v2Params) };
    const draft = await draftExecutiveNarrative({ scenario: current, expected, simulation: current.simulation.summary, comparison: null });
    expect(narrativeIsStale({ ...current, ai_narrative: draft })).toBe(false);
  });
});

// The owner field usually holds a person's name. No prompt needs it, so no
// prompt carries it — to any provider.
describe('the risk owner is never sent to a model', () => {
  const owned = { ...scenario, owner: 'Dana Okonkwo-Reyes', fair: {} };

  it.each([
    ['the narrative draft', async () => {
      invokeAI.mockResolvedValue({ narrative: 'Body.', key_risks: [], recommended_actions: [] });
      await draftExecutiveNarrative({
        scenario: owned, expected,
        simulation: { mean: 1, median: 0, percentile_95: 2, percentile_99: 3, probability_of_zero_loss: 0.5 },
        comparison: { riskReduction: 1, annualCost: 1, netBenefit: 0 },
      });
    }],
    ['assumption suggestions', async () => {
      invokeAI.mockResolvedValue({ suggestions: [] });
      await suggestScenarioAssumptions({ scenario: owned });
    }],
    ['treatment suggestions', async () => {
      invokeAI.mockResolvedValue({ suggestions: [] });
      await suggestScenarioTreatments({ scenario: owned, expected, treatments: [{ name: 'Existing control' }] });
    }],
  ])('%s', async (_label, run) => {
    await run();
    const { prompt } = invokeAI.mock.calls.at(-1)[0];
    expect(prompt).toContain('Test scenario'); // the scenario itself is there
    expect(prompt).not.toContain('Okonkwo');
    expect(prompt).not.toContain('Owner:');
  });
});

describe('suggestScenarioTreatments', () => {
  it('clamps AI-drafted numbers into valid treatment ranges and drops nameless entries', async () => {
    invokeAI.mockResolvedValue({
      suggestions: [
        {
          name: '  MFA rollout  ', rationale: 'Reduces takeover.',
          annual_cost: -500, frequency_reduction: 1.7, vulnerability_reduction: -0.2,
          primary_loss_reduction: 0.25, secondary_loss_reduction: 'not a number',
        },
        { name: '', rationale: 'nameless', annual_cost: 1, frequency_reduction: 0, vulnerability_reduction: 0, primary_loss_reduction: 0, secondary_loss_reduction: 0 },
      ],
    });

    const { suggestions, provenance } = await suggestScenarioTreatments({ scenario, expected, treatments: [] });
    expect(suggestions).toHaveLength(1);
    const s = suggestions[0];
    expect(s.name).toBe('MFA rollout');
    expect(s.annual_cost).toBe(0);
    expect(s.frequency_reduction).toBe(1);
    expect(s.vulnerability_reduction).toBe(0);
    expect(s.secondary_loss_reduction).toBe(0);
    // Every surviving suggestion must already satisfy the domain validator.
    expect(() => validateTreatment(s)).not.toThrow();
    expect(provenance.label).toBe('Mock AI');
  });

  it('embeds the computed figures and existing treatment names in the prompt', async () => {
    invokeAI.mockResolvedValue({ suggestions: [] });
    await suggestScenarioTreatments({ scenario, expected, treatments: [{ name: 'Existing control' }] });
    const { prompt } = invokeAI.mock.calls.at(-1)[0];
    expect(prompt).toContain('$100,000');
    expect(prompt).toContain('Existing control');
    expect(prompt).toContain('do not recompute');
  });

  it('grounds the prompt with relevant control-catalog entries', async () => {
    invokeAI.mockResolvedValue({ suggestions: [] });
    const ransomware = {
      name: 'Ransomware outage', description: 'Ransomware encrypts servers and backups; operations halt.',
      asset: 'Core servers', threat: 'Ransomware group', effect: 'Downtime and rebuild', assumptions: [],
    };
    await suggestScenarioTreatments({ scenario: ransomware, expected, treatments: [] });
    const { prompt } = invokeAI.mock.calls.at(-1)[0];
    expect(prompt).toContain('Reference control catalog');
    expect(prompt).toContain('Immutable offline backups');
    expect(prompt).toContain('planning heuristics');
    expect(prompt).toMatch(/NIST CSF 2\.0/);
  });
});

describe('relevantControls', () => {
  it('surfaces scenario-appropriate controls', () => {
    const controls = relevantControls({
      name: 'Cattle Sale Payment Redirect',
      description: 'Fraudsters impersonate a buyer over email and redirect auction proceeds by wire transfer.',
      asset: 'Sale proceeds', threat: 'Business email compromise fraud group', effect: 'Diverted funds',
    });
    expect(controls.length).toBeGreaterThan(0);
    expect(controls.length).toBeLessThanOrEqual(6);
    expect(controls.map((c) => c.id)).toContain('payment-verification');
  });
});

describe('similarSampleScenarios', () => {
  const ransomwareScenario = {
    name: 'Ransomware outage', description: 'Ransomware encrypts servers; operations halt during recovery.',
    asset: 'Core servers', threat: 'Ransomware group', effect: 'Downtime and rebuild',
  };

  it('retrieves topically similar samples from the bundled libraries', () => {
    const similar = similarSampleScenarios(ransomwareScenario);
    expect(similar.length).toBeGreaterThan(0);
    expect(similar.length).toBeLessThanOrEqual(2);
    const text = similar.map((s) => `${s.name} ${s.description} ${s.threat}`.toLowerCase()).join(' ');
    expect(text).toContain('ransom');
    for (const sample of similar) expect(sample.assumptions.length).toBeGreaterThan(0);
  });

  it('never returns the sample the scenario was loaded from', () => {
    const own = findSampleById('ranch-ransomware');
    const similar = similarSampleScenarios({
      ...own, sample_id: 'ranch-ransomware',
    });
    expect(similar.map((s) => s.id)).not.toContain('ranch-ransomware');
  });
});

describe('suggestScenarioAssumptions', () => {
  it('grounds the prompt with similar sample exemplars but forbids copying', async () => {
    invokeAI.mockResolvedValue({ suggestions: [{ text: 'A', rationale: 'B' }] });
    const scenario = {
      name: 'Ransomware outage', description: 'Ransomware encrypts servers; operations halt during recovery.',
      asset: 'Core servers', threat: 'Ransomware group', effect: 'Downtime and rebuild', assumptions: [],
    };
    const { suggestions, provenance } = await suggestScenarioAssumptions({ scenario });
    const { prompt } = invokeAI.mock.calls.at(-1)[0];
    expect(prompt).toContain('Reference examples');
    expect(prompt).toContain('do not copy them verbatim');
    expect(suggestions).toHaveLength(1);
    expect(provenance.label).toBe('Mock AI');
  });
});
