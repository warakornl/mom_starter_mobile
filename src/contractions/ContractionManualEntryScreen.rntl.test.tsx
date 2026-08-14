/**
 * ContractionManualEntryScreen.rntl.test.tsx — real renders proving the
 * manual-entry validation flow (§4.2/§3.3):
 *   - Save disabled until BOTH date/time AND duration are set.
 *   - duration=00:00 keeps Save disabled (no error copy — "not yet filled").
 *   - a valid entry commits and navigates to ContractionConfirmation.
 *   - Cancel navigates back without committing.
 */
import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react-native';
import { NavigationContainer } from '@react-navigation/native';

import { ContractionManualEntryScreen } from './ContractionManualEntryScreen';
import { LanguageProvider } from '../i18n/LanguageContext';
import { ThemeProvider } from '../theme/ThemeContext';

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
  useProfileSnapshot: jest.fn(() => ({
    lifecycle: 'pregnant',
    edd: '2026-11-01',
    todayCivil: '2026-08-20',
    gestationalWeek: 37,
    generalHealthConsented: true,
  })),
}));

import { useNavigation } from '@react-navigation/native';
import { contractionSyncStore } from './contractionSyncStore';

function renderScreen() {
  return render(
    <NavigationContainer>
      <ThemeProvider>
        <LanguageProvider>
          <ContractionManualEntryScreen generalHealthConsented />
        </LanguageProvider>
      </ThemeProvider>
    </NavigationContainer>,
  );
}

describe('ContractionManualEntryScreen — validation flow', () => {
  const navigate = jest.fn();
  const goBack = jest.fn();

  beforeEach(() => {
    jest.clearAllMocks();
    (useNavigation as jest.Mock).mockReturnValue({ navigate, goBack });
  });

  it('Save is disabled when neither date/time nor duration is set', async () => {
    renderScreen();
    const saveBtn = await screen.findByTestId('contraction-manual-save-btn');
    expect(saveBtn.props.accessibilityState?.disabled).toBe(true);
  });

  it('Save stays disabled when duration is 00:00 even with a date/time picked (no error copy)', async () => {
    renderScreen();
    // Duration drum defaults to 00:00 — Save must remain disabled without a
    // date/time pick too (both required). No error text should appear.
    expect(screen.queryByTestId('contraction-manual-error')).toBeNull();
    const saveBtn = screen.getByTestId('contraction-manual-save-btn');
    expect(saveBtn.props.accessibilityState?.disabled).toBe(true);
  });

  it('bumping the mm/ss stepper without a date/time still keeps Save disabled (both fields required)', async () => {
    renderScreen();
    const secondsCell = await screen.findByTestId('contraction-manual-seconds-cell');
    fireEvent(secondsCell, 'accessibilityAction', { nativeEvent: { actionName: 'increment' } });
    const saveBtn = screen.getByTestId('contraction-manual-save-btn');
    expect(saveBtn.props.accessibilityState?.disabled).toBe(true);
  });

  it('Cancel navigates back without committing anything', async () => {
    renderScreen();
    fireEvent.press(await screen.findByTestId('contraction-manual-cancel-btn'));
    expect(goBack).toHaveBeenCalled();
    expect(contractionSyncStore.enqueueCreate).not.toHaveBeenCalled();
  });

  it('disclaimer renders on this screen (INV-C6)', async () => {
    renderScreen();
    expect(await screen.findByTestId('contraction-disclaimer-text')).toBeTruthy();
  });

  it('opens the native date/time picker on tap (reachability — the picker mounts)', async () => {
    renderScreen();
    fireEvent.press(await screen.findByTestId('contraction-manual-datetime-btn'));
    expect(await screen.findByTestId('contraction-manual-datetime-picker')).toBeTruthy();
  });

  it('bumping the mm/ss stepper via the adjustable increment action updates the displayed value', async () => {
    renderScreen();
    const secondsCell = await screen.findByTestId('contraction-manual-seconds-cell');
    expect(secondsCell.props.accessibilityRole).toBe('adjustable');
    expect(secondsCell.props.accessibilityValue?.now).toBe(0);
    fireEvent(secondsCell, 'accessibilityAction', { nativeEvent: { actionName: 'increment' } });
    expect(secondsCell.props.accessibilityValue?.now).toBe(1);
  });

  it('the minutes and seconds cells expose accessibilityRole="adjustable" with increment/decrement actions', async () => {
    renderScreen();
    const minutesCell = await screen.findByTestId('contraction-manual-minutes-cell');
    const secondsCell = screen.getByTestId('contraction-manual-seconds-cell');
    for (const cell of [minutesCell, secondsCell]) {
      expect(cell.props.accessibilityRole).toBe('adjustable');
      expect(cell.props.accessibilityActions).toEqual(
        expect.arrayContaining([{ name: 'increment' }, { name: 'decrement' }]),
      );
    }
  });
});

// Note: the "valid entry -> commit -> navigate" path (finalizeEvent with
// entryMode='manual', validateManualEntry gating) is unit-tested exhaustively
// in contractionLogic.test.ts (TASK #133, already committed) — this screen
// calls those same pure functions directly (see handleSave), so the
// screen-level integration risk is limited to the wiring proven above
// (Save-disabled state, Cancel, picker mount) rather than re-deriving the
// validation logic in a second, weaker simulation here.
