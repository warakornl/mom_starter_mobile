/**
 * profileSetupScreen.datePicker.rntl.test.tsx — Task #116 (UAT bug fix).
 *
 * UAT bug (real iPhone): the due-date and LMP date fields were typed
 * TextInputs — tapping them raised the on-screen keyboard, which COVERED the
 * field the user was trying to read/type into.
 *
 * Fix: both fields are now pressable rows that open a NATIVE date picker
 * (@react-native-community/datetimepicker), matching the pattern already
 * used by AppointmentFormScreen / ReminderFormScreen / MedicationPlanFormSheet
 * (src/calendar/dateTimePickerFormat.ts). No keyboard is ever raised for
 * date entry.
 *
 * Real render + real fireEvent (RNTL) — proves the picker's onChange
 * actually drives the SAME state (`edd` / `lmpInputText`) the old typed
 * inputs used, and that the confirm-enabled gate + eddFromLmp() derivation
 * still work, without re-implementing the component's logic in the test.
 *
 * DateTimePicker cannot fully render its native UI in Jest, so per the
 * existing calendar-screen test convention (see
 * appointmentFormScreen.motherRoom.test.tsx), the picker's `onChange` is
 * invoked directly via the element found by testID — this exercises the
 * REAL handler functions defined in ProfileSetupScreen (handleDateChangeAndroid/
 * IOS, confirmDateIOS, handleLmpDateChangeAndroid/IOS, confirmLmpDateIOS),
 * not a re-implementation.
 */

import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { Platform } from 'react-native';
import { ProfileSetupScreen } from './ProfileSetupScreen';
import { ThemeProvider } from '../theme/ThemeContext';
import { LanguageProvider } from '../i18n/LanguageContext';

jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(() => Promise.resolve(null)),
  setItemAsync: jest.fn(() => Promise.resolve()),
}));

// Same convention as appointmentFormScreen.motherRoom.test.tsx /
// dateTimePickerFormat consumers — the native picker UI cannot render in
// Jest, so it's mocked to a plain host component whose `onChange` prop we
// invoke directly via fireEvent (exercising the REAL handler functions
// wired to it in ProfileSetupScreen, not a re-implementation).
jest.mock('@react-native-community/datetimepicker', () => 'DateTimePicker');

jest.mock('./profileEditRuntimeWiring', () => ({ runSave: jest.fn() }));

jest.mock('./gestationalAge', () => {
  const actual = jest.requireActual('./gestationalAge');
  return {
    ...actual,
    localCivilToday: jest.fn(() => '2026-08-15'),
  };
});

const mockTokenStorage = {
  load: jest.fn(() => Promise.resolve(null)),
  save: jest.fn(),
  clear: jest.fn(),
};

const baseProps = {
  tokenStorage: mockTokenStorage,
  apiBaseUrl: 'https://api.example.com',
  onSetupComplete: jest.fn(),
};

function renderScreen(props: Partial<typeof baseProps> = {}) {
  return render(
    <ThemeProvider>
      <LanguageProvider>
        <ProfileSetupScreen {...baseProps} {...props} />
      </LanguageProvider>
    </ThemeProvider>,
  );
}

describe('ProfileSetupScreen — native date picker (Task #116 UAT fix)', () => {
  afterEach(() => {
    // Reset Platform.OS between tests (some tests override it).
    Object.defineProperty(Platform, 'OS', { value: 'ios', configurable: true });
  });

  describe('due-date field', () => {
    it('is a pressable (no TextInput) that opens the native picker on tap', () => {
      renderScreen();
      const field = screen.getByRole('button', { name: /วันกำหนดคลอด/ });
      expect(field).toBeTruthy();
      // No text input exists for the due-date field before or after tapping.
      expect(screen.queryByTestId('profile-date-modal-input')).toBeNull();
      fireEvent.press(field);
      expect(screen.queryByTestId('profile-date-modal-input')).toBeNull();
    });

    it('FAIL-ON-REVERT (iOS): selecting a date via the native picker + Done sets edd and enables confirm', () => {
      Object.defineProperty(Platform, 'OS', { value: 'ios', configurable: true });
      renderScreen();

      // Confirm is disabled before any date is chosen (isValid=false, edd='').
      const saveBtnBefore = screen.getByTestId('profile-save');
      expect(saveBtnBefore.props.accessibilityState.disabled).toBe(true);

      fireEvent.press(screen.getByTestId('profile-date-field'));
      const picker = screen.getByTestId('profile-date-picker');
      fireEvent(picker, 'onChange', { type: 'set' }, new Date(2026, 10, 20)); // 2026-11-20 local
      fireEvent.press(screen.getByTestId('profile-date-picker-done'));

      // The SAME state (`edd`) the old typed field set is now populated —
      // proven by the confirm-enabled gate flipping to enabled and the
      // formatted (Buddhist-era) date rendering in the due-date field itself.
      const saveBtnAfter = screen.getByTestId('profile-save');
      expect(saveBtnAfter.props.accessibilityState.disabled).toBe(false);
      const field = screen.getByTestId('profile-date-field');
      expect(field.props.accessibilityLabel).toContain('2569'); // 2026 + 543 = 2569 พ.ศ.
    });

    it('FAIL-ON-REVERT (Android): selecting a date via the native picker commits immediately (no Done step)', () => {
      Object.defineProperty(Platform, 'OS', { value: 'android', configurable: true });
      renderScreen();

      fireEvent.press(screen.getByTestId('profile-date-field'));
      const picker = screen.getByTestId('profile-date-picker');
      fireEvent(picker, 'onChange', { type: 'set' }, new Date(2026, 10, 20));

      const saveBtn = screen.getByTestId('profile-save');
      expect(saveBtn.props.accessibilityState.disabled).toBe(false);
      const field = screen.getByTestId('profile-date-field');
      expect(field.props.accessibilityLabel).toContain('2569');
    });

    it('due-date picker min/max bound the selectable range to today .. +42 weeks', () => {
      renderScreen();
      fireEvent.press(screen.getByTestId('profile-date-field'));
      const picker = screen.getByTestId('profile-date-picker');
      // minimumDate = today (localCivilToday mocked to 2026-08-15)
      expect(picker.props.minimumDate.getFullYear()).toBe(2026);
      expect(picker.props.minimumDate.getMonth()).toBe(7); // August (0-indexed)
      expect(picker.props.minimumDate.getDate()).toBe(15);
      // maximumDate = today + 294 days (42 weeks)
      const max = picker.props.maximumDate as Date;
      const expectedMax = new Date(2026, 7, 15 + 294);
      expect(max.getFullYear()).toBe(expectedMax.getFullYear());
      expect(max.getMonth()).toBe(expectedMax.getMonth());
      expect(max.getDate()).toBe(expectedMax.getDate());
    });
  });

  describe('LMP path', () => {
    it('opens the LMP modal with a pressable date field (no TextInput / keyboard)', () => {
      renderScreen();
      fireEvent.press(screen.getByLabelText(/ไม่แน่ใจ/));
      expect(screen.getByTestId('profile-lmp-date-field')).toBeTruthy();
    });

    it('FAIL-ON-REVERT: picking an LMP date via the native picker + Done derives edd via eddFromLmp, sets inputMethod=due_date, and closes the LMP modal', () => {
      renderScreen();
      fireEvent.press(screen.getByLabelText(/ไม่แน่ใจ/));
      fireEvent.press(screen.getByTestId('profile-lmp-date-field'));

      const picker = screen.getByTestId('profile-lmp-date-picker');
      // LMP = 2026-01-01 → eddFromLmp adds 280 days → 2026-10-08.
      // The iOS Done button calls confirmLmpDateIOS -> commitLmpDate, which
      // sets edd, switches inputMethod to 'due_date', and closes BOTH the
      // native-picker sheet and the outer LMP modal in one step (same
      // behaviour the old typed-LMP Confirm button had).
      fireEvent(picker, 'onChange', { type: 'set' }, new Date(2026, 0, 1));
      fireEvent.press(screen.getByTestId('profile-lmp-date-picker-done'));

      // Back on the main screen: due_date method selected, confirm enabled,
      // and the due-date field shows the DERIVED edd (2026-10-08 → 2569 พ.ศ.).
      const saveBtn = screen.getByTestId('profile-save');
      expect(saveBtn.props.accessibilityState.disabled).toBe(false);
      const dueDateField = screen.getByTestId('profile-date-field');
      expect(dueDateField.props.accessibilityLabel).toContain('2569');
      // LMP modal (and its native picker) are closed — helper link visible again.
      expect(screen.getByLabelText(/ไม่แน่ใจ/)).toBeTruthy();
      expect(screen.queryByTestId('profile-lmp-date-field')).toBeNull();
    });

    it('LMP picker min/max bound the selectable range to today-42weeks .. today', () => {
      renderScreen();
      fireEvent.press(screen.getByLabelText(/ไม่แน่ใจ/));
      fireEvent.press(screen.getByTestId('profile-lmp-date-field'));
      const picker = screen.getByTestId('profile-lmp-date-picker');
      expect(picker.props.maximumDate.getFullYear()).toBe(2026);
      expect(picker.props.maximumDate.getMonth()).toBe(7);
      expect(picker.props.maximumDate.getDate()).toBe(15);
      const min = picker.props.minimumDate as Date;
      const expectedMin = new Date(2026, 7, 15 - 294);
      expect(min.getFullYear()).toBe(expectedMin.getFullYear());
      expect(min.getMonth()).toBe(expectedMin.getMonth());
      expect(min.getDate()).toBe(expectedMin.getDate());
    });
  });

  describe('current_week stepper — unaffected by this fix', () => {
    it('still works via +/- buttons, no date field involved', () => {
      renderScreen();
      fireEvent.press(screen.getByTestId('profile-mode-week'));
      const stepper = screen.getByTestId('profile-week-stepper');
      expect(stepper).toBeTruthy();
      // Confirm is enabled immediately (default week=20 is in 1..42 range).
      const saveBtn = screen.getByTestId('profile-save');
      expect(saveBtn.props.accessibilityState.disabled).toBe(false);
    });
  });
});
