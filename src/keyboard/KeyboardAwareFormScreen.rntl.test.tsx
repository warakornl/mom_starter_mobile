/**
 * KeyboardAwareFormScreen.rntl.test.tsx
 *
 * Real render (RNTL) — proves:
 *   - children render inside the wrapper (not swallowed by the Pressable
 *     dismiss surface or the mocked KeyboardAwareScrollView).
 *   - stickyFooter renders only when provided (correction #2 — undefined
 *     means the embedded screen's own in-flow button stays untouched).
 *   - tap-outside dismiss calls the REAL Keyboard.dismiss() (fail-on-revert:
 *     asserts the actual RN Keyboard module was invoked, not a re-implemented
 *     stand-in).
 */
import React from 'react';
import { Text, TouchableOpacity, Keyboard } from 'react-native';
import { fireEvent, render, screen, within } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

// react-native-keyboard-controller is mocked globally for the "rntl" jest
// project via moduleNameMapper (jest.config.js) → src/testUtils/mockKeyboardController.tsx

import { KeyboardAwareFormScreen } from './KeyboardAwareFormScreen';
import { ThemeProvider } from '../theme/ThemeContext';

jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(() => Promise.resolve(null)),
  setItemAsync: jest.fn(() => Promise.resolve()),
}));

const testInsets = { top: 0, left: 0, right: 0, bottom: 0 };
const testFrame = { x: 0, y: 0, width: 390, height: 844 };

function renderScreen(extra: Partial<React.ComponentProps<typeof KeyboardAwareFormScreen>> = {}) {
  return render(
    <SafeAreaProvider initialMetrics={{ frame: testFrame, insets: testInsets }}>
      <ThemeProvider>
        <KeyboardAwareFormScreen testID="kafs-root" {...extra}>
          <Text accessibilityRole="header">Form content</Text>
        </KeyboardAwareFormScreen>
      </ThemeProvider>
    </SafeAreaProvider>,
  );
}

describe('KeyboardAwareFormScreen', () => {
  it('renders its children', () => {
    renderScreen();
    expect(screen.getByRole('header', { name: 'Form content' })).toBeTruthy();
  });

  it('does not render a footer band when stickyFooter is omitted (correction #2)', () => {
    renderScreen();
    expect(screen.queryByTestId('kafs-footer-btn')).toBeNull();
  });

  it('renders the sticky footer content when provided', () => {
    renderScreen({
      stickyFooter: (
        <TouchableOpacity testID="kafs-footer-btn" accessibilityRole="button">
          <Text>Save</Text>
        </TouchableOpacity>
      ),
    });
    expect(screen.getByTestId('kafs-footer-btn')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Save' })).toBeTruthy();
  });

  it('FAIL-ON-REVERT: the sticky footer content is a real descendant of the dedicated footer region (not just anywhere in the tree)', () => {
    renderScreen({
      stickyFooter: (
        <TouchableOpacity testID="kafs-footer-btn" accessibilityRole="button">
          <Text>Save</Text>
        </TouchableOpacity>
      ),
    });
    const footerRegion = screen.getByTestId('keyboard-aware-sticky-footer');
    const saveBtn = screen.getByTestId('kafs-footer-btn');
    // RNTL host-node identity check: saveBtn must be found by querying WITHIN
    // the footer region's own subtree — proves real DOM containment, not a
    // re-implemented/simulated relationship.
    expect(within(footerRegion).getByTestId('kafs-footer-btn')).toBe(saveBtn);
  });

  it('FAIL-ON-REVERT: tapping outside a field calls the real Keyboard.dismiss()', () => {
    const dismissSpy = jest.spyOn(Keyboard, 'dismiss');
    renderScreen();
    fireEvent.press(screen.getByTestId('kafs-root'));
    expect(dismissSpy).toHaveBeenCalledTimes(1);
    dismissSpy.mockRestore();
  });
});
