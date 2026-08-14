/**
 * contractionSyncStore tests — TDD (failing first).
 *
 * 1:1 TEMPLATE: kickCountSyncStore.test.ts. DIVERGENCE (contract #127): there
 * is NO wire `status` field on ContractionEventRecord — the in_progress draft
 * never leaves the device (contractionDraftStore, local-only), so there is
 * NO terminal-status guard / no `non_terminal_status` sub-code (unlike
 * kick-count, which DOES have a status field + terminal-status guard). Every
 * record that reaches this store is, by construction, a finalized event.
 *
 * Covers:
 *  - Immutable-event union: finalize inserts completed, re-push is no-op
 *  - drainQueue / reEnqueueChangeset
 *  - upsertEvent de-dup by (id, version)
 *  - tombstoneEvent
 *  - stampApplied / adoptServerRecord
 *  - getActiveEvents filters tombstoned rows
 *  - reset() clears all state
 */

import { createContractionSyncStore } from './contractionSyncStore';
import type { ContractionEventRecord } from './contractionTypes';

const NOW = '2026-08-20T09:15';
const LATER = '2026-08-20T09:17';

function makeEvent(overrides: Partial<ContractionEventRecord> = {}): ContractionEventRecord {
  return {
    id: 'bbbbbbbb-0000-4000-8000-000000000001',
    startedAt: NOW,
    endedAt: LATER,
    durationSeconds: 120,
    entryMode: 'timed',
    gestationalWeekAtStart: 37,
    version: 0,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    deletedAt: null,
    ...overrides,
  };
}

describe('contractionSyncStore', () => {
  describe('enqueueCreate + drainQueue', () => {
    it('drainQueue returns the enqueued event in created[]', () => {
      const store = createContractionSyncStore();
      const event = makeEvent();
      store.enqueueCreate(event);
      const changeSet = store.drainQueue();
      expect(changeSet.contractionEvents).toBeDefined();
      expect(changeSet.contractionEvents!.created).toHaveLength(1);
      expect(changeSet.contractionEvents!.created[0].id).toBe(event.id);
    });

    it('drainQueue clears the queue after drain', () => {
      const store = createContractionSyncStore();
      store.enqueueCreate(makeEvent());
      store.drainQueue();
      const changeSet2 = store.drainQueue();
      expect(changeSet2.contractionEvents!.created).toHaveLength(0);
    });

    it('updated[] is ALWAYS empty (immutable event log — no field ever changes post-finalize)', () => {
      const store = createContractionSyncStore();
      store.enqueueCreate(makeEvent());
      const changeSet = store.drainQueue();
      expect(changeSet.contractionEvents!.updated).toEqual([]);
    });
  });

  describe('upsertEvent — (id, version) de-dup', () => {
    it('inserts a new event', () => {
      const store = createContractionSyncStore();
      const e = makeEvent({ version: 1 });
      store.upsertEvent(e);
      expect(store.getEvent(e.id)).toMatchObject({ id: e.id, version: 1 });
    });

    it('does not overwrite a higher-version local row with a lower-version incoming', () => {
      const store = createContractionSyncStore();
      const e = makeEvent({ version: 2 });
      store.upsertEvent(e);
      const older = makeEvent({ version: 1 });
      store.upsertEvent(older);
      expect(store.getEvent(e.id)?.version).toBe(2);
    });

    it('overwrites with higher-version incoming', () => {
      const store = createContractionSyncStore();
      store.upsertEvent(makeEvent({ version: 1 }));
      store.upsertEvent(makeEvent({ version: 3 }));
      expect(store.getEvent(makeEvent().id)?.version).toBe(3);
    });
  });

  describe('tombstoneEvent', () => {
    it('sets deletedAt on an existing event', () => {
      const store = createContractionSyncStore();
      const e = makeEvent({ version: 1 });
      store.upsertEvent(e);
      store.tombstoneEvent(e.id);
      expect(store.getEvent(e.id)?.deletedAt).toBeTruthy();
    });

    it('inserts a tombstone skeleton for unknown id', () => {
      const store = createContractionSyncStore();
      store.tombstoneEvent('unknown-id');
      expect(store.getEvent('unknown-id')?.deletedAt).toBeTruthy();
    });

    it('enqueues delete in queue', () => {
      const store = createContractionSyncStore();
      const e = makeEvent({ version: 1 });
      store.upsertEvent(e);
      store.enqueueDelete(e.id);
      const changeSet = store.drainQueue();
      expect(changeSet.contractionEvents!.deleted).toContain(e.id);
    });
  });

  describe('getActiveEvents', () => {
    it('returns only non-tombstoned events sorted by startedAt desc', () => {
      const store = createContractionSyncStore();
      const e1 = makeEvent({ id: 'ce-1', startedAt: '2026-08-19T09:00', version: 1 });
      const e2 = makeEvent({ id: 'ce-2', startedAt: '2026-08-20T09:15', version: 1 });
      store.upsertEvent(e1);
      store.upsertEvent(e2);
      store.tombstoneEvent(e1.id);
      const active = store.getActiveEvents();
      expect(active).toHaveLength(1);
      expect(active[0].id).toBe('ce-2');
    });

    it('returns empty array when no events', () => {
      const store = createContractionSyncStore();
      expect(store.getActiveEvents()).toHaveLength(0);
    });

    it('results are sorted by startedAt descending (newest first)', () => {
      const store = createContractionSyncStore();
      const e1 = makeEvent({ id: 'old', startedAt: '2026-08-18T08:00', version: 1 });
      const e2 = makeEvent({ id: 'new', startedAt: '2026-08-20T10:00', version: 1 });
      const e3 = makeEvent({ id: 'mid', startedAt: '2026-08-19T09:00', version: 1 });
      store.upsertEvent(e1);
      store.upsertEvent(e2);
      store.upsertEvent(e3);
      const active = store.getActiveEvents();
      expect(active.map((e) => e.id)).toEqual(['new', 'mid', 'old']);
    });
  });

  describe('stampApplied', () => {
    it('stamps version and updatedAt on the local row', () => {
      const store = createContractionSyncStore();
      const e = makeEvent({ version: 0 });
      store.upsertEvent(e);
      store.stampApplied(e.id, 1, '2026-08-20T10:00:00.000Z');
      expect(store.getEvent(e.id)?.version).toBe(1);
      expect(store.getEvent(e.id)?.updatedAt).toBe('2026-08-20T10:00:00.000Z');
    });
  });

  describe('adoptServerRecord', () => {
    it('unconditionally adopts the server record (including tombstones)', () => {
      const store = createContractionSyncStore();
      const e = makeEvent({ version: 3 });
      store.upsertEvent(e);
      const serverRecord = makeEvent({ version: 5, durationSeconds: 300 });
      store.adoptServerRecord(serverRecord);
      expect(store.getEvent(serverRecord.id)?.version).toBe(5);
      expect(store.getEvent(serverRecord.id)?.durationSeconds).toBe(300);
    });
  });

  describe('reEnqueueChangeset', () => {
    it('re-enqueues a previously drained changeset', () => {
      const store = createContractionSyncStore();
      store.enqueueCreate(makeEvent());
      const cs = store.drainQueue();
      expect(store.drainQueue().contractionEvents!.created).toHaveLength(0);
      store.reEnqueueChangeset(cs);
      expect(store.drainQueue().contractionEvents!.created).toHaveLength(1);
    });
  });

  describe('getPendingCount', () => {
    it('counts pending mutations', () => {
      const store = createContractionSyncStore();
      expect(store.getPendingCount()).toBe(0);
      store.enqueueCreate(makeEvent({ id: 'id-a' }));
      store.enqueueCreate(makeEvent({ id: 'id-b' }));
      expect(store.getPendingCount()).toBe(2);
    });
  });

  describe('watermark', () => {
    it('gets/sets watermark', () => {
      const store = createContractionSyncStore();
      expect(store.getWatermark()).toBeUndefined();
      store.setWatermark('wm-token');
      expect(store.getWatermark()).toBe('wm-token');
    });
  });

  describe('reset()', () => {
    it('clears all events, queue, and watermark (PDPA logout)', () => {
      const store = createContractionSyncStore();
      store.upsertEvent(makeEvent({ version: 1 }));
      store.enqueueCreate(makeEvent({ id: 'id-b' }));
      store.setWatermark('wm');
      store.reset();
      expect(store.getActiveEvents()).toHaveLength(0);
      expect(store.getPendingCount()).toBe(0);
      expect(store.getWatermark()).toBeUndefined();
    });
  });
});
