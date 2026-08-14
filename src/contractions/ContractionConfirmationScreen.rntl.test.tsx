/**
 * ContractionConfirmationScreen.rntl.test.tsx — real renders proving:
 *   - not-found state for a stale eventId
 *   - "ดูประวัติ"/"เสร็จ" both navigate to ContractionHistory
 *   - disclaimer always-on
 *   - S1 (pixel-identical): a timed event and a manual event with identical
 *     values render with IDENTICAL style objects on this screen.
 */
import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react-native';
import { NavigationContainer } from '@react-navigation/native';

import { ContractionConfirmationScreen } from './ContractionConfirmationScreen';
import { LanguageProvider } from '../i18n/LanguageContext';
import { ThemeProvider } from '../theme/ThemeContext';
import { contractionSyncStore } from './contractionSyncStore';
import type { ContractionEventRecord } from './contractionTypes';

jest.mock('./contractionSyncStore', () => ({
  contractionSyncStore: { getEvent: jest.fn() },
}));

jest.mock('@react-navigation/native', () => {
  const actual = jest.requireActual('@react-navigation/native');
  return { ...actual, useRoute: jest.fn(), useNavigation: jest.fn() };
});

import { useRoute, useNavigation } from '@react-navigation/native';

function makeEvent(overrides: Partial<ContractionEventRecord> = {}): ContractionEventRecord {
  return {
    id: 'e1',
    startedAt: '2026-08-20T09:15',
    endedAt: '2026-08-20T09:16',
    durationSeconds: 52,
    entryMode: 'timed',
    gestationalWeekAtStart: 37,
    note: null,
    version: 1,
    createdAt: '2026-08-20T09:16:05.000Z',
    updatedAt: '2026-08-20T09:16:05.000Z',
    deletedAt: null,
    ...overrides,
  };
}

function renderScreen() {
  return render(
    <NavigationContainer>
      <ThemeProvider>
        <LanguageProvider>
          <ContractionConfirmationScreen />
        </LanguageProvider>
      </ThemeProvider>
    </NavigationContainer>,
  );
}

describe('ContractionConfirmationScreen', () => {
  const navigate = jest.fn();

  beforeEach(() => {
    jest.clearAllMocks();
    (useNavigation as jest.Mock).mockReturnValue({ navigate });
    (useRoute as jest.Mock).mockReturnValue({ params: { eventId: 'e1' } });
  });

  it('shows not-found state for a stale eventId', async () => {
    (contractionSyncStore.getEvent as jest.Mock).mockReturnValue(undefined);
    renderScreen();
    await waitFor(() => expect(screen.getByTestId('contraction-confirmation-not-found')).toBeTruthy());
  });

  it('"ดูประวัติ" navigates to ContractionHistory', async () => {
    (contractionSyncStore.getEvent as jest.Mock).mockReturnValue(makeEvent({}));
    renderScreen();
    fireEvent.press(await screen.findByTestId('contraction-confirmation-view-history-btn'));
    expect(navigate).toHaveBeenCalledWith('ContractionHistory');
  });

  it('"เสร็จ" navigates to ContractionHistory', async () => {
    (contractionSyncStore.getEvent as jest.Mock).mockReturnValue(makeEvent({}));
    renderScreen();
    fireEvent.press(await screen.findByTestId('contraction-confirmation-done-btn'));
    expect(navigate).toHaveBeenCalledWith('ContractionHistory');
  });

  it('disclaimer renders (INV-C6)', async () => {
    (contractionSyncStore.getEvent as jest.Mock).mockReturnValue(makeEvent({}));
    renderScreen();
    expect(await screen.findByTestId('contraction-disclaimer-text')).toBeTruthy();
  });

  it('S1 (§4.3): a timed and a manual event with identical values render with IDENTICAL style + text', async () => {
    (contractionSyncStore.getEvent as jest.Mock).mockReturnValue(
      makeEvent({ entryMode: 'timed' }),
    );
    const { unmount } = renderScreen();
    const timedNode = await screen.findByTestId('contraction-confirmation-duration');
    const timedStyle = timedNode.props.style;
    const timedText = timedNode.props.children;
    unmount();

    (contractionSyncStore.getEvent as jest.Mock).mockReturnValue(
      makeEvent({ entryMode: 'manual' }),
    );
    renderScreen();
    const manualNode = await screen.findByTestId('contraction-confirmation-duration');

    expect(manualNode.props.style).toEqual(timedStyle);
    expect(manualNode.props.children).toEqual(timedText);

    // No "manual" badge/label anywhere on screen.
    expect(screen.queryByText(/manual/i)).toBeNull();
    expect(screen.queryByText(/ย้อนหลัง/)).toBeNull();
  });
});
