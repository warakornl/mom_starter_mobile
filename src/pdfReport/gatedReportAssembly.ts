/**
 * gatedReportAssembly — the exclude-at-source (C2) choke-point between raw
 * health stores and buildDoctorReportHtml (Task #94, compliance BLOCKER fix).
 *
 * THE BUG THIS MODULE FIXES: previously DoctorPdfScreen's assembleReportHtml
 * queried + decoded ALL health stores unconditionally, gated only by the
 * single pdf_egress master consent — the other 4 scopes (general_health,
 * sensitive_lab_results, infant_feeding, child_health) were never checked,
 * so an un-consented scope's data still reached the doctor PDF.
 *
 * Fix shape (compliance ruling §2 C1/C2, behavior spec §5 ordering):
 *   for each scope: evaluate consentScopeGate BEFORE touching its store.
 *   EXCLUDED -> the store getter is never called, nothing is decoded, and
 *   nothing is placed in the DoctorReportInput passed to the assembler
 *   (never CSS-hidden — the excluded value must never be materialized at
 *   all, per compliance §2's explicit prohibition on render-then-hide).
 *
 * Scope -> content mapping (pdf-doctor-ui.md §0/§2):
 *   general_health         — medication (plans+logs), kick-counts,
 *                             appointments, self-log records (structured
 *                             numeric fields always; see sensitive_lab_results
 *                             below for the free-text fields within these
 *                             same records), contraction events (TASK #133 —
 *                             behavior spec §7.2: numeric/descriptive fields
 *                             general_health-gated, free-text `note`
 *                             ADDITIONALLY sensitive_lab_results-gated —
 *                             routed through THIS SAME choke-point, not a
 *                             new gate)
 *   sensitive_lab_results   — ALL free-text notes across every category:
 *                             self-log valueText (symptom/swelling/lochia)
 *                             + self-log note + medication log note. This is
 *                             independent of general_health: a structured
 *                             self-log/medication row can be included while
 *                             its note/valueText is stripped.
 *   infant_feeding          — feeding data. FLAGGED: this app does not yet
 *                             assemble any FeedingSession data into the
 *                             doctor PDF (no store call exists for it in
 *                             DoctorPdfScreen today) — the scope is included
 *                             in evaluateAllScopeGates for C3 parity /
 *                             forward-compat but is a no-op here.
 *   child_health            — baby-consultation data. Same FLAGGED no-op
 *                             note as infant_feeding — not yet assembled.
 *   pdf_egress               — master on/off gate. This module does NOT
 *                             re-check it (the caller — DoctorPdfScreen via
 *                             consentGate.ts/decidePdfEgressAction — already
 *                             gates calling this function at all on
 *                             pdf_egress being granted). It IS still
 *                             evaluated here so `includedScopes` correctly
 *                             reports it for the audit record.
 *
 * Pure with respect to I/O: store access happens only through the injected
 * `readers` (GatedReportStoreReaders) — this module never imports a store
 * module directly, so it is fully unit-testable (spies prove exclude-at-
 * source) without React Native or the real stores.
 */

import type { Locale } from '../auth/types';
import type { ChecklistItemCategory, SelfLogMetricType } from '../sync/syncTypes';
import {
  evaluateAllScopeGates,
  includedScopeNames,
  type ScopeReader,
  type PdfConsentScope,
} from './consentScopeGate';
import { decodeFieldFromBase64 } from '../capture/captureScreenLogic';
import type {
  DoctorReportInput,
  ReportProfile,
  ReportSelfLog,
  ReportMedicationPlan,
  ReportMedicationLog,
  ReportContractionEvent,
} from './doctorReportAssembler';

// ─── Raw (base64-encoded) store record shapes consumed here ───────────────────
// Mirrors the shapes DoctorPdfScreen.tsx currently reads from the sync stores.

export interface RawKickSession {
  id: string;
  startedAt: string;
  endedAt?: string | null;
  movementCount: number;
  durationSeconds?: number | null;
  gestationalWeekAtStart?: number | null;
  note?: string | null;
}

export interface RawAppointment {
  id: string;
  title: string;
  scheduledAt?: string | null;
  done: boolean;
  category: ChecklistItemCategory;
  note?: string | null;
}

export interface RawSelfLog {
  id: string;
  loggedAt: string;
  metricType: SelfLogMetricType;
  valueNumeric?: string | null; // base64
  valueNumericSecondary?: string | null; // base64
  valueText?: string | null; // base64 — free-text, sensitive_lab_results-gated
  unit?: string | null;
  note?: string | null; // base64 — free-text, sensitive_lab_results-gated
}

export interface RawMedicationPlan {
  id: string;
  name?: string | null; // base64
  dose?: string | null; // base64
  scheduleRule?: unknown;
  active: boolean;
  deletedAt?: string | null;
}

export interface RawMedicationLog {
  id: string;
  medicationPlanId?: string | null;
  occurrenceTime: string;
  status: 'taken' | 'missed';
  note?: string | null; // base64 — free-text, sensitive_lab_results-gated
}

/**
 * RawContractionEvent — TASK #133 (#123 Phase 3). Note field is FREE-TEXT
 * plaintext here (contractionSyncStore's LOCAL view already carries
 * plaintext, mirroring RawKickSession.note — NOT base64, unlike self-log/
 * medication fields which are decoded from base64 in this module).
 */
export interface RawContractionEvent {
  id: string;
  startedAt: string;
  endedAt?: string | null;
  durationSeconds?: number | null;
  entryMode: 'timed' | 'manual';
  gestationalWeekAtStart?: number | null;
  note?: string | null; // plaintext — free-text, sensitive_lab_results-gated
}

/**
 * Injectable store-reader seam. Production wiring (DoctorPdfScreen.tsx)
 * passes thin closures over the real sync stores; tests inject jest.fn()
 * spies to prove exclude-at-source (a getter must NEVER be called when its
 * gating scope is excluded).
 */
export interface GatedReportStoreReaders {
  getKickSessions: () => RawKickSession[];
  getAppointments: () => RawAppointment[];
  getSelfLogs: () => RawSelfLog[];
  getMedicationPlans: () => RawMedicationPlan[];
  getMedicationLogs: () => RawMedicationLog[];
  /**
   * TASK #133: reads the contraction_events store. Called ONLY when
   * general_health resolves 'include' (exclude-at-source, mirrors
   * getKickSessions 1:1). The free-text `note` field is additionally gated
   * by sensitive_lab_results inside buildGatedDoctorReportInput below —
   * this reader itself is not consent-aware, matching every other reader
   * in this seam.
   */
  getContractionEvents: () => RawContractionEvent[];
}

export interface BuildGatedDoctorReportInputParams {
  readers: GatedReportStoreReaders;
  /** Typically a thin wrapper over consentStore.isGranted. May throw — fail-closed. */
  scopeReader: ScopeReader;
  profile: ReportProfile;
  dateFrom: string;
  dateTo: string;
  reportDate: string;
  locale: Locale;
}

export interface BuildGatedDoctorReportInputResult {
  /** Ready to pass directly to buildDoctorReportHtml. */
  input: DoctorReportInput;
  /** The REAL scopes that passed the gate — for the audit record (task #94 item 3). */
  includedScopes: PdfConsentScope[];
}

// ─── Main entry point ──────────────────────────────────────────────────────────

/**
 * buildGatedDoctorReportInput — evaluates all 5 scope gates FIRST, then
 * queries ONLY the stores whose gating scope passed (exclude-at-source, C2),
 * decodes ONLY the fields whose gating scope passed, and returns the
 * DoctorReportInput + the real includedScopes list.
 *
 * Ordering note (behavior spec §5): this function must only ever be invoked
 * from inside GENERATING, after step-up has resolved 'authenticated' — that
 * invariant is enforced by the CALLER (runGatedPdfBuild's assembler
 * callback), not here; this module has no lifecycle awareness of its own.
 */
export function buildGatedDoctorReportInput(
  params: BuildGatedDoctorReportInputParams,
): BuildGatedDoctorReportInputResult {
  const { readers, scopeReader, profile, dateFrom, dateTo, reportDate, locale } = params;

  const gates = evaluateAllScopeGates(scopeReader);
  const includedScopes = includedScopeNames(gates);

  const generalHealthIncluded = gates.general_health === 'include';
  const sensitiveNotesIncluded = gates.sensitive_lab_results === 'include';

  // ── Exclude-at-source: general_health gates whether these stores are
  //    queried AT ALL. When excluded, the getters are never called — no
  //    query, no decode, no placement in the input (C2). ──────────────────
  const kickSessions = generalHealthIncluded
    ? readers.getKickSessions().map((s) => ({
        id: s.id,
        startedAt: s.startedAt,
        endedAt: s.endedAt ?? null,
        movementCount: s.movementCount,
        durationSeconds: s.durationSeconds ?? null,
        gestationalWeekAtStart: s.gestationalWeekAtStart ?? null,
        note: s.note ?? null,
      }))
    : [];

  const appointments = generalHealthIncluded
    ? readers.getAppointments().map((c) => ({
        id: c.id,
        title: c.title,
        scheduledAt: c.scheduledAt ?? null,
        done: c.done,
        category: c.category,
        note: c.note ?? null,
      }))
    : [];

  // Self-logs: structured numeric fields are general_health-gated (the
  // WHOLE record is excluded-at-source when general_health is absent — no
  // partial "numeric only" leak). valueText and note are ADDITIONALLY
  // gated by sensitive_lab_results (independent of general_health) — when
  // that scope is excluded, only those two fields are stripped to null
  // (never decoded), the rest of the record is unaffected.
  const selfLogs: ReportSelfLog[] = generalHealthIncluded
    ? readers.getSelfLogs().map((s) => ({
        id: s.id,
        loggedAt: s.loggedAt,
        metricType: s.metricType,
        valueNumeric: decodeFieldFromBase64(s.valueNumeric),
        valueNumericSecondary: decodeFieldFromBase64(s.valueNumericSecondary),
        valueText: sensitiveNotesIncluded ? decodeFieldFromBase64(s.valueText) : null,
        unit: s.unit ?? null,
        note: sensitiveNotesIncluded ? decodeFieldFromBase64(s.note) : null,
      }))
    : [];

  const medicationPlans: ReportMedicationPlan[] = generalHealthIncluded
    ? readers.getMedicationPlans().map((p) => ({
        id: p.id,
        name: decodeFieldFromBase64(p.name) ?? '',
        dose: decodeFieldFromBase64(p.dose),
        scheduleRule: p.scheduleRule as ReportMedicationPlan['scheduleRule'],
        active: p.active,
        deletedAt: p.deletedAt ?? null,
      }))
    : [];

  const medicationLogs: ReportMedicationLog[] = generalHealthIncluded
    ? readers.getMedicationLogs().map((l) => ({
        id: l.id,
        medicationPlanId: l.medicationPlanId ?? null,
        occurrenceTime: l.occurrenceTime,
        status: l.status,
        note: sensitiveNotesIncluded ? decodeFieldFromBase64(l.note) : null,
      }))
    : [];

  // Contraction events (TASK #133, behavior spec §7.2): numeric/descriptive
  // fields are general_health-gated (whole-record exclude-at-source, mirrors
  // kickSessions above 1:1 — same choke-point, same pattern, NOT a new gate).
  // The free-text `note` is ADDITIONALLY gated by sensitive_lab_results,
  // independent of general_health — when that scope is excluded, only the
  // note is stripped to null (never placed in the input), the rest of the
  // record is unaffected. note is already plaintext on this LOCAL read seam
  // (mirrors RawKickSession.note — no base64 decode needed here).
  const contractionEvents: ReportContractionEvent[] = generalHealthIncluded
    ? readers.getContractionEvents().map((e) => ({
        id: e.id,
        startedAt: e.startedAt,
        endedAt: e.endedAt ?? null,
        durationSeconds: e.durationSeconds ?? null,
        gestationalWeekAtStart: e.gestationalWeekAtStart ?? null,
        note: sensitiveNotesIncluded ? (e.note ?? null) : null,
      }))
    : [];

  const input: DoctorReportInput = {
    profile,
    kickSessions,
    appointments,
    selfLogs,
    medicationPlans,
    medicationLogs,
    contractionEvents,
    dateFrom,
    dateTo,
    reportDate,
    locale,
    includeSensitiveNotes: sensitiveNotesIncluded,
  };

  return { input, includedScopes };
}
