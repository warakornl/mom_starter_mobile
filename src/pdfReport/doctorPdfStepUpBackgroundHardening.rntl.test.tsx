/**
 * doctorPdfStepUpBackgroundHardening.rntl.test.tsx — TDD (written BEFORE the
 * fix) for the two residual 🟡 hardening gaps flagged by mobile-reviewer +
 * appsec alongside commit 27671d9 (the stepup_prompting-no-abandon fix).
 *
 * Gap 1 (MEDIUM) — background during PROMPTING that then resolves SUCCESS
 * must NOT proceed to assemble/commit health data while the app is
 * backgrounded. AC-8's intent (no health assembly for a user who has left)
 * applies at the moment of authenticated success, not just mid-GENERATING.
 *
 * Gap 2 (LOWER) — backgrounding while sitting on an already-rendered
 * stepup_floor sheet (stepUpInFlightRef.current is already false there) must
 * still abandon cleanly, independent of the in-flight guard.
 *
 * Same real-hooks RNTL convention as doctorPdfStepUpBackground.rntl.test.tsx
 * / doctorPdfStepUpSuccess.rntl.test.tsx (NOT the useRef-stubbing motherRoom
 * harness, which cannot observe AppState-driven bugs at all).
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
// authenticate() never resolves until the test manually resolves it — lets
// us background the app WHILE still sitting in stepup_prompting, then
// resolve success afterwards (Gap 1's exact window).
let resolveAuthenticate: ((r: { success: boolean }) => void) | null = null;
// mockEnrolledLevel: 3 (BIOMETRIC_STRONG) by default -> PROMPTING. The
// stepup_floor test overrides this to 0 (NONE) so the gate routes straight
// to LOCKLESS_FLOOR instead (pdfStepUpGate.ts §2), skipping authenticate().
let mockEnrolledLevel = 3;

jest.mock('../accountRights/deviceAuthAdapter', () => {
  const actual = jest.requireActual('../accountRights/deviceAuthAdapter');
  return {
    ...actual,
    createRealDeviceAuthAdapter: () => ({
      getEnrolledLevel: jest.fn(async () => mockEnrolledLevel),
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

function captureAppStateHandler(): (state: string) => void {
  const addEventListenerSpy = AppState.addEventListener as jest.Mock;
  const changeCall = addEventListenerSpy.mock.calls.find((c) => c[0] === 'change');
  expect(changeCall).toBeDefined();
  return changeCall![1] as (state: string) => void;
}

describe('DoctorPdfScreen — step-up background hardening (Gap 1 + Gap 2, post-27671d9)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    resolveAuthenticate = null;
    mockEnrolledLevel = 3;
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

  // ── Gap 1 ──────────────────────────────────────────────────────────────────

  it('Gap 1: background during PROMPTING that resolves SUCCESS while still backgrounded does NOT reach preview — returns to builder', async () => {
    renderScreen();

    const previewBtn = await screen.findByRole('button', { name: /ดูตัวอย่าง|preview/i });
    fireEvent.press(previewBtn);

    await waitFor(() => {
      expect(resolveAuthenticate).not.toBeNull();
    });

    const handleAppState = captureAppStateHandler();

    // OS Face ID sheet backgrounds the app (27671d9: this must NOT abandon).
    act(() => {
      handleAppState('background');
    });

    // Auth resolves SUCCESS while the app is STILL backgrounded (never
    // foregrounded again before the resolution is handled) — the gate must
    // not proceed to assemble/commit health data in this state.
    await act(async () => {
      resolveAuthenticate?.({ success: true });
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(screen.queryByTestId('pdf-screen-preview')).toBeNull();
    await waitFor(() => {
      expect(screen.getByTestId('pdf-screen-builder')).toBeTruthy();
    });
  });

  it('Gap 1 control: auth success while app is FOREGROUND still reaches preview as today', async () => {
    renderScreen();

    const previewBtn = await screen.findByRole('button', { name: /ดูตัวอย่าง|preview/i });
    fireEvent.press(previewBtn);

    await waitFor(() => {
      expect(resolveAuthenticate).not.toBeNull();
    });

    // No backgrounding at all — app stays foreground throughout.
    await act(async () => {
      resolveAuthenticate?.({ success: true });
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });

    await waitFor(() => {
      expect(screen.getByTestId('pdf-screen-preview')).toBeTruthy();
    });
  });

  // ── Gap 2 ──────────────────────────────────────────────────────────────────

  it('Gap 2: backgrounding while sitting on stepup_floor abandons back to builder', async () => {
    mockEnrolledLevel = 0; // NONE device -> LOCKLESS_FLOOR, no authenticate() call
    renderScreen();

    const previewBtn = await screen.findByRole('button', { name: /ดูตัวอย่าง|preview/i });
    fireEvent.press(previewBtn);

    await waitFor(() => {
      expect(screen.getByTestId('pdf-screen-stepup-floor')).toBeTruthy();
    });

    const handleAppState = captureAppStateHandler();

    // stepUpInFlightRef.current is already false here (the floor sheet is
    // idle, awaiting input) — the fix must abandon on phase alone.
    act(() => {
      handleAppState('background');
    });

    await waitFor(() => {
      expect(screen.getByTestId('pdf-screen-builder')).toBeTruthy();
    });
    expect(screen.queryByTestId('pdf-screen-stepup-floor')).toBeNull();
  });

  it('Gap 2 control: stepup_prompting background (27671d9) still does NOT abandon — success still reaches preview', async () => {
    renderScreen();

    const previewBtn = await screen.findByRole('button', { name: /ดูตัวอย่าง|preview/i });
    fireEvent.press(previewBtn);

    await waitFor(() => {
      expect(resolveAuthenticate).not.toBeNull();
    });

    const handleAppState = captureAppStateHandler();

    act(() => {
      handleAppState('background');
    });
    act(() => {
      handleAppState('active');
    });

    await act(async () => {
      resolveAuthenticate?.({ success: true });
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });

    await waitFor(() => {
      expect(screen.getByTestId('pdf-screen-preview')).toBeTruthy();
    });
  });
});
