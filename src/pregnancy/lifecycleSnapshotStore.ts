/**
 * lifecycleSnapshotStore — durable persistence for the pregnancy profile
 * snapshot (lifecycle + consent + gestational data), so an offline cold
 * start can render the C-1.1 gate correctly without waiting for a network
 * fetch.
 *
 * Per docs/architecture/local-sqlite-schema.md §6.1 (item 28, "lifecycle
 * snapshot"): today `ProfileSnapshot` (PregnancyProfileContext.tsx) is
 * React in-memory state only (`useState`) — it evaporates on cold start.
 * Full-offline build requires persisting it to SecureStore so a mother who
 * opens the app with no network still sees her last-known lifecycle/consent
 * state (not null) — but the C-1.1 predicate (pregnancyContentGate.ts) is
 * fail-closed on null, so "no cached snapshot yet" still correctly suppresses
 * content rather than defaulting to permitting it.
 *
 * THIS STORE ONLY PERSISTS/RESTORES THE RAW SNAPSHOT — it does not decide
 * gating (that's pregnancyContentGate.ts, unchanged) and does not itself
 * make network calls.
 *
 * Persistence pattern mirrors consentStore.ts exactly (configurePersistence
 * injected at app startup; save/load are fire-and-forget / best-effort):
 *   - `configurePersistence(storage)` — call once at app startup (App.tsx),
 *     wiring expo-secure-store.
 *   - `persist(snapshot)` — fire-and-forget save; called by
 *     PregnancyProfileContext's setter on every setSnapshot() so callers
 *     never need to remember to persist explicitly.
 *   - `loadFromStorage()` — call once at cold start BEFORE the first screen
 *     renders, to seed the in-memory context with the last-known snapshot.
 *   - `reset()` / `clear()` — wipe on logout (F1 teardown registry,
 *     performLogout.ts's new REQUIRED `resetLifecycleSnapshot` dep). This is
 *     one of the two SecureStore stores that directly drive the C-1.1 gate
 *     (the other is consentStore) — a missed wipe here means User B could
 *     see User A's cached lifecycle/consent before the next network fetch
 *     overwrites it (PDPA cross-account leak, more severe than most stores
 *     because it drives content suppression directly).
 *
 * Security: snapshot contains only civil dates, numeric gestational data,
 * lifecycle enum, and a decoded first name (see ProfileSnapshot's own doc
 * comment for the PDPA minimization rationale already in place) — NEVER
 * tokens. Still wiped on logout because lifecycle/consent state is
 * account-specific and must not leak across accounts on the same device.
 */
import type { ProfileSnapshot } from './PregnancyProfileContext';

const LIFECYCLE_SNAPSHOT_KEY = 'lifecycle_snapshot_v1';

/** Same durable-storage seam shape as ConsentPersistStorage (consentStore.ts). */
export interface LifecycleSnapshotStorage {
  save(json: string): Promise<void>;
  load(): Promise<string | null>;
  /** Deletes the key entirely (used by reset() so a fresh install truly has none). */
  remove(): Promise<void>;
}

export function createLifecycleSnapshotStore(storage?: LifecycleSnapshotStorage) {
  let _storage: LifecycleSnapshotStorage | undefined = storage;
  let cached: ProfileSnapshot | null = null;

  return {
    /** Inject durable storage after module load (App.tsx startup — mirrors consentStore). */
    configurePersistence(s: LifecycleSnapshotStorage): void {
      _storage = s;
    },

    /** Fire-and-forget persist. Never throws; a save failure must not block the caller. */
    persist(snapshot: ProfileSnapshot): void {
      cached = snapshot;
      if (!_storage) return;
      void _storage.save(JSON.stringify(snapshot)).catch(() => {
        // best-effort — a failed persist just means cold-start won't have
        // the freshest snapshot; the in-memory value is still correct for
        // the current session.
      });
    },

    /**
     * Load the cached snapshot from durable storage (call once at cold
     * start, before the first screen renders). Returns null on no-storage,
     * no-cached-value, or a corrupt/unreadable entry (fail-closed — a
     * corrupt cache must never be silently treated as a valid pregnant
     * snapshot; the C-1.1 gate's null-check handles this correctly).
     */
    async loadFromStorage(): Promise<ProfileSnapshot | null> {
      if (!_storage) return null;
      try {
        const json = await _storage.load();
        if (!json) return null;
        const parsed = JSON.parse(json) as ProfileSnapshot;
        if (!parsed || typeof parsed !== 'object') return null;
        cached = parsed;
        return parsed;
      } catch {
        return null;
      }
    },

    /** Read-only accessor for the last persisted/loaded snapshot (no network). */
    getCached(): ProfileSnapshot | null {
      return cached;
    },

    /**
     * Wipe the persisted snapshot (F1 logout teardown — REQUIRED dep in
     * performLogout.ts). Clears in-memory cache AND the SecureStore key
     * itself (not just an empty-value overwrite) so a subsequent
     * loadFromStorage() for the next user returns null, not stale JSON.
     */
    async reset(): Promise<void> {
      cached = null;
      if (!_storage) return;
      await _storage.remove();
    },
  };
}

export type LifecycleSnapshotStore = ReturnType<typeof createLifecycleSnapshotStore>;

/** Module-level singleton — configured + restored from App.tsx at startup. */
export const lifecycleSnapshotStore = createLifecycleSnapshotStore();
