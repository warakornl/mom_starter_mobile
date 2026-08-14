/**
 * pdfGenerationAudit — mobile-LOCAL-only, METADATA-ONLY audit trail for
 * Doctor-PDF report generation attempts.
 *
 * Compliance: docs/compliance/on-device-pdf-doctor-pdpa.md §3 (MANDATORY for
 * prod, NOT-required for closed-UAT with test data — §6 RESIDUAL ruling).
 * Boundary rule: docs/frontend-spec/pdf-doctor-stepup-behavior.md §5/§7 (C-5,
 * AC-21) — a row is written iff GENERATING was entered AND reached the
 * assembly step; a step-up cancel / floor cancel / background-mid-prompt /
 * pdf_egress-not-granted route writes NO row (the caller enforces this by
 * simply not calling appendRecord() on those paths — this module has no
 * opinion on when it is called).
 *
 * Posture (binding, §3.2 — mirrors lifecycleSnapshotStore.ts's pattern):
 *   - fields: id, generatedAt, rangeFrom, rangeTo, status, includedScopes,
 *     consentSnapshotVersion — NO health VALUE of any kind.
 *   - device-only SecureStore (WHEN_UNLOCKED_THIS_DEVICE_ONLY) — configured
 *     at app startup via configurePersistence(), same as consentStore /
 *     lifecycleSnapshotStore.
 *   - NEVER synced — no field here participates in any sync payload, no
 *     version/updated_at bump.
 *   - logout-wiped — reset() is a REQUIRED LogoutDeps field (wired in
 *     buildLogoutDeps.ts) so User B never sees User A's report history.
 *   - telemetry-locked — this module NEVER forwards records to analytics/
 *     crash-reporter (that's a separate, unrelated concern — the THROW-
 *     degrade telemetry in pdfStepUpGate.ts is metadata-only and distinct).
 *   - no server table — database-engineer is explicitly forbidden from
 *     creating a server `report_audit` table (§3.2); this store never makes
 *     a network call.
 */

// ─── Types ────────────────────────────────────────────────────────────────────

export type PdfGenerationAuditStatus = 'generated' | 'empty' | 'failed';

/** The 7 metadata-only fields (§3.2) — NO health payload of any kind. */
export interface PdfGenerationAuditRecord {
  id: string;
  generatedAt: string; // ISO timestamp
  rangeFrom: string; // YYYY-MM-DD
  rangeTo: string; // YYYY-MM-DD
  status: PdfGenerationAuditStatus;
  includedScopes: string[]; // consent-type scope names only, never values
  consentSnapshotVersion: string;
}

/** Input to appendRecord — same shape minus the generated `id`. */
export type PdfGenerationAuditInput = Omit<PdfGenerationAuditRecord, 'id'>;

/** Durable-storage seam — same shape as LifecycleSnapshotStorage/ConsentPersistStorage. */
export interface PdfGenerationAuditStorage {
  save(json: string): Promise<void>;
  load(): Promise<string | null>;
  remove(): Promise<void>;
}

export interface PdfGenerationAuditStore {
  configurePersistence(storage: PdfGenerationAuditStorage): void;
  appendRecord(input: PdfGenerationAuditInput): Promise<void>;
  getAllRecords(): Promise<PdfGenerationAuditRecord[]>;
  reset(): Promise<void>;
}

// ─── Id generator ───────────────────────────────────────────────────────────────

/**
 * Generates a locally-unique id without any device/user-identifying entropy.
 * Uses crypto.randomUUID() when available (RN + expo-crypto polyfill, see
 * src/polyfills/crypto.ts wired in App.tsx); falls back to a timestamp+random
 * string so tests (Node, no polyfill) still work deterministically-enough.
 */
function generateId(): string {
  const g = globalThis as unknown as { crypto?: { randomUUID?: () => string } };
  if (g.crypto?.randomUUID) {
    return g.crypto.randomUUID();
  }
  return `pdfaudit_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

// ─── Factory ──────────────────────────────────────────────────────────────────

/**
 * createPdfGenerationAuditStore — factory mirroring
 * createLifecycleSnapshotStore's shape (persist/load/reset seam).
 *
 * @param storage Optional storage seam (tests inject an in-memory double;
 *                production wires this via configurePersistence() at app
 *                startup with expo-secure-store, mirroring App.tsx's other
 *                *_KEY wirings).
 */
export function createPdfGenerationAuditStore(storage?: PdfGenerationAuditStorage): PdfGenerationAuditStore {
  let _storage: PdfGenerationAuditStorage | undefined = storage;

  async function readAll(): Promise<PdfGenerationAuditRecord[]> {
    if (!_storage) return [];
    try {
      const json = await _storage.load();
      if (!json) return [];
      const parsed = JSON.parse(json);
      if (!Array.isArray(parsed)) return [];
      return parsed as PdfGenerationAuditRecord[];
    } catch {
      // Fail-closed on a corrupt blob — treat as no history rather than crash.
      return [];
    }
  }

  return {
    configurePersistence(s: PdfGenerationAuditStorage): void {
      _storage = s;
    },

    async appendRecord(input: PdfGenerationAuditInput): Promise<void> {
      if (!_storage) return; // best-effort — no storage configured yet.
      const existing = await readAll();
      const record: PdfGenerationAuditRecord = { id: generateId(), ...input };
      const next = [...existing, record];
      try {
        await _storage.save(JSON.stringify(next));
      } catch {
        // Best-effort — a failed audit write must never block/fail the PDF
        // build itself (the report is the mother's own data; the audit
        // trail is a compliance safety net, not a user-facing gate).
      }
    },

    async getAllRecords(): Promise<PdfGenerationAuditRecord[]> {
      return readAll();
    },

    async reset(): Promise<void> {
      if (!_storage) return;
      await _storage.remove();
    },
  };
}

/** Module-level singleton — configured from App.tsx at startup (mirrors lifecycleSnapshotStore). */
export const pdfGenerationAuditStore = createPdfGenerationAuditStore();
