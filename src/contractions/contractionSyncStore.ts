/**
 * contractionSyncStore — in-memory local store for completed contraction events.
 *
 * 1:1 TEMPLATE: kickCountSyncStore.ts (same factory / upsert / watermark
 * design). DIVERGENCE (contract #127, mirrors contractionTypes.ts header):
 * ContractionEventRecord has NO wire `status` field — the in_progress draft
 * never leaves the device (contractionDraftStore, local-only, never pushed —
 * OQ-C6), so there is nothing to terminal-status-guard here. Every record
 * that reaches this store is, by construction, a finalized event.
 *
 * Key invariants:
 *  - Immutable event union: upsert is (id, version) de-dup; no field
 *    overwrite for re-sent identical ids (version echo).
 *  - Tombstone-wins: tombstoneEvent() always applies regardless of version.
 *  - adoptServerRecord() always writes (conflict resolution).
 *  - updated[] is ALWAYS empty in the drained changeset (immutable event log).
 *
 * Security: never log duration/interval/count/note or any event field
 * (mirrors kick-count K-8 / this module's CC-6).
 * Call reset() on logout (PDPA: prevent data leakage between accounts).
 */

import type { ContractionEventRecord, ContractionSyncChanges } from './contractionTypes';

// ─── SyncChangeSet slice for contractionEvents ───────────────────────────────

/** The portion of SyncChangeSet that belongs to this store. */
export interface ContractionChangeSet {
  contractionEvents: ContractionSyncChanges;
}

// ─── Interface ────────────────────────────────────────────────────────────────

export interface ContractionSyncStore {
  /** All active (non-tombstoned) events, sorted by startedAt descending. */
  getActiveEvents(): ContractionEventRecord[];

  /** One event by id (including tombstones — for stampApplied / conflict resolution). */
  getEvent(id: string): ContractionEventRecord | undefined;

  /**
   * Upsert by (id, version) de-dup.
   * Incoming record is ignored when local version >= incoming version (both > 0).
   * Use for pull-received records and initial local inserts.
   */
  upsertEvent(record: ContractionEventRecord): void;

  /**
   * Set deletedAt on an existing event (tombstone-wins, unconditional).
   * Inserts a tombstone skeleton for unknown ids (convergence to other devices).
   */
  tombstoneEvent(id: string): void;

  /**
   * Stamp server-assigned version + updatedAt after applied[] response.
   * MUST be called for every applied[] entry — never assume version is un-bumped.
   */
  stampApplied(id: string, version: number, updatedAt: string): void;

  /**
   * Unconditionally adopt a server record (conflict resolution: server_won/
   * client_won/tombstone_won). Unlike upsert, this always overwrites
   * regardless of local version.
   */
  adoptServerRecord(record: ContractionEventRecord): void;

  /**
   * Enqueue a new finalized event for push (immutable create).
   * Adds to the local event map AND the created[] push queue.
   */
  enqueueCreate(record: ContractionEventRecord): void;

  /**
   * Enqueue a tombstone delete for push.
   * Also applies the local tombstone immediately.
   */
  enqueueDelete(id: string): void;

  /** Drain all queued mutations into a ContractionChangeSet and clear the queues. */
  drainQueue(): ContractionChangeSet;

  /** Re-enqueue a previously drained changeset (for retry on push failure). */
  reEnqueueChangeset(changeSet: ContractionChangeSet): void;

  /** Count of pending mutations (created + deleted). */
  getPendingCount(): number;

  /** Last adopted watermark. */
  getWatermark(): string | undefined;
  setWatermark(watermark: string): void;

  /** PDPA logout: clear all events, queues, watermark. */
  reset(): void;
}

// ─── Internal upsert helper (mirrors kickCountSyncStore's makeUpsert) ────────

function makeUpsert<T extends { id: string; version: number; deletedAt?: string | null }>(
  map: Map<string, T>,
) {
  return (item: T): void => {
    const existing = map.get(item.id);
    if (
      existing &&
      existing.version > 0 &&
      item.version > 0 &&
      existing.version >= item.version
    ) {
      return;
    }
    map.set(item.id, { ...item });
  };
}

// ─── Factory ──────────────────────────────────────────────────────────────────

export function createContractionSyncStore(): ContractionSyncStore {
  const eventMap = new Map<string, ContractionEventRecord>();

  const pendingCreated: ContractionEventRecord[] = [];
  const pendingDeleted: string[] = [];

  let watermark: string | undefined;

  const upsertBase = makeUpsert(eventMap);

  return {
    // ── Read ────────────────────────────────────────────────────────────────

    getActiveEvents(): ContractionEventRecord[] {
      return Array.from(eventMap.values())
        .filter((e) => !e.deletedAt)
        .sort((a, b) => b.startedAt.localeCompare(a.startedAt));
    },

    getEvent(id) {
      return eventMap.get(id);
    },

    // ── Upsert / tombstone (for pull apply) ─────────────────────────────────

    upsertEvent(record) {
      upsertBase(record);
    },

    tombstoneEvent(id) {
      const existing = eventMap.get(id);
      const now = new Date().toISOString();
      if (existing) {
        eventMap.set(id, { ...existing, deletedAt: now });
      } else {
        eventMap.set(id, {
          id,
          startedAt: '',
          entryMode: 'timed',
          version: 1,
          createdAt: now,
          updatedAt: now,
          deletedAt: now,
        });
      }
    },

    // ── stampApplied / adoptServerRecord (for push response) ─────────────────

    stampApplied(id, version, updatedAt) {
      const existing = eventMap.get(id);
      if (existing) {
        eventMap.set(id, { ...existing, version, updatedAt });
      }
    },

    adoptServerRecord(record) {
      eventMap.set(record.id, { ...record });
    },

    // ── Queue mutations (for push) ────────────────────────────────────────────

    enqueueCreate(record) {
      eventMap.set(record.id, { ...record });
      pendingCreated.push({ ...record });
    },

    enqueueDelete(id) {
      this.tombstoneEvent(id);
      pendingDeleted.push(id);
    },

    // ── Drain / re-enqueue ────────────────────────────────────────────────────

    drainQueue(): ContractionChangeSet {
      const changeSet: ContractionChangeSet = {
        contractionEvents: {
          created: [...pendingCreated],
          updated: [], // immutable event log — no updates, ever
          deleted: [...pendingDeleted],
        },
      };

      pendingCreated.length = 0;
      pendingDeleted.length = 0;

      return changeSet;
    },

    reEnqueueChangeset(changeSet) {
      if (changeSet.contractionEvents) {
        const ce = changeSet.contractionEvents;
        pendingCreated.push(...ce.created);
        pendingDeleted.push(...ce.deleted);
      }
    },

    getPendingCount(): number {
      return pendingCreated.length + pendingDeleted.length;
    },

    // ── Watermark ────────────────────────────────────────────────────────────

    getWatermark() {
      return watermark;
    },

    setWatermark(w) {
      watermark = w;
    },

    // ── Reset (PDPA logout) ───────────────────────────────────────────────────

    reset() {
      eventMap.clear();
      pendingCreated.length = 0;
      pendingDeleted.length = 0;
      watermark = undefined;
    },
  };
}

// ─── Module-level singleton ───────────────────────────────────────────────────

/**
 * Module-level singleton for contraction events.
 * Data is in-memory only; repopulated by syncClient.pull() on app launch.
 * Call reset() on logout (PDPA).
 */
export const contractionSyncStore = createContractionSyncStore();
