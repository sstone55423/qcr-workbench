import { describe, it, expect, vi, beforeEach } from 'vitest';

// In-memory stand-in for the IndexedDB layer (same approach as
// storeCache.test.js) so backup → restore runs end-to-end with real crypto.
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

import { createVault, lockVault, db, appSettings } from '@/lib/localdb/store';
import { __idbState } from '@/lib/localdb/idb';
import { createBackup, createPlainBackup, restoreBackup, readBackupDump } from '@/lib/backup';

const freshVault = async () => {
  lockVault();
  __idbState.stores.records.clear();
  __idbState.stores.meta.clear();
  await createVault('vault-passphrase');
};

// One record in every collection, plus settings.
const seed = async () => {
  const project = await db.entities.Project.create({ name: 'P' });
  const scenario = await db.entities.Scenario.create({ project_id: project.id, name: 'S' });
  await db.entities.Treatment.create({ project_id: project.id, scenario_id: scenario.id, name: 'T' });
  await db.entities.Snapshot.create({ project_id: project.id, taken_at: '2026-01-01T00:00:00.000Z' });
  await db.entities.AuditEvent.create({
    project_id: project.id, category: 'ai', message_key: 'auditMsg.narrativeDrafted', message_params: { name: 'S' },
  });
  await appSettings.set({ openai_key: 'sk-test' });
  return project;
};

beforeEach(freshVault);

describe.each([
  ['encrypted', () => createBackup('backup-passphrase')],
  ['unencrypted', () => createPlainBackup()],
])('%s backup round trip', (_label, makeBackup) => {
  it('restores every collection, including the audit trail, into a new vault', async () => {
    const project = await seed();
    const file = await makeBackup();

    await freshVault();
    expect(await db.entities.AuditEvent.list()).toEqual([]);

    const counts = await restoreBackup(file, 'backup-passphrase');
    expect(counts).toEqual({ projects: 1, scenarios: 1, treatments: 1, snapshots: 1, auditEvents: 1 });

    const events = await db.entities.AuditEvent.filter({ project_id: project.id });
    expect(events).toHaveLength(1);
    expect(events[0].message_key).toBe('auditMsg.narrativeDrafted');
    expect((await db.entities.Project.list())[0].id).toBe(project.id);
    expect(await db.entities.Treatment.list()).toHaveLength(1);
    expect(await db.entities.Snapshot.list()).toHaveLength(1);
    expect((await appSettings.get()).openai_key).toBe('sk-test');
  });
});

describe('backup compatibility and failure modes', () => {
  it('restores a backup written before the audit trail was included', async () => {
    const legacy = JSON.stringify({
      format: 'qcr-backup', version: 1, encrypted: false,
      data: { Project: [{ id: 'p1', name: 'Old' }], Scenario: [], Treatment: [], Snapshot: [], AppSettings: {} },
    });
    const counts = await restoreBackup(legacy, '');
    expect(counts.projects).toBe(1);
    expect(counts.auditEvents).toBe(0);
    expect(await db.entities.AuditEvent.list()).toEqual([]);
  });

  it('rejects a wrong passphrase without writing anything', async () => {
    await seed();
    const file = await createBackup('backup-passphrase');
    await freshVault();
    await expect(readBackupDump(file, 'not-the-passphrase')).rejects.toThrow(/Wrong passphrase/);
    expect(await db.entities.Project.list()).toEqual([]);
  });
});
