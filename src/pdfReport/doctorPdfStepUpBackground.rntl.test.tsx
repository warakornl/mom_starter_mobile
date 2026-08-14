/**
 * doctorPdfStepUpBackground.rntl.test.tsx — TDD (written BEFORE the fix), real
 * hooks/real render component test for Task #94 item 4 (appsec F-1).
 *
 * F-1 finding: `pdfStepUpSession.ts` (the purpose-built consume-once +
 * timeout-invalidate `StepUpAuthorization` record) was fully unit-tested in
 * isolation (pdfStepUpSession.test.ts) but never actually wired into
 * DoctorPdfScreen's step-up flow — it was dead code. This test proves the
 * REAL, WIRED behavior end-to-end: backgrounding the app while a build is
 * authenticated-and-generating discards the in-flight result — no preview
 * is ever shown from a background-abandoned attempt (S-6, AC-8).
 *
 * Deliberately uses react-test-renderer via @testing-library/react-native
 * (the project's ".rntl.test.tsx" real-render convention — see
 * kickCountHomeRetry.rntl.test.tsx) — NOT the useRef-stubbing
 * doctorPdfScreen.motherRoom.test.tsx harness (which replaces useRef/
 * useEffect with no-op shims and therefore cannot observe this bug at all).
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

// ── Deterministic, controllable device-auth mock ────────────────────────────
// authenticate() never resolves until the test manually resolves it — this
// lets us drive the screen into 'generating' (AUTHENTICATED consumed) and
// THEN background the app before assembly settles (AC-8 window).
let resolveAuthenticate: ((r: { success: boolean }) => void) | null = null;

jest.mock('../accountRights/deviceAuthAdapter', () => {
  const actual = jest.requireActual('../accountRights/deviceAuthAdapter');
  return {
    ...actual,
    createRealDeviceAuthAdapter: () => ({
      getEnrolledLevel: jest.fn(async () => 3), // BIOMETRIC
      authenticate: jest.fn(
        () =>
          new Promise((resolve) => {
            resolveAuthenticate = resolve;
          }),
      ),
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

describe('DoctorPdfScreen — background-during-GENERATING discards the in-flight build (S-6/AC-8, F-1 real wiring)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    resolveAuthenticate = null;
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

  it('backgrounding mid-PROMPTING (before authenticate resolves) never reaches Preview even if authenticate later resolves success', async () => {
    renderScreen();

    const previewBtn = await screen.findByRole('button', { name: /ดูตัวอย่าง|preview/i });
    fireEvent.press(previewBtn);

    // Wait until the real authenticate() call is in flight (PROMPTING).
    await waitFor(() => {
      expect(resolveAuthenticate).not.toBeNull();
    });

    // Grab the REAL AppState listener DoctorPdfScreen registered (RN's
    // jest-expo preset auto-mocks AppState.addEventListener as a jest.fn()
    // — see calendarBootForegroundPushZero.rntl.test.tsx for the same
    // pattern in this repo).
    const addEventListenerSpy = AppState.addEventListener as jest.Mock;
    const changeCall = addEventListenerSpy.mock.calls.find((c) => c[0] === 'change');
    expect(changeCall).toBeDefined();
    const handleAppState = changeCall![1] as (state: string) => void;

    // Background the app while the OS prompt is (logically) up.
    act(() => {
      handleAppState('background');
    });

    // Now let the (stale) authenticate promise resolve success — this must
    // NOT produce a visible Preview; the attempt was abandoned on background.
    await act(async () => {
      resolveAuthenticate?.({ success: true });
      await Promise.resolve();
      await Promise.resolve();
    });

    // Foreground again.
    act(() => {
      handleAppState('active');
    });

    // No preview screen ever appears from the stale/abandoned attempt.
    expect(screen.queryByTestId('pdf-screen-preview')).toBeNull();

    // The Builder is reachable again (screen recovered to a usable state,
    // not stuck showing a stale prompting/generating UI).
    await waitFor(() => {
      expect(screen.getByTestId('pdf-screen-builder')).toBeTruthy();
    });
  });

  it('backgrounding mid-GENERATING (auth already succeeded, assembly still in flight) discards the result — AC-8 exact window', async () => {
    // On-device assembly is near-instant (no network, spec §0) — the
    // realistic AC-8 window is the microtask gap between authenticate()
    // resolving (which synchronously drives GENERATING to start, where
    // stepUpAuthRef is created+consumed — task #94 item 4) and the
    // assembler's promise settling. Backgrounding is fired in that gap.
    renderScreen();

    const previewBtn = await screen.findByRole('button', { name: /ดูตัวอย่าง|preview/i });
    fireEvent.press(previewBtn);

    await waitFor(() => {
      expect(resolveAuthenticate).not.toBeNull();
    });

    const addEventListenerSpy = AppState.addEventListener as jest.Mock;
    const changeCall = addEventListenerSpy.mock.calls.find((c) => c[0] === 'change');
    const handleAppState = changeCall![1] as (state: string) => void;

    // Resolve auth (success) — this synchronously drives GENERATING to
    // start via runGatedPdfBuild's onStateChange('GENERATING') callback,
    // which is where stepUpAuthRef is created+consumed (task #94 item 4).
    // Background IMMEDIATELY after, before awaiting the outer promise —
    // this is the tightest realistic AC-8 window for a near-instant,
    // no-network on-device assembly.
    //
    // Deliberately a SYNCHRONOUS act() (not `await act(async () => ...)`)
    // here: on-device assembly (buildDoctorReportHtml) is itself fully
    // synchronous, so an async act() that awaits would drain the ENTIRE
    // microtask queue — including the assembler settling and
    // runStepUpAttempt's resolution — in one flush, closing the AC-8
    // window before `background` could ever be injected into it. A
    // synchronous act() flushes only the synchronous React update
    // (PROMPTING -> GENERATING, stepUpAuthRef consumed) and returns
    // control to this test BEFORE the still-pending assembler promise
    // chain resolves, leaving a real gap for `handleAppState('background')`
    // to land in.
    act(() => {
      resolveAuthenticate?.({ success: true });
    });
    act(() => {
      handleAppState('background');
    });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });
    act(() => {
      handleAppState('active');
    });

    expect(screen.queryByTestId('pdf-screen-preview')).toBeNull();
    await waitFor(() => {
      expect(screen.getByTestId('pdf-screen-builder')).toBeTruthy();
    });
  });
});
