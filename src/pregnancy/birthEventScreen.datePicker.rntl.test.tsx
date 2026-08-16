/**
 * birthEventScreen.datePicker.rntl.test.tsx — Task #118 (UAT date-picker
 * sweep, follow-up to #116).
 *
 * UAT bug (real iPhone): the birth-date field (via BuddhistDateField) and the
 * hospital admission/discharge fields (hand-rolled in this screen) were all
 * typed TextInputs — tapping any of them raised the on-screen keyboard,
 * which COVERED the field. Fix: all three are now pressable rows that open a
 * NATIVE date picker (@react-native-community/datetimepicker), matching the
 * pattern already used by ProfileSetupScreen (#116) / AppointmentFormScreen.
 * No keyboard is ever raised for date entry anywhere on this screen.
 *
 * Real render + real fireEvent (RNTL) — proves the picker's onChange
 * actually drives the SAME state (`birthDate` / `admissionDate` /
 * `dischargeDate`) the old typed inputs used, without re-implementing the
 * component's logic in the test.
 *
 * DateTimePicker cannot fully render its native UI in Jest, so per the
 * existing calendar-screen test convention (see
 * appointmentFormScreen.motherRoom.test.tsx / profileSetupScreen.datePicker.
 * rntl.test.tsx), the picker's `onChange` is invoked directly via the
 * element found by testID.
 */

import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { BirthEventScreen } from './BirthEventScreen';
import { ThemeProvider } from '../theme/ThemeContext';
import { LanguageProvider } from '../i18n/LanguageContext';

jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(() => Promise.resolve(null)),
  setItemAsync: jest.fn(() => Promise.resolve()),
}));

// Same convention as profileSetupScreen.datePicker.rntl.test.tsx — the
// native picker UI cannot render in Jest, so it's mocked to a plain host
// component whose `onChange` prop we invoke directly via fireEvent.
jest.mock('@react-native-community/datetimepicker', () => 'DateTimePicker');

jest.mock('./gestationalAge', () => {
  const actual = jest.requireActual('./gestationalAge');
  return {
    ...actual,
    localCivilToday: jest.fn(() => '2026-08-15'),
  };
});

jest.mock('./pregnancyApiClient', () => ({
  createPregnancyClient: jest.fn(() => ({
    recordBirthEvent: jest.fn(() => Promise.resolve({ ok: true })),
  })),
}));

const mockTokenStorage = {
  load: jest.fn(() =>
    Promise.resolve({
      accessToken: 'tok',
      refreshToken: 'refresh-tok',
      accessTokenExpiresIn: 900,
      refreshTokenExpiresIn: 2_592_000,
    }),
  ),
  save: jest.fn(),
  clear: jest.fn(),
};

const baseProps = {
  tokenStorage: mockTokenStorage,
  apiBaseUrl: 'https://api.example.com',
  profileVersion: 1,
  onBirthRecorded: jest.fn(),
  onCancel: jest.fn(),
  onSessionExpired: jest.fn(),
};

const testInsets = { top: 0, left: 0, right: 0, bottom: 0 };
const testFrame = { x: 0, y: 0, width: 390, height: 844 };

function renderScreen() {
  return render(
    <SafeAreaProvider initialMetrics={{ frame: testFrame, insets: testInsets }}>
      <ThemeProvider>
        <LanguageProvider>
          <BirthEventScreen {...baseProps} />
        </LanguageProvider>
      </ThemeProvider>
    </SafeAreaProvider>,
  );
}

describe('BirthEventScreen — native date pickers (Task #118 UAT fix)', () => {
  afterEach(() => {
    Object.defineProperty(Platform, 'OS', { value: 'ios', configurable: true });
  });

  describe('birth-date field (via BuddhistDateField)', () => {
    it('is a pressable (no TextInput) that opens the native picker on tap — no keyboard raised', () => {
      renderScreen();
      const field = screen.getByTestId('birth-date');
      expect(field).toBeTruthy();
      expect(screen.queryByTestId('birth-date-modal-input')).toBeNull();
      fireEvent.press(field);
      expect(screen.getByTestId('birth-date-modal-input')).toBeTruthy();
    });

    it('FAIL-ON-REVERT (iOS): selecting a past date via the native picker + Done sets birthDate and enables Save', () => {
      Object.defineProperty(Platform, 'OS', { value: 'ios', configurable: true });
      renderScreen();

      const saveBtnBefore = screen.getByTestId('birth-save');
      expect(saveBtnBefore.props.accessibilityState.disabled).toBe(true);

      fireEvent.press(screen.getByTestId('birth-date'));
      const picker = screen.getByTestId('birth-date-modal-input');
      fireEvent(picker, 'onChange', { type: 'set' }, new Date(2026, 6, 1)); // 2026-07-01
      fireEvent.press(screen.getByTestId('birth-date-modal-input-done'));

      const saveBtnAfter = screen.getByTestId('birth-save');
      expect(saveBtnAfter.props.accessibilityState.disabled).toBe(false);
      const field = screen.getByTestId('birth-date');
      expect(field.props.accessibilityLabel).toContain('2569'); // 2026 + 543 พ.ศ.
    });

    it('FAIL-ON-REVERT (Android): selecting a date via the native picker commits immediately', () => {
      Object.defineProperty(Platform, 'OS', { value: 'android', configurable: true });
      renderScreen();

      fireEvent.press(screen.getByTestId('birth-date'));
      const picker = screen.getByTestId('birth-date-modal-input');
      fireEvent(picker, 'onChange', { type: 'set' }, new Date(2026, 6, 1));

      const saveBtn = screen.getByTestId('birth-save');
      expect(saveBtn.props.accessibilityState.disabled).toBe(false);
    });

    it('birth-date picker min/max bound the selectable range to today-42weeks .. today (birth cannot be in the future)', () => {
      renderScreen();
      fireEvent.press(screen.getByTestId('birth-date'));
      const picker = screen.getByTestId('birth-date-modal-input');
      const max = picker.props.maximumDate as Date;
      expect(max.getFullYear()).toBe(2026);
      expect(max.getMonth()).toBe(7); // August (0-indexed)
      expect(max.getDate()).toBe(15);
      const min = picker.props.minimumDate as Date;
      const expectedMin = new Date(2026, 7, 15 - 294);
      expect(min.getFullYear()).toBe(expectedMin.getFullYear());
      expect(min.getMonth()).toBe(expectedMin.getMonth());
      expect(min.getDate()).toBe(expectedMin.getDate());
    });
  });

  describe('hospital admission date field', () => {
    it('is a pressable (no TextInput) that opens the native picker on tap — no keyboard raised', () => {
      renderScreen();
      const field = screen.getByTestId('birth-hospital-admission');
      expect(screen.queryByTestId('birth-hospital-admission-picker')).toBeNull();
      fireEvent.press(field);
      expect(screen.getByTestId('birth-hospital-admission-picker')).toBeTruthy();
    });

    it('FAIL-ON-REVERT (iOS): selecting a date + Done sets admissionDate (reflected in the field label)', () => {
      Object.defineProperty(Platform, 'OS', { value: 'ios', configurable: true });
      renderScreen();

      fireEvent.press(screen.getByTestId('birth-hospital-admission'));
      const picker = screen.getByTestId('birth-hospital-admission-picker');
      fireEvent(picker, 'onChange', { type: 'set' }, new Date(2026, 6, 1));
      fireEvent.press(screen.getByTestId('birth-hospital-admission-picker-done'));

      const field = screen.getByTestId('birth-hospital-admission');
      expect(field.props.accessibilityLabel).toContain('2569');
    });

    it('FAIL-ON-REVERT (Android): selecting a date commits immediately (no Done step)', () => {
      Object.defineProperty(Platform, 'OS', { value: 'android', configurable: true });
      renderScreen();

      fireEvent.press(screen.getByTestId('birth-hospital-admission'));
      const picker = screen.getByTestId('birth-hospital-admission-picker');
      fireEvent(picker, 'onChange', { type: 'set' }, new Date(2026, 6, 1));

      const field = screen.getByTestId('birth-hospital-admission');
      expect(field.props.accessibilityLabel).toContain('2569');
    });

    it('admission picker maximumDate is today (a hospital stay cannot be in the future)', () => {
      renderScreen();
      fireEvent.press(screen.getByTestId('birth-hospital-admission'));
      const picker = screen.getByTestId('birth-hospital-admission-picker');
      const max = picker.props.maximumDate as Date;
      expect(max.getFullYear()).toBe(2026);
      expect(max.getMonth()).toBe(7);
      expect(max.getDate()).toBe(15);
    });
  });

  describe('hospital discharge date field', () => {
    it('is a pressable (no TextInput) that opens the native picker on tap — no keyboard raised', () => {
      renderScreen();
      const field = screen.getByTestId('birth-hospital-discharge');
      expect(screen.queryByTestId('birth-hospital-discharge-picker')).toBeNull();
      fireEvent.press(field);
      expect(screen.getByTestId('birth-hospital-discharge-picker')).toBeTruthy();
    });

    it('FAIL-ON-REVERT: discharge before admission is rejected (hospitalErrorMsg shown), matching pre-existing validation', () => {
      Object.defineProperty(Platform, 'OS', { value: 'android', configurable: true });
      renderScreen();

      // Set admission = 2026-07-10
      fireEvent.press(screen.getByTestId('birth-hospital-admission'));
      fireEvent(
        screen.getByTestId('birth-hospital-admission-picker'),
        'onChange',
        { type: 'set' },
        new Date(2026, 6, 10),
      );

      // Set discharge = 2026-07-05 (before admission)
      fireEvent.press(screen.getByTestId('birth-hospital-discharge'));
      fireEvent(
        screen.getByTestId('birth-hospital-discharge-picker'),
        'onChange',
        { type: 'set' },
        new Date(2026, 6, 5),
      );

      expect(screen.getByText('วันจำหน่ายต้องไม่ก่อนวันแอดมิต')).toBeTruthy();
      // discharge field still shows its placeholder — the invalid date was
      // not committed to state.
      const dischargeField = screen.getByTestId('birth-hospital-discharge');
      expect(dischargeField.props.accessibilityLabel).not.toContain('2569');
    });

    it('FAIL-ON-REVERT: a valid discharge date (>= admission) commits and clears any prior error', () => {
      Object.defineProperty(Platform, 'OS', { value: 'android', configurable: true });
      renderScreen();

      fireEvent.press(screen.getByTestId('birth-hospital-admission'));
      fireEvent(
        screen.getByTestId('birth-hospital-admission-picker'),
        'onChange',
        { type: 'set' },
        new Date(2026, 6, 1),
      );

      fireEvent.press(screen.getByTestId('birth-hospital-discharge'));
      fireEvent(
        screen.getByTestId('birth-hospital-discharge-picker'),
        'onChange',
        { type: 'set' },
        new Date(2026, 6, 3),
      );

      expect(screen.queryByText('วันจำหน่ายต้องไม่ก่อนวันแอดมิต')).toBeNull();
      const dischargeField = screen.getByTestId('birth-hospital-discharge');
      expect(dischargeField.props.accessibilityLabel).toContain('2569');
    });
  });
});
