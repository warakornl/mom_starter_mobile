/**
 * doctorPdfPreviewConsentGate.rntl.test.tsx — TDD (written BEFORE the fix),
 * real hooks / real render component test for Task #101.
 *
 * BUG: the on-screen ReportPreview (SelfLogPreviewSection,
 * MedicationPreviewSection, KickCountPreviewSection,
 * AppointmentPreviewSection) read the sync stores DIRECTLY and decoded
 * base64 themselves, gated ONLY by includeSensitiveNotes — NOT by the
 * general_health scope gate that ALREADY protects the PDF's own HTML (via
 * buildGatedDoctorReportInput). Result: a mother who granted pdf_egress but
 * withdrew general_health would still SEE medication/kick-count/appointment/
 * self-log content in the on-screen preview even though the PDF itself
 * would correctly omit it — a consent inconsistency (latent 🔴).
 *
 * FIX: ReportPreview now renders EXCLUSIVELY from `builderState.gatedInput`
 * — the SAME gated DoctorReportInput (from buildGatedDoctorReportInput)
 * that produced the PDF HTML. This test proves, end-to-end through a REAL
 * render (no useRef-stubbing harness — see doctorPdfStepUpBackground.rntl.
 * test.tsx for the same real-hooks convention in this module):
 *
 *   1. general_health EXCLUDED (withdrawn) -> preview shows NO medication /
 *      kick-count / appointment / self-log CONTENT (fixture-unique strings
 *      absent), mirroring the HTML text-extraction proof at the screen level.
 *   2. general_health GRANTED -> preview DOES show that content (positive
 *      case — proves the gate isn't just accidentally hiding everything).
 */
import React from 'react';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react-native';

import { DoctorPdfScreen } from './DoctorPdfScreen';
import { LanguageProvider } from '../i18n/LanguageContext';
import { ThemeProvider } from '../theme/ThemeContext';
import { consentStore } from '../consent/consentStore';
import { kickCountSyncStore } from '../kickCount/kickCountSyncStore';
import { calendarSyncStore } from '../sync/calendarSyncStore';
import { selfLogSyncStore } from '../selfLog/selfLogSyncStore';
import { medicationPlanSyncStore } from '../medication/medicationPlanSyncStore';
import { medicationLogSyncStore } from '../medication/medicationLogSyncStore';
import { encodeFieldToBase64 } from '../capture/captureScreenLogic';

// ── Deterministic device-auth mock: authenticate() resolves success
//    immediately so the build completes without a real OS prompt. ─────────
jest.mock('../accountRights/deviceAuthAdapter', () => {
  const actual = jest.requireActual('../accountRights/deviceAuthAdapter');
  return {
    ...actual,
    createRealDeviceAuthAdapter: () => ({
      getEnrolledLevel: jest.fn(async () => 3), // BIOMETRIC
      authenticate: jest.fn(async () => ({ success: true })),
    }),
  };
});

const mockTokenStorage = { load: jest.fn(), save: jest.fn(), clear: jest.fn() };
const baseProfile = {
  edd: '2026-12-01',
  gestationalWeek: 20,
  lifecycle: 'pregnant' as const,
};

// Fixture-unique strings — chosen so a false-positive substring match
// against unrelated UI copy is implausible.
const MED_NAME = 'ZzzFolicAcidUniqueMed';
const APPT_TITLE = 'ZzzAncVisitUniqueAppt';

function seedStores(): void {
  jest.spyOn(kickCountSyncStore, 'getActiveSessions').mockReturnValue([
    {
      id: 'kick-1',
      startedAt: '2026-07-05T09:00',
      endedAt: '2026-07-05T09:20',
      movementCount: 10,
      targetCount: 10,
      status: 'completed',
      durationSeconds: 1200,
      gestationalWeekAtStart: 20,
      note: null,
      version: 1,
      createdAt: '2026-07-05T09:20:00Z',
      updatedAt: '2026-07-05T09:20:00Z',
    },
  ]);
  jest.spyOn(calendarSyncStore, 'getActiveChecklistItems').mockReturnValue([
    {
      id: 'appt-1',
      category: 'appointment',
      title: APPT_TITLE,
      scheduledAt: '2026-07-10T10:00',
      done: false,
      note: null,
      version: 1,
      createdAt: '2026-07-01T00:00:00Z',
      updatedAt: '2026-07-01T00:00:00Z',
    },
  ]);
  jest.spyOn(selfLogSyncStore, 'getSelfLogs').mockReturnValue([
    {
      id: 'selflog-1',
      metricType: 'weight',
      valueNumeric: encodeFieldToBase64('62.5'),
      valueNumericSecondary: null,
      unit: 'kg',
      loggedAt: '2026-07-06T08:00',
      note: null,
      version: 1,
      createdAt: '2026-07-06T08:00:00Z',
      updatedAt: '2026-07-06T08:00:00Z',
    },
  ]);
  jest.spyOn(medicationPlanSyncStore, 'getPlans').mockReturnValue([
    {
      id: 'plan-1',
      name: encodeFieldToBase64(MED_NAME),
      dose: encodeFieldToBase64('1 เม็ด'),
      scheduleRule: null, // PRN — avoids needing a real recurrence fixture
      active: true,
      version: 1,
      createdAt: '2026-07-01T00:00:00Z',
      updatedAt: '2026-07-01T00:00:00Z',
    },
  ]);
  jest.spyOn(medicationLogSyncStore, 'getLogs').mockReturnValue([
    {
      id: 'log-1',
      medicationPlanId: 'plan-1',
      occurrenceTime: '2026-07-06T08:00',
      status: 'taken',
      note: null,
      loggedAt: '2026-07-06T08:00:00Z',
      version: 1,
      createdAt: '2026-07-06T08:00:00Z',
      updatedAt: '2026-07-06T08:00:00Z',
    },
  ]);
}

function renderScreen() {
  return render(
    <ThemeProvider>
      <LanguageProvider>
        <DoctorPdfScreen
          tokenStorage={mockTokenStorage}
          apiBaseUrl="https://api.example.com"
          profile={baseProfile}
          onBack={jest.fn()}
        />
      </LanguageProvider>
    </ThemeProvider>,
  );
}

async function driveAuthorizedBuildToPreview(): Promise<void> {
  const previewBtn = await screen.findByRole('button', { name: /ดูตัวอย่าง|preview/i });
  fireEvent.press(previewBtn);
  await waitFor(
    () => {
      expect(screen.getByTestId('pdf-screen-preview')).toBeTruthy();
    },
    { timeout: 3000 },
  );
}

describe('DoctorPdfScreen — on-screen preview mirrors the PDF consent-scope gate (Task #101)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    consentStore.reset();
    consentStore.setGranted('pdf_egress', true, 'v1');
    seedStores();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('FAIL-ON-REVERT: general_health WITHDRAWN -> preview shows NO medication/kick/appointment/self-log content', async () => {
    // pdf_egress granted (master gate) but general_health explicitly NOT
    // granted (absent -> fail-closed exclude, same as a real withdrawal).
    renderScreen();

    await driveAuthorizedBuildToPreview();

    // The fixture-unique medication name and appointment title must be
    // absent — if the preview still read the raw stores directly (the bug),
    // these WOULD appear regardless of the general_health gate.
    expect(screen.queryByText(new RegExp(MED_NAME))).toBeNull();
    expect(screen.queryByText(new RegExp(APPT_TITLE))).toBeNull();
    // Self-log weight value must not appear either.
    expect(screen.queryByText(/62\.5/)).toBeNull();
    // computeAdherence's PRN taken-count line must not appear (no plan data reached the preview).
    expect(screen.queryByText(/1 ครั้ง|1 time/)).toBeNull();
  });

  it('positive case: general_health GRANTED -> preview DOES show medication/kick/appointment/self-log content', async () => {
    consentStore.setGranted('general_health', true, 'v1');
    renderScreen();

    await driveAuthorizedBuildToPreview();

    expect(screen.getByText(new RegExp(MED_NAME))).toBeTruthy();
    expect(screen.getByText(new RegExp(APPT_TITLE))).toBeTruthy();
    expect(screen.getByText(/62\.5/)).toBeTruthy();
  });
});
