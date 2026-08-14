/**
 * doctorPdfSensitiveNotesToggleR5.rntl.test.tsx — TDD (written BEFORE
 * implementation), real hooks / real render test for AC-R5
 * (pdf-doctor-sensitive-notes-toggle-behavior.md §7 AC-R5).
 *
 * AC-R5 is the one path where a PRESERVED includeSensitiveNotes=true could
 * look like a leak: toggle ON -> step-up CANCELLED (AC-R4: flag stays true,
 * nothing built) -> re-tap Preview -> step-up SUCCEEDS -> the two-factor
 * read runs with the still-ON flag. This file proves both sub-cases:
 *   (a) consent still granted at retry -> notes ARE included (expected).
 *   (b) consent REVOKED between the cancel and the retry -> notes are
 *       EXCLUDED-at-source (fail-CLOSED), driven by the PERSISTED
 *       consentStore read at GENERATING — not any in-memory "was granted
 *       earlier" value (ties AC-D1/E-N9).
 *
 * Uses a CONTROLLABLE device-auth mock (first call resolves cancel, second
 * call resolves success) — same convention as
 * doctorPdfStepUpBackground.rntl.test.tsx.
 */
import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react-native';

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
import * as captureScreenLogic from '../capture/captureScreenLogic';

let mockAuthenticateCallCount = 0;
let mockAuthenticateOutcomes: Array<{ success: boolean; error?: string }> = [];

jest.mock('../accountRights/deviceAuthAdapter', () => {
  const actual = jest.requireActual('../accountRights/deviceAuthAdapter');
  return {
    ...actual,
    createRealDeviceAuthAdapter: () => ({
      getEnrolledLevel: jest.fn(async () => 3), // BIOMETRIC
      authenticate: jest.fn(async () => {
        const outcome = mockAuthenticateOutcomes[mockAuthenticateCallCount] ?? { success: true };
        mockAuthenticateCallCount += 1;
        return outcome;
      }),
    }),
  };
});

const mockTokenStorage = {
  load: jest.fn(async () => ({
    accessToken: 'tok',
    refreshToken: 'r',
    accessTokenExpiresIn: 900,
    refreshTokenExpiresIn: 3600,
  })),
  save: jest.fn(),
  clear: jest.fn(),
};
const baseProfile = {
  edd: '2026-12-01',
  gestationalWeek: 20,
  lifecycle: 'pregnant' as const,
};

const SELFLOG_NOTE = 'ZzzR5SensitiveNoteUnique';

function seedGeneralHealthStores(): void {
  jest.spyOn(kickCountSyncStore, 'getActiveSessions').mockReturnValue([]);
  jest.spyOn(calendarSyncStore, 'getActiveChecklistItems').mockReturnValue([]);
  jest.spyOn(selfLogSyncStore, 'getSelfLogs').mockReturnValue([
    {
      id: 'selflog-1',
      metricType: 'symptom',
      valueNumeric: null,
      valueNumericSecondary: null,
      valueText: null,
      unit: null,
      loggedAt: '2026-07-06T08:00',
      note: encodeFieldToBase64(SELFLOG_NOTE),
      version: 1,
      createdAt: '2026-07-06T08:00:00Z',
      updatedAt: '2026-07-06T08:00:00Z',
    },
  ]);
  jest.spyOn(medicationPlanSyncStore, 'getPlans').mockReturnValue([]);
  jest.spyOn(medicationLogSyncStore, 'getLogs').mockReturnValue([]);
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

describe('DoctorPdfScreen — AC-R5: preserved includeSensitiveNotes across a step-up cancel then a real build', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockAuthenticateCallCount = 0;
    consentStore.reset();
    consentStore.setGranted('pdf_egress', true, 'v1');
    consentStore.setGranted('general_health', true, 'v1');
    consentStore.setGranted('sensitive_lab_results', true, 'v1');
    seedGeneralHealthStores();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('(a) consent still granted at retry: cancel then retry -> notes ARE included', async () => {
    mockAuthenticateOutcomes = [
      { success: false, error: 'user_cancel' }, // 1st Preview tap: cancel
      { success: true }, // 2nd Preview tap (retry): succeeds
    ];
    renderScreen();

    // Turn the toggle ON (consent already granted -> T-2 direct flip).
    const toggle = await screen.findByRole('switch', { name: /ผลแล็บ|lab results/i });
    fireEvent.press(toggle);
    await waitFor(() => {
      const t = screen.getByRole('switch', { name: /ผลแล็บ|lab results/i });
      expect(t.props.accessibilityState.checked).toBe(true);
    });

    // 1st Preview tap -> step-up cancels -> back to Builder, toggle PRESERVED ON.
    let previewBtn = await screen.findByRole('button', { name: /ดูตัวอย่าง|preview/i });
    fireEvent.press(previewBtn);
    await waitFor(() => {
      expect(screen.getByTestId('pdf-screen-builder')).toBeTruthy();
    });
    const toggleAfterCancel = screen.getByRole('switch', { name: /ผลแล็บ|lab results/i });
    expect(toggleAfterCancel.props.accessibilityState.checked).toBe(true); // AC-R4

    // 2nd Preview tap (retry) -> step-up succeeds -> GENERATING runs the
    // two-factor read with the still-ON flag.
    previewBtn = await screen.findByRole('button', { name: /ดูตัวอย่าง|preview/i });
    fireEvent.press(previewBtn);
    await waitFor(
      () => {
        expect(screen.getByTestId('pdf-screen-preview')).toBeTruthy();
      },
      { timeout: 3000 },
    );

    expect(screen.getByText(new RegExp(SELFLOG_NOTE))).toBeTruthy();
  });

  it('(b) consent REVOKED between cancel and retry: notes are EXCLUDED-at-source, driven by the PERSISTED read', async () => {
    mockAuthenticateOutcomes = [
      { success: false, error: 'user_cancel' },
      { success: true },
    ];
    renderScreen();

    const toggle = await screen.findByRole('switch', { name: /ผลแล็บ|lab results/i });
    fireEvent.press(toggle);
    await waitFor(() => {
      const t = screen.getByRole('switch', { name: /ผลแล็บ|lab results/i });
      expect(t.props.accessibilityState.checked).toBe(true);
    });

    let previewBtn = await screen.findByRole('button', { name: /ดูตัวอย่าง|preview/i });
    fireEvent.press(previewBtn);
    await waitFor(() => {
      expect(screen.getByTestId('pdf-screen-builder')).toBeTruthy();
    });

    // Simulate a revoke in ManageConsents between the cancel and the retry.
    consentStore.setGranted('sensitive_lab_results', false, 'v1');

    // Toggle still renders ON (display-only, §2.1) — the flag itself is untouched.
    const toggleStillOn = screen.getByRole('switch', { name: /ผลแล็บ|lab results/i });
    expect(toggleStillOn.props.accessibilityState.checked).toBe(true);

    const isGrantedSpy = jest.spyOn(consentStore, 'isGranted');
    const decodeSpy = jest.spyOn(captureScreenLogic, 'decodeFieldFromBase64');

    previewBtn = await screen.findByRole('button', { name: /ดูตัวอย่าง|preview/i });
    fireEvent.press(previewBtn);
    await waitFor(
      () => {
        expect(screen.getByTestId('pdf-screen-preview')).toBeTruthy();
      },
      { timeout: 3000 },
    );

    // Fail-CLOSED: driven by the persisted store read at GENERATING, not an
    // in-memory "was granted earlier" shortcut.
    expect(isGrantedSpy).toHaveBeenCalledWith('sensitive_lab_results');
    const noteDecodeCalls = decodeSpy.mock.calls.filter(
      ([b64]) => b64 === encodeFieldToBase64(SELFLOG_NOTE),
    );
    expect(noteDecodeCalls.length).toBe(0);
    expect(screen.queryByText(new RegExp(SELFLOG_NOTE))).toBeNull();
    expect(screen.getAllByText(/ผลถูกซ่อน|results hidden/i).length).toBeGreaterThan(0);
  });
});
