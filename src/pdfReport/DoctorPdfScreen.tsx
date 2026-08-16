/**
 * DoctorPdfScreen — Builder → Preview → Share screen for the doctor PDF.
 *
 * Spec ref: pdf-doctor-ui.md §1–§5, §6, §7
 *
 * Three phases:
 *   Builder   — date-range picker (presets) + manifest + "where it goes" block + Preview button
 *   Preview   — React Native component render of the same sections/disclaimer (faithful to PDF)
 *               + Print / Share / Save File action buttons
 *   Generating / Error — inline states with spinner / retry
 *
 * Consent gates:
 *   pdf_egress — required before generating. JIT sheet shown if not granted.
 *                On decline the blocked view shows a re-arm affordance (spec §4).
 *
 * Data minimization (spec §2, PDPA SD-9):
 *   Only data within the selected [dateFrom, dateTo] range reaches the assembler.
 *   The assembler is called ONLY when decidePdfEgressAction returns 'generate'.
 *
 * Preview implementation:
 *   Renders the report sections as React Native ScrollView components (no WebView
 *   required). The Print button calls expo-print's printAsync({ html }) which on
 *   iOS opens the native print dialog (faithful HTML preview). On Android, the share
 *   sheet provides the native PDF viewer.
 *
 *   Task #101 fix (consent-scope consistency): the ONLY health-data source for
 *   the preview is `builderState.gatedInput` — the SAME consent-scope-gated
 *   DoctorReportInput (from buildGatedDoctorReportInput) that produced
 *   `generatedHtml`. ReportPreview and its sub-sections never read a sync
 *   store or decode base64 directly; they render verbatim from gatedInput.
 *   This guarantees a scope excluded from the PDF (e.g. general_health
 *   withdrawn) is also excluded from the on-screen preview — single source
 *   of truth, preview == PDF.
 *
 * PDPA / Security:
 *   - No health data in route params (PDPA SD-9).
 *   - The health-data-reading assembler (assembleReportHtml) reads module-level
 *     sync stores ONLY inside buildGatedDoctorReportInput, ONLY for scopes that
 *     passed the 5-scope consent gate (exclude-at-source, C2) — see
 *     gatedReportAssembly.ts. The preview never reads a store directly.
 *   - No auth tokens in the PDF or in any log call.
 *   - Share is explicit and per-act (not auto-upload).
 *
 * testIDs (v2: preset chips replaced by month picker fields per §8A.2):
 *   pdf-screen-builder              — builder phase container
 *   pdf-screen-month-from          — "Month from" touchable picker field (v2)
 *   pdf-screen-month-to            — "Month to" touchable picker field (v2)
 *   pdf-screen-preview-btn         — Preview button
 *   pdf-screen-generating           — generating spinner container
 *   pdf-screen-preview              — preview phase container
 *   pdf-screen-share-btn            — Share button in preview
 *   pdf-screen-print-btn            — Print button in preview
 *   pdf-screen-back-btn             — Back to builder from preview
 *   pdf-screen-error                — error state container
 *   pdf-screen-retry-btn            — Retry button in error state
 *   pdf-screen-consent-blocked      — consent-blocked container
 *   pdf-screen-rearm-btn            — re-arm button in blocked state
 */

import React, { useState, useCallback, useEffect, useRef } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  ScrollView,
  ActivityIndicator,
  StyleSheet,
  SafeAreaView,
  Modal,
  AppState,
  AccessibilityInfo,
  type AppStateStatus,
} from 'react-native';
import { SvgXml } from 'react-native-svg';

import { useT } from '../i18n/LanguageContext';
import type { Locale } from '../auth/types';
import type { TokenStorage } from '../auth/tokenStorage';
import { useTheme, type ThemeTokens } from '../theme/ThemeContext';
import { JitConsentSheet } from '../consent/JitConsentSheet';
import { useJitConsent } from '../consent/useJitConsent';
import { localCivilToday } from '../pregnancy/gestationalAge';
import { kickCountSyncStore } from '../kickCount/kickCountSyncStore';
import { calendarSyncStore } from '../sync/calendarSyncStore';
import { selfLogSyncStore } from '../selfLog/selfLogSyncStore';
import { medicationPlanSyncStore } from '../medication/medicationPlanSyncStore';
import { medicationLogSyncStore } from '../medication/medicationLogSyncStore';
import { contractionSyncStore } from '../contractions/contractionSyncStore';
import { computeAdherence } from './medicationAdherence';
import { consentStore } from '../consent/consentStore';
import type { ConsentType } from '../consent/types';
import type { PdfConsentScope } from './consentScopeGate';
import { buildGatedDoctorReportInput } from './gatedReportAssembly';
import {
  buildDoctorReportHtml,
  LABELS,
  isWithinRange,
  formatDateTime,
  type DoctorReportInput,
} from './doctorReportAssembler';
import { kickCountChartSvg } from './reportCharts';
import { createProductionPdfFileService } from './pdfFileService';
import {
  decidePdfEgressAction,
  applyRearm as applyGateRearm,
  initialPdfEgressGateState,
  type PdfEgressGateState,
} from './consentGate';
import {
  builderPhaseInitial,
  applyMonthFromChanged,
  applyMonthToChanged,
  isDateRangeValid,
  applyGeneratingStarted,
  applyPreviewReady,
  applyPreviewError,
  applyBackToBuilder,
  applyStepUpPrompting,
  applyStepUpFloorShown,
  applyFloorInputChanged,
  applyStepUpCancelled,
  applySensitiveNotesToggled,
  type BuilderPhaseState,
} from './DoctorPdfScreenLogic';
import type { ReportProfile } from './doctorReportAssembler';
import { formatYearMonth } from './monthYearFormatter';
import { TH_MONTHS_SHORT, EN_MONTHS_SHORT } from '../i18n/thaiDate';
import { runGatedPdfBuild, type GatedBuildState } from './pdfStepUpOrdering';
import { createRealDeviceAuthAdapter } from '../accountRights/deviceAuthAdapter';
import { matchesPdfStepUpConfirmWord } from './pdfStepUpConfirmWord';
import { pdfGenerationAuditStore } from './pdfGenerationAudit';
import {
  createStepUpAuthorization,
  consumeAuthorization,
  invalidateAuthorization,
  type StepUpAuthorization,
} from './pdfStepUpSession';

// ─── Lazy production PDF file service singleton ───────────────────────────────

let _fileSvc: ReturnType<typeof createProductionPdfFileService> | null = null;
function getPdfFileService() {
  if (!_fileSvc) _fileSvc = createProductionPdfFileService();
  return _fileSvc;
}

let _deviceAuth: ReturnType<typeof createRealDeviceAuthAdapter> | null = null;
function getDeviceAuth() {
  if (!_deviceAuth) _deviceAuth = createRealDeviceAuthAdapter();
  return _deviceAuth;
}

/**
 * Metadata-only telemetry sink for the THROW-degrade signal (§2.3). No
 * analytics wiring exists yet in this codebase for step-up events — this is
 * a safe no-op boundary the caller can later route to a real sink without
 * touching pdfStepUpGate.ts. NEVER logs error message content, PII, or
 * health data (payload shape is enforced by PdfStepUpDegradeTelemetryData).
 */
function pdfStepUpTelemetry(): void {
  // Intentionally a no-op today — see doc comment above.
}

// ─── Props ────────────────────────────────────────────────────────────────────

export interface DoctorPdfScreenProps {
  /** Secure token storage — for JIT consent POST. */
  tokenStorage: TokenStorage;
  /** API base URL — for JIT consent POST. */
  apiBaseUrl: string;
  /** Pregnancy profile for the report header. Provided by the caller (HomeScreen snapshot). */
  profile: ReportProfile;
  /** Navigate back to the previous screen. */
  onBack: () => void;
}

// ─── Component ────────────────────────────────────────────────────────────────

export function DoctorPdfScreen({
  tokenStorage,
  apiBaseUrl,
  profile,
  onBack,
}: DoctorPdfScreenProps): React.JSX.Element {
  const { t, locale } = useT();
  const { t: theme } = useTheme();
  const styles = makeStyles(theme);
  const today = localCivilToday();

  // ── Builder state ──────────────────────────────────────────────────────────
  const [builderState, setBuilderState] = useState<BuilderPhaseState>(() =>
    builderPhaseInitial(today),
  );
  // Mirrors builderState for the AppState effect below, whose listener
  // closure (registered once on mount, empty dep array) would otherwise only
  // ever see the phase from the FIRST render — a ref always reads the LIVE
  // phase at the moment AppState fires (bug fix: OS Face ID sheet backgrounds
  // the app during stepup_prompting; see the effect for the full rationale).
  const builderStateRef = useRef(builderState);
  builderStateRef.current = builderState;

  // ── Gate state (session-level — persisted state is in consentStore) ────────
  const [gateState, setGateState] = useState<PdfEgressGateState>(initialPdfEgressGateState);

  // ── Month picker state (FIX 3: real month/year picker — §8A.2) ─────────────
  // pickerTarget: which field is being edited ('from' | 'to')
  // pickerYear/pickerMonth: the tentative selection inside the modal (1-indexed)
  type PickerTarget = 'from' | 'to';
  const [pickerVisible, setPickerVisible] = useState(false);
  const [pickerTarget, setPickerTarget] = useState<PickerTarget>('from');
  const [pickerYear, setPickerYear] = useState(0);
  const [pickerMonth, setPickerMonth] = useState(1); // 1-12

  function openPicker(target: PickerTarget): void {
    const src = target === 'from' ? builderState.monthFrom : builderState.monthTo;
    const [y, m] = src.split('-').map(Number);
    setPickerTarget(target);
    setPickerYear(y);
    setPickerMonth(m);
    setPickerVisible(true);
  }

  function confirmPicker(): void {
    const mm = pickerMonth < 10 ? `0${pickerMonth}` : `${pickerMonth}`;
    const yyyyMm = `${pickerYear}-${mm}`;
    if (pickerTarget === 'from') {
      setBuilderState((prev) => applyMonthFromChanged(prev, yyyyMm));
    } else {
      setBuilderState((prev) => applyMonthToChanged(prev, yyyyMm));
    }
    setPickerVisible(false);
  }

  // ── JIT consent hook ───────────────────────────────────────────────────────
  const jit = useJitConsent('pdf_egress', tokenStorage, apiBaseUrl);

  // Task #105 Phase 2 — the sensitive-notes manifest Toggle's own JIT hook
  // (behavior spec §1: reuses the EXISTING sensitive_lab_results consent
  // type, sheet, grant/decline handlers, and testIDs — same hook the screen
  // already uses for pdf_egress above; no new consent type, no new sheet).
  const sensitiveLabJit = useJitConsent('sensitive_lab_results', tokenStorage, apiBaseUrl);

  // Merge store-level consent into gate state on each render
  const currentGateState: PdfEgressGateState = {
    pdfEgressGranted: jit.gate === 'already_granted',
    declined: gateState.declined,
    generationError: builderState.generationError,
  };
  const gateAction = decidePdfEgressAction(currentGateState);

  // ── Step-up: single-flight guard + AUTHENTICATED invalidation (S-5/S-6) ────
  // A monotonically-increasing "attempt token": each tap of Preview starts a
  // new attempt; a stale attempt (superseded by background/nav-away/a newer
  // tap) checks its own token before committing state so it can never clobber
  // a later attempt (F-1/F-3 anti double-fire + S-6 background invalidation).
  const stepUpAttemptRef = useRef(0);
  const stepUpInFlightRef = useRef(false);

  // Task #94 item 4 (appsec F-1): the purpose-built pdfStepUpSession
  // StepUpAuthorization record (consume-once + timeout-invalidate,
  // pdfStepUpSession.ts) is now the SOURCE OF TRUTH for whether an
  // AUTHENTICATED authorization is still valid — it was previously fully
  // unit-tested in isolation but never wired into this screen (dead code).
  // Wiring it here means the tested single-use/invalidation semantics (S-6)
  // govern the real flow instead of being re-derived ad hoc by the
  // attempt-token counter alone; the attempt-token remains as the
  // superseded-resolution guard (F-1/F-3 double-fire protection), while
  // stepUpAuthRef tracks the AUTHENTICATED record itself.
  const stepUpAuthRef = useRef<StepUpAuthorization | null>(null);

  /**
   * readStepUpAuthRef — reads stepUpAuthRef.current through a function-call
   * boundary (TS narrowing workaround — see the call site in
   * runStepUpAttempt for the full explanation of why a plain property
   * access or local-variable copy is not sufficient here).
   */
  function readStepUpAuthRef(): StepUpAuthorization | null {
    return stepUpAuthRef.current;
  }

  // AC-7/AC-7b/AC-8 — background during PROMPTING/THROW-backoff/GENERATING
  // invalidates the in-flight attempt and returns to Builder (neutral cancel).
  //
  // AppState.currentState is typed as AppStateStatus but real RN test
  // environments (jest-expo's AppState mock — see
  // node_modules/react-native/jest/mocks/AppState.js) expose `currentState`
  // as a bare jest.fn(), not a string — calling .match() on it throws
  // (TypeError: appStateRef.current.match is not a function). This was
  // caught by a REAL-hooks RNTL test (doctorPdfStepUpBackground.rntl.test.tsx)
  // that this project's older useRef-stubbing motherRoom harness could never
  // have exercised (it replaces useRef/useEffect with no-op shims). Coerce
  // defensively with String(...) so this effect never throws regardless of
  // what shape AppState.currentState happens to be in a given environment.
  const appStateRef = useRef<string>(String(AppState.currentState ?? 'active'));
  useEffect(() => {
    const sub = AppState.addEventListener('change', (nextState: AppStateStatus) => {
      const nextStr = String(nextState);
      const wasBackground = /inactive|background/.test(appStateRef.current);
      if (wasBackground && nextStr === 'active') {
        // no-op on foreground — only backgrounding invalidates.
      } else if (
        /inactive|background/.test(nextStr) &&
        builderStateRef.current.phase !== 'stepup_prompting' &&
        (stepUpInFlightRef.current || builderStateRef.current.phase === 'stepup_floor')
      ) {
        // S-5/S-6: abandon the in-flight step-up/generate attempt.
        //
        // Bug fix (stuck-spinner-after-successful-FaceID): while the phase
        // is 'stepup_prompting', the OS biometric dialog itself owns the
        // foreground — PRESENTING it resigns this app active, firing
        // inactive/background here even though the user never left the app.
        // Treating that as an abandon raced the attempt token against
        // authenticate() resolving success moments later: the token was
        // already stale by the time GENERATING/the result tried to commit,
        // so the screen was left stuck on a spinner forever (no preview, no
        // error). During 'stepup_prompting' this block is skipped entirely
        // — a real user-abandon there is instead resolved by
        // pdfStepUpGate's own 'cancelled' outcome once authenticate() itself
        // reports failure/dismissal, which still cleanly returns to Builder.
        //
        // 'stepup_floor' and 'generating' are APP-owned UI (no OS dialog
        // covers the screen), so backgrounding there is a genuine user leave
        // and MUST still abandon (AC-8) — unchanged below.
        //
        // Hardening gap 2 (mobile-reviewer/appsec 🟡, flagged alongside
        // 27671d9): while the LOCKLESS_FLOOR sheet sits idle awaiting input,
        // stepUpInFlightRef.current is already false (no attempt is
        // in-flight — runStepUpAttempt already returned after driving the
        // gate to floor_required), so the original `stepUpInFlightRef.current
        // &&` guard never fired here and backgrounding on an idle floor
        // sheet silently did nothing. The floor exposes no health data
        // (the assembler only runs after the floor is confirmed), so this
        // was lower severity than gap 1, but should still abandon cleanly
        // for consistency — the OR clause above admits 'stepup_floor'
        // independent of the in-flight guard so this case now abandons too.
        stepUpAttemptRef.current += 1; // supersede any pending resolution
        stepUpInFlightRef.current = false;
        if (stepUpAuthRef.current) {
          // Real StepUpAuthorization invalidation (F-1 wiring): a no-op if
          // already consumed by a build that has since completed, but for
          // the AC-8 window (background mid-GENERATING, authorization
          // consumed but the assembler promise still in flight) this marks
          // the record invalidated so any later code path that checks
          // its invalidatedReason sees the true picture. The actual
          // discard-the-result behavior is enforced by the attempt-token
          // check in runStepUpAttempt's resolution handler below (the
          // authorization record complements, not replaces, that guard).
          stepUpAuthRef.current = invalidateAuthorization(stepUpAuthRef.current, 'background');
        }
        setBuilderState((prev) =>
          prev.phase === 'stepup_floor' || prev.phase === 'generating'
            ? applyStepUpCancelled(prev)
            : prev,
        );
      }
      appStateRef.current = nextStr;
    });
    return () => { sub.remove(); };
  }, []);

  // ── Task #94 (compliance BLOCKER C1/C2) — real scope reader + audit bookkeeping ──
  // consentStore.isGranted is ALREADY fail-closed (returns false for any
  // unknown/absent type — see consentStore.ts), which satisfies the
  // "absent/unreadable ⇒ exclude" half of C1. This thin wrapper additionally
  // catches any THROW from the store itself (e.g. a corrupt in-memory
  // record) so a read failure degrades to exclude rather than crashing the
  // whole build — evaluateScopeGate in consentScopeGate.ts also has its own
  // try/catch, so this is defense-in-depth, not the only guard.
  //
  // Task #105 Phase 2 (compliance §12 N1/N3, behavior spec §3/§3.1) — the
  // TWO-FACTOR AND for `sensitive_lab_results` ONLY: notes are included
  // iff BOTH (a) persistent consent is granted (read from the PERSISTED
  // consentStore — never an in-memory "just tapped" shortcut, §12 N1's
  // belt-and-suspenders requirement) AND (b) this build's per-report Toggle
  // (`builderState.includeSensitiveNotes`) is true. A false EITHER factor
  // must resolve `false` here so evaluateScopeGate (consentScopeGate.ts)
  // resolves 'exclude' and buildGatedDoctorReportInput never calls
  // decodeFieldFromBase64 on valueText/note — genuine exclude-at-source
  // (C2), enforced BEFORE any query/decrypt (§3.1 point 1). The other 4
  // scopes are UNCHANGED single-control reads (§3.1 point 3).
  //
  // Gate-ordering note (§3.1 binding): this reader only decides the
  // FIELD-level `sensitive_lab_results` gate. The PARENT record's
  // `general_health` gate is evaluated independently by
  // buildGatedDoctorReportInput (gatedReportAssembly.ts) and applies FIRST —
  // a general_health-excluded record is never queried at all, so this
  // scope's two-factor AND never even gets a field to decode in that case.
  // This function must never key note-decode on sensitive_lab_results alone.
  const readPdfScopeConsent = useCallback((scope: PdfConsentScope): boolean => {
    try {
      if (scope === 'sensitive_lab_results') {
        return (
          builderState.includeSensitiveNotes === true &&
          consentStore.isGranted('sensitive_lab_results') === true
        );
      }
      return consentStore.isGranted(scope as ConsentType);
    } catch {
      return false; // fail-CLOSED (C1) — unreadable ⇒ treated as not granted
    }
  }, [builderState.includeSensitiveNotes]);

  // Populated synchronously by assembleReportHtml on every attempt (the ONLY
  // writer); read by runStepUpAttempt right after the assembler settles to
  // populate the REAL PdfGenerationAudit.includedScopes (task #94 item 3 —
  // replaces the previous hardcoded `[]`). Never a health-VALUE — scope
  // names only, safe to keep in a ref (mirrors §3.2 audit posture).
  const lastIncludedScopesRef = useRef<PdfConsentScope[]>([]);

  /**
   * computeConsentSnapshotVersion — the REAL consent-text version used to
   * decide this attempt (task #94 item 3; replaces the previous hardcoded
   * 'v1'). Anchored to pdf_egress's latest known text version — pdf_egress
   * is the master gate every build already requires to be granted (§5 E-8),
   * so it is always present at the moment an audit row is written. Falls
   * back to 'unknown' only in the theoretical case getLatestVersion can't
   * resolve one (never blocks the build — the audit trail is a compliance
   * safety net, not a user-facing gate, mirroring pdfGenerationAudit.ts's
   * own best-effort posture).
   */
  const computeConsentSnapshotVersion = useCallback((): string => {
    return consentStore.getLatestVersion('pdf_egress' as ConsentType) ?? 'unknown';
  }, []);

  /**
   * assembleReportHtml — invoked ONLY by runGatedPdfBuild, ONLY after step-up.
   *
   * Task #101 fix: returns BOTH the generated html AND the gated
   * DoctorReportInput that produced it. The gated input is what
   * ReportPreview renders from (single source of truth, preview == PDF) —
   * it is stored in builderState.gatedInput by applyPreviewReady below.
   */
  const assembleReportHtml = useCallback((): Promise<{ html: string; input: DoctorReportInput }> => {
    const { dateFrom, dateTo } = builderState;

    // Task #94 core fix: evaluate the 5-scope fail-CLOSED + exclude-at-source
    // gate BEFORE any store is queried or any *_cipher/base64 field is
    // decoded. buildGatedDoctorReportInput only calls a given store's
    // getter when that store's gating scope resolved 'include' — an
    // excluded scope's data is never queried, never decoded, never placed
    // in the HTML (compliance ruling §2 C1/C2, ม.22 minimization).
    const { input, includedScopes } = buildGatedDoctorReportInput({
      readers: {
        getKickSessions: () => kickCountSyncStore.getActiveSessions(),
        getAppointments: () => calendarSyncStore.getActiveChecklistItems(),
        getSelfLogs: () => selfLogSyncStore.getSelfLogs(),
        getMedicationPlans: () => medicationPlanSyncStore.getPlans(),
        getMedicationLogs: () => medicationLogSyncStore.getLogs(),
        // TASK #133: routes through the SAME existing double-gate reader
        // (buildGatedDoctorReportInput) — general_health gates the whole
        // record, sensitive_lab_results additionally gates `note` — not a
        // new gate (contraction-logging-behavior.md §7.2).
        getContractionEvents: () => contractionSyncStore.getActiveEvents(),
      },
      scopeReader: readPdfScopeConsent,
      profile,
      dateFrom,
      dateTo,
      reportDate: today,
      locale,
    });

    lastIncludedScopesRef.current = includedScopes;

    const html = buildDoctorReportHtml(input);
    return Promise.resolve({ html, input });
  }, [builderState, profile, today, locale, readPdfScopeConsent]);

  /**
   * runStepUpAttempt — the single choke-point that drives ONE step-up + build
   * traversal (S-4: one call = one attempt). Called from the Preview tap AND
   * re-called with updated floor input/cancel on each floor interaction —
   * pdfStepUpGate.ts is stateless/pure, so this function re-invokes it fresh
   * each time with the CURRENT builderState's floor fields.
   *
   * Ordering invariant (AC-2): health-data access happens ONLY inside
   * assembleReportHtml, which is passed to runGatedPdfBuild as `assembler`
   * and is invoked by that function ONLY after the gate resolves
   * 'authenticated' — never called directly from this component.
   */
  const runStepUpAttempt = useCallback(
    async (floorInput?: string, floorCancelled?: boolean) => {
      if (stepUpInFlightRef.current) return; // F-1: single-flight guard
      stepUpInFlightRef.current = true;
      const myAttempt = ++stepUpAttemptRef.current;
      // A fresh attempt starts with no authorization; one is created the
      // instant the gate transitions to GENERATING (AUTHENTICATED consumed
      // immediately, mirroring §3's "same tick, no user step between").
      stepUpAuthRef.current = null;

      const result = await runGatedPdfBuild({
        deviceAuth: getDeviceAuth(),
        telemetry: pdfStepUpTelemetry,
        promptMessage: t('pdf.stepup.promptMessage'),
        floorConfirmInput: floorInput,
        floorLocale: builderState.floorBoundLocale ?? locale,
        floorCancelled,
        assembler: assembleReportHtml,
        onStateChange: (state: GatedBuildState) => {
          if (stepUpAttemptRef.current !== myAttempt) return; // superseded (background/new tap)
          if (state === 'PROBING') return; // no dedicated UI state for PROBING (fast, no health read)
          if (state === 'PROMPTING') {
            // Synchronous ref update (bug fix): the AppState effect's
            // abandon-guard reads builderStateRef.current at the exact
            // instant an inactive/background event fires, which can be
            // BEFORE React has committed this setBuilderState and re-run
            // the component body (where builderStateRef normally mirrors
            // builderState). Setting it here too, in the same tick as the
            // logical PROMPTING transition, closes that window so the OS
            // Face ID dialog (which can fire AppState synchronously inside
            // the native authenticate() call, before the next React commit)
            // is never mistaken for a real backgrounding.
            builderStateRef.current = { ...builderStateRef.current, phase: 'stepup_prompting' };
            setBuilderState((prev) => applyStepUpPrompting(prev));
          } else if (state === 'LOCKLESS_FLOOR') {
            setBuilderState((prev) =>
              prev.phase === 'stepup_floor' ? prev : applyStepUpFloorShown(prev, locale),
            );
          } else if (state === 'GENERATING') {
            // Same-tick ref update as PROMPTING above (bug fix) — GENERATING
            // is app-owned UI and MUST still abandon on a real background
            // (AC-8); keeping builderStateRef in sync at the exact instant
            // of this transition (not just on the next render) ensures the
            // AppState guard sees 'generating' (not a stale 'stepup_prompting')
            // if a background event races this same microtask window.
            builderStateRef.current = { ...builderStateRef.current, phase: 'generating' };

            // Hardening gap 1 — REVERTED (device regression, f4d1e31).
            //
            // f4d1e31 added a synchronous check here: if appStateRef.current
            // still read inactive/background at the exact PROMPTING->
            // GENERATING transition, abort the attempt instead of
            // committing to 'generating' — intended to stop health-data
            // assembly for a user who backgrounded the app while Face ID
            // was up but still authenticated (AC-8's intent).
            //
            // On a real device this broke EVERY successful Face ID unlock:
            // presenting the OS Face ID sheet fires inactive/background on
            // appStateRef (27671d9 already established this is NOT a real
            // abandon), and when the sheet is dismissed on success, the
            // AppState 'active' event is delivered ASYNCHRONOUSLY by the OS
            // — it is not guaranteed to arrive before authenticate()
            // resolves and this onStateChange('GENERATING') callback runs,
            // which happens synchronously in the same microtask
            // (pdfStepUpOrdering.ts:47-58 — 'GENERATING' is dispatched
            // immediately after the gate resolves 'authenticated', with no
            // await in between). So appStateRef.current was still stale at
            // 'inactive'/'background' at this exact instant on every real
            // device, and the check above wrongly aborted every legitimate
            // success — tap Preview -> Face ID -> authenticate -> silently
            // back to Builder, no preview, ever. Every pre-existing test in
            // this suite happened to fire an explicit 'active' AppState
            // event before resolving auth, which is why none of them caught
            // this in CI.
            //
            // appStateRef alone cannot reliably distinguish "the transient
            // Face-ID sheet dismissal, 'active' not yet delivered" from "a
            // real background that happens to still be in flight" — so this
            // synchronous abort has been removed rather than patched. Do
            // NOT re-add an appStateRef check at this transition.
            //
            // The genuine "user really backgrounded during GENERATING" case
            // remains covered by the AppState effect above (~line 296-360),
            // which fires on inactive/background while phase !==
            // 'stepup_prompting' and bumps the attempt token — that guard
            // is unaffected by this revert and still abandons a real
            // mid-GENERATING background.
            //
            // Residual 🟡 (pre-existing, tracked, NOT reintroduced here):
            // the assembler can still briefly decode health data in memory
            // while the app is backgrounded before an in-flight-abandon
            // discards the result (never displayed) — fixing that requires
            // moving the check into assembleReportHtml itself (aborting
            // before any store read), not a synchronous appStateRef check
            // at this transition.

            // Task #94 item 4 (F-1): create + immediately consume the real
            // StepUpAuthorization record (S-6 item 1 — consumption on entry
            // to GENERATING, same tick as AUTHENTICATED). invalidatedReason
            // is checked below when the result resolves; a background event
            // in between (handled by the AppState effect above) calls
            // invalidateAuthorization, which is a documented no-op on an
            // already-consumed record (pdfStepUpSession.ts) — the actual
            // discard-a-stale-result behavior is enforced by the myAttempt
            // token check immediately below, which the authorization record
            // corroborates rather than duplicates.
            stepUpAuthRef.current = consumeAuthorization(createStepUpAuthorization());
            setBuilderState((prev) => applyGeneratingStarted(prev));
          }
        },
      });

      if (stepUpAttemptRef.current !== myAttempt) return; // superseded — ignore stale resolution
      stepUpInFlightRef.current = false;

      // Task #94 item 4 (F-1): defense-in-depth alongside the myAttempt
      // token check above — if somehow the token check passed but the
      // wired StepUpAuthorization record was INVALIDATED (e.g. a future
      // refactor adds another invalidation path), do not commit a result
      // from an authorization that pdfStepUpSession.ts considers abandoned.
      // Under the current wiring this is never independently reachable
      // (the AppState handler already increments stepUpAttemptRef on
      // background, which the check above already catches) — it exists so
      // the tested single-use semantics are the SOURCE OF TRUTH per S-6,
      // not merely mirrored by the ad hoc counter.
      //
      // Task #101 fix (found while wiring the preview-render test): this
      // guard previously called isAuthorizationValid(), which is false for
      // BOTH "invalidated" (abandoned mid-flight — the case this guard is
      // meant to catch) AND "consumed" (the NORMAL state of every authRef
      // by the time this line runs — see consumeAuthorization() at
      // GENERATING entry above, a few lines up). Because every successful
      // attempt's authRef is always consumed by this point, the old
      // `!isAuthorizationValid(...)` check was TRUE on every 'generated'
      // outcome, so this guard silently discarded EVERY successful build
      // back to Builder — the on-screen preview was unreachable in the real
      // app (masked because no prior test exercised the real success path
      // through this component; only the background-abandons-the-attempt
      // paths were covered). Narrowed to check invalidatedReason
      // specifically — the actual "was this abandoned" signal — so a
      // normal consumed-but-not-invalidated authorization is treated as
      // valid for committing the result.
      //
      // Read `.current` through a function-call boundary before narrowing:
      // TS's control-flow analysis sees the `stepUpAuthRef.current = null`
      // assignment above (line ~400) and — unable to see through the async
      // onStateChange closure that reassigns it — narrows
      // `stepUpAuthRef.current` to the literal `null` at this point,
      // collapsing `null && x.invalidatedReason` to `never` at the type
      // level (TS2339) even though at runtime the ref has since been
      // reassigned. A function call is a CFA boundary that discards this
      // stale narrowing (a plain local-variable copy does NOT — TS still
      // narrows the initializer expression first).
      const authAtResolution = readStepUpAuthRef();
      if (authAtResolution && authAtResolution.invalidatedReason !== null && result.outcome === 'generated') {
        setBuilderState((prev) => applyStepUpCancelled(prev));
        return;
      }

      if (result.outcome === 'cancelled') {
        setBuilderState((prev) => applyStepUpCancelled(prev));
        return;
      }
      if (result.outcome === 'floor_required') {
        // Floor stays open (inert submit, F-2) — nothing else to do; the
        // screen re-invokes runStepUpAttempt on the next keystroke/tap.
        return;
      }
      if (result.outcome === 'error') {
        // E-6/E-7: post-auth failure — audit a failed attempt (C-5 boundary:
        // GENERATING was entered + reached assembly before failing).
        // Task #94 item 3: record the REAL scopes that passed the gate on
        // this attempt (lastIncludedScopesRef is populated iff assembleReportHtml
        // ran — a timeout/error before assembly leaves it at its prior value,
        // which is the correct "assembly never reached content" signal for
        // this attempt too, since the C-5 boundary only writes this row when
        // GENERATING *did* reach assembly).
        void pdfGenerationAuditStore.appendRecord({
          generatedAt: new Date().toISOString(),
          rangeFrom: builderState.dateFrom,
          rangeTo: builderState.dateTo,
          status: 'failed',
          includedScopes: lastIncludedScopesRef.current,
          consentSnapshotVersion: computeConsentSnapshotVersion(),
        });
        setBuilderState((prev) => applyPreviewError(prev, result.reason));
        return;
      }
      // 'generated'
      void pdfGenerationAuditStore.appendRecord({
        generatedAt: new Date().toISOString(),
        rangeFrom: builderState.dateFrom,
        rangeTo: builderState.dateTo,
        status: result.value.html.length > 0 ? 'generated' : 'empty',
        includedScopes: lastIncludedScopesRef.current,
        consentSnapshotVersion: computeConsentSnapshotVersion(),
      });
      setBuilderState((prev) => applyPreviewReady(prev, result.value.html, result.value.input));
    },
    [builderState, locale, t, assembleReportHtml, computeConsentSnapshotVersion],
  );

  // ── Preview / generate handler — tap entry point (S-3) ─────────────────────
  const handlePreviewTap = useCallback(async () => {
    // Only start step-up if consent is granted (pdf_egress gate, §5 step (2)
    // still applies — step-up is layered BEFORE it, not instead of it: the
    // Preview button itself is disabled via isPreviewEnabled below whenever
    // gateAction !== 'generate', so this guard is a defensive double-check).
    if (gateAction !== 'generate') return;
    await runStepUpAttempt();
  }, [gateAction, runStepUpAttempt]);

  // ── Floor input / confirm / cancel handlers (LOCKLESS_FLOOR sheet) ─────────
  const handleFloorInputChange = useCallback((text: string) => {
    setBuilderState((prev) => applyFloorInputChanged(prev, text));
  }, []);

  const handleFloorConfirm = useCallback(async () => {
    await runStepUpAttempt(builderState.floorConfirmInput, false);
  }, [runStepUpAttempt, builderState.floorConfirmInput]);

  const handleFloorCancel = useCallback(async () => {
    await runStepUpAttempt(builderState.floorConfirmInput, true);
  }, [runStepUpAttempt, builderState.floorConfirmInput]);

  // ── Share handler — C-PDF-3 race-safe delete-after-share (E2) ──────────────
  const handleShare = useCallback(async () => {
    if (!builderState.generatedHtml) return;
    try {
      const result = await getPdfFileService().generateSharePrint(builderState.generatedHtml);
      if (!result.ok) {
        setBuilderState((prev) => applyPreviewError(prev, result.error));
      }
      // On success the OS share sheet handles the rest; stay in preview
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'share_error';
      setBuilderState((prev) => applyPreviewError(prev, msg));
    }
  }, [builderState.generatedHtml]);

  // ── Print handler (uses expo-print native dialog — iOS shows faithful preview) ──
  const handlePrint = useCallback(async () => {
    if (!builderState.generatedHtml) return;
    try {
      // Dynamic require to avoid native-module crash in Node/Jest
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const Print = require('expo-print') as {
        printAsync: (opts: { html: string }) => Promise<void>;
      };
      await Print.printAsync({ html: builderState.generatedHtml });
    } catch {
      // Print cancelled by user is not an error; other errors surface quietly
    }
  }, [builderState.generatedHtml]);

  // ── Decline / re-arm ───────────────────────────────────────────────────────
  const handleDecline = useCallback(() => {
    jit.decline();
    setGateState((prev) => ({ ...prev, declined: true }));
  }, [jit]);

  const handleRearm = useCallback(() => {
    jit.rearm();
    setGateState(() => applyGateRearm(initialPdfEgressGateState));
    setBuilderState((prev) => applyBackToBuilder(prev));
  }, [jit]);

  // ── Grant ──────────────────────────────────────────────────────────────────
  const handleGrant = useCallback(() => {
    jit.grant();
    // After optimistic grant, gate evaluates 'already_granted' on next render;
    // the Preview button will be enabled for the next tap.
  }, [jit]);

  // ── Sensitive-notes manifest Toggle (Task #105 Phase 2) ─────────────────────
  // behavior spec §2.2/§2.3/§2.4 — T-1..T-4 transitions. `showSensitiveLabJit`
  // owns whether the JIT sheet is currently up (independent of the pdf_egress
  // sheet above — only one of the two is ever shown, since this Toggle is
  // only interactive in the 'builder' phase).
  const [showSensitiveLabJit, setShowSensitiveLabJit] = useState(false);

  // T-1/T-2/E-N2: tapping the Toggle while OFF. Consistency note (§2.4):
  // branch on the HOOK's `gate` (not a raw consentStore.isGranted read) so
  // an unreadable consent treats as not-granted -> show_jit (E-N2 fail-CLOSED),
  // matching the "general_health_needed" pre-gate precedent used elsewhere.
  const handleSensitiveNotesToggleOn = useCallback(() => {
    if (sensitiveLabJit.isLoading) return; // T-4: inert while a JIT POST is in flight
    if (sensitiveLabJit.gate === 'already_granted') {
      // T-2: already granted -> direct flip, sheet-free.
      setBuilderState((prev) => applySensitiveNotesToggled(prev, true));
      return;
    }
    // T-1 (show_jit) / E-N2 (unreadable, treated as not-granted by the hook's
    // own evaluateJitGate): open the sheet. Do NOT flip the Toggle yet.
    setShowSensitiveLabJit(true);
  }, [sensitiveLabJit.gate, sensitiveLabJit.isLoading]);

  // T-3: tapping the Toggle while ON always flips OFF directly for this
  // build only — never revokes persistent consent, never shows a sheet, no
  // network (§5).
  const handleSensitiveNotesToggleOff = useCallback(() => {
    if (sensitiveLabJit.isLoading) return; // T-4
    setBuilderState((prev) => applySensitiveNotesToggled(prev, false));
  }, [sensitiveLabJit.isLoading]);

  const handleSensitiveNotesTogglePress = useCallback(() => {
    if (builderState.includeSensitiveNotes) {
      handleSensitiveNotesToggleOff();
    } else {
      handleSensitiveNotesToggleOn();
    }
  }, [builderState.includeSensitiveNotes, handleSensitiveNotesToggleOff, handleSensitiveNotesToggleOn]);

  // J-1 GRANT: set includeSensitiveNotes=true + persist consent (optimistic
  // + POST/queue, inherited from useJitConsent.grant() — E-N5 offline path).
  const handleSensitiveLabGrant = useCallback(() => {
    sensitiveLabJit.grant();
    setBuilderState((prev) => applySensitiveNotesToggled(prev, true));
    setShowSensitiveLabJit(false);
  }, [sensitiveLabJit]);

  // J-2 DECLINE ('hide-notes-btn'): stays false, no POST, sheet dismisses.
  const handleSensitiveLabDecline = useCallback(() => {
    sensitiveLabJit.decline();
    setShowSensitiveLabJit(false);
    // includeSensitiveNotes is already false (never flipped on T-1) — no-op.
  }, [sensitiveLabJit]);

  // Task #105 Phase 2 a11y (pdf-doctor-ui.md §2.2.3): announce the new Toggle
  // state politely on Grant/Decline resolving (mirrors DeleteAccountSheet's
  // M-2 pattern). Fires only when includeSensitiveNotes transitions.
  const prevIncludeSensitiveNotesRef = useRef(builderState.includeSensitiveNotes);
  useEffect(() => {
    if (prevIncludeSensitiveNotesRef.current !== builderState.includeSensitiveNotes) {
      const announcement = builderState.includeSensitiveNotes
        ? t('pdfDoctor.manifest.sensitiveNotes.liveAnnounce.on')
        : t('pdfDoctor.manifest.sensitiveNotes.liveAnnounce.off');
      AccessibilityInfo.announceForAccessibility(announcement);
    }
    prevIncludeSensitiveNotesRef.current = builderState.includeSensitiveNotes;
  }, [builderState.includeSensitiveNotes, t]);

  // ─────────────────────────────────────────────────────────────────────────
  // ── Render ───────────────────────────────────────────────────────────────
  // ─────────────────────────────────────────────────────────────────────────

  // ── Consent blocked ────────────────────────────────────────────────────────
  if (gateAction === 'blocked') {
    return (
      <SafeAreaView style={styles.container}>
        <View style={styles.headerRow}>
          {/* mobile-reviewer 🟡 fix (cluster 6 review): had role but no
           * accessibilityLabel — a bare "‹" glyph announced with no meaning. */}
          <TouchableOpacity
            onPress={onBack}
            style={styles.backBtn}
            accessibilityRole="button"
            accessibilityLabel={t('general.back')}
          >
            <Text style={styles.backBtnText}>‹</Text>
          </TouchableOpacity>
          <Text style={styles.navTitle}>{t('pdf.screen.builderTitle')}</Text>
          <View style={styles.backBtnSpacer} />
        </View>
        <View testID="pdf-screen-consent-blocked" style={styles.blockedContainer}>
          <Text style={styles.blockedText}>{t('pdf.consentBlocked')}</Text>
          <TouchableOpacity
            testID="pdf-screen-rearm-btn"
            style={styles.rearmBtn}
            onPress={handleRearm}
            accessibilityRole="button"
          >
            <Text style={styles.rearmBtnText}>{t('pdf.tryConsent')}</Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    );
  }

  // ── JIT consent sheet (pdf_egress not yet granted) ────────────────────────
  const showJitSheet = jit.gate === 'show_jit' && builderState.phase === 'builder';

  // ── Step-up: PROMPTING (OS biometric/passcode sheet is native — dim only) ──
  // pdf-doctor-stepup-behavior.md §3: "App renders no custom prompt UI."
  if (builderState.phase === 'stepup_prompting') {
    return (
      <SafeAreaView style={styles.container}>
        <View testID="pdf-screen-stepup-prompting" style={styles.generatingContainer}>
          <ActivityIndicator color={theme.color.accent.interactive} size="large" />
        </View>
      </SafeAreaView>
    );
  }

  // ── Step-up: LOCKLESS_FLOOR (type-to-confirm; NONE device or THROW fail-open) ──
  if (builderState.phase === 'stepup_floor') {
    const floorLocale = builderState.floorBoundLocale ?? locale;
    const floorMatches = matchesPdfStepUpConfirmWord(builderState.floorConfirmInput, floorLocale);
    return (
      <SafeAreaView style={styles.container}>
        <View testID="pdf-screen-stepup-floor" style={styles.blockedContainer}>
          <Text
            accessibilityRole="header"
            style={styles.errorTitle}
          >
            {t('pdf.stepup.floorTitle')}
          </Text>
          <Text style={styles.blockedText}>
            {t('pdf.stepup.floorBody')}
          </Text>
          <TextInput
            testID="pdf-screen-stepup-floor-input"
            style={styles.floorInput}
            value={builderState.floorConfirmInput}
            onChangeText={handleFloorInputChange}
            accessibilityLabel={t('pdf.stepup.floorInputLabel')}
            autoCapitalize="none"
            autoCorrect={false}
            // spec §2.2/§5.2 in-flow-button exception: single field, single
            // confirm action. §3 exception applies — "done" MAY submit
            // directly since this is the sole required input; only commits
            // when the typed word actually matches (floorMatches guard).
            returnKeyType="done"
            onSubmitEditing={() => { if (floorMatches) void handleFloorConfirm(); }}
          />
          <TouchableOpacity
            testID="pdf-screen-stepup-floor-confirm-btn"
            style={[styles.primaryBtn, !floorMatches && styles.primaryBtnDisabled]}
            onPress={() => void handleFloorConfirm()}
            disabled={!floorMatches}
            accessibilityRole="button"
            accessibilityLabel={t('pdf.stepup.floorConfirmBtn')}
            accessibilityState={{ disabled: !floorMatches }}
          >
            <Text style={[styles.primaryBtnText, !floorMatches && styles.primaryBtnTextDisabled]}>
              {t('pdf.stepup.floorConfirmBtn')}
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            testID="pdf-screen-stepup-floor-cancel-btn"
            style={styles.rearmBtn}
            onPress={() => void handleFloorCancel()}
            accessibilityRole="button"
            accessibilityLabel={t('pdf.stepup.floorCancelBtn')}
          >
            <Text style={styles.rearmBtnText}>{t('pdf.stepup.floorCancelBtn')}</Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    );
  }

  // ── Generating spinner ─────────────────────────────────────────────────────
  if (builderState.phase === 'generating') {
    return (
      <SafeAreaView style={styles.container}>
        <View testID="pdf-screen-generating" style={styles.generatingContainer}>
          <ActivityIndicator color={theme.color.accent.interactive} size="large" />
          <Text style={styles.generatingText}>{t('pdf.screen.generating')}</Text>
        </View>
      </SafeAreaView>
    );
  }

  // ── Error state ────────────────────────────────────────────────────────────
  if (builderState.phase === 'error') {
    return (
      <SafeAreaView style={styles.container}>
        <View style={styles.headerRow}>
          {/* mobile-reviewer 🟡 fix (cluster 6 review): had role but no
           * accessibilityLabel. */}
          <TouchableOpacity
            onPress={() => setBuilderState((p) => applyBackToBuilder(p))}
            style={styles.backBtn}
            accessibilityRole="button"
            accessibilityLabel={t('general.back')}
          >
            <Text style={styles.backBtnText}>‹</Text>
          </TouchableOpacity>
          <Text style={styles.navTitle}>{t('pdf.screen.builderTitle')}</Text>
          <View style={styles.backBtnSpacer} />
        </View>
        <View testID="pdf-screen-error" style={styles.errorContainer}>
          <Text style={styles.errorTitle}>{t('pdf.screen.errorTitle')}</Text>
          <TouchableOpacity
            testID="pdf-screen-retry-btn"
            style={styles.primaryBtn}
            onPress={() => setBuilderState((p) => applyBackToBuilder(p))}
            accessibilityRole="button"
          >
            <Text style={styles.primaryBtnText}>{t('pdf.screen.retryBtn')}</Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    );
  }

  // ── Preview phase ──────────────────────────────────────────────────────────
  // Task #101 fix: also require gatedInput — the preview renders EXCLUSIVELY
  // from the gated DoctorReportInput (never a fresh direct store read), so
  // it can only be shown once that gated input exists (set together with
  // generatedHtml by applyPreviewReady after an authorized build).
  if (builderState.phase === 'preview' && builderState.generatedHtml && builderState.gatedInput) {
    return (
      <SafeAreaView style={styles.container}>
        <View style={styles.headerRow}>
          <TouchableOpacity
            testID="pdf-screen-back-btn"
            onPress={() => setBuilderState((p) => applyBackToBuilder(p))}
            style={styles.backBtn}
            accessibilityRole="button"
            accessibilityLabel={t('pdf.screen.backToEdit')}
          >
            <Text style={styles.backBtnText}>‹</Text>
          </TouchableOpacity>
          <Text style={styles.navTitle}>{t('pdf.screen.previewNavTitle')}</Text>
          <View style={styles.backBtnSpacer} />
        </View>

        {/* PDF preview — scrollable native RN rendering (faithful to PDF sections) */}
        {/* Fixed (task #40 tail): now uses its own dedicated catalog key
         * ('pdf.screen.previewA11yLabel') instead of borrowing
         * previewNavTitle as an interim stand-in. */}
        <ScrollView
          testID="pdf-screen-preview"
          style={styles.previewScroll}
          contentContainerStyle={styles.previewContent}
          accessibilityLabel={t('pdf.screen.previewA11yLabel')}
        >
          <ReportPreview
            input={builderState.gatedInput}
            locale={locale}
          />
        </ScrollView>

        {/* Action bar: Print | Share */}
        <View style={styles.actionBar}>
          <TouchableOpacity
            testID="pdf-screen-print-btn"
            style={styles.secondaryBtn}
            onPress={() => void handlePrint()}
            accessibilityRole="button"
            accessibilityLabel={t('pdf.screen.printBtn')}
          >
            <Text style={styles.secondaryBtnText}>{t('pdf.screen.printBtn')}</Text>
          </TouchableOpacity>
          <TouchableOpacity
            testID="pdf-screen-share-btn"
            style={styles.primaryBtn}
            onPress={() => void handleShare()}
            accessibilityRole="button"
            accessibilityLabel={t('pdf.screen.shareBtn')}
          >
            <Text style={styles.primaryBtnText}>{t('pdf.screen.shareBtn')}</Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    );
  }

  // ── Builder phase (default) ────────────────────────────────────────────────
  // v2 §8A.2: Preview enabled only when consent granted AND range valid (monthFrom ≤ monthTo).
  const isPreviewEnabled = gateAction === 'generate' && isDateRangeValid(builderState);
  const rangeError = !isDateRangeValid(builderState);

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.headerRow}>
        {/* mobile-reviewer 🟡 fix (cluster 6 review): had role but no
         * accessibilityLabel — this is the 4th of 4 header back buttons
         * flagged in review (the preview-phase one already had a label). */}
        <TouchableOpacity
          onPress={onBack}
          style={styles.backBtn}
          accessibilityRole="button"
          accessibilityLabel={t('general.back')}
        >
          <Text style={styles.backBtnText}>‹</Text>
        </TouchableOpacity>
        <Text style={styles.navTitle}>{t('pdf.screen.builderTitle')}</Text>
        <View style={styles.backBtnSpacer} />
      </View>

      <ScrollView testID="pdf-screen-builder" contentContainerStyle={styles.builderContent}>

        {/* ── Date range (v2 §8A.2): month picker fields (real modal picker) ── */}
        <Text style={styles.sectionLabel}>{t('pdf.screen.dateRangeLabel')}</Text>

        {/* Month from picker field — tapping opens month/year picker modal */}
        <Text style={styles.pickerFieldLabel}>{t('pdf.screen.monthFrom')}</Text>
        <TouchableOpacity
          testID="pdf-screen-month-from"
          style={styles.pickerField}
          onPress={() => openPicker('from')}
          accessibilityRole="button"
          accessibilityLabel={`${t('pdf.screen.monthFrom')}: ${formatYearMonth(builderState.monthFrom, locale)}`}
        >
          {/* Display in Thai long form (BE era) or English month+year */}
          <Text style={styles.pickerFieldValue}>
            {formatYearMonth(builderState.monthFrom, locale)}
          </Text>
          <Text style={styles.pickerFieldChevron}>{'›'}</Text>
        </TouchableOpacity>

        {/* Month to picker field — tapping opens month/year picker modal */}
        <Text style={styles.pickerFieldLabel}>{t('pdf.screen.monthTo')}</Text>
        <TouchableOpacity
          testID="pdf-screen-month-to"
          style={[styles.pickerField, rangeError && styles.pickerFieldError]}
          onPress={() => openPicker('to')}
          accessibilityRole="button"
          accessibilityLabel={`${t('pdf.screen.monthTo')}: ${formatYearMonth(builderState.monthTo, locale)}`}
        >
          <Text style={styles.pickerFieldValue}>
            {formatYearMonth(builderState.monthTo, locale)}
          </Text>
          <Text style={styles.pickerFieldChevron}>{'›'}</Text>
        </TouchableOpacity>

        {/* Inline validation error: shown when monthFrom > monthTo (spec §8A.2) */}
        {rangeError && (
          <Text style={styles.rangeError} accessibilityRole="alert">
            {t('pdf.screen.monthRangeError')}
          </Text>
        )}


        {/* ── Manifest (what's included) — spec §2 ─────────────────────── */}
        <Text style={styles.sectionLabel}>{t('pdf.screen.manifestTitle')}</Text>
        <View style={styles.manifestCard}>
          {/*
           * The first four rows are DISPLAY-ONLY (non-interactive) — always
           * included under general_health (spec §2.1). The lab-notes row
           * below is the ONE interactive manifest row (task #105 Phase 2,
           * behavior spec §2.2/§3): a real Toggle gated by
           * useJitConsent('sensitive_lab_results'), wiring
           * BuilderPhaseState.includeSensitiveNotes.
           */}
          <ManifestRow icon="◉" label={t('pdf.screen.manifestMedication')} />
          <ManifestRow icon="◉" label={t('pdf.screen.manifestKickCounts')} />
          <ManifestRow icon="◉" label={t('pdf.screen.manifestSelfLogs')} />
          <ManifestRow icon="◉" label={t('pdf.screen.manifestAppointments')} />
          <SensitiveNotesToggleRow
            checked={builderState.includeSensitiveNotes}
            onPress={handleSensitiveNotesTogglePress}
          />
        </View>

        {/* ── Where this file goes — cloud_storage framing (spec §2.4) ─── */}
        <Text style={styles.sectionLabel}>{t('pdf.screen.whereTitle')}</Text>
        <View style={styles.whereCard}>
          <Text style={styles.whereText}>• {t('pdf.screen.whereLine1')}</Text>
          <Text style={styles.whereText}>• {t('pdf.screen.whereLine2')}</Text>
        </View>

        {/* ── Preview button ─────────────────────────────────────────────── */}
        <TouchableOpacity
          testID="pdf-screen-preview-btn"
          style={[styles.primaryBtn, styles.previewBtnMt, !isPreviewEnabled && styles.primaryBtnDisabled]}
          onPress={() => void handlePreviewTap()}
          disabled={!isPreviewEnabled}
          accessibilityRole="button"
          accessibilityLabel={t('pdf.screen.previewBtn')}
          accessibilityState={{ disabled: !isPreviewEnabled }}
        >
          <Text style={[styles.primaryBtnText, !isPreviewEnabled && styles.primaryBtnTextDisabled]}>
            {t('pdf.screen.previewBtn')}
          </Text>
        </TouchableOpacity>

      </ScrollView>

      {/* JIT consent sheet for pdf_egress */}
      <JitConsentSheet
        type="pdf_egress"
        visible={showJitSheet}
        onGrant={handleGrant}
        onDecline={handleDecline}
        isLoading={jit.isLoading}
        error={jit.error}
        onRetry={handleGrant}
        parentalAttested={jit.parentalAttested}
        onParentalAttest={jit.setParentalAttested}
      />

      {/* JIT consent sheet for sensitive_lab_results (Task #105 Phase 2,
       * behavior spec §2.3 — T-1). Declines via 'hide-notes-btn', not
       * 'decline-btn' (JitConsentSheet already routes this internally via
       * isSensitiveLab). Only meaningful in the 'builder' phase, same as the
       * Toggle itself (§2). */}
      <JitConsentSheet
        type="sensitive_lab_results"
        visible={showSensitiveLabJit && builderState.phase === 'builder'}
        onGrant={handleSensitiveLabGrant}
        onDecline={handleSensitiveLabDecline}
        isLoading={sensitiveLabJit.isLoading}
        error={sensitiveLabJit.error}
        onRetry={handleSensitiveLabGrant}
        parentalAttested={sensitiveLabJit.parentalAttested}
        onParentalAttest={sensitiveLabJit.setParentalAttested}
      />

      {/* ── Month/year picker modal (FIX 3, §8A.2) ─────────────────────────── */}
      {/* Cross-platform modal with year stepper + 12-month grid.
       * Does NOT require @react-native-community/datetimepicker.
       * Mirrors the bottom-sheet modal pattern from ReminderFormScreen (§8A). */}
      <Modal
        visible={pickerVisible}
        transparent
        animationType="slide"
        onRequestClose={() => setPickerVisible(false)}
      >
        <View style={styles.pickerOverlay}>
          <View style={styles.pickerCard}>
            {/* Header row: cancel ─── title ─── done */}
            <View style={styles.pickerHeaderRow}>
              <TouchableOpacity
                style={styles.pickerCancelBtn}
                onPress={() => setPickerVisible(false)}
                accessibilityRole="button"
                accessibilityLabel={t('general.cancel')}
              >
                <Text style={styles.pickerCancelText}>{t('general.cancel')}</Text>
              </TouchableOpacity>
              <Text style={styles.pickerTitle}>{t('picker.selectMonth')}</Text>
              <TouchableOpacity
                testID="pdf-picker-done"
                style={styles.pickerDoneBtn}
                onPress={confirmPicker}
                accessibilityRole="button"
                accessibilityLabel={t('general.done')}
              >
                <Text style={styles.pickerDoneText}>{t('general.done')}</Text>
              </TouchableOpacity>
            </View>

            {/* Year stepper: ‹ YYYY › */}
            <View style={styles.pickerYearRow}>
              {/* Fixed (task #40 tail): a11y labels now sourced from the
               * catalog ('picker.previousYear' / 'picker.nextYear') instead
               * of an inline ternary literal. {year} is computed the same
               * way as the visible year label below (+543 for th) before
               * interpolation — visible/announced year always match. */}
              <TouchableOpacity
                testID="pdf-picker-year-prev"
                style={styles.pickerStepBtn}
                onPress={() => setPickerYear((y) => y - 1)}
                accessibilityRole="button"
                accessibilityLabel={t('picker.previousYear', {
                  year: locale === 'th' ? pickerYear + 543 - 1 : pickerYear - 1,
                })}
              >
                <Text style={styles.pickerStepText}>{'‹'}</Text>
              </TouchableOpacity>
              <Text style={styles.pickerYearLabel} testID="pdf-picker-year-label">
                {locale === 'th' ? `พ.ศ. ${pickerYear + 543}` : `${pickerYear}`}
              </Text>
              <TouchableOpacity
                testID="pdf-picker-year-next"
                style={styles.pickerStepBtn}
                onPress={() => setPickerYear((y) => y + 1)}
                accessibilityRole="button"
                accessibilityLabel={t('picker.nextYear', {
                  year: locale === 'th' ? pickerYear + 543 + 1 : pickerYear + 1,
                })}
              >
                <Text style={styles.pickerStepText}>{'›'}</Text>
              </TouchableOpacity>
            </View>

            {/* 12-month grid: 3 rows × 4 cols */}
            <View style={styles.pickerMonthGrid}>
              {Array.from({ length: 12 }, (_, i) => i + 1).map((m) => {
                const isSelected = m === pickerMonth;
                return (
                  <TouchableOpacity
                    key={m}
                    testID={`pdf-picker-month-${m}`}
                    style={[styles.pickerMonthCell, isSelected && styles.pickerMonthCellSelected]}
                    onPress={() => setPickerMonth(m)}
                    accessibilityRole="button"
                    accessibilityState={{ selected: isSelected }}
                  >
                    <Text
                      style={[
                        styles.pickerMonthLabel,
                        isSelected && styles.pickerMonthLabelSelected,
                      ]}
                    >
                      {locale === 'th'
                        ? (TH_MONTHS_SHORT[m - 1] ?? `${m}`)
                        : (EN_MONTHS_SHORT[m - 1] ?? `${m}`)}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

// ─── Sub-components ───────────────────────────────────────────────────────────

interface ManifestRowProps {
  icon: string;
  label: string;
  /**
   * Optional plain-text badge (mobile-reviewer fix, cluster 6 review) —
   * renders as non-interactive text, never a checkbox-shaped glyph.
   */
  badge?: string;
}

function ManifestRow({ icon, label, badge }: ManifestRowProps): React.JSX.Element {
  const { t: theme } = useTheme();
  const styles = makeStyles(theme);
  return (
    <View style={styles.manifestRow}>
      <Text style={styles.manifestIcon} accessibilityElementsHidden>{icon}</Text>
      <Text style={styles.manifestLabel}>
        {label}
        {badge != null ? (
          <Text style={styles.manifestBadge}>{'  · '}{badge}</Text>
        ) : null}
      </Text>
    </View>
  );
}

// ─── Sensitive-notes manifest Toggle row (Task #105 Phase 2) ──────────────────
// pdf-doctor-ui.md §2.2.1/§2.2.3 — the ONE interactive manifest row.
//
// Containment-rule / a11y note (frontend-spec accessibility findings): the
// interactive switch semantics live on the TouchableOpacity that wraps ONLY
// the Toggle control + its own label text (accessibilityRole="switch" is
// applied to that TouchableOpacity, which VoiceOver/TalkBack then reads as
// ONE element — its accessibilityLabel already carries the full sentence,
// §2.2.3's a11yLabel.off/.on strings). The row's leading state-glyph Text is
// a decorative sibling (accessibilityElementsHidden), matching every other
// ManifestRow in this file, so nothing gets nested inside the switch element
// itself. Per §2.2.1 "the whole row is NOT the hit target" — deliberately
// only the Toggle + its label are wrapped by the pressable, not the row View.
interface SensitiveNotesToggleRowProps {
  checked: boolean;
  onPress: () => void;
}

function SensitiveNotesToggleRow({
  checked,
  onPress,
}: SensitiveNotesToggleRowProps): React.JSX.Element {
  const { t } = useT();
  const { t: theme } = useTheme();
  const styles = makeStyles(theme);

  const a11yLabel = checked
    ? t('pdfDoctor.manifest.sensitiveNotes.a11yLabel.on')
    : t('pdfDoctor.manifest.sensitiveNotes.a11yLabel.off');
  const helperText = checked
    ? t('pdfDoctor.manifest.sensitiveNotes.helper.on')
    : t('pdfDoctor.manifest.sensitiveNotes.helper.off');

  return (
    <View style={styles.manifestRow}>
      <Text
        style={checked ? styles.manifestIconGranted : styles.manifestIcon}
        accessibilityElementsHidden
      >
        {checked ? '◉' : '☐'}
      </Text>
      <View style={styles.sensitiveNotesTextGroup}>
        <Text style={styles.manifestLabel} accessibilityElementsHidden>
          {t('pdfDoctor.manifest.sensitiveNotes.label')}
        </Text>
        <Text style={styles.sensitiveNotesHelper} accessibilityElementsHidden>
          {helperText}
        </Text>
      </View>
      {/*
       * The Toggle itself — §2.2.1: "only the Toggle control itself and its
       * own label are interactive" (deliberate friction; a stray tap here
       * opens a consent flow for the most sensitive data on this screen).
       * ≥48×48dp target (§2.2.3); accessibilityHint only announced OFF
       * (matches §2.2.3 — SR users get the "what happens next" hint before
       * they commit; once ON there is nothing further to explain).
       */}
      <TouchableOpacity
        testID="pdf-screen-sensitive-notes-toggle"
        style={styles.sensitiveNotesToggleTrack}
        onPress={onPress}
        accessibilityRole="switch"
        accessibilityLabel={a11yLabel}
        accessibilityState={{ checked, disabled: false }}
        accessibilityHint={
          checked ? undefined : t('pdfDoctor.manifest.sensitiveNotes.a11yHint')
        }
      >
        <View
          style={[
            styles.sensitiveNotesToggleTrackInner,
            checked && styles.sensitiveNotesToggleTrackInnerOn,
          ]}
        >
          <View
            style={[
              styles.sensitiveNotesToggleThumb,
              checked && styles.sensitiveNotesToggleThumbOn,
            ]}
          />
        </View>
      </TouchableOpacity>
    </View>
  );
}

/**
 * ReportPreview — native React Native render of the PDF sections.
 *
 * Task #101 fix (compliance): renders EXCLUSIVELY from the gated
 * DoctorReportInput (`input` — the SAME value returned by
 * buildGatedDoctorReportInput that produced the PDF's HTML). This module
 * NEVER reads a sync store or decodes base64 directly — a scope excluded
 * from the PDF (general_health / sensitive_lab_results) is therefore also
 * absent from this on-screen preview, closing the consent-inconsistency
 * gap (single source of truth, preview == PDF, spec §3 anti-surprise
 * guarantee).
 *
 * Section labels, placeholder text, and the §7 disclaimer are derived from
 * the same LABELS map used by doctorReportAssembler.
 *
 * Range filtering in KickCountPreviewSection and AppointmentPreviewSection
 * uses the exported isWithinRange helper from doctorReportAssembler — same
 * logic as the assembler's own filtering.
 */
interface ReportPreviewProps {
  /** The gated DoctorReportInput — same input that produced the PDF HTML. */
  input: DoctorReportInput;
  locale: Locale;
}

function ReportPreview({ input, locale }: ReportPreviewProps): React.JSX.Element {
  const { t: theme } = useTheme();
  const styles = makeStyles(theme);
  // Use locale directly — never infer language from translated string content.
  const L = LABELS[locale];
  const { profile, dateFrom, dateTo, includeSensitiveNotes = false } = input;

  const lifecycleLabel =
    profile.lifecycle === 'postpartum' ? L.lifecyclePostpartum
      : profile.lifecycle === 'ended' ? L.lifecycleEnded
        : L.lifecyclePregnant;

  // mobile-reviewer fix (cluster 6 review): was raw ISO (dateFrom/dateTo,
  // e.g. "2026-06-01 – 2026-07-31") — a Gregorian date the mother never
  // picked in that form (the picker above is month/พ.ศ.-granularity). Reuses
  // the SAME formatYearMonth formatter as the correct พ.ศ. picker (single
  // source of truth — no risk of drifting into a different พ.ศ. convention).
  const rangeFromLabel = formatYearMonth(dateFrom.slice(0, 7), locale);
  const rangeToLabel = formatYearMonth(dateTo.slice(0, 7), locale);

  return (
    <View style={styles.previewPage}>
      {/* Header — derived from shared LABELS */}
      <Text style={styles.previewH1}>{L.reportTitle}</Text>
      <Text style={styles.previewRange}>{L.rangeLabel}: {rangeFromLabel} {L.rangeSep} {rangeToLabel}</Text>
      <View style={styles.divider} />

      {/* Profile */}
      <Text style={styles.previewH2}>{L.profileTitle}</Text>
      <Text style={styles.previewBody}>{L.lifecycle}: {lifecycleLabel}</Text>
      <Text style={styles.previewBody}>{L.edd}: {profile.edd}</Text>
      <Text style={styles.previewBody}>{L.gestationalWeek}: {profile.gestationalWeek} {L.weekUnit}</Text>

      {/* Medication — from the GATED input (empty array when general_health excluded) */}
      <Text style={styles.previewH2}>{L.medTitle}</Text>
      <MedicationPreviewSection
        medicationPlans={input.medicationPlans ?? []}
        medicationLogs={input.medicationLogs ?? []}
        dateFrom={dateFrom}
        dateTo={dateTo}
        locale={locale}
        includeSensitiveNotes={includeSensitiveNotes}
      />

      {/* Kick-counts — SVG chart rendered from the SAME kickCountChartSvg function
          as the PDF assembler: preview == PDF (single source of truth). */}
      <Text style={styles.previewH2}>{L.kickTitle}</Text>
      <KickCountPreviewSection
        kickSessions={input.kickSessions}
        dateFrom={dateFrom}
        dateTo={dateTo}
        noDataLabel={L.noData}
        chartTitle={L.kickChartTitle}
        locale={locale}
      />

      {/* Self-logs — from the GATED input (empty array when general_health excluded) */}
      <Text style={styles.previewH2}>{L.selfLogTitle}</Text>
      <SelfLogPreviewSection
        selfLogs={input.selfLogs ?? []}
        dateFrom={dateFrom}
        dateTo={dateTo}
        locale={locale}
        includeSensitiveNotes={includeSensitiveNotes}
      />

      {/* Appointments — filtered by isWithinRange from assembler (same logic) */}
      <Text style={styles.previewH2}>{L.apptTitle}</Text>
      <AppointmentPreviewSection
        appointments={input.appointments}
        dateFrom={dateFrom}
        dateTo={dateTo}
        noDataLabel={L.noData}
        doneLabel={L.apptDone}
        pendingLabel={L.apptPending}
      />

      {/* Lab hidden line — uses shared labHiddenLine from LABELS (spec §3) */}
      {!includeSensitiveNotes && (
        <Text style={styles.previewLabHidden}>{L.labHiddenLine}</Text>
      )}

      <View style={styles.divider} />

      {/* §7 Disclaimer — uses shared disclaimer from LABELS (spec §3, US-10/US-11) */}
      <Text style={styles.previewDisclaimer}>{'ⓘ '}{L.disclaimer}</Text>
    </View>
  );
}

/**
 * KickCountPreviewSection — renders the kick-count bar chart SVG in the
 * native preview using react-native-svg's SvgXml.
 *
 * Task #101 fix: `kickSessions` is passed in from the gated
 * DoctorReportInput (already exclude-at-source filtered by general_health —
 * an empty array when that scope is excluded) — this component no longer
 * reads kickCountSyncStore directly.
 *
 * SINGLE SOURCE OF TRUTH: calls the SAME kickCountChartSvg function used by
 * doctorReportAssembler, so the preview and PDF are guaranteed to show the
 * same chart (spec §3 anti-surprise guarantee).
 *
 * K-5b: neutral ink — no valence coloring (enforced in reportCharts.ts).
 */
function KickCountPreviewSection({
  kickSessions,
  dateFrom,
  dateTo,
  noDataLabel,
  chartTitle,
  locale,
}: {
  kickSessions: DoctorReportInput['kickSessions'];
  dateFrom: string;
  dateTo: string;
  noDataLabel: string;
  chartTitle: string;
  locale: Locale;
}): React.JSX.Element {
  const { t: theme } = useTheme();
  const styles = makeStyles(theme);
  const L = LABELS[locale];

  // Apply the same filter / sort / cap as the PDF assembler (single source of truth)
  const inRange = kickSessions
    .filter((s) => isWithinRange(s.startedAt, dateFrom, dateTo))
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt))
    .slice(0, 10);

  // Sort oldest-first for left-to-right time flow (mirrors assembler)
  const chronological = [...inRange].sort((a, b) =>
    a.startedAt.localeCompare(b.startedAt),
  );

  const chartData = chronological.map((s) => ({
    date: s.startedAt.substring(0, 10),
    count: s.movementCount,
  }));

  // Build the same caption line as the assembler
  const totalSessions = chartData.length;
  const captionLine =
    totalSessions === 0
      ? undefined
      : (() => {
          const avgCount = Math.round(
            chartData.reduce((sum, s) => sum + s.count, 0) / totalSessions,
          );
          return `${totalSessions} ${L.kickChartSessions} · ${L.kickChartAvg} ${avgCount} ${L.kickChartAvgUnit}`;
        })();

  // Generate the SVG using the same function as the PDF assembler
  const svgString = kickCountChartSvg(chartData, {
    noDataLabel,
    caption: captionLine,
    title: chartTitle,
    width: 320,   // narrower for mobile screen; proportions preserved
    height: 200,
  });

  return (
    <View
      style={styles.chartContainer}
      accessibilityLabel={chartTitle}
      accessibilityRole="image"
    >
      <SvgXml xml={svgString} width="100%" height={200} />
      {captionLine != null && (
        <Text style={styles.previewChartCaption}>{captionLine}</Text>
      )}
    </View>
  );
}

/**
 * SelfLogPreviewSection — native React Native preview of the self-log section.
 *
 * Task #101 fix: `selfLogs` is passed in from the gated DoctorReportInput —
 * already exclude-at-source filtered by general_health (empty array when
 * excluded) and already DECODED (valueText/note are null when
 * sensitive_lab_results is excluded — decoded by buildGatedDoctorReportInput,
 * never here). This component performs NO store reads and NO base64 decode.
 *
 * Always rendered (numeric):  weight, blood_pressure — verbatim, no grading (INV-S1 / AC-20).
 * Gated (includeSensitiveNotes): swelling/lochia/symptom valueText; note (any type).
 *
 * Security: NEVER log decoded values (SD-5).
 */
function SelfLogPreviewSection({
  selfLogs,
  dateFrom,
  dateTo,
  locale,
  includeSensitiveNotes,
}: {
  selfLogs: NonNullable<DoctorReportInput['selfLogs']>;
  dateFrom: string;
  dateTo: string;
  locale: Locale;
  includeSensitiveNotes: boolean;
}): React.JSX.Element {
  const { t: theme } = useTheme();
  const styles = makeStyles(theme);
  const L = LABELS[locale];

  // Filter by range only — values are ALREADY decoded by buildGatedDoctorReportInput.
  const inRange = selfLogs
    .filter((s) => isWithinRange(s.loggedAt, dateFrom, dateTo))
    .sort((a, b) => a.loggedAt.localeCompare(b.loggedAt));

  if (inRange.length === 0) {
    return <Text style={styles.previewBody}>{L.selfLogNoData}</Text>;
  }

  return (
    <>
      {inRange.map((s) => {
        const dateStr = formatDateTime(s.loggedAt, locale);

        let line: string;
        if (s.metricType === 'weight') {
          const val = s.valueNumeric ?? '';
          const unit = L.selfLogUnitKg;
          line = `${L.selfLogWeight} ${val} ${unit}`;
        } else if (s.metricType === 'blood_pressure') {
          const sys = s.valueNumeric ?? '';
          const dia = s.valueNumericSecondary ?? '';
          line = `${L.selfLogBP} ${sys}/${dia} ${L.selfLogUnitMmhg}`;
        } else {
          // swelling / lochia / symptom — valueText already gated to null by
          // buildGatedDoctorReportInput when sensitive_lab_results is excluded.
          const metricLabel =
            s.metricType === 'swelling' ? L.selfLogSwelling
              : s.metricType === 'lochia' ? L.selfLogLochia
                : L.selfLogSymptom;
          if (includeSensitiveNotes) {
            const val = s.valueText ?? '';
            line = `${metricLabel} ${val}`;
          } else {
            line = `${metricLabel} · ${L.selfLogValueHidden}`;
          }
        }

        // note is already gated to null by buildGatedDoctorReportInput when excluded.
        const decodedNote = includeSensitiveNotes ? (s.note ?? null) : null;

        return (
          <React.Fragment key={s.id}>
            <Text style={styles.previewBody}>{dateStr}: {line}</Text>
            {decodedNote ? (
              <Text style={styles.previewPlaceholder}>{L.selfLogNoteLabel}: {decodedNote}</Text>
            ) : null}
          </React.Fragment>
        );
      })}
    </>
  );
}

/**
 * MedicationPreviewSection — native React Native preview of the medication section.
 *
 * Task #101 fix: `medicationPlans`/`medicationLogs` come from the gated
 * DoctorReportInput — already exclude-at-source filtered by general_health
 * (empty arrays when excluded) and already DECODED (log note is null when
 * sensitive_lab_results is excluded). This component performs NO store
 * reads and NO base64 decode; it only runs computeAdherence (same formula
 * as the PDF assembler — single source of truth).
 *
 * Adherence: plain count only — no grade, no colour (AC-20/INV-M1).
 * Note: gated on includeSensitiveNotes (§A.6).
 * Security: NEVER log name, dose, note, or occurrenceTime — SD-2/SD-5.
 */
function MedicationPreviewSection({
  medicationPlans,
  medicationLogs,
  dateFrom,
  dateTo,
  locale,
  includeSensitiveNotes,
}: {
  medicationPlans: NonNullable<DoctorReportInput['medicationPlans']>;
  medicationLogs: NonNullable<DoctorReportInput['medicationLogs']>;
  dateFrom: string;
  dateTo: string;
  locale: Locale;
  includeSensitiveNotes: boolean;
}): React.JSX.Element {
  const { t: theme } = useTheme();
  const styles = makeStyles(theme);
  const L = LABELS[locale];

  const { planAdherences, selfRecordedLogs } = computeAdherence(
    medicationPlans,
    medicationLogs,
    dateFrom,
    dateTo,
  );

  // Filter to logs in range for per-dose display
  const logsInRange = medicationLogs.filter((log) => {
    const d = log.occurrenceTime.substring(0, 10);
    return d >= dateFrom && d <= dateTo;
  });

  const hasData = planAdherences.length > 0 || selfRecordedLogs.length > 0;
  if (!hasData) {
    return <Text style={styles.previewBody}>{L.medNoData}</Text>;
  }

  return (
    <>
      {planAdherences.map((pa) => {
        const adherenceLine = pa.isPrn
          ? `${L.medTakenPrefix} ${pa.N} ${L.medTimes}`
          : `${L.medTakenPrefix} ${pa.N}/${pa.M} ${L.medDays}`;
        const planLogsInRange = logsInRange
          .filter((log) => log.medicationPlanId === pa.planId)
          .sort((a, b) => a.occurrenceTime.localeCompare(b.occurrenceTime));
        return (
          <React.Fragment key={pa.planId}>
            <Text style={styles.previewBody}>
              <Text style={{ fontWeight: 'bold' }}>{pa.name}</Text>
              {pa.dose ? ` ${pa.dose}` : ''}
            </Text>
            <Text style={styles.previewBody}>{adherenceLine}</Text>
            {planLogsInRange.map((log) => {
              const dateStr = formatDateTime(log.occurrenceTime, locale);
              const statusStr = log.status === 'taken' ? L.medTakenStatus : L.medMissedStatus;
              return (
                <React.Fragment key={log.id}>
                  <Text style={styles.previewBody}>  {dateStr}: {statusStr}</Text>
                  {includeSensitiveNotes && log.note ? (
                    <Text style={styles.previewBody}>  {L.selfLogNoteLabel}: {log.note}</Text>
                  ) : null}
                </React.Fragment>
              );
            })}
          </React.Fragment>
        );
      })}
      {selfRecordedLogs.length > 0 && (
        <>
          <Text style={styles.previewBody}>{L.medAdHocLabel}</Text>
          {[...selfRecordedLogs]
            .sort((a, b) => a.occurrenceTime.localeCompare(b.occurrenceTime))
            .map((log) => {
              const dateStr = formatDateTime(log.occurrenceTime, locale);
              const statusStr = log.status === 'taken' ? L.medTakenStatus : L.medMissedStatus;
              return (
                <React.Fragment key={log.id}>
                  <Text style={styles.previewBody}>  {dateStr}: {statusStr}</Text>
                  {includeSensitiveNotes && log.note ? (
                    <Text style={styles.previewBody}>  {L.selfLogNoteLabel}: {log.note}</Text>
                  ) : null}
                </React.Fragment>
              );
            })}
        </>
      )}
    </>
  );
}

/**
 * AppointmentPreviewSection — renders appointments passed in from the gated
 * DoctorReportInput (Task #101 fix: no longer reads calendarSyncStore
 * directly — already exclude-at-source filtered by general_health, empty
 * array when excluded).
 */
function AppointmentPreviewSection({
  appointments,
  dateFrom,
  dateTo,
  noDataLabel,
  doneLabel,
  pendingLabel,
}: {
  appointments: DoctorReportInput['appointments'];
  dateFrom: string;
  dateTo: string;
  noDataLabel: string;
  doneLabel: string;
  pendingLabel: string;
}): React.JSX.Element {
  const { t: theme } = useTheme();
  const styles = makeStyles(theme);
  // Uses isWithinRange from doctorReportAssembler — same filtering as the PDF assembler.
  const appts = appointments
    .filter((c) => {
      if (!c.scheduledAt) return true; // undated — always include (mirrors assembler)
      return isWithinRange(c.scheduledAt, dateFrom, dateTo);
    })
    .sort((a, b) => {
      const sa = a.scheduledAt ?? '9999';
      const sb = b.scheduledAt ?? '9999';
      return sa.localeCompare(sb);
    });

  if (appts.length === 0) {
    return <Text style={styles.previewBody}>{noDataLabel}</Text>;
  }

  return (
    <>
      {appts.map((a) => (
        <Text key={a.id} style={styles.previewBody}>
          {a.scheduledAt ? a.scheduledAt.substring(0, 10) : '—'}: {a.title} · {a.done ? doneLabel : pendingLabel}
        </Text>
      ))}
    </>
  );
}

// ─── Styles — ห้องแม่ Phase 2 B4: full semantic T.* migration ────────────────

function makeStyles(t: ThemeTokens) {
  return StyleSheet.create({
  container: { flex: 1, backgroundColor: t.color.surface.base },

  // Header row
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: t.color.surface.divider,
  },
  backBtn: { minWidth: 44, minHeight: 44, justifyContent: 'center' },
  backBtnText: { fontSize: 22, color: t.color.text.primary },
  backBtnSpacer: { minWidth: 44 },
  navTitle: {
    flex: 1,
    textAlign: 'center',
    fontFamily: t.type.label.fontFamily,
    fontSize: t.type.bodyLarge.size,
    lineHeight: t.type.bodyLarge.lineHeight,
    color: t.color.text.heading,
  },

  // Builder
  builderContent: { paddingHorizontal: 20, paddingBottom: 32 },
  sectionLabel: {
    fontFamily: t.type.label.fontFamily,
    fontSize: t.type.label.size,
    lineHeight: t.type.label.lineHeight,
    letterSpacing: t.type.label.letterSpacing,
    color: t.color.text.botanical,
    marginTop: 20,
    marginBottom: 8,
  },

  // Month picker fields (v2 §8A.2 — replace preset chips)
  pickerFieldLabel: {
    fontFamily: t.type.caption.fontFamily,
    fontSize: t.type.caption.size,
    color: t.color.text.primary,
    marginTop: 12,
    marginBottom: 4,
  },
  pickerField: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderRadius: t.radius.md,
    borderWidth: 1.5,
    borderColor: t.color.surface.divider,
    backgroundColor: t.color.surface.base,
    minHeight: 48,
  },
  pickerFieldError: {
    borderColor: t.input.border.error,
  },
  pickerFieldValue: {
    fontFamily: t.type.label.fontFamily,
    fontSize: t.type.body.size,
    lineHeight: t.type.body.lineHeight,
    color: t.color.text.heading,
  },
  pickerFieldChevron: {
    fontSize: 18,
    color: t.color.text.primary,
  },
  rangeError: {
    fontFamily: t.type.caption.fontFamily,
    fontSize: t.type.caption.size,
    color: t.input.border.error,
    marginTop: 6,
  },

  // Manifest card
  manifestCard: {
    backgroundColor: t.color.surface.subtle,
    borderRadius: t.radius.md,
    padding: 16,
    gap: 10,
  },
  manifestRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
  manifestIcon: { fontSize: 16, color: t.color.text.primary, marginTop: 1, minWidth: 20 },
  manifestLabel: {
    fontFamily: t.type.caption.fontFamily,
    fontSize: t.type.caption.size,
    color: t.color.text.heading,
    flex: 1,
  },
  // mobile-reviewer fix (cluster 6 review): plain-text badge replacing the
  // tappable-looking "☐" glyph on the lab-notes row.
  manifestBadge: {
    fontFamily: t.type.caption.fontFamily,
    fontSize: t.type.caption.size,
    color: t.color.text.primary,
  },

  // Sensitive-notes Toggle row (Task #105 Phase 2 — pdf-doctor-ui.md §2.2.7
  // token table; every token here is an EXISTING ห้องแม่ semantic token —
  // no new hex/primitive introduced, per that section's binding rule).
  manifestIconGranted: {
    fontSize: 16,
    color: t.color.text.primary,
    marginTop: 1,
    minWidth: 20,
  },
  sensitiveNotesTextGroup: {
    flex: 1,
  },
  sensitiveNotesHelper: {
    fontFamily: t.type.caption.fontFamily,
    fontSize: t.type.caption.size,
    lineHeight: t.type.caption.lineHeight,
    color: t.color.text.secondary, // jade-600, ≥15sp only per build-spec R4 (§2.2.7)
    marginTop: 2,
  },
  // Touch target: the TouchableOpacity itself is the ≥48×48dp hit area
  // (§2.2.3 WCAG 2.5.8/2.5.5) — the visible track inside it is smaller
  // (a standard switch track), centered within the padded touchable.
  sensitiveNotesToggleTrack: {
    minWidth: 48,
    minHeight: 48,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sensitiveNotesToggleTrackInner: {
    width: 44,
    height: 24,
    borderRadius: 12,
    backgroundColor: t.color.surface.divider, // hairline track, Off (§2.2.7)
    justifyContent: 'center',
    paddingHorizontal: 2,
  },
  sensitiveNotesToggleTrackInnerOn: {
    backgroundColor: t.color.accent.interactive, // amber-700 fill, On (§2.2.7)
  },
  sensitiveNotesToggleThumb: {
    width: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: t.color.surface.base, // ivory-100 thumb, Off (§2.2.7)
    alignSelf: 'flex-start',
  },
  sensitiveNotesToggleThumbOn: {
    // t.color.text.onDark = white (#FFFFFF) — the existing "text/element on
    // a colored surface" token, reused here for the thumb-on-accent.interactive
    // pair (§2.2.7 — "white on accent.interactive" 5.23:1, already computed;
    // same pair Grant's button label uses elsewhere in this file). No new hex.
    backgroundColor: t.color.text.onDark,
    alignSelf: 'flex-end',
  },

  // Where card
  whereCard: {
    backgroundColor: t.color.surface.subtle,
    borderRadius: t.radius.md,
    padding: 16,
    gap: 6,
  },
  whereText: {
    fontFamily: t.type.caption.fontFamily,
    fontSize: t.type.caption.size,
    color: t.color.text.primary,
  },

  // Buttons
  primaryBtn: {
    backgroundColor: t.button.primary.bg,
    borderRadius: t.radius.md,
    minHeight: t.button.primary.height,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 24,
  },
  primaryBtnDisabled: { backgroundColor: t.scrim.amber },
  primaryBtnText: {
    fontFamily: t.type.label.fontFamily,
    fontSize: t.type.body.size,
    color: t.color.text.onDark,
  },
  primaryBtnTextDisabled: { opacity: 0.7 },
  previewBtnMt: { marginTop: 24 },

  secondaryBtn: {
    borderRadius: t.radius.md,
    minHeight: t.button.primary.height,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 24,
    borderWidth: 1.5,
    borderColor: t.color.accent.identity,
    flex: 1,
  },
  secondaryBtnText: {
    fontFamily: t.type.label.fontFamily,
    fontSize: t.type.body.size,
    color: t.color.text.primary,
  },

  // Generating
  generatingContainer: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 16 },
  generatingText: {
    fontFamily: t.type.body.fontFamily,
    fontSize: t.type.body.size,
    color: t.color.text.primary,
  },

  // Error
  errorContainer: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, gap: 16 },
  errorTitle: {
    fontFamily: t.type.body.fontFamily,
    fontSize: t.type.body.size,
    color: t.color.text.heading,
    textAlign: 'center',
  },

  // Consent blocked
  blockedContainer: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, gap: 12 },
  blockedText: {
    fontFamily: t.type.body.fontFamily,
    fontSize: t.type.body.size,
    color: t.color.text.primary,
    textAlign: 'center',
  },
  rearmBtn: {
    paddingVertical: 10,
    paddingHorizontal: 20,
    borderRadius: t.radius.sm,
    borderWidth: 1.5,
    borderColor: t.color.accent.identity,
  },
  rearmBtnText: {
    fontFamily: t.type.label.fontFamily,
    fontSize: t.type.caption.size,
    color: t.color.text.primary,
  },

  // Step-up LOCKLESS_FLOOR type-to-confirm input (mirrors DeleteAccountSheet's confirmInput)
  floorInput: {
    minHeight: t.input.height,
    backgroundColor: t.input.bg,
    borderWidth: 1.5,
    borderColor: t.input.border.default,
    borderRadius: t.radius.md,
    paddingHorizontal: 16,
    paddingVertical: 12,
    fontFamily: t.type.body.fontFamily,
    fontSize: t.type.body.size,
    color: t.input.text,
    width: '100%',
  },

  // Preview
  previewScroll: { flex: 1 },
  previewContent: { paddingHorizontal: 16, paddingVertical: 20 },
  previewPage: {
    backgroundColor: t.color.surface.subtle,
    borderRadius: t.radius.sm,
    padding: 20,
    ...t.elev[1],
  },
  previewH1: {
    fontFamily: t.type.label.fontFamily,
    fontSize: t.type.heading2.size,
    color: t.color.text.heading,
    marginBottom: 4,
  },
  previewRange: {
    fontFamily: t.type.caption.fontFamily,
    fontSize: t.type.caption.size,
    color: t.color.text.primary,
    marginBottom: 4,
  },
  previewH2: {
    fontFamily: t.type.label.fontFamily,
    fontSize: t.type.body.size,
    color: t.color.text.primary,
    marginTop: 14,
    marginBottom: 4,
  },
  previewBody: {
    fontFamily: t.type.caption.fontFamily,
    fontSize: t.type.caption.size,
    color: t.color.text.heading,
    marginBottom: 2,
  },
  previewPlaceholder: {
    fontFamily: t.type.caption.fontFamily,
    fontSize: t.type.micro.size,
    color: t.color.text.primary,
    fontStyle: 'italic',
  },
  previewLabHidden: {
    fontFamily: t.type.caption.fontFamily,
    fontSize: t.type.micro.size,
    color: t.color.text.primary,
    marginTop: 12,
    fontStyle: 'italic',
  },
  previewDisclaimer: {
    fontFamily: t.type.micro.fontFamily,
    fontSize: t.type.micro.size,
    color: t.color.text.primary,
    marginTop: 12,
  },
  divider: { height: 1, backgroundColor: t.color.surface.divider, marginVertical: 12 },
  chartContainer: { marginVertical: 8 },
  previewChartCaption: {
    fontFamily: t.type.micro.fontFamily,
    fontSize: t.type.micro.size,
    color: t.color.text.primary,
    textAlign: 'center',
    marginTop: 2,
  },

  // Action bar
  actionBar: {
    flexDirection: 'row',
    gap: 12,
    paddingHorizontal: 20,
    paddingVertical: 12,
    borderTopWidth: 1,
    borderTopColor: t.color.surface.divider,
    backgroundColor: t.color.surface.base,
  },

  // ── Month/year picker modal styles (FIX 3, §8A.2) ───────────────────────────
  pickerOverlay: {
    flex: 1,
    justifyContent: 'flex-end',
    backgroundColor: t.scrim.color,
  },
  pickerCard: {
    backgroundColor: t.color.surface.base,
    borderTopLeftRadius: t.radius.lg,
    borderTopRightRadius: t.radius.lg,
    paddingHorizontal: 16,
    paddingBottom: 32,
    paddingTop: 4,
  },
  pickerHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: t.color.surface.divider,
    marginBottom: 12,
  },
  pickerCancelBtn: { minWidth: 56, paddingVertical: 4 },
  pickerCancelText: {
    fontFamily: t.type.body.fontFamily,
    fontSize: t.type.body.size,
    color: t.color.text.primary,
  },
  pickerTitle: {
    fontFamily: t.type.label.fontFamily,
    fontSize: t.type.body.size,
    color: t.color.text.heading,
    textAlign: 'center',
    flex: 1,
  },
  pickerDoneBtn: { minWidth: 56, paddingVertical: 4, alignItems: 'flex-end' },
  pickerDoneText: {
    fontFamily: t.type.label.fontFamily,
    fontSize: t.type.body.size,
    color: t.color.text.primary,
  },

  // Year stepper row
  pickerYearRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 24,
    marginBottom: 16,
  },
  pickerStepBtn: {
    minWidth: 44,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pickerStepText: { fontSize: 22, color: t.color.text.primary },
  pickerYearLabel: {
    fontFamily: t.type.label.fontFamily,
    fontSize: t.type.bodyLarge.size,
    color: t.color.text.heading,
    minWidth: 100,
    textAlign: 'center',
  },

  // 12-month grid: 3 rows × 4 cols
  pickerMonthGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    justifyContent: 'center',
  },
  pickerMonthCell: {
    width: '22%',
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: t.radius.md,
    borderWidth: 1,
    borderColor: t.color.surface.divider,
    backgroundColor: t.color.surface.base,
  },
  pickerMonthCellSelected: {
    backgroundColor: t.color.surface.wash.roselle,
    borderColor: t.color.accent.identity,
  },
  pickerMonthLabel: {
    fontFamily: t.type.caption.fontFamily,
    fontSize: t.type.caption.size,
    color: t.color.text.heading,
    textAlign: 'center',
  },
  pickerMonthLabelSelected: {
    fontFamily: t.type.label.fontFamily,
    color: t.color.text.heading,
  },
});
}
