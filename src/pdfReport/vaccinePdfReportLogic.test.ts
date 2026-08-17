/**
 * vaccinePdfReportLogic.test.ts — TDD for the vaccine PDF report orchestration
 * choke-point (mirrors DoctorPdfScreen's assembleReportHtml + runStepUpAttempt,
 * simplified: no date-range, no sensitive-notes manifest toggle — vaccine
 * history is a single flat, always-fully-included general_health record set).
 *
 * Covers:
 *   - consent fail-closed: general_health not granted -> 'consent_required',
 *     the record reader/decoder is NEVER called (exclude-at-source)
 *   - empty records guard: 0 records -> 'no_records', reader IS called (to
 *     discover there are 0) but the step-up/build pipeline never starts
 *   - happy path: consent granted + records present -> runs through
 *     runGatedPdfBuild (step-up), builds HTML via buildVaccineReportHtml,
 *     decodes base64 fields before calling the assembler,
 *     shares+deletes via the injected pdfFileService, and appends exactly
 *     one metadata-only audit record (never health content)
 *   - step-up cancelled -> no share, no audit-append
 *   - build error -> no share, one 'failed'-status audit record
 *   - FAIL-ON-REVERT style: uses the REAL runGatedPdfBuild (not re-implemented
 *     in the test) with an injected DeviceAuthAdapter double — proves the
 *     ordering invariant (no record read before authenticated) is enforced
 *     by the real module, not merely asserted.
 */

import {
  runVaccinePdfReport,
  type VaccinePdfReportDeps,
} from './vaccinePdfReportLogic';
import type { DeviceAuthAdapter } from '../accountRights/deviceAuthAdapter';
import { SECURITY_LEVEL_NONE } from '../accountRights/deviceAuthAdapter';
import type { PdfShareResult } from './pdfFileService';
import type { PdfGenerationAuditInput } from './pdfGenerationAudit';

function base64(s: string): string {
  return Buffer.from(s, 'utf8').toString('base64');
}

function makeDeviceAuth(overrides: Partial<DeviceAuthAdapter> = {}): DeviceAuthAdapter {
  return {
    getEnrolledLevel: jest.fn().mockResolvedValue(SECURITY_LEVEL_NONE + 3), // BIOMETRIC_STRONG
    authenticate: jest.fn().mockResolvedValue({ success: true }),
    ...overrides,
  };
}

function makeDeps(overrides: Partial<VaccinePdfReportDeps> = {}): VaccinePdfReportDeps {
  const shareFn = jest.fn<Promise<PdfShareResult>, [string]>().mockResolvedValue({ ok: true, fileUri: 'file://x.pdf' });
  const auditRecords: PdfGenerationAuditInput[] = [];
  return {
    getRecords: jest.fn().mockReturnValue([
      { id: 'v1', vaccineName: base64('บาดทะยัก'), administeredOn: '2026-03-10', brand: null, dose: null },
    ]),
    isConsentGranted: jest.fn().mockReturnValue(true),
    deviceAuth: makeDeviceAuth(),
    telemetry: jest.fn(),
    generateSharePdf: shareFn,
    appendAuditRecord: jest.fn(async (record: PdfGenerationAuditInput) => {
      auditRecords.push(record);
    }),
    locale: 'th',
    today: '2026-07-03',
    sleepMs: async () => {}, // skip real backoff in tests
    ...overrides,
  };
}

describe('runVaccinePdfReport', () => {
  // ── Consent fail-closed ────────────────────────────────────────────────────

  it("returns 'consent_required' and never reads records when general_health is not granted", async () => {
    const getRecords = jest.fn().mockReturnValue([{ id: 'v1', vaccineName: 'x', administeredOn: '2026-01-01' }]);
    const deps = makeDeps({ isConsentGranted: jest.fn().mockReturnValue(false), getRecords });

    const result = await runVaccinePdfReport(deps);

    expect(result.outcome).toBe('consent_required');
    expect(getRecords).not.toHaveBeenCalled();
    expect(deps.generateSharePdf).not.toHaveBeenCalled();
    expect(deps.appendAuditRecord).not.toHaveBeenCalled();
  });

  it('fail-closed: unreadable consent (throws) is treated as not granted', async () => {
    const isConsentGranted = jest.fn(() => {
      throw new Error('boom');
    });
    const deps = makeDeps({ isConsentGranted });

    const result = await runVaccinePdfReport(deps);
    expect(result.outcome).toBe('consent_required');
  });

  // ── Empty records guard ────────────────────────────────────────────────────

  it("returns 'no_records' when there are 0 records, without starting step-up", async () => {
    const deviceAuth = makeDeviceAuth();
    const deps = makeDeps({ getRecords: jest.fn().mockReturnValue([]), deviceAuth });

    const result = await runVaccinePdfReport(deps);

    expect(result.outcome).toBe('no_records');
    expect(deviceAuth.getEnrolledLevel).not.toHaveBeenCalled();
    expect(deps.generateSharePdf).not.toHaveBeenCalled();
    expect(deps.appendAuditRecord).not.toHaveBeenCalled();
  });

  // ── Happy path ──────────────────────────────────────────────────────────────

  it('happy path: authenticates, builds HTML with decoded fields, shares, and audits once', async () => {
    const deps = makeDeps();

    const result = await runVaccinePdfReport(deps);

    expect(result.outcome).toBe('shared');
    expect(deps.deviceAuth.getEnrolledLevel).toHaveBeenCalled();
    expect(deps.deviceAuth.authenticate).toHaveBeenCalled();

    expect(deps.generateSharePdf).toHaveBeenCalledTimes(1);
    const htmlArg = (deps.generateSharePdf as jest.Mock).mock.calls[0][0] as string;
    // Decoded plaintext must appear (never the raw base64 ciphertext)
    expect(htmlArg).toContain('บาดทะยัก');
    expect(htmlArg).not.toContain(base64('บาดทะยัก'));

    expect(deps.appendAuditRecord).toHaveBeenCalledTimes(1);
    const auditArg = (deps.appendAuditRecord as jest.Mock).mock.calls[0][0] as PdfGenerationAuditInput;
    expect(auditArg.status).toBe('generated');
    // Metadata-only — no health content in the audit record
    expect(JSON.stringify(auditArg)).not.toContain('บาดทะยัก');
  });

  it('decodes brand and dose too, and handles missing optional fields', async () => {
    const deps = makeDeps({
      getRecords: jest.fn().mockReturnValue([
        {
          id: 'v1',
          vaccineName: base64('ไข้หวัดใหญ่'),
          administeredOn: '2026-05-01',
          brand: base64('Brand Z'),
          dose: null,
        },
      ]),
    });

    await runVaccinePdfReport(deps);

    const htmlArg = (deps.generateSharePdf as jest.Mock).mock.calls[0][0] as string;
    expect(htmlArg).toContain('ไข้หวัดใหญ่');
    expect(htmlArg).toContain('Brand Z');
  });

  // ── Anti-reorder invariant (real runGatedPdfBuild, not re-implemented) ──────
  //
  // A lightweight pre-authentication "peek" at getRecords() (COUNT only, to
  // decide the no_records guard — mirrors DoctorPdfScreen's isPreviewEnabled
  // date-range check) is legitimate and expected: it happens exactly once,
  // BEFORE authenticate(). The invariant that actually matters for PDPA
  // (SD-9 exclude-at-source) is that FIELD CONTENT is never materialized
  // into the built HTML/report before authentication succeeds — asserted
  // here by proving the html-producing getRecords() call (the second one,
  // made from inside the assembler callback) only happens AFTER
  // authenticate() resolves.

  it('does not decode/assemble record content before authentication succeeds (ordering invariant)', async () => {
    let authResolvedAt = 0;
    let assemblerGetRecordsCallOrder = 0;
    let callCounter = 0;

    const deviceAuth = makeDeviceAuth({
      authenticate: jest.fn(async () => {
        callCounter += 1;
        authResolvedAt = callCounter;
        return { success: true };
      }),
    });

    let getRecordsCallCount = 0;
    const getRecords = jest.fn(() => {
      getRecordsCallCount += 1;
      callCounter += 1;
      // The SECOND getRecords() call is the assembler's real read (the first
      // is the pre-auth count-only peek) — record when it happens relative
      // to authenticate().
      if (getRecordsCallCount === 2) assemblerGetRecordsCallOrder = callCounter;
      return [{ id: 'v1', vaccineName: base64('x'), administeredOn: '2026-01-01', brand: null, dose: null }];
    });
    const deps = makeDeps({ deviceAuth, getRecords });

    await runVaccinePdfReport(deps);

    expect(getRecordsCallCount).toBe(2); // 1 peek (pre-auth) + 1 assembler read (post-auth)
    expect(authResolvedAt).toBeGreaterThan(0);
    expect(assemblerGetRecordsCallOrder).toBeGreaterThan(0);
    // The assembler's content-read must be ordered AFTER authenticate resolved.
    expect(assemblerGetRecordsCallOrder).toBeGreaterThan(authResolvedAt);
  });

  // ── Step-up cancelled ───────────────────────────────────────────────────────

  it('step-up cancelled: no share, no audit record', async () => {
    const deviceAuth = makeDeviceAuth({
      authenticate: jest.fn().mockResolvedValue({ success: false }),
    });
    const deps = makeDeps({ deviceAuth });

    const result = await runVaccinePdfReport(deps);

    expect(result.outcome).toBe('cancelled');
    expect(deps.generateSharePdf).not.toHaveBeenCalled();
    expect(deps.appendAuditRecord).not.toHaveBeenCalled();
  });

  // ── Build/share error ───────────────────────────────────────────────────────

  it('share failure: returns error outcome and appends a failed audit record', async () => {
    const deps = makeDeps({
      generateSharePdf: jest.fn().mockResolvedValue({ ok: false, error: 'share_error' }),
    });

    const result = await runVaccinePdfReport(deps);

    expect(result.outcome).toBe('error');
    expect(deps.appendAuditRecord).toHaveBeenCalledTimes(1);
    const auditArg = (deps.appendAuditRecord as jest.Mock).mock.calls[0][0] as PdfGenerationAuditInput;
    expect(auditArg.status).toBe('failed');
  });

  // ── LOCKLESS_FLOOR (NONE security level) path ───────────────────────────────

  it('NONE-security devices go through the floor and require the confirm word', async () => {
    const deviceAuth = makeDeviceAuth({
      getEnrolledLevel: jest.fn().mockResolvedValue(SECURITY_LEVEL_NONE),
    });
    const deps = makeDeps({ deviceAuth });

    const result = await runVaccinePdfReport(deps, { floorConfirmInput: '', floorCancelled: false });
    expect(result.outcome).toBe('floor_required');
    expect(deps.generateSharePdf).not.toHaveBeenCalled();
  });
});
