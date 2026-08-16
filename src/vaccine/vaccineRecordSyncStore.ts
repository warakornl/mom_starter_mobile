/**
 * vaccineRecordSyncStore — offline-first sync store for vaccine history records.
 *
 * Pattern: mutable LWW — mirrors medicationPlanSyncStore (no calendar linkage;
 * vaccine records have no reminder integration).
 *   - Pure in-memory (no persistence in this slice; SQLite is carry-forward,
 *     same posture as medicationPlanSyncStore).
 *   - Module-level singleton (`vaccineRecordSyncStore`) so the store survives
 *     component re-mounts within the same JS session.
 *   - Data repopulated by syncClient.pull() on each app launch (once a backend
 *     endpoint exists — see syncTypes.ts VaccineRecord "PROPOSED" note).
 *   - drainQueue() places records under changes.vaccineRecords in the
 *     SyncChangeSet so the existing sync push endpoint carries them.
 *   - All three buckets (created / updated / deleted) are live (LWW mutable).
 *
 * Security:
 *   - NEVER log vaccineName, brand, or dose fields (opaque base64 ciphertext — SD-2/SD-5).
 *   - reset() MUST be called on logout (PDPA 1.1: no cross-account data leak).
 *   - vaccineRecordSyncStore is general_health gated (MOTHER-health data).
 */

import { v4 as uuidv4 } from 'uuid';
import type { VaccineRecord, VaccineRecordInput, SyncChangeSet } from '../sync/syncTypes';

// ─── Interface ────────────────────────────────────────────────────────────────

export interface VaccineRecordSyncStore {
  // ── Records ────────────────────────────────────────────────────────────────

  /**
   * Live records only (deletedAt == null / absent). All records, no sort.
   * Security: do NOT log any returned record's vaccineName/brand/dose (SD-2).
   */
  getRecords(): VaccineRecord[];

  /**
   * Returns one record by id, including tombstones. undefined if absent.
   * Used for stampApplied / conflict resolution / tombstone inspection.
   */
  getRecord(id: string): VaccineRecord | undefined;

  /**
   * Upsert by id. De-dups by (id, version): if the stored version is >=
   * the incoming version (both > 0), the write is skipped (safe-window overlap).
   * A version=0 record (create sentinel, not yet pushed) always writes.
   *
   * Does NOT enqueue for push (pull path only).
   */
  upsertRecord(record: VaccineRecord): void;

  /**
   * Apply a pull-received tombstone. NOT re-queued (pull tombstones are applied
   * directly; only local deletes are queued for push).
   * If the record is absent, inserts a skeleton tombstone so it cannot
   * re-appear from a stale mutation queue.
   */
  tombstoneRecord(id: string): void;

  /**
   * Stamp server-assigned version + updatedAt from an applied[] entry.
   * MUST be called for every applied record (contract §2).
   */
  stampApplied(id: string, version: number, updatedAt: string): void;

  /**
   * Adopt the authoritative serverRecord from a conflicts[] entry.
   * Called for server_won, client_won, tombstone_won — all adopt serverRecord.
   * Unconditional — always overwrites regardless of local version.
   */
  adoptServerRecord(serverRecord: VaccineRecord): void;

  // ── Mutations ──────────────────────────────────────────────────────────────

  /**
   * Create a new vaccine record (mutable LWW).
   *
   * Generates a client UUIDv4, builds a VaccineRecord with version=0, inserts
   * into the in-memory map, and enqueues for push under vaccineRecords.created.
   *
   * Security: do NOT log input.vaccineName, input.brand, or input.dose (opaque
   * ciphertext — SD-2).
   */
  addRecord(input: VaccineRecordInput): VaccineRecord;

  /**
   * Apply a partial update to an existing record and enqueue under
   * vaccineRecords.updated. Patch is merged into the current record.
   * No-op if the id is not found.
   *
   * Security: patch fields vaccineName/brand/dose must never be logged.
   */
  updateRecord(id: string, patch: Partial<VaccineRecordInput>): void;

  // ── Post-push reconciliation ───────────────────────────────────────────────

  /**
   * Drain all queued mutations into a SyncChangeSet (vaccineRecords collection).
   * Clears the queue. Call before POST /sync/push.
   *
   * Shape: changes.vaccineRecords.{ created[], updated[], deleted[] }
   * All three buckets are live (LWW mutable record).
   */
  drainQueue(): SyncChangeSet;

  /**
   * Re-enqueue a previously drained changeset (failed push or rejected items).
   * Contract §3: mutations must never be silently lost on push failure.
   */
  reEnqueueChangeset(changeSet: SyncChangeSet): void;

  /** Count of pending mutations (created + updated + deleted) waiting for push. */
  getPendingCount(): number;

  // ── Watermark ─────────────────────────────────────────────────────────────

  /** Last adopted W1 watermark. undefined = never pulled. */
  getWatermark(): string | undefined;

  /** Set the adopted watermark (called by syncClient.pull on the final page). */
  setWatermark(watermark: string): void;

  // ── Reset (PDPA logout) ───────────────────────────────────────────────────

  /**
   * Clear ALL in-memory state: records, pending queues, watermark.
   *
   * MUST be called on logout (PDPA 1.1): prevents User A's vaccine record data
   * (MOTHER-health — general_health gated) from leaking to User B who logs in
   * on the same device in the same JS session.
   * Missing this call is a cross-account-leak bug — wire into performLogout.
   */
  reset(): void;
}

// ─── Internal upsert helper ───────────────────────────────────────────────────

/**
 * De-dup by (id, version): incoming record is ignored when local version >=
 * incoming version (both > 0). version=0 is the create sentinel — always inserts.
 */
function makeUpsert<T extends { id: string; version: number }>(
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

/**
 * Creates a fresh in-memory VaccineRecordSyncStore.
 * Call once per app session; share the instance across syncClient and screens.
 */
export function createVaccineRecordSyncStore(): VaccineRecordSyncStore {
  // id → VaccineRecord (including tombstones)
  const recordMap = new Map<string, VaccineRecord>();

  // Push queues — all three buckets are live (LWW mutable record)
  const pendingCreated: VaccineRecord[] = [];
  const pendingUpdated: VaccineRecord[] = [];
  const pendingDeleted: string[] = [];

  // Adopted sync watermark
  let watermark: string | undefined;

  const upsertBase = makeUpsert(recordMap);

  return {
    // ── Records ──────────────────────────────────────────────────────────────

    getRecords(): VaccineRecord[] {
      return Array.from(recordMap.values()).filter((r) => !r.deletedAt);
    },

    getRecord(id: string): VaccineRecord | undefined {
      return recordMap.get(id);
    },

    upsertRecord(record: VaccineRecord): void {
      upsertBase(record);
    },

    tombstoneRecord(id: string): void {
      const existing = recordMap.get(id);
      const now = new Date().toISOString();
      if (existing) {
        recordMap.set(id, { ...existing, deletedAt: now });
      } else {
        // Skeleton tombstone — prevents re-appearance from stale queue or
        // other-device replay (contract §5 convergence rule).
        recordMap.set(id, {
          id,
          vaccineName: '', // minimal required field; never used for reads
          administeredOn: '',
          version: 1,
          createdAt: now,
          updatedAt: now,
          deletedAt: now,
        });
      }
      pendingDeleted.push(id);
    },

    stampApplied(id: string, version: number, updatedAt: string): void {
      const existing = recordMap.get(id);
      if (existing) {
        recordMap.set(id, { ...existing, version, updatedAt });
      }
    },

    adoptServerRecord(serverRecord: VaccineRecord): void {
      // Unconditional — always write (conflict resolution)
      recordMap.set(serverRecord.id, { ...serverRecord });
    },

    // ── Mutations ────────────────────────────────────────────────────────────

    addRecord(input: VaccineRecordInput): VaccineRecord {
      const now = new Date().toISOString();
      const record: VaccineRecord = {
        id: uuidv4(),
        // Security: vaccineName/brand/dose are opaque base64 — do NOT log (SD-2)
        vaccineName: input.vaccineName,
        administeredOn: input.administeredOn,
        brand: input.brand ?? null,
        dose: input.dose ?? null,
        version: 0,
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
      };
      // Fresh UUID will not exist in the map; guards against theoretical UUID reuse
      upsertBase(record);
      pendingCreated.push({ ...record });

      return { ...record };
    },

    updateRecord(id: string, patch: Partial<VaccineRecordInput>): void {
      const existing = recordMap.get(id);
      if (!existing) return;
      const now = new Date().toISOString();
      const updated: VaccineRecord = {
        ...existing,
        ...patch,
        updatedAt: now,
      };
      recordMap.set(id, updated);
      pendingUpdated.push({ ...updated });
    },

    // ── Queue ─────────────────────────────────────────────────────────────────

    drainQueue(): SyncChangeSet {
      const changeSet: SyncChangeSet = {
        vaccineRecords: {
          created: [...pendingCreated],
          updated: [...pendingUpdated],
          deleted: [...pendingDeleted],
        },
      };
      pendingCreated.length = 0;
      pendingUpdated.length = 0;
      pendingDeleted.length = 0;
      return changeSet;
    },

    reEnqueueChangeset(changeSet: SyncChangeSet): void {
      const vr = changeSet.vaccineRecords;
      if (!vr) return;
      pendingCreated.push(...vr.created);
      pendingUpdated.push(...vr.updated);
      pendingDeleted.push(...vr.deleted);
    },

    getPendingCount(): number {
      return pendingCreated.length + pendingUpdated.length + pendingDeleted.length;
    },

    // ── Watermark ─────────────────────────────────────────────────────────────

    getWatermark(): string | undefined {
      return watermark;
    },

    setWatermark(w: string): void {
      watermark = w;
    },

    // ── Reset (PDPA logout) ───────────────────────────────────────────────────

    reset(): void {
      recordMap.clear();
      pendingCreated.length = 0;
      pendingUpdated.length = 0;
      pendingDeleted.length = 0;
      watermark = undefined;
    },
  };
}

// ─── Module-level singleton ───────────────────────────────────────────────────

/**
 * Singleton VaccineRecordSyncStore for the vaccine history feature.
 *
 * Survives component re-mounts within the same JS session.
 * reset() MUST be called on logout (PDPA 1.1: no cross-account data leak).
 *
 * Imported by:
 *   - VaccineRecordListScreen — reads/writes records and mutation queue
 *   - performLogout           — calls reset() on every logout path (PDPA §1.1)
 *
 * Security: vaccineName/brand/dose are opaque base64 ciphertext (SD-2 — same
 * ruling-4 posture as medicationPlanSyncStore).
 * MOTHER-health: gated cloud_storage (whole-batch) + general_health (per-collection).
 */
export const vaccineRecordSyncStore = createVaccineRecordSyncStore();
