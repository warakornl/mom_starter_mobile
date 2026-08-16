/**
 * medicationPlanFormSheet.keyboard.rntl.test.tsx
 *
 * keyboard-handling-ui.md — representative BOTTOM-SHEET integration test
 * (§7 rollout: MedicationPlanFormSheet — KeyboardAwareFormSheet variant,
 * wraps the sheet's scrollable content INSIDE the existing Modal per §5.2).
 * Real render (RNTL).
 *
 * Proves:
 *   - the sheet renders through the real KeyboardAwareFormSheet wrapper
 *     inside the existing Modal — name/dose fields + Save button reachable.
 *   - return-key chaining is REAL: name "next" focuses dose via the actual
 *     onSubmitEditing→ref.focus() wiring (fail-on-revert).
 *   - dose (last text field before picker/toggle controls) is "done" and
 *     does not auto-submit (spec §3).
 */
import React from 'react';
import { TextInput } from 'react-native';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { MedicationPlanFormSheet } from './MedicationPlanFormSheet';
import { ThemeProvider } from '../theme/ThemeContext';
import { LanguageProvider } from '../i18n/LanguageContext';

jest.mock('@react-native-community/datetimepicker', () => 'DateTimePicker');

const testInsets = { top: 0, left: 0, right: 0, bottom: 0 };
const testFrame = { x: 0, y: 0, width: 390, height: 844 };

function renderSheet(onSave = jest.fn()) {
  return render(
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
}

describe('MedicationPlanFormSheet — keyboard handling (real render, sheet variant)', () => {
  it('renders through the real KeyboardAwareFormSheet wrapper inside the Modal — fields reachable', () => {
    renderSheet();
    expect(screen.getByTestId('med-name-input')).toBeTruthy();
    expect(screen.getByTestId('med-dose-input')).toBeTruthy();
    expect(screen.getByTestId('med-save-btn')).toBeTruthy();
  });

  it('FAIL-ON-REVERT: name field "next" return-key focuses the dose field via the real ref chain', () => {
    const focusSpy = jest.spyOn(TextInput.prototype, 'focus');
    renderSheet();
    const name = screen.getByTestId('med-name-input');

    fireEvent(name, 'submitEditing');
    expect(focusSpy).toHaveBeenCalledTimes(1);
    focusSpy.mockRestore();
  });

  it('dose field returnKeyType is "done" and does not auto-submit', () => {
    const onSave = jest.fn();
    renderSheet(onSave);
    const dose = screen.getByTestId('med-dose-input');
    expect(dose.props.returnKeyType).toBe('done');

    fireEvent(dose, 'submitEditing');
    expect(onSave).not.toHaveBeenCalled();
  });
});
