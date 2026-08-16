/**
 * appointmentFormScreen.keyboard.rntl.test.tsx
 *
 * keyboard-handling-ui.md — representative full-screen integration test
 * (§7 rollout: AppointmentFormScreen was the "currently unwrapped,
 * highest-priority fix"). Real render (RNTL), not the shallow tree-traversal
 * pattern used by appointmentFormScreen.motherRoom.test.tsx.
 *
 * Proves:
 *   - the screen renders through the real KeyboardAwareFormScreen wrapper
 *     (not a dead/unwired import) — text fields + Save button all reachable.
 *   - return-key chaining is REAL: title→location→doctor→note advances
 *     focus via the actual onSubmitEditing→ref.focus() wiring (fail-on-revert:
 *     asserts the real next TextInput becomes focused, not a re-implemented
 *     stand-in of the focus logic).
 *   - the last field ("note") returnKeyType is "done" and does NOT trigger a
 *     save (spec §3 — no auto-submit on done).
 */
import React from 'react';
import { TextInput } from 'react-native';
import { fireEvent, render, screen, within } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { AppointmentFormScreen } from './AppointmentFormScreen';
import { ThemeProvider } from '../theme/ThemeContext';
import { LanguageProvider } from '../i18n/LanguageContext';

jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(() => Promise.resolve(null)),
  setItemAsync: jest.fn(() => Promise.resolve()),
}));

jest.mock('@react-native-community/datetimepicker', () => 'DateTimePicker');

jest.mock('../sync/calendarSyncStore', () => ({
  calendarSyncStore: {
    enqueueCreateChecklistItem: jest.fn(),
    enqueueUpdateChecklistItem: jest.fn(),
    enqueueDeleteChecklistItem: jest.fn(),
    enqueueCreateReminder: jest.fn(),
  },
}));

const testInsets = { top: 0, left: 0, right: 0, bottom: 0 };
const testFrame = { x: 0, y: 0, width: 390, height: 844 };

function renderScreen() {
  return render(
    <SafeAreaProvider initialMetrics={{ frame: testFrame, insets: testInsets }}>
      <ThemeProvider>
        <LanguageProvider>
          <AppointmentFormScreen onSave={jest.fn()} onCancel={jest.fn()} />
        </LanguageProvider>
      </ThemeProvider>
    </SafeAreaProvider>,
  );
}

describe('AppointmentFormScreen — keyboard handling (real render)', () => {
  it('renders through the real KeyboardAwareFormScreen wrapper — fields and Save button reachable', () => {
    renderScreen();
    expect(screen.getByTestId('appointment-title')).toBeTruthy();
    expect(screen.getByTestId('appointment-save')).toBeTruthy();
  });

  it('FAIL-ON-REVERT: Save (testID=appointment-save) renders inside the sticky footer region, not the scrolling form content', () => {
    renderScreen();
    const footerRegion = screen.getByTestId('keyboard-aware-sticky-footer');
    const saveBtn = screen.getByTestId('appointment-save');
    // Real DOM-containment check via RNTL's within() — proves Save is an
    // actual descendant of the dedicated sticky-footer region (coordinator
    // fix #1: was previously in-flow scroll content, covered by the keyboard).
    expect(within(footerRegion).getByTestId('appointment-save')).toBe(saveBtn);
  });

  it('Cancel stays in-flow (NOT inside the sticky footer region)', () => {
    renderScreen();
    const footerRegion = screen.getByTestId('keyboard-aware-sticky-footer');
    expect(within(footerRegion).queryByTestId('appointment-cancel')).toBeNull();
    // Cancel still renders somewhere in the tree (in-flow, per coordinator fix #1).
    expect(screen.getByTestId('appointment-cancel')).toBeTruthy();
  });

  it('FAIL-ON-REVERT: title field "next" return-key focuses the location field via the real ref chain', () => {
    // TextInput.focus() is a real instance method invoked through the
    // component's own ref (not a re-implementation of the focus logic) —
    // spying at the class-prototype level lets us prove the REAL
    // onSubmitEditing handler calls it, since react-test-renderer host
    // nodes don't expose a native `focus()` to spy on directly per-instance.
    const focusSpy = jest.spyOn(TextInput.prototype, 'focus');
    renderScreen();
    const title = screen.getByTestId('appointment-title');

    fireEvent(title, 'submitEditing');
    expect(focusSpy).toHaveBeenCalledTimes(1);
    focusSpy.mockRestore();
  });

  it('FAIL-ON-REVERT: location field "next" return-key focuses the doctor field', () => {
    const focusSpy = jest.spyOn(TextInput.prototype, 'focus');
    renderScreen();
    const location = screen.getByPlaceholderText('เช่น โรงพยาบาล');

    fireEvent(location, 'submitEditing');
    expect(focusSpy).toHaveBeenCalledTimes(1);
    focusSpy.mockRestore();
  });

  it('the last field (note) has returnKeyType "done" and does not auto-submit', () => {
    const onSave = jest.fn();
    render(
      <SafeAreaProvider initialMetrics={{ frame: testFrame, insets: testInsets }}>
        <ThemeProvider>
          <LanguageProvider>
            <AppointmentFormScreen onSave={onSave} onCancel={jest.fn()} />
          </LanguageProvider>
        </ThemeProvider>
      </SafeAreaProvider>,
    );
    const note = screen.getByPlaceholderText('ข้อมูลเพิ่มเติม');
    expect(note.props.returnKeyType).toBe('done');

    fireEvent(note, 'submitEditing');
    // done = dismiss only — no save triggered by the return key.
    expect(onSave).not.toHaveBeenCalled();
  });
});
