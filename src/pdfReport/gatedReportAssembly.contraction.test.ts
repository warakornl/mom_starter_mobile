/**
 * gatedReportAssembly.contraction.test.ts — TDD (written BEFORE implementation),
 * TASK #133 / #123 Phase 3.
 *
 * Proves the contraction `note` field routes through the EXISTING
 * sensitive_lab_results double-gate reader (buildGatedDoctorReportInput /
 * gatedReportAssembly.ts) — the SAME choke-point kick-count/self-log/
 * medication already use — and NOT a new gate. This is exactly the
 * "green-tests-can-hide-a-shell" trap named in the task: a naive
 * implementation could add a parallel, unwired, or weaker gate for
 * contraction notes that LOOKS gated in isolation but never actually
 * excludes-at-source. The spy assertions below prove the REAL reader
 * function is never called when its gating scope is excluded — not just
 * that a flag exists somewhere unused.
 *
 * Behavior spec §7.2 (CC-2, mirror on-device-pdf §12) — exclude-at-source:
 *   numeric/descriptive contraction fields  -> general_health + pdf_egress
 *   free-text contraction `note`            -> sensitive_lab_results DOUBLE-GATE
 *     (persistent consent AND per-report includeSensitiveNotes toggle)
 */

import {
  buildGatedDoctorReportInput,
  type GatedReportStoreReaders,
} from './gatedReportAssembly';
import type { ScopeReader, PdfConsentScope } from './consentScopeGate';

const profile = { edd: '2026-10-15', gestationalWeek: 37, lifecycle: 'pregnant' as const };

function granted(...scopes: PdfConsentScope[]): ScopeReader {
  const set = new Set(scopes);
  return (s) => set.has(s);
}

const SECRET_CONTRACTION_NOTE = 'contraction-note-CONFIDENTIAL-XYZ';

const rawContractionEvents = [
  {
    id: 'ce-1',
    startedAt: '2026-08-20T09:15',
    endedAt: '2026-08-20T09:17',
    durationSeconds: 120,
    entryMode: 'timed' as const,
    gestationalWeekAtStart: 37,
    note: SECRET_CONTRACTION_NOTE,
  },
];

/** Store readers where every getter is a jest.fn() spy — used to assert "never called". */
function makeSpyReaders(overrides: Partial<GatedReportStoreReaders> = {}): GatedReportStoreReaders {
  return {
    getKickSessions: jest.fn(() => []),
    getAppointments: jest.fn(() => []),
    getSelfLogs: jest.fn(() => []),
    getMedicationPlans: jest.fn(() => []),
    getMedicationLogs: jest.fn(() => []),
    getContractionEvents: jest.fn(() => []),
    ...overrides,
  };
}

describe('buildGatedDoctorReportInput — contraction events wired through the EXISTING double-gate (§7.2)', () => {
  it('general_health EXCLUDED -> getContractionEvents is NEVER called (exclude-at-source, whole-scope)', () => {
    const readers = makeSpyReaders({ getContractionEvents: jest.fn(() => rawContractionEvents) });
    const scopeReader = granted('pdf_egress'); // general_health absent
    const { input } = buildGatedDoctorReportInput({
      readers,
      scopeReader,
      profile,
      dateFrom: '2026-08-01',
      dateTo: '2026-08-31',
      reportDate: '2026-08-20',
      locale: 'th',
    });
    expect(readers.getContractionEvents).not.toHaveBeenCalled();
    expect(input.contractionEvents).toEqual([]);
  });

  it('general_health GRANTED -> getContractionEvents IS called (structured fields needed)', () => {
    const readers = makeSpyReaders({ getContractionEvents: jest.fn(() => rawContractionEvents) });
    const scopeReader = granted('pdf_egress', 'general_health');
    const { input } = buildGatedDoctorReportInput({
      readers,
      scopeReader,
      profile,
      dateFrom: '2026-08-01',
      dateTo: '2026-08-31',
      reportDate: '2026-08-20',
      locale: 'th',
    });
    expect(readers.getContractionEvents).toHaveBeenCalledTimes(1);
    expect(input.contractionEvents).toHaveLength(1);
    // numeric/descriptive fields present
    expect(input.contractionEvents?.[0]?.durationSeconds).toBe(120);
    expect(input.contractionEvents?.[0]?.gestationalWeekAtStart).toBe(37);
  });

  it('general_health granted, sensitive_lab_results EXCLUDED -> event IS included but note is stripped to null (never decoded)', () => {
    const readers = makeSpyReaders({ getContractionEvents: jest.fn(() => rawContractionEvents) });
    const scopeReader = granted('pdf_egress', 'general_health'); // sensitive_lab_results absent
    const { input } = buildGatedDoctorReportInput({
      readers,
      scopeReader,
      profile,
      dateFrom: '2026-08-01',
      dateTo: '2026-08-31',
      reportDate: '2026-08-20',
      locale: 'th',
    });
    expect(readers.getContractionEvents).toHaveBeenCalledTimes(1);
    expect(input.contractionEvents?.[0]?.note).toBeNull();
    // Fail-on-revert proof: the secret string must not appear ANYWHERE in the
    // gated input (not just the note field) when the gate excludes it.
    expect(JSON.stringify(input)).not.toContain(SECRET_CONTRACTION_NOTE);
  });

  it('general_health + sensitive_lab_results BOTH granted -> note is included verbatim', () => {
    const readers = makeSpyReaders({ getContractionEvents: jest.fn(() => rawContractionEvents) });
    const scopeReader = granted('pdf_egress', 'general_health', 'sensitive_lab_results');
    const { input } = buildGatedDoctorReportInput({
      readers,
      scopeReader,
      profile,
      dateFrom: '2026-08-01',
      dateTo: '2026-08-31',
      reportDate: '2026-08-20',
      locale: 'th',
    });
    expect(input.contractionEvents?.[0]?.note).toBe(SECRET_CONTRACTION_NOTE);
  });

  it('sensitive_lab_results granted but general_health EXCLUDED -> STILL excluded (general_health gates the whole record, no partial leak)', () => {
    const readers = makeSpyReaders({ getContractionEvents: jest.fn(() => rawContractionEvents) });
    const scopeReader = granted('pdf_egress', 'sensitive_lab_results'); // general_health absent
    const { input } = buildGatedDoctorReportInput({
      readers,
      scopeReader,
      profile,
      dateFrom: '2026-08-01',
      dateTo: '2026-08-31',
      reportDate: '2026-08-20',
      locale: 'th',
    });
    expect(readers.getContractionEvents).not.toHaveBeenCalled();
    expect(input.contractionEvents).toEqual([]);
  });

  it('unreadable consent (reader throws for general_health) -> excluded, never queried, never crashes (fail-closed)', () => {
    const readers = makeSpyReaders({ getContractionEvents: jest.fn(() => rawContractionEvents) });
    const scopeReader: ScopeReader = (s) => {
      if (s === 'general_health') throw new Error('secure-store decrypt failed');
      return true;
    };
    expect(() =>
      buildGatedDoctorReportInput({
        readers,
        scopeReader,
        profile,
        dateFrom: '2026-08-01',
        dateTo: '2026-08-31',
        reportDate: '2026-08-20',
        locale: 'th',
      }),
    ).not.toThrow();
    expect(readers.getContractionEvents).not.toHaveBeenCalled();
  });

  it('includedScopes is unaffected by contraction wiring — still reflects only the real granted scopes', () => {
    const readers = makeSpyReaders({ getContractionEvents: jest.fn(() => rawContractionEvents) });
    const scopeReader = granted('pdf_egress', 'general_health');
    const { includedScopes } = buildGatedDoctorReportInput({
      readers,
      scopeReader,
      profile,
      dateFrom: '2026-08-01',
      dateTo: '2026-08-31',
      reportDate: '2026-08-20',
      locale: 'th',
    });
    expect([...includedScopes].sort()).toEqual(['general_health', 'pdf_egress'].sort());
  });
});
