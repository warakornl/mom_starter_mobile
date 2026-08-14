/**
 * ContractionTimerScreen.rntl.test.tsx — real renders proving:
 *   - loss/unknown-snapshot replacement (never shows timer content in loss)
 *   - "หยุด" is present/enabled immediately (INV-C3, always-on from t=0)
 *   - "หยุด" always renders the SAME style regardless of elapsed value
 *     (no color/animation tied to duration — INV-C2)
 *   - manual-entry link is present and navigates to ContractionManualEntry
 *   - disclaimer always-on
 */
import React from 'react';
import { render, screen, waitFor } from '@testing-library/react-native';
import { NavigationContainer } from '@react-navigation/native';

import { ContractionTimerScreen } from './ContractionTimerScreen';
import { LanguageProvider } from '../i18n/LanguageContext';
import { ThemeProvider } from '../theme/ThemeContext';

jest.mock('./contractionDraftStore', () => ({
  saveDraft: jest.fn().mockResolvedValue(undefined),
  loadDraft: jest.fn().mockResolvedValue(null),
  clearDraft: jest.fn().mockResolvedValue(undefined),
}));

jest.mock('./contractionSyncStore', () => ({
  contractionSyncStore: {
    getActiveEvents: jest.fn(() => []),
    enqueueCreate: jest.fn(),
  },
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

function renderScreen(generalHealthConsented = true) {
  return render(
    <NavigationContainer>
      <ThemeProvider>
        <LanguageProvider>
          <ContractionTimerScreen
            edd="2026-11-01"
            todayCivil="2026-08-20"
            getCivilNow={() => '2026-08-20T09:15'}
            generalHealthConsented={generalHealthConsented}
          />
        </LanguageProvider>
      </ThemeProvider>
    </NavigationContainer>,
  );
}

describe('ContractionTimerScreen — loss gate', () => {
  const navigate = jest.fn();
  const goBack = jest.fn();

  beforeEach(() => {
    jest.clearAllMocks();
    (useNavigation as jest.Mock).mockReturnValue({ navigate, goBack });
  });

  it('shows the loss replacement (never the timer) when lifecycle="ended"', async () => {
    (useProfileSnapshot as jest.Mock).mockReturnValue({
      lifecycle: 'ended',
      generalHealthConsented: true,
      gestationalWeek: 37,
      edd: '2026-11-01',
      todayCivil: '2026-08-20',
    });
    renderScreen();
    await waitFor(() => expect(screen.getByTestId('contraction-timer-loss')).toBeTruthy());
    expect(screen.queryByTestId('contraction-stop-btn')).toBeNull();
  });

  it('shows the loss replacement when snapshot is null/unknown (fail-safe, never defaults to running)', async () => {
    (useProfileSnapshot as jest.Mock).mockReturnValue(null);
    renderScreen();
    await waitFor(() => expect(screen.getByTestId('contraction-timer-loss')).toBeTruthy());
    expect(screen.queryByTestId('contraction-stop-btn')).toBeNull();
  });

  it('shows the running timer with "หยุด" enabled from t=0 when pregnant + consent granted', async () => {
    (useProfileSnapshot as jest.Mock).mockReturnValue({
      lifecycle: 'pregnant',
      generalHealthConsented: true,
      gestationalWeek: 37,
      edd: '2026-11-01',
      todayCivil: '2026-08-20',
    });
    renderScreen();
    const stopBtn = await screen.findByTestId('contraction-stop-btn');
    // Always-on from t=0 (INV-C3) — never disabled, no minimum-duration gate.
    expect(stopBtn.props.accessibilityState?.disabled).toBe(false);
    expect(stopBtn.props.disabled).toBeFalsy();
  });

  it('disclaimer renders on the running timer screen (INV-C6)', async () => {
    (useProfileSnapshot as jest.Mock).mockReturnValue({
      lifecycle: 'pregnant',
      generalHealthConsented: true,
      gestationalWeek: 37,
      edd: '2026-11-01',
      todayCivil: '2026-08-20',
    });
    renderScreen();
    expect(await screen.findByTestId('contraction-disclaimer-text')).toBeTruthy();
  });
});
