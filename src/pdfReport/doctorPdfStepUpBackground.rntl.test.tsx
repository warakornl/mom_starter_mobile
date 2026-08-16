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

// ── Deterministic, controllable GENERATING gate (mid-GENERATING test ONLY) ──
// buildDoctorReportHtml is fully synchronous once authenticate() resolves,
// so in a Jest microtask environment the GENERATING window (onStateChange
// 'GENERATING' fires -> the assembler's promise settles) closes within the
// same microtask flush — there is no real inter-task gap to inject a
// background event into, unlike on a real device (where on-device I/O has
// non-zero wall-clock time). Mocking runGeneratingWithTimeout (the ONLY
// caller of the injected `assembler`, in pdfStepUpOrdering.ts) to hold open
// on demand lets the mid-GENERATING test deterministically land the
// background event strictly AFTER the real onStateChange('GENERATING')
// callback has fired (stepUpAuthRef consumed, UI committed to 'generating')
// and strictly BEFORE the real assembler settles — the actual AC-8 window
// its name describes. Default (gate closed) passes straight through to the
// real implementation so every other test in this suite is unaffected. This
// does NOT change pdfStepUpGate.ts, deviceAuthAdapter.ts, or the assembler's
// own logic (all untouched) — only WHEN this one wrapper delivers the
// already-computed, still-real result.
let mockResolveGeneratingGate: (() => void) | null = null;
let mockHoldGeneratingGate = false;

jest.mock('./pdfStepUpSession', () => {
  const actual = jest.requireActual('./pdfStepUpSession');
  return {
    ...actual,
    runGeneratingWithTimeout: async (build: () => Promise<unknown>, timeoutMs?: number) => {
      if (!mockHoldGeneratingGate) {
        return actual.runGeneratingWithTimeout(build, timeoutMs);
      }
      await new Promise<void>((resolve) => {
        mockResolveGeneratingGate = resolve;
      });
      return actual.runGeneratingWithTimeout(build, timeoutMs);
    },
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
    mockEnrolledLevel = 3;
    mockResolveGeneratingGate = null;
    mockHoldGeneratingGate = false;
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

  it('backgrounding mid-PROMPTING (the OS Face ID sheet itself) does NOT abandon — authenticate later resolving success reaches Preview', async () => {
    // Bug fix (stuck-spinner-after-successful-FaceID, see
    // doctorPdfStepUpSuccess.rntl.test.tsx for the full root-cause writeup):
    // presenting the OS biometric dialog itself resigns the app active, so
    // inactive/background fires here WHILE still genuinely in
    // 'stepup_prompting', even though the user never left the app. This is
    // no longer treated as an abandon — only 'stepup_floor' and
    // 'generating' (app-owned UI, no OS dialog covering the screen) still
    // abandon on background (see the two other tests in this file). This
    // test used to assert the OPPOSITE (that Preview must never be reached)
    // — that assertion encoded the very bug this fix corrects: a real
    // successful Face ID unlock is no longer discarded.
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

    // Background the app while the OS prompt is (logically) up — this is
    // the Face ID sheet itself, not the user leaving.
    act(() => {
      handleAppState('background');
    });

    // Foreground again (mirrors the OS dialog being dismissed).
    act(() => {
      handleAppState('active');
    });

    // Now let authenticate() resolve success — this attempt was never
    // abandoned, so the build proceeds and Preview is reached.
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

  it('backgrounding mid-GENERATING (auth already succeeded, assembly still in flight) discards the result — AC-8 exact window', async () => {
    // On-device assembly is near-instant (no network, spec §0), so in a
    // Jest microtask environment the GENERATING window (onStateChange
    // 'GENERATING' firing -> the assembler settling) closes within a single
    // microtask flush — there is no real inter-task gap to inject
    // `background` into, unlike on a real device. mockHoldGeneratingGate (see
    // the runGeneratingWithTimeout mock above) holds that window open on
    // demand so this test can deterministically background the app AFTER
    // the screen has genuinely committed to 'generating' (stepUpAuthRef
    // consumed, spinner UI rendered) and BEFORE the assembler's result is
    // delivered — the actual AC-8 window this test's name describes. This
    // is app-owned UI (no OS dialog covers the screen here), so this
    // background is a genuine user-leave and MUST still abandon.
    mockHoldGeneratingGate = true;
    renderScreen();

    const previewBtn = await screen.findByRole('button', { name: /ดูตัวอย่าง|preview/i });
    fireEvent.press(previewBtn);

    await waitFor(() => {
      expect(resolveAuthenticate).not.toBeNull();
    });

    const addEventListenerSpy = AppState.addEventListener as jest.Mock;
    const changeCall = addEventListenerSpy.mock.calls.find((c) => c[0] === 'change');
    const handleAppState = changeCall![1] as (state: string) => void;

    // Resolve auth (success) — drives GENERATING to start via
    // runGatedPdfBuild's onStateChange('GENERATING') callback (stepUpAuthRef
    // created+consumed, task #94 item 4), then the mocked
    // runGeneratingWithTimeout blocks on the held gate before ever calling
    // the real assembler.
    await act(async () => {
      resolveAuthenticate?.({ success: true });
    });

    // The screen has now genuinely committed to the 'generating' phase —
    // confirm it before backgrounding, so this test proves it is exercising
    // the real GENERATING window (not a stale stepup_prompting one).
    await waitFor(() => {
      expect(screen.getByTestId('pdf-screen-generating')).toBeTruthy();
    });

    // Background while genuinely mid-GENERATING (app-owned UI, no OS dialog
    // — a real user-leave). Must still abandon (AC-8).
    act(() => {
      handleAppState('background');
    });

    // Release the held gate — the (now-stale) assembler result must be
    // discarded, not committed to Preview.
    await act(async () => {
      mockResolveGeneratingGate?.();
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
