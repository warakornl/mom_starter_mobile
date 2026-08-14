/**
 * gatedReportAssembly.test.ts — TDD (written BEFORE implementation) for
 * Task #94 (compliance BLOCKER): the 5-scope fail-CLOSED + exclude-at-source
 * gate applied BEFORE data reaches buildDoctorReportHtml.
 *
 * THE CORE BUG under test (compliance ruling C1/C2, ม.22/ม.26):
 *   Previously `assembleReportHtml` in DoctorPdfScreen.tsx queried + decoded
 *   ALL health stores unconditionally (only the pdf_egress master gate was
 *   checked) — an un-consented scope's data still reached the doctor PDF.
 *
 * This module (`buildGatedDoctorReportInput`) is the new choke-point: it is
 * handed the raw store getters (injectable — no store imports here, pure)
 * plus a ScopeReader, and returns exactly the DoctorReportInput that should
 * be passed to buildDoctorReportHtml — with excluded scopes' data NEVER
 * queried (exclude-at-source, C2) and NEVER decoded.
 *
 * Scope -> content mapping (pdf-doctor-ui.md §0/§2, verified against spec):
 *   general_health        — medication (name/dose/status), kick-counts,
 *                            appointments, self-log NUMERIC values
 *   sensitive_lab_results  — ALL free-text notes (self-log valueText/note,
 *                            medication log note) — independent of
 *                            general_health; a note can be excluded even
 *                            when the structured value is included
 *   infant_feeding          — not yet assembled by this app (no-op today,
 *                            included for forward-compat / C3 parity)
 *   child_health            — not yet assembled by this app (same)
 *   pdf_egress              — master gate; caller must ALSO check this
 *                            (unchanged, consentGate.ts) before calling
 *                            this function at all
 */

import {
  buildGatedDoctorReportInput,
  type GatedReportStoreReaders,
} from './gatedReportAssembly';
import type { ScopeReader, PdfConsentScope } from './consentScopeGate';
import { buildDoctorReportHtml } from './doctorReportAssembler';

const profile = { edd: '2026-10-15', gestationalWeek: 28, lifecycle: 'pregnant' as const };

function granted(...scopes: PdfConsentScope[]): ScopeReader {
  const set = new Set(scopes);
  return (s) => set.has(s);
}

/** Store readers where every getter is a jest.fn() spy — used to assert "never called". */
function makeSpyReaders(overrides: Partial<GatedReportStoreReaders> = {}): GatedReportStoreReaders {
  return {
    getKickSessions: jest.fn(() => []),
    getAppointments: jest.fn(() => []),
    getSelfLogs: jest.fn(() => []),
    getMedicationPlans: jest.fn(() => []),
    getMedicationLogs: jest.fn(() => []),
    // TASK #133: contraction reader added to the seam — default spy here so
    // pre-existing tests in this file (which predate contraction logging)
    // keep working unchanged; contraction-specific gating is covered in
    // gatedReportAssembly.contraction.test.ts.
    getContractionEvents: jest.fn(() => []),
    ...overrides,
  };
}

describe('buildGatedDoctorReportInput — exclude-at-source (C2): excluded scope stores are NEVER queried', () => {
  it('general_health EXCLUDED -> kick/appointment/selfLog/medication getters are never called', () => {
    const readers = makeSpyReaders();
    const scopeReader = granted('pdf_egress'); // general_health absent
    buildGatedDoctorReportInput({
      readers,
      scopeReader,
      profile,
      dateFrom: '2026-07-01',
      dateTo: '2026-07-31',
      reportDate: '2026-07-15',
      locale: 'th',
    });
    expect(readers.getKickSessions).not.toHaveBeenCalled();
    expect(readers.getAppointments).not.toHaveBeenCalled();
    expect(readers.getSelfLogs).not.toHaveBeenCalled();
    expect(readers.getMedicationPlans).not.toHaveBeenCalled();
    expect(readers.getMedicationLogs).not.toHaveBeenCalled();
  });

  it('general_health GRANTED -> the structured-data getters ARE called', () => {
    const readers = makeSpyReaders();
    const scopeReader = granted('pdf_egress', 'general_health');
    buildGatedDoctorReportInput({
      readers,
      scopeReader,
      profile,
      dateFrom: '2026-07-01',
      dateTo: '2026-07-31',
      reportDate: '2026-07-15',
      locale: 'th',
    });
    expect(readers.getKickSessions).toHaveBeenCalledTimes(1);
    expect(readers.getAppointments).toHaveBeenCalledTimes(1);
    expect(readers.getSelfLogs).toHaveBeenCalledTimes(1);
    expect(readers.getMedicationPlans).toHaveBeenCalledTimes(1);
    expect(readers.getMedicationLogs).toHaveBeenCalledTimes(1);
  });

  it('absent consent (no reader entry / undefined) behaves identically to explicit false — fail-closed', () => {
    const readers = makeSpyReaders();
    const scopeReader: ScopeReader = () => undefined; // simulates "no record"
    const result = buildGatedDoctorReportInput({
      readers,
      scopeReader,
      profile,
      dateFrom: '2026-07-01',
      dateTo: '2026-07-31',
      reportDate: '2026-07-15',
      locale: 'th',
    });
    expect(readers.getKickSessions).not.toHaveBeenCalled();
    expect(result.input.kickSessions).toEqual([]);
  });

  it('unreadable consent (reader throws for general_health) -> excluded, never queried, never crashes', () => {
    const readers = makeSpyReaders();
    const scopeReader: ScopeReader = (s) => {
      if (s === 'general_health') throw new Error('secure-store decrypt failed');
      return true;
    };
    expect(() =>
      buildGatedDoctorReportInput({
        readers,
        scopeReader,
        profile,
        dateFrom: '2026-07-01',
        dateTo: '2026-07-31',
        reportDate: '2026-07-15',
        locale: 'th',
      }),
    ).not.toThrow();
    expect(readers.getKickSessions).not.toHaveBeenCalled();
  });
});

describe('buildGatedDoctorReportInput — sensitive_lab_results gates free-text independently of general_health', () => {
  const selfLogWithNote = [
    {
      id: 'sl1',
      loggedAt: '2026-07-05T09:00',
      metricType: 'weight' as const,
      valueNumeric: 'MTIz', // base64 for a numeric-ish value
      valueNumericSecondary: null,
      valueText: null,
      unit: 'kg',
      note: 'c29tZSBzZW5zaXRpdmUgbm90ZQ==', // base64 "some sensitive note"
    },
  ];

  it('general_health granted, sensitive_lab_results EXCLUDED -> selfLog getter IS called (structured values needed) but decoded note is stripped to null', () => {
    const readers = makeSpyReaders({ getSelfLogs: jest.fn(() => selfLogWithNote) });
    const scopeReader = granted('pdf_egress', 'general_health'); // sensitive_lab_results absent
    const { input } = buildGatedDoctorReportInput({
      readers,
      scopeReader,
      profile,
      dateFrom: '2026-07-01',
      dateTo: '2026-07-31',
      reportDate: '2026-07-15',
      locale: 'th',
    });
    expect(readers.getSelfLogs).toHaveBeenCalledTimes(1);
    expect(input.includeSensitiveNotes).toBe(false);
    // The note field itself must never carry decoded plaintext when the scope is excluded.
    expect(input.selfLogs?.[0]?.note).toBeNull();
  });

  it('general_health + sensitive_lab_results both granted -> includeSensitiveNotes=true and note is decoded', () => {
    const readers = makeSpyReaders({ getSelfLogs: jest.fn(() => selfLogWithNote) });
    const scopeReader = granted('pdf_egress', 'general_health', 'sensitive_lab_results');
    const { input } = buildGatedDoctorReportInput({
      readers,
      scopeReader,
      profile,
      dateFrom: '2026-07-01',
      dateTo: '2026-07-31',
      reportDate: '2026-07-15',
      locale: 'th',
    });
    expect(input.includeSensitiveNotes).toBe(true);
    expect(input.selfLogs?.[0]?.note).toBe('some sensitive note');
  });
});

describe('buildGatedDoctorReportInput — includedScopes reflects exactly what passed the gate (task #94 item 3)', () => {
  it('returns the real included scope list, not a hardcoded []', () => {
    const readers = makeSpyReaders();
    const scopeReader = granted('pdf_egress', 'general_health');
    const { includedScopes } = buildGatedDoctorReportInput({
      readers,
      scopeReader,
      profile,
      dateFrom: '2026-07-01',
      dateTo: '2026-07-31',
      reportDate: '2026-07-15',
      locale: 'th',
    });
    expect([...includedScopes].sort()).toEqual(['general_health', 'pdf_egress'].sort());
  });

  it('all scopes granted -> includedScopes has all 5', () => {
    const readers = makeSpyReaders();
    const scopeReader: ScopeReader = () => true;
    const { includedScopes } = buildGatedDoctorReportInput({
      readers,
      scopeReader,
      profile,
      dateFrom: '2026-07-01',
      dateTo: '2026-07-31',
      reportDate: '2026-07-15',
      locale: 'th',
    });
    expect(includedScopes).toHaveLength(5);
  });

  it('no scopes granted -> includedScopes is empty', () => {
    const readers = makeSpyReaders();
    const scopeReader: ScopeReader = () => false;
    const { includedScopes } = buildGatedDoctorReportInput({
      readers,
      scopeReader,
      profile,
      dateFrom: '2026-07-01',
      dateTo: '2026-07-31',
      reportDate: '2026-07-15',
      locale: 'th',
    });
    expect(includedScopes).toEqual([]);
  });
});

describe('End-to-end text-extraction proof — an EXCLUDED scope value never appears in the assembled HTML/PDF text (C2, C3)', () => {
  const SECRET_NOTE = 'HIV-positive-lab-result-XYZ-CONFIDENTIAL';
  const encodeBase64 = (s: string) => Buffer.from(s, 'utf8').toString('base64');

  const selfLogsWithSecret = [
    {
      id: 'sl-secret',
      loggedAt: '2026-07-05T09:00',
      metricType: 'symptom' as const,
      valueNumeric: null,
      valueNumericSecondary: null,
      valueText: encodeBase64(SECRET_NOTE),
      unit: null,
      note: null,
    },
  ];

  it('sensitive_lab_results EXCLUDED -> the secret valueText never appears anywhere in the built HTML', () => {
    const readers = makeSpyReaders({ getSelfLogs: jest.fn(() => selfLogsWithSecret) });
    const scopeReader = granted('pdf_egress', 'general_health'); // sensitive_lab_results absent
    const { input } = buildGatedDoctorReportInput({
      readers,
      scopeReader,
      profile,
      dateFrom: '2026-07-01',
      dateTo: '2026-07-31',
      reportDate: '2026-07-15',
      locale: 'th',
    });
    const html = buildDoctorReportHtml(input);
    expect(html).not.toContain(SECRET_NOTE);
  });

  it('sensitive_lab_results GRANTED -> the value DOES appear (positive control, proves the test itself is meaningful)', () => {
    const readers = makeSpyReaders({ getSelfLogs: jest.fn(() => selfLogsWithSecret) });
    const scopeReader = granted('pdf_egress', 'general_health', 'sensitive_lab_results');
    const { input } = buildGatedDoctorReportInput({
      readers,
      scopeReader,
      profile,
      dateFrom: '2026-07-01',
      dateTo: '2026-07-31',
      reportDate: '2026-07-15',
      locale: 'th',
    });
    const html = buildDoctorReportHtml(input);
    expect(html).toContain(SECRET_NOTE);
  });

  it('general_health EXCLUDED entirely -> no self-log/medication/kick/appointment content appears (whole-scope exclusion)', () => {
    const readers = makeSpyReaders({
      getSelfLogs: jest.fn(() => selfLogsWithSecret),
      getKickSessions: jest.fn(() => [
        { id: 'k1', startedAt: '2026-07-05T09:00', endedAt: null, movementCount: 999, durationSeconds: null, gestationalWeekAtStart: null, note: null },
      ]),
    });
    const scopeReader = granted('pdf_egress', 'sensitive_lab_results'); // general_health absent
    const { input } = buildGatedDoctorReportInput({
      readers,
      scopeReader,
      profile,
      dateFrom: '2026-07-01',
      dateTo: '2026-07-31',
      reportDate: '2026-07-15',
      locale: 'th',
    });
    const html = buildDoctorReportHtml(input);
    // Neither the secret note nor the distinctive kick-count value should appear —
    // the whole general_health-gated data set was never queried.
    expect(html).not.toContain(SECRET_NOTE);
    expect(html).not.toContain('999');
    expect(readers.getKickSessions).not.toHaveBeenCalled();
    expect(readers.getSelfLogs).not.toHaveBeenCalled();
  });
});
