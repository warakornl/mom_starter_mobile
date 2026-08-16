/**
 * doctorPdfStepUpBackgroundHardening.rntl.test.tsx — TDD for the residual 🟡
 * hardening gap flagged alongside commit 27671d9 (the stepup_prompting-no-
 * abandon fix), PLUS a device-regression revert (f4d1e31 -> reverted).
 *
 * Gap 1 (REVERTED, see below) — f4d1e31 added a synchronous
 * `appStateRef.current` check at the PROMPTING->GENERATING transition that
 * aborted the build if appStateRef still read inactive/background at that
 * instant. This was a CONFIRMED device regression: on a real device, when
 * Face ID succeeds the OS dismisses the sheet, but the AppState 'active'
 * event is delivered ASYNCHRONOUSLY and is NOT guaranteed to arrive before
 * authenticate() resolves and onStateChange('GENERATING') runs (same
 * microtask, pdfStepUpOrdering.ts:47-58). So appStateRef.current was still
 * stale at 'inactive'/'background' (set while the Face ID sheet was up, left
 * stale by 27671d9's own no-abandon-during-prompting fix) and Gap 1 wrongly
 * aborted EVERY real success — tap Preview -> Face ID -> authenticate ->
 * silently back to builder, no preview, every time. Every pre-existing
 * success test in this repo happened to fire an explicit 'active' event
 * before resolving auth (see doctorPdfStepUpBackground.rntl.test.tsx line
 * ~179 and doctorPdfStepUpSuccess.rntl.test.tsx lines 67-68), which masked
 * the bug in CI while it was broken on every real device. Gap 1 has been
 * REVERTED — the tests below now assert the device-realistic behavior
 * (success resolving while appStateRef is still stale 'inactive'/
 * 'background' — 'active' not yet delivered — still reaches preview). Do NOT
 * re-add a synchronous appStateRef abort at this transition; the residual
 * 🟡 (assembler briefly decodes while backgrounded, result discarded, never
 * displayed) is a known, already-tracked follow-up.
 *
 * Gap 2 (LOWER, unaffected by the revert) — backgrounding while sitting on
 * an already-rendered stepup_floor sheet (stepUpInFlightRef.current is
 * already false there) must still abandon cleanly, independent of the
 * in-flight guard.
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

  // ── Gap 1 (REVERTED — device-realistic success must reach preview) ─────────

  it('device regression (f4d1e31 revert): background during PROMPTING that resolves SUCCESS while appStateRef is still stale "inactive" (OS Face ID sheet dismissing, "active" not yet delivered) DOES reach preview', async () => {
    renderScreen();

    const previewBtn = await screen.findByRole('button', { name: /ดูตัวอย่าง|preview/i });
    fireEvent.press(previewBtn);

    await waitFor(() => {
      expect(resolveAuthenticate).not.toBeNull();
    });

    const handleAppState = captureAppStateHandler();

    // OS Face ID sheet backgrounds the app (27671d9: this must NOT abandon).
    act(() => {
      handleAppState('inactive');
    });

    // Auth resolves SUCCESS while appStateRef.current is STILL 'inactive' —
    // on a real device the 'active' AppState event that follows sheet
    // dismissal is delivered asynchronously and is NOT guaranteed to land
    // before authenticate() resolves and onStateChange('GENERATING') runs
    // synchronously in the same microtask (pdfStepUpOrdering.ts:47-58). This
    // is the exact device-realistic race that f4d1e31's Gap 1 got wrong —
    // deliberately do NOT fire 'active' here.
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

  it('device regression (f4d1e31 revert): same race with appStateRef stuck at "background" instead of "inactive" also DOES reach preview', async () => {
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
