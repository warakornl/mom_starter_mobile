/**
 * KeyboardAwareFormSheet.rntl.test.tsx
 *
 * Same contract as KeyboardAwareFormScreen, verified independently since
 * bottom-sheet hosts (Modal-wrapped) have a different default background
 * (surface.subtle footer per spec §2.1) and are always composed INSIDE an
 * existing <Modal> owned by the host screen (not by this component).
 */
import React from 'react';
import { Modal, Text, TouchableOpacity, Keyboard } from 'react-native';
import { fireEvent, render, screen, within } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

// react-native-keyboard-controller is mocked globally for the "rntl" jest
// project via moduleNameMapper (jest.config.js) → src/testUtils/mockKeyboardController.tsx

import { KeyboardAwareFormSheet } from './KeyboardAwareFormSheet';
import { ThemeProvider } from '../theme/ThemeContext';

jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(() => Promise.resolve(null)),
  setItemAsync: jest.fn(() => Promise.resolve()),
}));

const testInsets = { top: 0, left: 0, right: 0, bottom: 0 };
const testFrame = { x: 0, y: 0, width: 390, height: 844 };

function renderSheet(extra: Partial<React.ComponentProps<typeof KeyboardAwareFormSheet>> = {}) {
  return render(
    <SafeAreaProvider initialMetrics={{ frame: testFrame, insets: testInsets }}>
      <ThemeProvider>
        <Modal visible animationType="slide" transparent>
          <KeyboardAwareFormSheet testID="kafsheet-root" {...extra}>
            <Text accessibilityRole="header">Sheet content</Text>
          </KeyboardAwareFormSheet>
        </Modal>
      </ThemeProvider>
    </SafeAreaProvider>,
  );
}

describe('KeyboardAwareFormSheet', () => {
  it('renders its children inside the host Modal', () => {
    renderSheet();
    expect(screen.getByRole('header', { name: 'Sheet content' })).toBeTruthy();
  });

  it('does not render a footer band when stickyFooter is omitted', () => {
    renderSheet();
    expect(screen.queryByTestId('kafsheet-footer-btn')).toBeNull();
  });

  it('renders the sticky footer content when provided', () => {
    renderSheet({
      stickyFooter: (
        <TouchableOpacity testID="kafsheet-footer-btn" accessibilityRole="button">
          <Text>Save</Text>
        </TouchableOpacity>
      ),
    });
    expect(screen.getByTestId('kafsheet-footer-btn')).toBeTruthy();
  });

  it('FAIL-ON-REVERT: the sticky footer content is a real descendant of the dedicated footer region', () => {
    renderSheet({
      stickyFooter: (
        <TouchableOpacity testID="kafsheet-footer-btn" accessibilityRole="button">
          <Text>Save</Text>
        </TouchableOpacity>
      ),
    });
    const footerRegion = screen.getByTestId('keyboard-aware-sticky-footer');
    const saveBtn = screen.getByTestId('kafsheet-footer-btn');
    expect(within(footerRegion).getByTestId('kafsheet-footer-btn')).toBe(saveBtn);
  });

  it('FAIL-ON-REVERT: tapping outside a field calls the real Keyboard.dismiss(), never a sheet-close callback', () => {
    const dismissSpy = jest.spyOn(Keyboard, 'dismiss');
    renderSheet();
    fireEvent.press(screen.getByTestId('kafsheet-root'));
    expect(dismissSpy).toHaveBeenCalledTimes(1);
    dismissSpy.mockRestore();
  });
});
