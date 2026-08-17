/**
 * kickCountCountingScreenCloseAffordance.rntl.test.tsx
 *
 * mobile-reviewer gap: the active-count top-bar ✕ close affordance
 * (testID=kick-counting-back-btn, wired to handleCancelPress) and its
 * SC-K1-LG leave-guard flow had ZERO executing coverage — every prior test
 * touching this control only inspected the source string (JSX literals),
 * never actually mounted the screen and pressed it.
 *
 * This test renders the REAL KickCountCountingScreen (no react/react-native
 * mocks — the "logic" project's tree-walking style is NOT used here), drives
 * a REAL fireEvent.press on the REAL ✕ control, and asserts on the REAL
 * render tree via RNTL a11y queries:
 *
 *   1. Reachability — the ✕ control exists with the ≥48dp closeBtn target
 *      and the correct a11y label (t('kick.cancelA11y')).
 *   2. count=0 path — pressing it discards immediately: no leave-guard modal,
 *      REAL navigation.navigate('KickCountHome') call.
 *   3. count>=1 path — press kick-tap-btn once, then the ✕: the leave-guard
 *      modal (kick-leave-guard-modal, title kick.leaveGuardTitle) appears and
 *      navigation.navigate is NOT called (an explicit modal choice is
 *      required to actually leave/discard — SC-K1-LG, WCAG 2.2.1 no-auto-dismiss).
 *
 * Mocking is at real module boundaries only (mirrors ContractionTimerScreen
 * .rntl.test.tsx / kickCountHomeRetry.rntl.test.tsx conventions):
 *   - kickCountDraftStore  (expo-secure-store keychain boundary)
 *   - kickCountSyncStore / syncClient / pushOrchestrator (network boundary)
 *   - useProfileSnapshot   (PregnancyProfileContext — in-screen read, mocked
 *     directly per the established convention for this exact screen/context
 *     pair, same as ContractionTimerScreen's loss-gate rntl suite)
 * kickCountLogic (the tap/cancel/finalize pure logic under test) is REAL —
 * not mocked — so pressing kick-tap-btn drives a real count increment and
 * pressing the ✕ drives the real handleCancelPress branch.
 *
 * K-8: this test never logs movementCount or any draft/session field.
 */
import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { NavigationContainer } from '@react-navigation/native';

import { KickCountCountingScreen } from './KickCountCountingScreen';
import { LanguageProvider } from '../i18n/LanguageContext';
import { ThemeProvider } from '../theme/ThemeContext';

const testInsets = { top: 0, left: 0, right: 0, bottom: 0 };
const testFrame = { x: 0, y: 0, width: 390, height: 844 };

jest.mock('./kickCountDraftStore', () => ({
  saveDraft: jest.fn().mockResolvedValue(undefined),
  loadDraft: jest.fn().mockResolvedValue(null),
  clearDraft: jest.fn().mockResolvedValue(undefined),
}));

jest.mock('./kickCountSyncStore', () => ({
  kickCountSyncStore: {
    getWatermark: jest.fn(() => undefined),
    addSession: jest.fn(),
    enqueueCreate: jest.fn(),
    reset: jest.fn(),
  },
}));

jest.mock('../sync/syncClient', () => ({
  createKickCountSyncClient: jest.fn(() => ({ push: jest.fn(), pull: jest.fn() })),
}));

jest.mock('../sync/pushOrchestrator', () => ({
  executePush: jest.fn(),
}));

jest.mock('@react-navigation/native', () => {
  const actual = jest.requireActual('@react-navigation/native');
  return { ...actual, useNavigation: jest.fn() };
});

jest.mock('../pregnancy/PregnancyProfileContext', () => ({
  useProfileSnapshot: jest.fn(),
}));

import { useNavigation } from '@react-navigation/native';
import { useProfileSnapshot } from '../pregnancy/PregnancyProfileContext';

const PREGNANT_CONSENTED_SNAPSHOT = {
  lifecycle: 'pregnant' as const,
  gestationalWeek: 34,
  edd: '2026-10-08',
  todayCivil: '2026-07-10',
  generalHealthConsented: true,
};

function renderScreen() {
  return render(
    <SafeAreaProvider initialMetrics={{ frame: testFrame, insets: testInsets }}>
      <NavigationContainer>
        <ThemeProvider>
          <LanguageProvider>
            <KickCountCountingScreen
              edd="2026-10-08"
              todayCivil="2026-07-10"
              getCivilNow={() => '2026-07-10T09:00'}
              getMonotonicMs={() => 0}
              generalHealthConsented={true}
            />
          </LanguageProvider>
        </ThemeProvider>
      </NavigationContainer>
    </SafeAreaProvider>,
  );
}

describe('KickCountCountingScreen — active-count ✕ close affordance (executing coverage)', () => {
  const navigate = jest.fn();
  const goBack = jest.fn();

  beforeEach(() => {
    jest.clearAllMocks();
    (useNavigation as jest.Mock).mockReturnValue({ navigate, goBack });
    (useProfileSnapshot as jest.Mock).mockReturnValue(PREGNANT_CONSENTED_SNAPSHOT);
  });

  it('the ✕ close control is reachable via a11y query with the correct label and ≥44dp target', async () => {
    renderScreen();

    // Both the top-bar ✕ (kick-counting-back-btn) and the bottom-bar "ยกเลิก"
    // button (kick-cancel-btn) share the same a11y label by design (both are
    // wired to the identical handleCancelPress — see the AMBIGUITY NOTE in
    // KickCountCountingScreen.tsx). Disambiguate by testID.
    const candidates = await screen.findAllByLabelText('ยกเลิก ทิ้งการนับครั้งนี้');
    const closeBtn = candidates.find(
      (el) => el.props.testID === 'kick-counting-back-btn',
    );
    expect(closeBtn).toBeTruthy();
    expect(closeBtn!.props.accessibilityRole).toBe('button');

    // ≥44dp touch target — closeBtn style declares minWidth/minHeight: 48.
    const style = Array.isArray(closeBtn!.props.style)
      ? Object.assign({}, ...closeBtn!.props.style)
      : closeBtn!.props.style;
    expect(style.minWidth).toBeGreaterThanOrEqual(44);
    expect(style.minHeight).toBeGreaterThanOrEqual(44);
  });

  it('count=0: pressing ✕ discards immediately — no leave-guard modal, navigates to KickCountHome', async () => {
    renderScreen();

    // Reach the live counting screen (movementCount starts at 0).
    await screen.findByTestId('kick-tap-btn');
    expect(screen.getByText('0')).toBeTruthy();

    const closeBtn = await screen.findByTestId('kick-counting-back-btn');
    expect(closeBtn.props.accessibilityLabel).toBe('ยกเลิก ทิ้งการนับครั้งนี้');
    fireEvent.press(closeBtn);

    // No leave-guard modal at count=0 (nothing at risk to guard).
    const modal = screen.queryByTestId('kick-leave-guard-modal');
    if (modal) {
      expect(modal).not.toBeVisible();
    }

    await waitFor(() => {
      expect(navigate).toHaveBeenCalledWith('KickCountHome');
    });
  });

  it('count>=1: tap once then press ✕ — leave-guard modal appears, navigation NOT called yet', async () => {
    renderScreen();

    const tapBtn = await screen.findByTestId('kick-tap-btn');
    fireEvent.press(tapBtn);

    // Real count increment via the real kickCountLogic tap handler.
    await waitFor(() => {
      expect(screen.getByText('1')).toBeTruthy();
    });

    const closeBtn = await screen.findByTestId('kick-counting-back-btn');
    fireEvent.press(closeBtn);

    const modal = await screen.findByTestId('kick-leave-guard-modal');
    expect(modal).toBeVisible();
    expect(screen.getByText('หยุดนับและออกจากหน้านี้ไหม?')).toBeTruthy();

    // Discard requires an explicit modal choice — navigate must NOT have
    // been called just from pressing ✕ (fail-on-revert: no silent leave).
    expect(navigate).not.toHaveBeenCalled();
  });
});
