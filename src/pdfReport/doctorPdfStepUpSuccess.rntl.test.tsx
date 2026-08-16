/**
 * doctorPdfStepUpSuccess.rntl.test.tsx — TDD (written BEFORE the fix), real
 * hooks/real render component test for the on-device "stuck spinner after
 * successful Face ID" bug.
 *
 * Root cause: presenting the OS Face ID sheet resigns the app active, so
 * AppState fires 'inactive' (and sometimes 'background') WHILE the screen is
 * sitting in the 'stepup_prompting' phase waiting on authenticate() to
 * resolve. The existing AppState listener treated ANY inactive/background
 * during an in-flight step-up as a user-abandon — incrementing the attempt
 * token and cancelling the phase — even though the OS dialog (not the user)
 * caused it. When authenticate() then resolves success, the attempt token is
 * already stale, so the GENERATING/resolution handlers silently drop the
 * result and the screen is stuck on a spinner forever (no preview, no error).
 *
 * This test models the REAL device sequence: authenticate() itself is the
 * thing that fires 'inactive' then 'active' on the captured AppState handler
 * before it resolves { success: true } — exactly mirroring the OS sheet
 * backgrounding the app mid-authentication.
 *
 * Follows the same real-hooks RNTL convention as
 * doctorPdfStepUpBackground.rntl.test.tsx (NOT the useRef-stubbing
 * motherRoom harness, which cannot observe AppState-driven bugs at all).
 */
import React from 'react';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react-native';
import { AppState } from 'react-native';

import { DoctorPdfScreen } from './DoctorPdfScreen';
import { LanguageProvider } from '../i18n/LanguageContext';
import { ThemeProvider } from '../theme/ThemeContext';
import { consentStore } from '../consent/consentStore';
import { kickCountSyncStore } from '../kickCount/kickCountSyncStore';
import { calendarSyncStore } from '../sync/calendarSyncStore';
import { selfLogSyncStore } from '../selfLog/selfLogSyncStore';
import { medicationPlanSyncStore } from '../medication/medicationPlanSyncStore';
import { medicationLogSyncStore } from '../medication/medicationLogSyncStore';

// ── Device-auth mock whose authenticate() simulates the OS Face ID sheet ────
// backgrounding the app: it grabs the REAL AppState listener the screen
// registered and fires 'inactive' then 'active' on it BEFORE resolving
// success — exactly what happens on a real iPhone when the Face ID sheet is
// presented and dismissed.
let mockCapturedAppStateHandler: ((state: string) => void) | null = null;
let mockAuthenticateCallCount = 0;

jest.mock('../accountRights/deviceAuthAdapter', () => {
  const actual = jest.requireActual('../accountRights/deviceAuthAdapter');
  return {
    ...actual,
    createRealDeviceAuthAdapter: () => ({
      getEnrolledLevel: jest.fn(async () => 3), // BIOMETRIC_STRONG
      authenticate: jest.fn(async () => {
        mockAuthenticateCallCount += 1;
        // Real device timing: authenticateAsync() is a native-bridge call —
        // by the time the OS actually presents the Face ID sheet, React has
        // long since committed the PROMPTING state update (the native
        // dialog takes real device time to appear). Yield a macrotask here
        // so this mock mirrors that gap instead of firing AppState
        // synchronously in the same tick as the call (which would race
        // ahead of React's commit and not reproduce the real bug).
        await new Promise((r) => setTimeout(r, 0));
        // Simulate the OS Face ID sheet: presenting it resigns the app
        // active (inactive), then it's dismissed (active) — all before
        // authenticate() resolves.
        if (mockCapturedAppStateHandler) {
          mockCapturedAppStateHandler('inactive');
          mockCapturedAppStateHandler('active');
        }
        return { success: true };
      }),
    }),
  };
});

const mockTokenStorage = { load: jest.fn(), save: jest.fn(), clear: jest.fn() };
const baseProfile = {
  edd: '2026-12-01',
  gestationalWeek: 20,
  lifecycle: 'pregnant' as const,
};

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

describe('DoctorPdfScreen — successful Face ID that itself backgrounds the app during PROMPTING still reaches Preview', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockCapturedAppStateHandler = null;
    mockAuthenticateCallCount = 0;
    consentStore.reset();
    consentStore.setGranted('pdf_egress', true, 'v1');
    consentStore.setGranted('general_health', true, 'v1');
    jest.spyOn(kickCountSyncStore, 'getActiveSessions').mockReturnValue([]);
    jest.spyOn(calendarSyncStore, 'getActiveChecklistItems').mockReturnValue([]);
    jest.spyOn(selfLogSyncStore, 'getSelfLogs').mockReturnValue([]);
    jest.spyOn(medicationPlanSyncStore, 'getPlans').mockReturnValue([]);
    jest.spyOn(medicationLogSyncStore, 'getLogs').mockReturnValue([]);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('reaches pdf-screen-preview after Face ID succeeds, even though the OS sheet fired inactive/active mid-PROMPTING', async () => {
    renderScreen();

    // The AppState listener is registered on MOUNT (the effect around
    // lines 288-318 of DoctorPdfScreen.tsx), before Preview is ever tapped
    // — capture it immediately so the mocked authenticate() (above) can
    // drive it the instant it is invoked, mirroring the real OS Face ID
    // sheet's effect on AppState.
    const addEventListenerSpy = AppState.addEventListener as jest.Mock;
    const changeCall = addEventListenerSpy.mock.calls.find((c) => c[0] === 'change');
    expect(changeCall).toBeDefined();
    mockCapturedAppStateHandler = changeCall![1] as (state: string) => void;

    const previewBtn = await screen.findByRole('button', { name: /ดูตัวอย่าง|preview/i });

    fireEvent.press(previewBtn);

    // Wait until authenticate() has actually been invoked (which itself
    // synchronously fires inactive/active on the captured handler before
    // resolving success) and let the rest of the flow settle: GENERATING
    // starts, the synchronous assembler resolves, preview is reached.
    await waitFor(() => {
      expect(mockAuthenticateCallCount).toBeGreaterThan(0);
    });

    await waitFor(() => {
      expect(screen.getByTestId('pdf-screen-preview')).toBeTruthy();
    });
  });
});
