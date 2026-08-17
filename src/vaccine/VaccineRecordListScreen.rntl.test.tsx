/**
 * VaccineRecordListScreen.rntl.test.tsx
 *
 * Real render (RNTL) coverage for the vaccine-history list screen — mirrors
 * MedicationPlanListScreen's screen-states pattern (loading/empty/list/error)
 * plus the consent-gate flow (mirrors medication's gate → nudge → grant → persist).
 *
 * Uses the REAL vaccineRecordSyncStore singleton + REAL consentStore singleton
 * (not mocks) — resets both in beforeEach/afterEach so tests don't leak state
 * (same convention as medication's real-store integration tests).
 *
 * Covers:
 *  - empty state renders when no records exist
 *  - add a valid record (required fields) → appears in the list (FAIL-ON-REVERT)
 *  - required-field validation blocks submit when vaccineName or date is empty
 *  - optional fields (brand/dose) round-trip through add → list → edit re-open
 *  - consent-gate: general_health absent → gate → nudge shown → grant → persist
 */
import React from 'react';
import { fireEvent, render, screen, waitFor, act } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import {
  NavigationContainer,
  createNavigationContainerRef,
} from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { View, Text } from 'react-native';

import { VaccineRecordListScreen } from './VaccineRecordListScreen';
import { vaccineRecordSyncStore } from './vaccineRecordSyncStore';
import { consentStore } from '../consent/consentStore';
import { ThemeProvider } from '../theme/ThemeContext';
import { LanguageProvider } from '../i18n/LanguageContext';

jest.mock('@react-native-community/datetimepicker', () => 'DateTimePicker');

const testInsets = { top: 0, left: 0, right: 0, bottom: 0 };
const testFrame = { x: 0, y: 0, width: 390, height: 844 };

/**
 * Drives the real BuddhistDateField (variant="modal") to commit a date via
 * its native-picker mock — mirrors BuddhistDateField.rntl.test.tsx's iOS
 * flow (default test-env Platform.OS is 'ios': onChange stages a value,
 * then the "-done" button commits it).
 */
function commitVaccineDate(dateStr: string) {
  fireEvent.press(screen.getByTestId('vaccine-date-field'));
  const picker = screen.getByTestId('vaccine-date-modal-input');
  const [y, m, d] = dateStr.split('-').map(Number);
  fireEvent(picker, 'onChange', { type: 'set' }, new Date(y, m - 1, d));
  fireEvent.press(screen.getByTestId('vaccine-date-modal-input-done'));
}

function renderScreen(onManageConsents = jest.fn(), onBack = jest.fn(), onOpenPdfReport = jest.fn()) {
  return render(
    <SafeAreaProvider initialMetrics={{ frame: testFrame, insets: testInsets }}>
      <ThemeProvider>
        <LanguageProvider>
          <NavigationContainer>
            <VaccineRecordListScreen
              onManageConsents={onManageConsents}
              onBack={onBack}
              onOpenPdfReport={onOpenPdfReport}
            />
          </NavigationContainer>
        </LanguageProvider>
      </ThemeProvider>
    </SafeAreaProvider>,
  );
}

// ─── Real two-screen stack harness ─────────────────────────────────────────────
//
// Used ONLY by the consent-gate "persists after grant" test below, so it can
// genuinely BLUR (navigate to a dummy screen) and REFOCUS (goBack) — real
// react-navigation focus events, not a re-implementation of useFocusEffect's
// resolution logic. A navigationContainerRef lets the test drive navigate/
// goBack directly (same technique React Navigation's own testing docs use),
// rather than requiring product code to grow a test-only navigate affordance.
const Stack = createNativeStackNavigator();

function OtherScreen() {
  return (
    <View>
      <Text>other-screen</Text>
    </View>
  );
}

function renderTwoScreenStack(onManageConsents = jest.fn(), onBack = jest.fn()) {
  const navRef = createNavigationContainerRef();
  const utils = render(
    <SafeAreaProvider initialMetrics={{ frame: testFrame, insets: testInsets }}>
      <ThemeProvider>
        <LanguageProvider>
          <NavigationContainer ref={navRef}>
            <Stack.Navigator screenOptions={{ headerShown: false }}>
              <Stack.Screen name="Vaccine">
                {() => (
                  <VaccineRecordListScreen
                    onManageConsents={onManageConsents}
                    onBack={onBack}
                  />
                )}
              </Stack.Screen>
              <Stack.Screen name="Other" component={OtherScreen} />
            </Stack.Navigator>
          </NavigationContainer>
        </LanguageProvider>
      </ThemeProvider>
    </SafeAreaProvider>,
  );
  return { ...utils, navRef };
}

beforeEach(() => {
  vaccineRecordSyncStore.reset();
  consentStore.reset();
  // Default: general_health granted so most tests don't have to deal with the
  // consent-gate flow (that's covered in its own describe block below).
  consentStore.setGranted('general_health', true, 'v1.0-th');
});

afterEach(() => {
  vaccineRecordSyncStore.reset();
  consentStore.reset();
});

describe('VaccineRecordListScreen — back button (bug fix: no dead-end screen)', () => {
  it('FAIL-ON-REVERT: renders a back button wired to onBack', async () => {
    const onBack = jest.fn();
    renderScreen(jest.fn(), onBack);
    await waitFor(() => expect(screen.getByTestId('vaccine-empty-state')).toBeTruthy());

    const backBtn = screen.getByRole('button', { name: 'กลับ' });
    fireEvent.press(backBtn);
    expect(onBack).toHaveBeenCalledTimes(1);
  });
});

describe('VaccineRecordListScreen — screen states', () => {
  it('renders the empty state when no records exist', async () => {
    renderScreen();
    await waitFor(() => expect(screen.getByTestId('vaccine-empty-state')).toBeTruthy());
  });

  it('renders the list when records exist', async () => {
    vaccineRecordSyncStore.addRecord({
      vaccineName: Buffer.from('บาดทะยัก').toString('base64'),
      administeredOn: '2026-06-01',
      brand: null,
      dose: null,
    });
    renderScreen();
    await waitFor(() => expect(screen.getByTestId('vaccine-record-list')).toBeTruthy());
    expect(screen.getByText('บาดทะยัก')).toBeTruthy();
  });
});

describe('VaccineRecordListScreen — add a valid record', () => {
  it('FAIL-ON-REVERT: adding a record with required fields appears in the list', async () => {
    renderScreen();
    await waitFor(() => expect(screen.getByTestId('vaccine-empty-state')).toBeTruthy());

    fireEvent.press(screen.getByTestId('vaccine-add-first'));
    fireEvent.changeText(screen.getByTestId('vaccine-name-input'), 'บาดทะยัก');

    // Simulate the date field committing a value (native picker interaction is
    // covered by BuddhistDateField's own tests) — drive it via the same
    // onChange path the form sheet wires, by pressing the field then firing
    // the underlying DateTimePicker onChange event (mocked to a plain string tag).
    // Simpler + still real: fire an Android-style onChange through the mocked component.
    commitVaccineDate('2026-06-01');

    fireEvent.press(screen.getByTestId('vaccine-save-btn'));

    await waitFor(() => expect(screen.getByTestId('vaccine-record-list')).toBeTruthy());
    expect(screen.getByText('บาดทะยัก')).toBeTruthy();
    expect(vaccineRecordSyncStore.getRecords()).toHaveLength(1);
  });
});

describe('VaccineRecordListScreen — required-field validation', () => {
  it('Save is disabled when vaccineName is empty (date set)', async () => {
    renderScreen();
    fireEvent.press(screen.getByTestId('vaccine-add-first'));

    commitVaccineDate('2026-06-01');

    const saveBtn = screen.getByTestId('vaccine-save-btn');
    expect(saveBtn.props.accessibilityState.disabled).toBe(true);
    expect(vaccineRecordSyncStore.getRecords()).toHaveLength(0);
  });

  it('Save is disabled when date is empty (vaccineName set)', async () => {
    renderScreen();
    fireEvent.press(screen.getByTestId('vaccine-add-first'));
    fireEvent.changeText(screen.getByTestId('vaccine-name-input'), 'บาดทะยัก');

    const saveBtn = screen.getByTestId('vaccine-save-btn');
    expect(saveBtn.props.accessibilityState.disabled).toBe(true);
    expect(vaccineRecordSyncStore.getRecords()).toHaveLength(0);
  });
});

describe('VaccineRecordListScreen — optional fields round-trip', () => {
  it('brand and dose round-trip through add → list → edit re-open', async () => {
    renderScreen();
    fireEvent.press(screen.getByTestId('vaccine-add-first'));
    fireEvent.changeText(screen.getByTestId('vaccine-name-input'), 'บาดทะยัก');
    fireEvent.changeText(screen.getByTestId('vaccine-brand-input'), 'Pfizer');
    fireEvent.changeText(screen.getByTestId('vaccine-dose-input'), '0.5 มล.');

    commitVaccineDate('2026-06-01');

    fireEvent.press(screen.getByTestId('vaccine-save-btn'));
    await waitFor(() => expect(screen.getByTestId('vaccine-record-list')).toBeTruthy());

    const stored = vaccineRecordSyncStore.getRecords()[0];
    expect(Buffer.from(stored.brand!, 'base64').toString('utf8')).toBe('Pfizer');
    expect(Buffer.from(stored.dose!, 'base64').toString('utf8')).toBe('0.5 มล.');

    // Re-open for edit — fields should be pre-filled with the decoded values.
    fireEvent.press(screen.getByTestId(`vaccine-record-card-${stored.id}`));
    expect(screen.getByDisplayValue('Pfizer')).toBeTruthy();
    expect(screen.getByDisplayValue('0.5 มล.')).toBeTruthy();
  });
});

describe('VaccineRecordListScreen — general_health consent gate', () => {
  beforeEach(() => {
    // Override the default grant from the outer beforeEach — this describe
    // block specifically tests the NOT-granted path.
    consentStore.reset();
  });

  it('shows the consent banner when general_health is not granted', async () => {
    renderScreen();
    await waitFor(() =>
      expect(screen.getByTestId('vaccine-consent-nudge-banner')).toBeTruthy(),
    );
  });

  it('FAIL-ON-REVERT: gate → nudge → grant → persist — a save attempt without consent holds the payload, and REFOCUSING (real navigation blur/refocus) after grant actually persists it', async () => {
    const onManageConsents = jest.fn();
    const { navRef } = renderTwoScreenStack(onManageConsents);

    fireEvent.press(screen.getByTestId('vaccine-add-first'));
    fireEvent.changeText(screen.getByTestId('vaccine-name-input'), 'บาดทะยัก');
    commitVaccineDate('2026-06-01');

    fireEvent.press(screen.getByTestId('vaccine-save-btn'));

    // Consent not granted — record must NOT be persisted yet (payload held in ref).
    expect(vaccineRecordSyncStore.getRecords()).toHaveLength(0);

    // Grant consent (simulates the user completing ManageConsents).
    consentStore.setGranted('general_health', true, 'v1.0-th');

    // Real navigation blur + refocus (mirrors "returning from ManageConsents"):
    // navigate away to a sibling screen, then go back — this genuinely fires
    // react-navigation's focus events, re-running VaccineRecordListScreen's
    // useFocusEffect (NOT a re-implementation of resolvePendingVaccineSave —
    // the actual hook must re-run and resolve the held payload).
    act(() => navRef.navigate('Other' as never));
    await waitFor(() => expect(screen.getByText('other-screen')).toBeTruthy());

    act(() => navRef.goBack());
    await waitFor(() => expect(screen.getByTestId('vaccine-record-list')).toBeTruthy());

    expect(vaccineRecordSyncStore.getRecords()).toHaveLength(1);
    const persisted = vaccineRecordSyncStore.getRecords()[0];
    expect(Buffer.from(persisted.vaccineName, 'base64').toString('utf8')).toBe('บาดทะยัก');
    expect(persisted.administeredOn).toBe('2026-06-01');
  });
});

// ─── PDF report button — visibility gating (fail-closed) ─────────────────────
//
// The report button must be hidden/disabled whenever generating the report
// would be unsafe or pointless:
//   - 0 records (nothing to summarise)
//   - general_health consent not granted (fail-closed — mirrors vaccine-add-top
//     / the consent-nudge banner's existing gate posture)
//
// This block only asserts VISIBILITY/ENABLEMENT of the entry control — the
// generate/step-up/share/audit orchestration is covered by its own pure-logic
// unit tests (vaccinePdfReportLogic.test.ts), matching how DoctorPdfScreen's
// button-enablement (isPreviewEnabled) is separate from its step-up tests.
describe('VaccineRecordListScreen — PDF report button gating', () => {
  it('is hidden when there are 0 records (even with consent granted)', async () => {
    renderScreen();
    await waitFor(() => expect(screen.getByTestId('vaccine-empty-state')).toBeTruthy());
    expect(screen.queryByTestId('vaccine-pdf-report-btn')).toBeNull();
  });

  it('is hidden when general_health consent is not granted (even with records)', async () => {
    consentStore.setGranted('general_health', false, 'v1.0-th');
    vaccineRecordSyncStore.addRecord({
      vaccineName: Buffer.from('บาดทะยัก').toString('base64'),
      administeredOn: '2026-06-01',
      brand: null,
      dose: null,
    });
    renderScreen();
    await waitFor(() => expect(screen.getByTestId('vaccine-record-list')).toBeTruthy());
    expect(screen.queryByTestId('vaccine-pdf-report-btn')).toBeNull();
  });

  it('is shown (enabled, accessibilityRole button) when records exist AND consent is granted', async () => {
    vaccineRecordSyncStore.addRecord({
      vaccineName: Buffer.from('บาดทะยัก').toString('base64'),
      administeredOn: '2026-06-01',
      brand: null,
      dose: null,
    });
    renderScreen();
    await waitFor(() => expect(screen.getByTestId('vaccine-record-list')).toBeTruthy());

    const btn = screen.getByTestId('vaccine-pdf-report-btn');
    expect(btn).toBeTruthy();
    expect(btn.props.accessibilityRole).toBe('button');
  });

  it('FAIL-ON-REVERT: pressing the button navigates via onOpenPdfReport', async () => {
    vaccineRecordSyncStore.addRecord({
      vaccineName: Buffer.from('บาดทะยัก').toString('base64'),
      administeredOn: '2026-06-01',
      brand: null,
      dose: null,
    });
    const onOpenPdfReport = jest.fn();
    renderScreen(jest.fn(), jest.fn(), onOpenPdfReport);
    await waitFor(() => expect(screen.getByTestId('vaccine-pdf-report-btn')).toBeTruthy());

    fireEvent.press(screen.getByTestId('vaccine-pdf-report-btn'));
    expect(onOpenPdfReport).toHaveBeenCalledTimes(1);
  });

  it('re-hides when consent is later withdrawn and the screen regains focus', async () => {
    consentStore.setGranted('general_health', true, 'v1.0-th');
    vaccineRecordSyncStore.addRecord({
      vaccineName: Buffer.from('บาดทะยัก').toString('base64'),
      administeredOn: '2026-06-01',
      brand: null,
      dose: null,
    });
    const { navRef } = renderTwoScreenStack();
    await waitFor(() => expect(screen.getByTestId('vaccine-pdf-report-btn')).toBeTruthy());

    consentStore.setGranted('general_health', false, 'v1.0-th');

    act(() => navRef.navigate('Other' as never));
    await waitFor(() => expect(screen.getByText('other-screen')).toBeTruthy());
    act(() => navRef.goBack());

    await waitFor(() => expect(screen.queryByTestId('vaccine-pdf-report-btn')).toBeNull());
  });
});
