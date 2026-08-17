/**
 * vaccinePdfReportLogic — orchestration choke-point for the vaccine-history
 * PDF summary report. Mirrors DoctorPdfScreen's assembleReportHtml +
 * runStepUpAttempt, deliberately simplified:
 *
 *   - No date-range builder (vaccine history is a full, always-current list).
 *   - No sensitive-notes manifest toggle / two-factor gate — vaccine records
 *     have a SINGLE consent scope (general_health, whole-record) with no
 *     separate free-text field distinction like the doctor report's
 *     sensitive_lab_results.
 *   - No LOCKLESS_FLOOR/PROMPTING screen-phase state machine of its own —
 *     this module reuses the SAME `runPdfStepUpGate`/`runGatedPdfBuild`
 *     modules DoctorPdfScreen uses (via runGatedPdfBuild), so the anti-
 *     reorder guarantee (no health read before AUTHENTICATED) is enforced
 *     by the SAME tested code, not re-derived.
 *
 * Compliance posture (mirrors on-device-pdf-doctor-pdpa.md, applied 1:1):
 *   - Consent-gated on general_health, fail-closed (unreadable => excluded).
 *     The record reader/decoder is NEVER called unless consent is granted
 *     (exclude-at-source, C2) — checked BEFORE getRecords().
 *   - On-device generation only — no backend call anywhere in this module.
 *   - Uses the injected `generateSharePdf` (pdfFileService.generateSharePrint
 *     in production) for exclude-from-backup + delete-after-share.
 *   - Appends exactly one metadata-only pdfGenerationAudit record per
 *     attempt that reaches GENERATING (mirrors DoctorPdfScreen's C-5
 *     boundary) — NEVER includes vaccineName/brand/dose.
 *   - Step-up: reuses pdfStepUpGate/pdfStepUpOrdering UNCHANGED (see the
 *     rn-mobile-dev report for the explicit judgment-call rationale on
 *     applying the SAME step-up posture to this lower-sensitivity report).
 *
 * Security: NEVER log vaccineName/brand/dose or any decoded value.
 */

import type { Locale } from '../auth/types';
import type { DeviceAuthAdapter } from '../accountRights/deviceAuthAdapter';
import { createRealDeviceAuthAdapter } from '../accountRights/deviceAuthAdapter';
import { decodeFieldFromBase64 } from '../capture/captureScreenLogic';
import { localCivilToday } from '../pregnancy/gestationalAge';
import { vaccineRecordSyncStore } from '../vaccine/vaccineRecordSyncStore';
import { consentStore } from '../consent/consentStore';
import {
  buildVaccineReportHtml,
  type VaccineReportRecord,
} from './vaccineReportAssembler';
import { runGatedPdfBuild } from './pdfStepUpOrdering';
import { createProductionPdfFileService, type PdfShareResult } from './pdfFileService';
import { pdfGenerationAuditStore, type PdfGenerationAuditInput } from './pdfGenerationAudit';
import type { PdfStepUpDegradeTelemetryData } from './pdfStepUpGate';
import type { SupportedLocale } from './pdfStepUpConfirmWord';

// ─── Input record shape (encoded — as read from vaccineRecordSyncStore) ──────

/** Minimal shape this module needs from a VaccineRecord (avoids a store import). */
export interface EncodedVaccineRecord {
  id: string;
  /** Opaque base64 ciphertext. */
  vaccineName: string;
  administeredOn: string;
  /** Opaque base64 ciphertext, or null/undefined. */
  brand?: string | null;
  /** Opaque base64 ciphertext, or null/undefined. */
  dose?: string | null;
}

// ─── Outcome ──────────────────────────────────────────────────────────────────

export type VaccinePdfReportOutcome =
  | { outcome: 'consent_required' }
  | { outcome: 'no_records' }
  | { outcome: 'cancelled' }
  | { outcome: 'floor_required' }
  | { outcome: 'error'; reason: string }
  | { outcome: 'shared'; fileUri: string };

// ─── Deps ─────────────────────────────────────────────────────────────────────

export interface VaccinePdfReportDeps {
  /** Reads live (non-tombstoned) vaccine records. NOT called unless consent is granted. */
  getRecords: () => EncodedVaccineRecord[];
  /**
   * Fail-closed general_health consent read. Any throw is treated as NOT
   * granted by this module's own try/catch (defense-in-depth alongside
   * whatever fail-closed behavior the caller's consentStore already has).
   */
  isConsentGranted: () => boolean;
  deviceAuth: DeviceAuthAdapter;
  telemetry: (event: string, data: PdfStepUpDegradeTelemetryData) => void;
  /** Injected — production wires pdfFileService.generateSharePrint. */
  generateSharePdf: (html: string) => Promise<PdfShareResult>;
  /** Injected — production wires pdfGenerationAuditStore.appendRecord. */
  appendAuditRecord: (input: PdfGenerationAuditInput) => Promise<void>;
  locale: Locale;
  /** Civil "YYYY-MM-DD" — stamped as the report's generated-on date. */
  today: string;
  /** Injectable sleep for the step-up retry backoff (tests skip real time). */
  sleepMs?: (ms: number) => Promise<void>;
  promptMessage?: string;
}

export interface VaccinePdfReportFloorArgs {
  floorConfirmInput?: string;
  floorLocale?: SupportedLocale;
  floorCancelled?: boolean;
}

// ─── Orchestration ────────────────────────────────────────────────────────────

/**
 * runVaccinePdfReport — one attempt: consent check -> empty-records guard ->
 * step-up (runGatedPdfBuild) -> assemble+decode -> share -> best-effort
 * delete (handled inside generateSharePdf) -> audit.
 *
 * Ordering invariant: getRecords()/decode only happens inside the assembler
 * callback passed to runGatedPdfBuild, which — per pdfStepUpOrdering.ts —
 * is invoked ONLY after step-up resolves 'authenticated'. This function
 * itself does not call getRecords() until AFTER the empty-check below,
 * which is a lightweight peek needed to decide 'no_records' vs starting
 * step-up at all (mirrors DoctorPdfScreen's isPreviewEnabled precondition,
 * just evaluated here instead of at the button level since this module
 * owns the whole attempt).
 */
export async function runVaccinePdfReport(
  deps: VaccinePdfReportDeps,
  floorArgs: VaccinePdfReportFloorArgs = {},
): Promise<VaccinePdfReportOutcome> {
  const {
    getRecords,
    isConsentGranted,
    deviceAuth,
    telemetry,
    generateSharePdf,
    appendAuditRecord,
    locale,
    today,
    sleepMs,
    promptMessage,
  } = deps;

  // ── 1. Consent fail-closed (exclude-at-source, C2) ─────────────────────────
  let consentGranted: boolean;
  try {
    consentGranted = isConsentGranted() === true;
  } catch {
    consentGranted = false; // fail-CLOSED — unreadable => not granted
  }
  if (!consentGranted) {
    return { outcome: 'consent_required' };
  }

  // ── 2. Empty-records guard (cheap peek — no decode yet) ─────────────────────
  // Reading record COUNT (not content) before step-up is analogous to
  // DoctorPdfScreen's Preview-button isPreviewEnabled check — no *_cipher
  // field is decoded here, only the array length is inspected.
  const peek = getRecords();
  if (peek.length === 0) {
    return { outcome: 'no_records' };
  }

  // ── 3. Step-up + gated assembly (SAME choke-point as DoctorPdfScreen) ──────
  const buildResult = await runGatedPdfBuild<string>({
    deviceAuth,
    telemetry,
    promptMessage,
    sleepMs,
    floorConfirmInput: floorArgs.floorConfirmInput,
    floorLocale: floorArgs.floorLocale ?? (locale as SupportedLocale),
    floorCancelled: floorArgs.floorCancelled,
    assembler: async () => {
      // Health-data read + decode happens ONLY here — after 'authenticated'.
      const records = getRecords();
      const decoded: VaccineReportRecord[] = records.map((r) => ({
        id: r.id,
        vaccineName: decodeFieldFromBase64(r.vaccineName) ?? '',
        administeredOn: r.administeredOn,
        brand: r.brand ? decodeFieldFromBase64(r.brand) : null,
        dose: r.dose ? decodeFieldFromBase64(r.dose) : null,
      }));
      return buildVaccineReportHtml({ records: decoded, generatedOn: today, locale });
    },
  });

  if (buildResult.outcome === 'cancelled') {
    return { outcome: 'cancelled' };
  }
  if (buildResult.outcome === 'floor_required') {
    return { outcome: 'floor_required' };
  }
  if (buildResult.outcome === 'error') {
    void appendAuditRecord({
      generatedAt: new Date().toISOString(),
      rangeFrom: today,
      rangeTo: today,
      status: 'failed',
      includedScopes: ['general_health'],
      consentSnapshotVersion: 'n/a',
    });
    return { outcome: 'error', reason: buildResult.reason };
  }

  // 'generated' — share + delete-after-share (handled inside generateSharePdf)
  const html = buildResult.value;
  const shareResult = await generateSharePdf(html);

  if (!shareResult.ok) {
    void appendAuditRecord({
      generatedAt: new Date().toISOString(),
      rangeFrom: today,
      rangeTo: today,
      status: 'failed',
      includedScopes: ['general_health'],
      consentSnapshotVersion: 'n/a',
    });
    return { outcome: 'error', reason: shareResult.error };
  }

  void appendAuditRecord({
    generatedAt: new Date().toISOString(),
    rangeFrom: today,
    rangeTo: today,
    status: html.length > 0 ? 'generated' : 'empty',
    includedScopes: ['general_health'],
    consentSnapshotVersion: 'n/a',
  });

  return { outcome: 'shared', fileUri: shareResult.fileUri };
}

// ─── Production wiring ─────────────────────────────────────────────────────────

/**
 * Lazy production PDF file service singleton — mirrors DoctorPdfScreen.tsx's
 * own `getPdfFileService()` (dynamic-require-backed, must not construct at
 * module-eval time / import time in Jest).
 */
let _fileSvc: ReturnType<typeof createProductionPdfFileService> | null = null;
function getPdfFileService() {
  if (!_fileSvc) _fileSvc = createProductionPdfFileService();
  return _fileSvc;
}

let _deviceAuth: DeviceAuthAdapter | null = null;
function getDeviceAuth(): DeviceAuthAdapter {
  if (!_deviceAuth) _deviceAuth = createRealDeviceAuthAdapter();
  return _deviceAuth;
}

/**
 * No-op telemetry sink for the THROW-degrade signal — mirrors
 * DoctorPdfScreen.tsx's `pdfStepUpTelemetry` (no analytics wiring exists yet
 * for step-up events in this codebase; safe boundary a caller can later
 * route to a real sink without touching pdfStepUpGate.ts).
 */
function noopTelemetry(): void {
  // Intentionally a no-op — see doc comment above.
}

/**
 * runVaccinePdfReportProduction — the real, fully-wired attempt: reads
 * vaccineRecordSyncStore + consentStore, uses the real biometric adapter,
 * real expo-print/expo-sharing/expo-file-system (via pdfFileService), and
 * the real persisted pdfGenerationAuditStore. This is the ONLY function
 * VaccinePdfScreen's production wrapper should call — tests exercise
 * runVaccinePdfReport directly with injected doubles instead.
 */
export function runVaccinePdfReportProduction(
  locale: Locale,
  floorArgs?: VaccinePdfReportFloorArgs,
): Promise<VaccinePdfReportOutcome> {
  return runVaccinePdfReport(
    {
      getRecords: () => vaccineRecordSyncStore.getRecords(),
      isConsentGranted: () => consentStore.isGranted('general_health'),
      deviceAuth: getDeviceAuth(),
      telemetry: noopTelemetry,
      generateSharePdf: (html: string) => getPdfFileService().generateSharePrint(html),
      appendAuditRecord: (input: PdfGenerationAuditInput) => pdfGenerationAuditStore.appendRecord(input),
      locale,
      today: localCivilToday(),
    },
    floorArgs,
  );
}
