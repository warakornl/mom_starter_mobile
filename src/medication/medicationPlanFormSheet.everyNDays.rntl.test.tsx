/**
 * medicationPlanFormSheet.everyNDays.rntl.test.tsx
 *
 * OQ-MP4/F5 MVP cap LIFTED (owner decision 2026-08-17): "every N days"
 * medication plans may now have MULTIPLE dose times, same as "daily".
 *
 * Proves (real render, RNTL):
 *   - the "+ เพิ่มเวลา" button (testID `med-add-time`) is PRESENT once an
 *     `every_n_days` plan is selected (previously hidden — F5 cap).
 *   - tapping it adds a second time chip (`med-tod-1`).
 *   - Save passes a picker payload with BOTH times through onSave (not capped
 *     to 1) — proving the form → logic → onSave path is unbroken end-to-end.
 */
import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import DateTimePicker from '@react-native-community/datetimepicker';

import { MedicationPlanFormSheet } from './MedicationPlanFormSheet';
import { ThemeProvider } from '../theme/ThemeContext';
import { LanguageProvider } from '../i18n/LanguageContext';

jest.mock('@react-native-community/datetimepicker', () => 'DateTimePicker');

const testInsets = { top: 0, left: 0, right: 0, bottom: 0 };
const testFrame = { x: 0, y: 0, width: 390, height: 844 };

function renderSheet(onSave = jest.fn()) {
  render(
    <SafeAreaProvider initialMetrics={{ frame: testFrame, insets: testInsets }}>
      <ThemeProvider>
        <LanguageProvider>
          <MedicationPlanFormSheet
            visible
            isSaving={false}
            showConsentNudge={false}
            onSave={onSave}
            onDeactivate={jest.fn()}
            onReactivate={jest.fn()}
            onDelete={jest.fn()}
            onManageConsents={jest.fn()}
            onClose={jest.fn()}
          />
        </LanguageProvider>
      </ThemeProvider>
    </SafeAreaProvider>,
  );
  return onSave;
}

function selectEveryNDays() {
  fireEvent.press(screen.getByTestId('med-freq-chip-every_n_days'));
}

describe('MedicationPlanFormSheet — every_n_days multiple times (cap lifted)', () => {
  it('shows "+ เพิ่มเวลา" (med-add-time) for every_n_days, same as daily', () => {
    renderSheet();
    selectEveryNDays();
    expect(screen.getByTestId('med-add-time')).toBeTruthy();
  });

  it('tapping med-add-time on every_n_days adds a second time chip', () => {
    renderSheet();
    selectEveryNDays();

    // Starts with exactly one time chip (med-tod-0); no second chip yet.
    expect(screen.getByTestId('med-tod-0')).toBeTruthy();
    expect(screen.queryByTestId('med-tod-1')).toBeNull();

    fireEvent.press(screen.getByTestId('med-add-time'));

    expect(screen.getByTestId('med-tod-1')).toBeTruthy();
  });

  it('FAIL-ON-REVERT: Save on an every_n_days plan with 2 DISTINCT times passes BOTH through onSave (not capped to 1)', () => {
    const onSave = renderSheet();
    selectEveryNDays();

    fireEvent.changeText(screen.getByTestId('med-name-input'), 'Folic acid');
    fireEvent.press(screen.getByTestId('med-add-time'));
    // interval defaults to >= 2 already for every_n_days; no need to touch stepper.

    // addTimeOfDay seeds the new chip at '08:00' (same as the first) — the
    // FLAG-4 grammar requires distinct ascending times, so change the 2nd
    // chip's time via the real iOS spinner picker + confirm (mirrors a real
    // user tapping med-tod-1, picking a new time, then ✓), same as a daily
    // multi-time flow would.
    fireEvent.press(screen.getByTestId('med-tod-1'));
    fireEvent(screen.UNSAFE_getByType(DateTimePicker), 'onChange', {}, new Date(2026, 6, 4, 20, 0));
    fireEvent.press(screen.getByLabelText('ยืนยัน'));

    fireEvent.press(screen.getByTestId('med-save-btn'));

    expect(onSave).toHaveBeenCalledTimes(1);
    const pickerArg = onSave.mock.calls[0][2];
    expect(pickerArg.freq).toBe('every_n_days');
    expect(pickerArg.timesOfDay).toHaveLength(2);
    expect(pickerArg.timesOfDay).toEqual(['08:00', '20:00']);
  });
});
