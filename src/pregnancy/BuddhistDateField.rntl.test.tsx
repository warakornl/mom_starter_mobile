/**
 * BuddhistDateField.rntl.test.tsx — task #40 (centralize the พ.ศ.-aware
 * date-entry + BE-year guard into ONE shared component), updated by
 * task #118 (UAT date-picker sweep, follow-up to #116).
 *
 * UAT bug (real iPhone): BuddhistDateField's `variant="modal"` opened a
 * `YYYY-MM-DD` TextInput — tapping it raised the on-screen keyboard, which
 * covered the field. Fix: `variant="modal"` now opens a NATIVE date picker
 * (@react-native-community/datetimepicker), matching the pattern already
 * used by ProfileSetupScreen (#116) / AppointmentFormScreen / ReminderFormScreen.
 * No keyboard is ever raised.
 *
 * Real render + real fireEvent (RNTL) — proves the picker's onChange drives
 * the REAL onChange/onPreCommit props (not a re-implementation of the
 * component's logic in the test), and that no TextInput/keyboard exists.
 *
 * A native picker can only ever produce a real calendar Date, so the free-
 * typed BE-year-trap guard (`convertBuddhistEraYearIfNeeded` /
 * `isBuddhistEraYear`) is no longer reachable via this component's modal
 * variant — those branches now live only as an unreachable defensive path
 * (see BuddhistDateField.tsx's file header). The guard functions themselves
 * remain covered by buddhistDateGuard.test.ts (pure function tests) — this
 * file no longer asserts BE-year behaviour through BuddhistDateField.
 */
import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { Platform } from 'react-native';
import { BuddhistDateField } from './BuddhistDateField';
import { ThemeProvider } from '../theme/ThemeContext';

jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(() => Promise.resolve(null)),
  setItemAsync: jest.fn(() => Promise.resolve()),
}));

// Same convention as appointmentFormScreen.motherRoom.test.tsx /
// profileSetupScreen.datePicker.rntl.test.tsx — the native picker UI cannot
// render in Jest, so it's mocked to a plain host component whose `onChange`
// prop we invoke directly via fireEvent (exercising the REAL handlers wired
// to it in BuddhistDateField, not a re-implementation).
jest.mock('@react-native-community/datetimepicker', () => 'DateTimePicker');

jest.mock('./gestationalAge', () => {
  const actual = jest.requireActual('./gestationalAge');
  return {
    ...actual,
    localCivilToday: jest.fn(() => '2026-08-15'),
  };
});

describe('BuddhistDateField — modal variant, native picker (Task #118)', () => {
  function renderField(
    onChange: (v: string) => void,
    extraProps: Record<string, unknown> = {},
  ) {
    return render(
      <ThemeProvider>
        <BuddhistDateField
          variant="modal"
          guardMode="reject"
          value=""
          onChange={onChange}
          a11yLabel="วันที่คลอด"
          placeholder="เลือกวันที่"
          modalTitle="เลือกวันที่คลอด"
          modalHint="กรอกในรูปแบบ YYYY-MM-DD"
          modalCancelLabel="ยกเลิก"
          modalConfirmLabel="ยืนยัน"
          formatErrorMessage="กรุณากรอกวันที่ในรูปแบบ YYYY-MM-DD"
          beRejectedMessage="กรุณากรอกวันที่ในรูปแบบ YYYY-MM-DD"
          testID="field-under-test"
          modalInputTestID="field-modal-input"
          {...extraProps}
        />
      </ThemeProvider>,
    );
  }

  afterEach(() => {
    Object.defineProperty(Platform, 'OS', { value: 'ios', configurable: true });
  });

  it('is a pressable (no TextInput) that opens the native picker on tap — no keyboard is ever raised', () => {
    renderField(jest.fn());
    const field = screen.getByRole('button', { name: /วันที่คลอด/ });
    expect(field).toBeTruthy();
    expect(screen.queryByTestId('field-modal-input')).toBeNull();
    fireEvent.press(field);
    // The picker mock renders (proves the modal opened) but is NOT a
    // TextInput — no on-screen keyboard type is ever requested.
    expect(screen.getByTestId('field-modal-input')).toBeTruthy();
  });

  it('FAIL-ON-REVERT (iOS): selecting a date via the native picker + Done calls the REAL onChange with the same value', () => {
    Object.defineProperty(Platform, 'OS', { value: 'ios', configurable: true });
    const onChange = jest.fn();
    renderField(onChange);

    fireEvent.press(screen.getByTestId('field-under-test'));
    const picker = screen.getByTestId('field-modal-input');
    fireEvent(picker, 'onChange', { type: 'set' }, new Date(2026, 5, 29)); // 2026-06-29 local
    fireEvent.press(screen.getByTestId('field-modal-input-done'));

    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith('2026-06-29');
  });

  it('FAIL-ON-REVERT (Android): selecting a date via the native picker commits immediately (no Done step)', () => {
    Object.defineProperty(Platform, 'OS', { value: 'android', configurable: true });
    const onChange = jest.fn();
    renderField(onChange);

    fireEvent.press(screen.getByTestId('field-under-test'));
    const picker = screen.getByTestId('field-modal-input');
    fireEvent(picker, 'onChange', { type: 'set' }, new Date(2026, 5, 29));

    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith('2026-06-29');
  });

  it('wires minimumDate/maximumDate props through to the native picker', () => {
    renderField(jest.fn(), {
      minimumDate: '2026-01-01',
      maximumDate: '2026-12-31',
    });
    fireEvent.press(screen.getByTestId('field-under-test'));
    const picker = screen.getByTestId('field-modal-input');
    const min = picker.props.minimumDate as Date;
    const max = picker.props.maximumDate as Date;
    expect(min.getFullYear()).toBe(2026);
    expect(min.getMonth()).toBe(0);
    expect(min.getDate()).toBe(1);
    expect(max.getFullYear()).toBe(2026);
    expect(max.getMonth()).toBe(11);
    expect(max.getDate()).toBe(31);
  });

  it('onPreCommit "defer": the picker closes without calling onChange itself (host owns the eventual commit)', () => {
    Object.defineProperty(Platform, 'OS', { value: 'android', configurable: true });
    const onChange = jest.fn();
    const onPreCommit = jest.fn(() => 'defer' as const);
    renderField(onChange, { onPreCommit });

    fireEvent.press(screen.getByTestId('field-under-test'));
    const picker = screen.getByTestId('field-modal-input');
    fireEvent(picker, 'onChange', { type: 'set' }, new Date(2026, 5, 29));

    expect(onPreCommit).toHaveBeenCalledWith('2026-06-29');
    expect(onChange).not.toHaveBeenCalled();
  });

  it('onPreCommit "block": onChange is not called', () => {
    Object.defineProperty(Platform, 'OS', { value: 'android', configurable: true });
    const onChange = jest.fn();
    const onPreCommit = jest.fn(() => 'block' as const);
    renderField(onChange, { onPreCommit });

    fireEvent.press(screen.getByTestId('field-under-test'));
    const picker = screen.getByTestId('field-modal-input');
    fireEvent(picker, 'onChange', { type: 'set' }, new Date(2026, 5, 29));

    expect(onPreCommit).toHaveBeenCalledWith('2026-06-29');
    expect(onChange).not.toHaveBeenCalled();
  });

  it('onPreCommit "commit": onChange IS called with the candidate', () => {
    Object.defineProperty(Platform, 'OS', { value: 'android', configurable: true });
    const onChange = jest.fn();
    const onPreCommit = jest.fn(() => 'commit' as const);
    renderField(onChange, { onPreCommit });

    fireEvent.press(screen.getByTestId('field-under-test'));
    const picker = screen.getByTestId('field-modal-input');
    fireEvent(picker, 'onChange', { type: 'set' }, new Date(2026, 5, 29));

    expect(onChange).toHaveBeenCalledWith('2026-06-29');
  });
});

describe('BuddhistDateField — inline variant (unchanged by Task #118)', () => {
  it('renders a plain controlled TextInput with no modal, forwarding onChangeText verbatim', () => {
    const onChangeText = jest.fn();
    render(
      <ThemeProvider>
        <BuddhistDateField
          variant="inline"
          value=""
          onChangeText={onChangeText}
          a11yLabel="วันที่ (ไม่บังคับ)"
          placeholder="เลือกวันที่ (ไม่บังคับ)"
          testID="loss-date-field"
        />
      </ThemeProvider>,
    );

    fireEvent.changeText(screen.getByTestId('loss-date-field'), '2026-05-01');
    expect(onChangeText).toHaveBeenCalledWith('2026-05-01');
    expect(screen.queryByLabelText('ยืนยัน')).toBeNull();
  });

  it('shows an externally-supplied errorText (host screen owns validation timing)', () => {
    render(
      <ThemeProvider>
        <BuddhistDateField
          variant="inline"
          value="2569-01-01"
          onChangeText={jest.fn()}
          a11yLabel="วันที่ (ไม่บังคับ)"
          placeholder="เลือกวันที่ (ไม่บังคับ)"
          errorText="วันที่นี้อยู่นอกช่วงที่บันทึกได้ · เว้นว่างได้"
        />
      </ThemeProvider>,
    );

    expect(screen.getByText('วันที่นี้อยู่นอกช่วงที่บันทึกได้ · เว้นว่างได้')).toBeTruthy();
  });
});
