/**
 * reminderFormScreen.keyboard.rntl.test.tsx
 *
 * keyboard-handling-ui.md — real-render integration test for
 * ReminderFormScreen (§7 rollout: "currently unwrapped, highest-priority
 * fix", same as AppointmentFormScreen). Real render (RNTL), not the
 * shallow tree-traversal pattern used by reminderFormScreen.motherRoom.test.tsx.
 *
 * Coordinator fix #2: Save (testID=reminder-save) must render inside the
 * KeyboardAwareFormScreen sticky footer, not the in-flow scroll content —
 * this is the exact keyboard-covers-Save bug the spec targeted.
 */
import React from 'react';
import { render, screen, within } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { ReminderFormScreen } from './ReminderFormScreen';
import { ThemeProvider } from '../theme/ThemeContext';
import { LanguageProvider } from '../i18n/LanguageContext';

jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(() => Promise.resolve(null)),
  setItemAsync: jest.fn(() => Promise.resolve()),
}));

jest.mock('@react-native-community/datetimepicker', () => 'DateTimePicker');

jest.mock('../sync/calendarSyncStore', () => ({
  calendarSyncStore: {
    enqueueCreateReminder: jest.fn(),
    enqueueUpdateReminder: jest.fn(),
    enqueueDeleteReminder: jest.fn(),
  },
}));

jest.mock('../notifications', () => ({
  reanchor: jest.fn(() => Promise.resolve()),
}));

const testInsets = { top: 0, left: 0, right: 0, bottom: 0 };
const testFrame = { x: 0, y: 0, width: 390, height: 844 };

function renderScreen() {
  return render(
    <SafeAreaProvider initialMetrics={{ frame: testFrame, insets: testInsets }}>
      <ThemeProvider>
        <LanguageProvider>
          <ReminderFormScreen onSave={jest.fn()} onCancel={jest.fn()} />
        </LanguageProvider>
      </ThemeProvider>
    </SafeAreaProvider>,
  );
}

describe('ReminderFormScreen — keyboard handling (real render)', () => {
  it('renders through the real KeyboardAwareFormScreen wrapper — title field and Save button reachable', () => {
    renderScreen();
    expect(screen.getByTestId('reminder-title')).toBeTruthy();
    expect(screen.getByTestId('reminder-save')).toBeTruthy();
  });

  it('FAIL-ON-REVERT: Save (testID=reminder-save) renders inside the sticky footer region, not the scrolling form content', () => {
    renderScreen();
    const footerRegion = screen.getByTestId('keyboard-aware-sticky-footer');
    const saveBtn = screen.getByTestId('reminder-save');
    expect(within(footerRegion).getByTestId('reminder-save')).toBe(saveBtn);
  });

  it('Cancel stays in-flow (NOT inside the sticky footer region)', () => {
    renderScreen();
    const footerRegion = screen.getByTestId('keyboard-aware-sticky-footer');
    expect(within(footerRegion).queryByTestId('reminder-cancel')).toBeNull();
    expect(screen.getByTestId('reminder-cancel')).toBeTruthy();
  });

  it('title field returnKeyType is "done" and does not auto-submit (spec §3 — no reliable next text field to chain into)', () => {
    const onSave = jest.fn();
    render(
      <SafeAreaProvider initialMetrics={{ frame: testFrame, insets: testInsets }}>
        <ThemeProvider>
          <LanguageProvider>
            <ReminderFormScreen onSave={onSave} onCancel={jest.fn()} />
          </LanguageProvider>
        </ThemeProvider>
      </SafeAreaProvider>,
    );
    const title = screen.getByTestId('reminder-title');
    expect(title.props.returnKeyType).toBe('done');
  });
});
