/**
 * VaccineRecordFormSheet.rntl.test.tsx
 *
 * Real render (RNTL) coverage — mirrors medicationPlanFormSheet.keyboard.rntl.test.tsx's
 * pattern (KeyboardAwareFormSheet inside the existing Modal) plus required-field
 * validation (fail-on-revert against a form that lets an invalid record through).
 *
 * Proves:
 *   - the sheet renders through the real KeyboardAwareFormSheet wrapper —
 *     name/date/brand/dose fields + Save button reachable.
 *   - Save is disabled until vaccineName AND administeredOn (date) are set
 *     (required-field validation blocks submit — FAIL-ON-REVERT).
 *   - optional fields (brand/dose) round-trip through onSave when provided.
 *   - edit mode pre-fills from an existingRecord (decoded, display-only).
 *   - delete confirm (2-step) calls onDelete only after confirm.
 */
import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { Keyboard, Modal } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { VaccineRecordFormSheet } from './VaccineRecordFormSheet';
import { ThemeProvider } from '../theme/ThemeContext';
import { LanguageProvider } from '../i18n/LanguageContext';
import { encodeFieldToBase64 } from '../capture/captureScreenLogic';
import type { VaccineRecord } from '../sync/syncTypes';

jest.mock('@react-native-community/datetimepicker', () => 'DateTimePicker');

const testInsets = { top: 0, left: 0, right: 0, bottom: 0 };
const testFrame = { x: 0, y: 0, width: 390, height: 844 };

function renderSheet(props: Partial<React.ComponentProps<typeof VaccineRecordFormSheet>> = {}) {
  const onSave = props.onSave ?? jest.fn();
  const onDelete = props.onDelete ?? jest.fn();
  return {
    onSave,
    onDelete,
    ...render(
      <SafeAreaProvider initialMetrics={{ frame: testFrame, insets: testInsets }}>
        <ThemeProvider>
          <LanguageProvider>
            <VaccineRecordFormSheet
              visible
              isSaving={false}
              showConsentNudge={false}
              onSave={onSave}
              onDelete={onDelete}
              onManageConsents={jest.fn()}
              onClose={jest.fn()}
              {...props}
            />
          </LanguageProvider>
        </ThemeProvider>
      </SafeAreaProvider>,
    ),
  };
}

function makeExistingRecord(overrides: Partial<VaccineRecord> = {}): VaccineRecord {
  const now = '2026-07-04T01:00:00Z';
  return {
    id: 'aaaaaaaa-0000-4000-8000-000000000010',
    vaccineName: encodeFieldToBase64('บาดทะยัก'),
    administeredOn: '2026-06-01',
    brand: encodeFieldToBase64('Pfizer'),
    dose: encodeFieldToBase64('0.5 มล.'),
    version: 1,
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
    ...overrides,
  };
}

describe('VaccineRecordFormSheet — real render', () => {
  it('renders name/date/brand/dose fields + Save button', () => {
    renderSheet();
    expect(screen.getByTestId('vaccine-name-input')).toBeTruthy();
    expect(screen.getByTestId('vaccine-date-field')).toBeTruthy();
    expect(screen.getByTestId('vaccine-brand-input')).toBeTruthy();
    expect(screen.getByTestId('vaccine-dose-input')).toBeTruthy();
    expect(screen.getByTestId('vaccine-save-btn')).toBeTruthy();
  });

  it('FAIL-ON-REVERT: Save renders IN-FLOW (no sticky footer) so it does not flash during sheet-close', () => {
    // Owner-requested: the vaccine form is short/single-purpose (keyboard spec
    // §2 exception) — Save must NOT be passed via KeyboardAwareFormSheet's
    // stickyFooter (KeyboardStickyView), which flashes during the sheet-close
    // slide animation. Guard against regressing back to a sticky footer.
    renderSheet();
    expect(screen.queryByTestId('keyboard-aware-sticky-footer')).toBeNull();
    expect(screen.getByTestId('vaccine-save-btn')).toBeTruthy();
  });

  it('FAIL-ON-REVERT: Modal uses animationType="fade" (not "slide") so the in-flow Save button does not visibly slide/flash on close', () => {
    renderSheet();
    const modal = screen.UNSAFE_getByType(Modal);
    expect(modal.props.animationType).toBe('fade');
  });

  it('FAIL-ON-REVERT: hardware back (onRequestClose) dismisses the keyboard before onClose fires', () => {
    const dismissSpy = jest.spyOn(Keyboard, 'dismiss');
    const onClose = jest.fn();
    renderSheet({ onClose });
    fireEvent(screen.UNSAFE_getByType(Modal), 'onRequestClose');
    expect(dismissSpy).toHaveBeenCalled();
    expect(onClose).toHaveBeenCalled();
    const dismissOrder = dismissSpy.mock.invocationCallOrder[0];
    const closeOrder = onClose.mock.invocationCallOrder[0];
    expect(dismissOrder).toBeLessThan(closeOrder);
    dismissSpy.mockRestore();
  });

  it('FAIL-ON-REVERT: closing via the close (X) button dismisses the keyboard before onClose fires', () => {
    const dismissSpy = jest.spyOn(Keyboard, 'dismiss');
    const onClose = jest.fn();
    renderSheet({ onClose });
    fireEvent.press(screen.getByLabelText('ยกเลิก'));
    expect(dismissSpy).toHaveBeenCalled();
    expect(onClose).toHaveBeenCalled();
    const dismissOrder = dismissSpy.mock.invocationCallOrder[0];
    const closeOrder = onClose.mock.invocationCallOrder[0];
    expect(dismissOrder).toBeLessThan(closeOrder);
    dismissSpy.mockRestore();
  });

  it('FAIL-ON-REVERT: pressing Save dismisses the keyboard before onSave fires', () => {
    const dismissSpy = jest.spyOn(Keyboard, 'dismiss');
    const onSave = jest.fn();
    renderSheet({ existingRecord: makeExistingRecord(), onSave });
    fireEvent.press(screen.getByTestId('vaccine-save-btn'));
    expect(dismissSpy).toHaveBeenCalled();
    expect(onSave).toHaveBeenCalled();
    const dismissOrder = dismissSpy.mock.invocationCallOrder[0];
    const saveOrder = onSave.mock.invocationCallOrder[0];
    expect(dismissOrder).toBeLessThan(saveOrder);
    dismissSpy.mockRestore();
  });

  it('FAIL-ON-REVERT: Save is disabled when both vaccineName and date are empty', () => {
    renderSheet();
    const saveBtn = screen.getByTestId('vaccine-save-btn');
    expect(saveBtn.props.accessibilityState.disabled).toBe(true);
  });

  it('FAIL-ON-REVERT: Save stays disabled with only vaccineName filled (no date)', () => {
    renderSheet();
    fireEvent.changeText(screen.getByTestId('vaccine-name-input'), 'บาดทะยัก');
    const saveBtn = screen.getByTestId('vaccine-save-btn');
    expect(saveBtn.props.accessibilityState.disabled).toBe(true);
  });

  it('FAIL-ON-REVERT: tapping disabled Save does not call onSave (required-field guard holds even on direct press)', () => {
    const onSave = jest.fn();
    renderSheet({ onSave });
    fireEvent.press(screen.getByTestId('vaccine-save-btn'));
    expect(onSave).not.toHaveBeenCalled();
  });

  it('edit mode (both required fields pre-filled) starts with Save enabled — FLIP proof for the disabled-state guard above', () => {
    renderSheet({ existingRecord: makeExistingRecord() });
    const saveBtn = screen.getByTestId('vaccine-save-btn');
    expect(saveBtn.props.accessibilityState.disabled).toBe(false);
  });

  it('FAIL-ON-REVERT: pressing the enabled Save button calls onSave with the live (edited) field values', () => {
    const onSave = jest.fn();
    renderSheet({ existingRecord: makeExistingRecord(), onSave });
    fireEvent.changeText(screen.getByTestId('vaccine-brand-input'), 'Moderna');
    fireEvent.press(screen.getByTestId('vaccine-save-btn'));
    expect(onSave).toHaveBeenCalledWith('บาดทะยัก', '2026-06-01', 'Moderna', '0.5 มล.');
  });

  it('edit mode pre-fills fields from existingRecord (decoded, display-only)', () => {
    renderSheet({ existingRecord: makeExistingRecord() });
    expect(screen.getByDisplayValue('บาดทะยัก')).toBeTruthy();
    expect(screen.getByDisplayValue('Pfizer')).toBeTruthy();
    expect(screen.getByDisplayValue('0.5 มล.')).toBeTruthy();
  });

  it('edit mode shows a Delete action; 2-step confirm calls onDelete only after confirm', () => {
    const onDelete = jest.fn();
    renderSheet({ existingRecord: makeExistingRecord(), onDelete });

    fireEvent.press(screen.getByTestId('vaccine-delete-trigger'));
    expect(onDelete).not.toHaveBeenCalled();

    fireEvent.press(screen.getByTestId('vaccine-delete-confirm'));
    expect(onDelete).toHaveBeenCalledWith('aaaaaaaa-0000-4000-8000-000000000010');
  });
});
