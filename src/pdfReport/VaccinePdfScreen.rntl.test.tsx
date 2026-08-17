/**
 * VaccinePdfScreen.rntl.test.tsx — real render coverage for the vaccine PDF
 * summary report screen (Builder -> Generating -> Result), mirroring
 * DoctorPdfScreen's phase-container testID pattern but far simpler (no
 * date-range, no manifest).
 *
 * Injects a fake VaccinePdfReportDeps-producing service via props so this
 * test never touches the real expo-print/expo-sharing/SecureStore modules —
 * the underlying orchestration (runVaccinePdfReport, step-up ordering) has
 * its own dedicated unit tests in vaccinePdfReportLogic.test.ts.
 */
import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { NavigationContainer } from '@react-navigation/native';

import { VaccinePdfScreen } from './VaccinePdfScreen';
import { ThemeProvider } from '../theme/ThemeContext';
import { LanguageProvider } from '../i18n/LanguageContext';
import type { VaccinePdfReportOutcome } from './vaccinePdfReportLogic';

const testInsets = { top: 0, left: 0, right: 0, bottom: 0 };
const testFrame = { x: 0, y: 0, width: 390, height: 844 };

function renderScreen(runReport: () => Promise<VaccinePdfReportOutcome>, onBack = jest.fn()) {
  return render(
    <SafeAreaProvider initialMetrics={{ frame: testFrame, insets: testInsets }}>
      <ThemeProvider>
        <LanguageProvider>
          <NavigationContainer>
            <VaccinePdfScreen runReport={runReport} onBack={onBack} />
          </NavigationContainer>
        </LanguageProvider>
      </ThemeProvider>
    </SafeAreaProvider>,
  );
}

describe('VaccinePdfScreen', () => {
  it('renders the builder phase with a Generate button', async () => {
    renderScreen(async () => ({ outcome: 'shared', fileUri: 'x' }));
    await waitFor(() => expect(screen.getByTestId('vaccine-pdf-screen-builder')).toBeTruthy());
    expect(screen.getByTestId('vaccine-pdf-generate-btn')).toBeTruthy();
  });

  it('happy path: tapping Generate shows the success result', async () => {
    const runReport = jest.fn().mockResolvedValue({ outcome: 'shared', fileUri: 'file://x.pdf' });
    renderScreen(runReport);

    fireEvent.press(await screen.findByTestId('vaccine-pdf-generate-btn'));

    await waitFor(() => expect(screen.getByTestId('vaccine-pdf-screen-success')).toBeTruthy());
    expect(runReport).toHaveBeenCalledTimes(1);
  });

  it('error outcome shows the error state with a retry affordance', async () => {
    const runReport = jest.fn().mockResolvedValue({ outcome: 'error', reason: 'boom' });
    renderScreen(runReport);

    fireEvent.press(await screen.findByTestId('vaccine-pdf-generate-btn'));

    await waitFor(() => expect(screen.getByTestId('vaccine-pdf-screen-error')).toBeTruthy());
    expect(screen.getByTestId('vaccine-pdf-retry-btn')).toBeTruthy();
  });

  it('cancelled outcome returns quietly to the builder phase (no error shown)', async () => {
    const runReport = jest.fn().mockResolvedValue({ outcome: 'cancelled' });
    renderScreen(runReport);

    fireEvent.press(await screen.findByTestId('vaccine-pdf-generate-btn'));

    await waitFor(() => expect(runReport).toHaveBeenCalledTimes(1));
    expect(screen.getByTestId('vaccine-pdf-screen-builder')).toBeTruthy();
    expect(screen.queryByTestId('vaccine-pdf-screen-error')).toBeNull();
  });

  it('back button is wired to onBack', async () => {
    const onBack = jest.fn();
    renderScreen(async () => ({ outcome: 'shared', fileUri: 'x' }), onBack);
    await waitFor(() => expect(screen.getByTestId('vaccine-pdf-screen-builder')).toBeTruthy());

    fireEvent.press(screen.getByTestId('vaccine-pdf-back-btn'));
    expect(onBack).toHaveBeenCalledTimes(1);
  });
});
