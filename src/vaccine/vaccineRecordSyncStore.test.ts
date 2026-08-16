/**
 * vaccineRecordSyncStore tests — TDD RED → GREEN.
 *
 * Mirrors medicationPlanSyncStore.test.ts, adapted for VaccineRecord
 * (mutable LWW — create / update / tombstone; same (id, version) de-dup
 * and drainQueue shape as medicationPlans, under changes.vaccineRecords).
 * No calendar linkage (vaccine records have no reminder integration).
 *
 * Covers:
 *  - addRecord → getRecords returns it; drainQueue emits under vaccineRecords.created
 *  - updateRecord → getRecords reflects change; drainQueue emits under vaccineRecords.updated
 *  - tombstoneRecord → excluded from getRecords; appears in deleted[] on drain
 *  - tombstone skeleton for unknown id (convergence to other devices)
 *  - upsertRecord (id, version) de-dup — pull-received records (LWW)
 *  - stampApplied / adoptServerRecord
 *  - drainQueue shape: created / updated / deleted all live (LWW)
 *  - reEnqueueChangeset restores drained items
 *  - getPendingCount
 *  - reset() clears all state — cross-account-leak guard (PDPA 1.1)
 *
 * Security: vaccineName/brand/dose are opaque base64 — NEVER logged (SD-2/SD-5).
 */

import { createVaccineRecordSyncStore } from './vaccineRecordSyncStore';
import type { VaccineRecord, VaccineRecordInput } from '../sync/syncTypes';

// ─── Helpers ──────────────────────────────────────────────────────────────────

function makeRecord(overrides: Partial<VaccineRecord> = {}): VaccineRecord {
  const now = '2026-07-04T01:00:00Z';
  return {
    id: 'aaaaaaaa-0000-4000-8000-000000000010',
    vaccineName: 'VGV0YW51cw==', // base64 opaque — never inspected
    administeredOn: '2026-06-01',
    brand: 'UGZpemVy',
    dose: 'MC41IG1s',
    version: 1,
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
    ...overrides,
  };
}

function makeInput(overrides: Partial<VaccineRecordInput> = {}): VaccineRecordInput {
  return {
    vaccineName: 'VGV0YW51cw==',
    administeredOn: '2026-06-01',
    brand: 'UGZpemVy',
    dose: 'MC41IG1s',
    ...overrides,
  };
}

// ─── addRecord ────────────────────────────────────────────────────────────────

describe('vaccineRecordSyncStore — addRecord', () => {
  it('returns a VaccineRecord with a generated id and version=0', () => {
    const store = createVaccineRecordSyncStore();
    const result = store.addRecord(makeInput());
    expect(result.id).toBeTruthy();
    expect(result.version).toBe(0);
    expect(result.vaccineName).toBe('VGV0YW51cw==');
  });

  it('getRecords returns the added record', () => {
    const store = createVaccineRecordSyncStore();
    store.addRecord(makeInput());
    expect(store.getRecords()).toHaveLength(1);
  });

  it('drainQueue emits added record under vaccineRecords.created', () => {
    const store = createVaccineRecordSyncStore();
    const added = store.addRecord(makeInput());
    const cs = store.drainQueue();
    expect(cs.vaccineRecords).toBeDefined();
    expect(cs.vaccineRecords!.created).toHaveLength(1);
    expect(cs.vaccineRecords!.created[0].id).toBe(added.id);
  });

  it('drainQueue updated[] is empty when only a create is pending', () => {
    const store = createVaccineRecordSyncStore();
    store.addRecord(makeInput());
    const cs = store.drainQueue();
    expect(cs.vaccineRecords!.updated).toHaveLength(0);
  });

  it('drainQueue deleted[] is empty when only a create is pending', () => {
    const store = createVaccineRecordSyncStore();
    store.addRecord(makeInput());
    const cs = store.drainQueue();
    expect(cs.vaccineRecords!.deleted).toHaveLength(0);
  });

  it('drainQueue clears the queue after drain', () => {
    const store = createVaccineRecordSyncStore();
    store.addRecord(makeInput());
    store.drainQueue();
    const cs2 = store.drainQueue();
    expect(cs2.vaccineRecords!.created).toHaveLength(0);
  });

  it('addRecord with optional fields omitted (brand/dose absent) is accepted', () => {
    const store = createVaccineRecordSyncStore();
    const result = store.addRecord(makeInput({ brand: null, dose: null }));
    expect(result.brand).toBeNull();
    expect(result.dose).toBeNull();
    expect(store.getRecords()).toHaveLength(1);
  });
});

// ─── updateRecord ───────────────────────────────────────────────────────────

describe('vaccineRecordSyncStore — updateRecord', () => {
  it('updateRecord modifies the local record and enqueues as updated', () => {
    const store = createVaccineRecordSyncStore();
    const added = store.addRecord(makeInput());
    store.drainQueue(); // clear the create from queue

    store.updateRecord(added.id, { vaccineName: 'TU1S' });
    const updated = store.getRecord(added.id);
    expect(updated?.vaccineName).toBe('TU1S');

    const cs = store.drainQueue();
    expect(cs.vaccineRecords!.updated).toHaveLength(1);
    expect(cs.vaccineRecords!.updated[0].id).toBe(added.id);
  });

  it('updateRecord is a no-op for an unknown id', () => {
    const store = createVaccineRecordSyncStore();
    store.updateRecord('unknown-id', { vaccineName: 'x' });
    expect(store.getRecords()).toHaveLength(0);
  });

  it('updateRecord merges partial patch — other fields unchanged', () => {
    const store = createVaccineRecordSyncStore();
    const added = store.addRecord(makeInput({ dose: 'MC41IG1s' }));
    store.updateRecord(added.id, { vaccineName: 'TU1S' });
    const updated = store.getRecord(added.id);
    expect(updated?.dose).toBe('MC41IG1s');
  });
});

// ─── tombstoneRecord ──────────────────────────────────────────────────────────

describe('vaccineRecordSyncStore — tombstoneRecord', () => {
  it('tombstoneRecord excludes the record from getRecords', () => {
    const store = createVaccineRecordSyncStore();
    const added = store.addRecord(makeInput());
    store.tombstoneRecord(added.id);
    expect(store.getRecords()).toHaveLength(0);
  });

  it('tombstoneRecord appears in drainQueue deleted[]', () => {
    const store = createVaccineRecordSyncStore();
    const added = store.addRecord(makeInput());
    store.drainQueue();
    store.tombstoneRecord(added.id);
    const cs = store.drainQueue();
    expect(cs.vaccineRecords!.deleted).toEqual([added.id]);
  });

  it('tombstoneRecord on an unknown id inserts a skeleton tombstone (convergence)', () => {
    const store = createVaccineRecordSyncStore();
    store.tombstoneRecord('unknown-id');
    const record = store.getRecord('unknown-id');
    expect(record?.deletedAt).toBeTruthy();
    expect(store.getRecords()).toHaveLength(0);
  });
});

// ─── upsertRecord (pull path) ─────────────────────────────────────────────────

describe('vaccineRecordSyncStore — upsertRecord', () => {
  it('upsertRecord inserts a new record (not queued for push)', () => {
    const store = createVaccineRecordSyncStore();
    store.upsertRecord(makeRecord());
    expect(store.getRecords()).toHaveLength(1);
    expect(store.getPendingCount()).toBe(0);
  });

  it('upsertRecord skips a stale version (existing version >= incoming)', () => {
    const store = createVaccineRecordSyncStore();
    store.upsertRecord(makeRecord({ version: 5, vaccineName: 'newer' }));
    store.upsertRecord(makeRecord({ version: 3, vaccineName: 'stale' }));
    expect(store.getRecord('aaaaaaaa-0000-4000-8000-000000000010')?.vaccineName).toBe('newer');
  });

  it('upsertRecord applies a newer version', () => {
    const store = createVaccineRecordSyncStore();
    store.upsertRecord(makeRecord({ version: 1, vaccineName: 'old' }));
    store.upsertRecord(makeRecord({ version: 2, vaccineName: 'new' }));
    expect(store.getRecord('aaaaaaaa-0000-4000-8000-000000000010')?.vaccineName).toBe('new');
  });
});

// ─── stampApplied / adoptServerRecord ────────────────────────────────────────

describe('vaccineRecordSyncStore — stampApplied / adoptServerRecord', () => {
  it('stampApplied sets server-assigned version + updatedAt', () => {
    const store = createVaccineRecordSyncStore();
    const added = store.addRecord(makeInput());
    store.stampApplied(added.id, 1, '2026-07-05T00:00:00Z');
    const record = store.getRecord(added.id);
    expect(record?.version).toBe(1);
    expect(record?.updatedAt).toBe('2026-07-05T00:00:00Z');
  });

  it('adoptServerRecord unconditionally overwrites the local record', () => {
    const store = createVaccineRecordSyncStore();
    store.upsertRecord(makeRecord({ version: 5 }));
    store.adoptServerRecord(makeRecord({ version: 1, vaccineName: 'server-won' }));
    expect(store.getRecord('aaaaaaaa-0000-4000-8000-000000000010')?.vaccineName).toBe('server-won');
  });
});

// ─── reEnqueueChangeset / getPendingCount ────────────────────────────────────

describe('vaccineRecordSyncStore — reEnqueueChangeset / getPendingCount', () => {
  it('reEnqueueChangeset restores drained items', () => {
    const store = createVaccineRecordSyncStore();
    store.addRecord(makeInput());
    const drained = store.drainQueue();
    expect(store.getPendingCount()).toBe(0);
    store.reEnqueueChangeset(drained);
    expect(store.getPendingCount()).toBe(1);
  });

  it('getPendingCount sums created + updated + deleted', () => {
    const store = createVaccineRecordSyncStore();
    const a = store.addRecord(makeInput());
    store.drainQueue();
    store.updateRecord(a.id, { dose: 'x' });
    const b = store.addRecord(makeInput());
    store.tombstoneRecord(b.id);
    // updateRecord(1) + addRecord(1, already tombstoned so still in created queue) + tombstone(1)
    expect(store.getPendingCount()).toBe(3);
  });
});

// ─── watermark ────────────────────────────────────────────────────────────────

describe('vaccineRecordSyncStore — watermark', () => {
  it('getWatermark is undefined before any pull', () => {
    const store = createVaccineRecordSyncStore();
    expect(store.getWatermark()).toBeUndefined();
  });

  it('setWatermark / getWatermark round-trip', () => {
    const store = createVaccineRecordSyncStore();
    store.setWatermark('2026-07-05T00:00:00Z');
    expect(store.getWatermark()).toBe('2026-07-05T00:00:00Z');
  });
});

// ─── reset (PDPA logout) ──────────────────────────────────────────────────────

describe('vaccineRecordSyncStore — reset', () => {
  it('reset clears records, pending queues, and watermark', () => {
    const store = createVaccineRecordSyncStore();
    store.addRecord(makeInput());
    store.setWatermark('2026-07-05T00:00:00Z');
    store.reset();
    expect(store.getRecords()).toHaveLength(0);
    expect(store.getPendingCount()).toBe(0);
    expect(store.getWatermark()).toBeUndefined();
  });
});
