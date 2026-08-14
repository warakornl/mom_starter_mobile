/**
 * pdfGenerationAudit — unit tests (TDD, written BEFORE implementation).
 *
 * Compliance: docs/compliance/on-device-pdf-doctor-pdpa.md §3 (mobile-local
 * -only, metadata-only, mandatory for prod). Boundary rule from
 * pdf-doctor-stepup-behavior.md §5/§7 (C-5, AC-21): audit row exists iff
 * GENERATING was entered AND reached the assembly step.
 */

import {
  createPdfGenerationAuditStore,
  type PdfGenerationAuditRecord,
  type PdfGenerationAuditStorage,
} from './pdfGenerationAudit';

function makeInMemoryStorage(): PdfGenerationAuditStorage & { raw: () => string | null } {
  let value: string | null = null;
  return {
    async save(json: string) { value = json; },
    async load() { return value; },
    async remove() { value = null; },
    raw: () => value,
  };
}

describe('pdfGenerationAudit — metadata-only fields, no health payload', () => {
  it('appendRecord writes ONLY the 7 metadata fields (§3.2)', async () => {
    const storage = makeInMemoryStorage();
    const store = createPdfGenerationAuditStore(storage);
    await store.appendRecord({
      generatedAt: '2026-08-14T10:00:00.000Z',
      rangeFrom: '2026-04-01',
      rangeTo: '2026-07-31',
      status: 'generated',
      includedScopes: ['general_health', 'infant_feeding'],
      consentSnapshotVersion: 'v3',
    });
    const records = await store.getAllRecords();
    expect(records).toHaveLength(1);
    const rec = records[0];
    expect(Object.keys(rec).sort()).toEqual(
      ['id', 'generatedAt', 'rangeFrom', 'rangeTo', 'status', 'includedScopes', 'consentSnapshotVersion'].sort(),
    );
  });

  it('each record gets a generated id', async () => {
    const storage = makeInMemoryStorage();
    const store = createPdfGenerationAuditStore(storage);
    await store.appendRecord({
      generatedAt: '2026-08-14T10:00:00.000Z',
      rangeFrom: '2026-04-01',
      rangeTo: '2026-07-31',
      status: 'empty',
      includedScopes: [],
      consentSnapshotVersion: 'v3',
    });
    const [rec] = await store.getAllRecords();
    expect(typeof rec.id).toBe('string');
    expect(rec.id.length).toBeGreaterThan(0);
  });

  it('supports status=failed rows', async () => {
    const storage = makeInMemoryStorage();
    const store = createPdfGenerationAuditStore(storage);
    await store.appendRecord({
      generatedAt: '2026-08-14T10:00:00.000Z',
      rangeFrom: '2026-04-01',
      rangeTo: '2026-07-31',
      status: 'failed',
      includedScopes: ['general_health'],
      consentSnapshotVersion: 'v3',
    });
    const [rec] = await store.getAllRecords();
    expect(rec.status).toBe('failed');
  });

  it('never includes a health VALUE field — TypeScript shape enforced (structural test)', async () => {
    const storage = makeInMemoryStorage();
    const store = createPdfGenerationAuditStore(storage);
    const input = {
      generatedAt: '2026-08-14T10:00:00.000Z',
      rangeFrom: '2026-04-01',
      rangeTo: '2026-07-31',
      status: 'generated' as const,
      includedScopes: ['general_health'],
      consentSnapshotVersion: 'v3',
    };
    await store.appendRecord(input);
    const json = storage.raw();
    expect(json).not.toBeNull();
    // Sanity: no plausible health-value keys ever appear in the persisted blob.
    expect(json).not.toMatch(/medicationName|labResult|bloodPressure|note/i);
  });
});

describe('pdfGenerationAudit — persistence + posture', () => {
  it('persists across store instances via the same storage seam', async () => {
    const storage = makeInMemoryStorage();
    const store1 = createPdfGenerationAuditStore(storage);
    await store1.appendRecord({
      generatedAt: '2026-08-14T10:00:00.000Z',
      rangeFrom: '2026-04-01',
      rangeTo: '2026-07-31',
      status: 'generated',
      includedScopes: ['general_health'],
      consentSnapshotVersion: 'v3',
    });
    const store2 = createPdfGenerationAuditStore(storage);
    const records = await store2.getAllRecords();
    expect(records).toHaveLength(1);
  });

  it('appends multiple records without clobbering prior ones', async () => {
    const storage = makeInMemoryStorage();
    const store = createPdfGenerationAuditStore(storage);
    await store.appendRecord({
      generatedAt: '2026-08-14T10:00:00.000Z',
      rangeFrom: '2026-04-01',
      rangeTo: '2026-07-31',
      status: 'generated',
      includedScopes: [],
      consentSnapshotVersion: 'v3',
    });
    await store.appendRecord({
      generatedAt: '2026-08-14T11:00:00.000Z',
      rangeFrom: '2026-05-01',
      rangeTo: '2026-07-31',
      status: 'failed',
      includedScopes: [],
      consentSnapshotVersion: 'v3',
    });
    const records = await store.getAllRecords();
    expect(records).toHaveLength(2);
  });

  it('reset() wipes ALL records (logout-wipe posture, §3.2)', async () => {
    const storage = makeInMemoryStorage();
    const store = createPdfGenerationAuditStore(storage);
    await store.appendRecord({
      generatedAt: '2026-08-14T10:00:00.000Z',
      rangeFrom: '2026-04-01',
      rangeTo: '2026-07-31',
      status: 'generated',
      includedScopes: [],
      consentSnapshotVersion: 'v3',
    });
    await store.reset();
    const records = await store.getAllRecords();
    expect(records).toHaveLength(0);
    expect(storage.raw()).toBeNull();
  });

  it('getAllRecords() with no storage configured returns empty array (fail-closed, not throw)', async () => {
    const store = createPdfGenerationAuditStore();
    const records = await store.getAllRecords();
    expect(records).toEqual([]);
  });

  it('appendRecord with no storage configured does not throw (best-effort)', async () => {
    const store = createPdfGenerationAuditStore();
    await expect(
      store.appendRecord({
        generatedAt: '2026-08-14T10:00:00.000Z',
        rangeFrom: '2026-04-01',
        rangeTo: '2026-07-31',
        status: 'generated',
        includedScopes: [],
        consentSnapshotVersion: 'v3',
      }),
    ).resolves.not.toThrow();
  });

  it('a corrupt persisted blob is treated as no records (fail-closed on read)', async () => {
    let raw: string | null = 'not-json{{{';
    const storage: PdfGenerationAuditStorage = {
      save: async (json) => { raw = json; },
      load: async () => raw,
      remove: async () => { raw = null; },
    };
    const store = createPdfGenerationAuditStore(storage);
    const records = await store.getAllRecords();
    expect(records).toEqual([]);
  });
});
