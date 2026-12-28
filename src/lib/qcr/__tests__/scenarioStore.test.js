import { describe, it, expect, vi, beforeEach } from 'vitest';

// In-memory stand-in for the IndexedDB layer so the domain store can be
// exercised end-to-end in Node with real crypto (same harness as
// storeCache.test.js).
vi.mock('@/lib/localdb/idb', () => {
  const stores = { records: new Map(), meta: new Map() };
  return {
    __idbState: { stores },
    idbGet: vi.fn(async (store, k) => stores[store].get(k)),
    idbPut: vi.fn(async (store, k, v) => { stores[store].set(k, v); }),
    idbDelete: vi.fn(async (store, k) => { stores[store].delete(k); }),
    idbGetRange: vi.fn(async (store, lo, hi) =>
      [...stores[store].entries()].filter(([k]) => k >= lo && k <= hi).map(([, v]) => v)),
    idbPutMany: vi.fn(async (store, entries) => { entries.forEach(([k, v]) => stores[store].set(k, v)); }),
    idbDeleteMany: vi.fn(async (store, keys) => { keys.forEach(k => stores[store].delete(k)); }),
    setActiveDbName: vi.fn(),
    getActiveDbName: vi.fn(() => 'qcr-vault'),
  };
});

import { createVault, lockVault, unlockVault, db } from '@/lib/localdb/store';
import { __idbState } from '@/lib/localdb/idb';
import {
  createScenario, updateScenarioFair, updateScenarioAssumptions, saveSimulation,
  deleteScenario, createTreatment, loadSampleScenarios,
} from '@/lib/qcr/scenarioStore';
import { createBackup, restoreBackup } from '@/lib/backup';
import { takeSnapshot, deleteSnapshot, listSnapshots } from '@/lib/qcr/snapshotStore';
import { currentSimulation, hasOutdatedSimulation, SIMULATION_MODEL_VERSION } from '@/lib/qcr/simulation';

const fair = (v = 1) => ({
  threat_event_frequency: { minimum: v, most_likely: v, maximum: v, unit: 'events/year' },
  vulnerability: { minimum: 0.5, most_likely: 0.5, maximum: 0.5, unit: 'probability' },
  primary_loss: { minimum: 1000, most_likely: 1000, maximum: 1000, unit: 'USD/event' },
  secondary_loss: { minimum: 0, most_likely: 0, maximum: 0, unit: 'USD/event' },
  secondary_loss_probability: { minimum: 0, most_likely: 0, maximum: 0, unit: 'probability' },
});

let project;

beforeEach(async () => {
  lockVault();
  // Let fire-and-forget audit writes from the previous test land (they were
  // encrypted under the old vault key) before wiping the stores, so they can't
  // leak undecryptable records into this test's fresh vault.
  await new Promise((resolve) => setTimeout(resolve, 0));
  __idbState.stores.records.clear();
  __idbState.stores.meta.clear();
  await createVault('test-passphrase');
  project = await db.entities.Project.create({ name: 'Test Project' });
});

describe('scenario lifecycle', () => {
  it('creates, persists across lock/unlock, and deletes with treatment cascade', async () => {
    const scenario = await createScenario(project.id, { name: 'S1', description: 'd', asset: 'a', threat: 't', effect: 'e', owner: 'o', fair: fair() });
    await createTreatment(scenario, { name: 'T1', annual_cost: 100, frequency_reduction: 0.1, vulnerability_reduction: 0, primary_loss_reduction: 0, secondary_loss_reduction: 0 });

    lockVault();
    expect(await unlockVault('test-passphrase')).toBe(true);
    expect(await db.entities.Scenario.list()).toHaveLength(1);
    expect(await db.entities.Treatment.list()).toHaveLength(1);

    await deleteScenario(scenario);
    expect(await db.entities.Scenario.list()).toHaveLength(0);
    expect(await db.entities.Treatment.list()).toHaveLength(0);
  });

  it('rejects an invalid FAIR model', async () => {
    const bad = fair();
    bad.vulnerability = { minimum: 0.9, most_likely: 0.5, maximum: 1, unit: '' };
    await expect(createScenario(project.id, { name: 'Bad', fair: bad })).rejects.toThrow(/most likely/);
  });
});

describe('invalidation rules', () => {
  it('clears simulation and AI narrative when FAIR estimates change', async () => {
    let scenario = await createScenario(project.id, { name: 'S', fair: fair() });
    scenario = await saveSimulation(scenario, { iterations: 1000, seed: 42 }, { mean: 1 }, { binWidth: 1, counts: [] }, { thresholds: [], probabilities: [] });
    scenario = await db.entities.Scenario.update(scenario.id, { ai_narrative: { text: 'x', provenance: {} } });
    expect(scenario.simulation).not.toBeNull();

    scenario = await updateScenarioFair(scenario, fair(2));
    expect(scenario.simulation).toBeNull();
    expect(scenario.ai_narrative).toBeNull();
    expect(scenario.fair.threat_event_frequency.minimum).toBe(2);
  });

  it('keeps simulation but clears AI narrative when assumption text changes', async () => {
    let scenario = await createScenario(project.id, { name: 'S', fair: fair() });
    scenario = await saveSimulation(scenario, { iterations: 1000, seed: 42 }, { mean: 1 }, { binWidth: 1, counts: [] }, { thresholds: [], probabilities: [] });
    scenario = await db.entities.Scenario.update(scenario.id, { ai_narrative: { text: 'x', provenance: {} } });

    scenario = await updateScenarioAssumptions(scenario, ['New assumption']);
    expect(scenario.simulation).not.toBeNull();
    expect(scenario.ai_narrative).toBeNull();
    expect(scenario.assumptions).toEqual(['New assumption']);
  });
});

describe('simulation model version on saved results', () => {
  const summary = { mean: 1, percentile_95: 4321 };
  const bins = { binWidth: 1, counts: [] };
  const curve = { thresholds: [], probabilities: [] };

  it('stamps every saved simulation with the model version that produced it', async () => {
    let scenario = await createScenario(project.id, { name: 'S', fair: fair() });
    scenario = await saveSimulation(scenario, { iterations: 1000, seed: 42 }, summary, bins, curve);
    expect(scenario.simulation.params).toEqual({ iterations: 1000, seed: 42, model_version: SIMULATION_MODEL_VERSION });
    expect(currentSimulation(scenario)).toEqual(scenario.simulation);
    expect(hasOutdatedSimulation(scenario)).toBe(false);
  });

  it('treats a simulation saved by an earlier model as out of date until it is re-run', async () => {
    let scenario = await createScenario(project.id, { name: 'S', fair: fair() });
    // What model version 1 wrote: no version stamp.
    scenario = await db.entities.Scenario.update(scenario.id, {
      simulation: { params: { iterations: 1000, seed: 42 }, summary, histogram: bins, exceedance: curve, computed_at: '2026-10-18T00:00:00.000Z' },
    });
    expect(currentSimulation(scenario)).toBeNull();
    expect(hasOutdatedSimulation(scenario)).toBe(true);
    // A snapshot must not record the superseded model's tail figure...
    expect((await takeSnapshot(project, [scenario])).entries[0].p95).toBeNull();

    // ...and re-running replaces the old record with a current one.
    scenario = await saveSimulation(scenario, { iterations: 1000, seed: 42 }, summary, bins, curve);
    expect(hasOutdatedSimulation(scenario)).toBe(false);
    expect((await takeSnapshot(project, [scenario])).entries[0].p95).toBe(4321);
  });
});

describe('sample data loader', () => {
  it('loads the ten Stella Polaris scenarios and is idempotent', async () => {
    const first = await loadSampleScenarios(project.id);
    expect(first).toHaveLength(10);
    const again = await loadSampleScenarios(project.id);
    expect(again).toHaveLength(0);
    const all = await db.entities.Scenario.filter({ project_id: project.id });
    expect(all).toHaveLength(10);
    const ransomware = all.find(s => s.sample_id === 'ransomware');
    expect(ransomware.fair.primary_loss.maximum).toBe(4800000);
    expect(ransomware.assumptions).toHaveLength(3);
  });

  it('loads sector libraries independently and they coexist in one project', async () => {
    expect(await loadSampleScenarios(project.id, null, 'higher-ed')).toHaveLength(5);
    expect(await loadSampleScenarios(project.id, null, 'healthcare')).toHaveLength(5);
    expect(await loadSampleScenarios(project.id)).toHaveLength(10); // default library still loads
    expect(await loadSampleScenarios(project.id, null, 'higher-ed')).toHaveLength(0); // idempotent per library
    const all = await db.entities.Scenario.filter({ project_id: project.id });
    expect(all).toHaveLength(20);
  });

  it('stores translated text and units when loaded with a translator', async () => {
    const fakeT = (key) => `«${key}»`;
    await loadSampleScenarios(project.id, fakeT);
    const all = await db.entities.Scenario.filter({ project_id: project.id });
    const ransomware = all.find(s => s.sample_id === 'ransomware');
    expect(ransomware.name).toBe('«samples.ransomware.name»');
    expect(ransomware.owner).toBe('«samples.ransomware.owner»');
    expect(ransomware.assumptions).toEqual([
      '«samples.ransomware.a1»', '«samples.ransomware.a2»', '«samples.ransomware.a3»',
    ]);
    expect(ransomware.fair.threat_event_frequency.unit).toBe('«samples.ransomware.unitTef»');
    expect(ransomware.fair.vulnerability.unit).toBe('«units.probability»');
    expect(ransomware.fair.primary_loss.unit).toBe('«units.usdPerEvent»');
    // The numbers themselves are untouched by localization.
    expect(ransomware.fair.primary_loss.maximum).toBe(4800000);
  });
});

describe('estimate rationale (documentation-only fair edits)', () => {
  it('keeps the simulation but clears the narrative when only rationale changed', async () => {
    let scenario = await createScenario(project.id, { name: 'S', fair: fair() });
    scenario = await saveSimulation(scenario, { iterations: 1000, seed: 42 }, { mean: 1 }, { binWidth: 1, counts: [] }, { thresholds: [], probabilities: [] });
    scenario = await db.entities.Scenario.update(scenario.id, { ai_narrative: { text: 'x', provenance: {} } });

    const documented = structuredClone(scenario.fair);
    documented.vulnerability.rationale = 'Calibration workshop 2026-06';
    scenario = await updateScenarioFair(scenario, documented);
    expect(scenario.simulation).not.toBeNull();
    expect(scenario.ai_narrative).toBeNull();
    expect(scenario.fair.vulnerability.rationale).toBe('Calibration workshop 2026-06');

    // A numeric change still clears the simulation.
    const changed = structuredClone(scenario.fair);
    changed.vulnerability.most_likely = 0.6;
    changed.vulnerability.maximum = 0.6;
    scenario = await updateScenarioFair(scenario, changed);
    expect(scenario.simulation).toBeNull();
  });
});

describe('audit trail', () => {
  it('persists language-neutral message keys and params, not rendered text', async () => {
    await createScenario(project.id, { name: 'Audited', fair: fair() });
    // logAudit is fire-and-forget: wait for the entry, not for a fixed delay.
    const created = await vi.waitFor(async () => {
      const events = await db.entities.AuditEvent.filter({ project_id: project.id });
      const found = events.find((e) => e.message_key === 'auditMsg.scenarioCreated');
      expect(found).toBeTruthy();
      return found;
    });
    expect(created.category).toBe('scenario');
    expect(created.message_params).toEqual({ name: 'Audited' });
    expect(created.details).toBeUndefined();
  });
});

describe('snapshots', () => {
  it('captures per-scenario ALE and total, lists chronologically, and deletes', async () => {
    const scenario = await createScenario(project.id, { name: 'Snap', fair: fair() });
    const snapshot = await takeSnapshot(project, [scenario]);
    // fair(): TEF 1 × Vuln 0.5 × (PL 1000 + SL 0×0) → ALE 500
    expect(snapshot.total_ale).toBeCloseTo(500, 6);
    expect(snapshot.scenario_count).toBe(1);
    expect(snapshot.entries[0]).toMatchObject({ scenario_id: scenario.id, name: 'Snap', p95: null });

    const second = await takeSnapshot(project, [scenario]);
    const listed = await listSnapshots(project.id);
    expect(listed).toHaveLength(2);
    expect(listed[0].taken_at <= listed[1].taken_at).toBe(true);

    await deleteSnapshot(second);
    expect(await listSnapshots(project.id)).toHaveLength(1);
  });
});

describe('backup roundtrip', () => {
  it('restores projects, scenarios, treatments, and snapshots from an encrypted backup', async () => {
    const scenario = await createScenario(project.id, { name: 'S', fair: fair() });
    await createTreatment(scenario, { name: 'T', annual_cost: 10, frequency_reduction: 0, vulnerability_reduction: 0, primary_loss_reduction: 0, secondary_loss_reduction: 0 });
    await takeSnapshot(project, [scenario]);

    const backupText = await createBackup('backup-pass-123');

    // Wipe the vault contents, then restore.
    await db.entities.Treatment.deleteMany({});
    await db.entities.Scenario.deleteMany({});
    await db.entities.Snapshot.deleteMany({});
    await db.entities.Project.deleteMany({});
    expect(await db.entities.Scenario.list()).toHaveLength(0);

    const counts = await restoreBackup(backupText, 'backup-pass-123');
    // Audit events ride along too, but they are written fire-and-forget, so
    // their count isn't pinned here — backup.test.js covers the audit trail.
    expect(counts).toMatchObject({ projects: 1, scenarios: 1, treatments: 1, snapshots: 1 });
    const restored = await db.entities.Scenario.list();
    expect(restored).toHaveLength(1);
    expect(restored[0].id).toBe(scenario.id);
    expect(restored[0].fair.vulnerability.most_likely).toBe(0.5);
  });

  it('rejects a wrong backup passphrase', async () => {
    const backupText = await createBackup('right-pass-123');
    await expect(restoreBackup(backupText, 'wrong-pass-123')).rejects.toThrow(/passphrase|corrupted/i);
  });
});
