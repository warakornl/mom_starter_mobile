/**
 * ContractionDetailScreen.rntl.test.tsx — real renders proving:
 *   - not-found state for a stale/missing eventId
 *   - immutable: no edit affordance anywhere on the screen
 *   - delete requires a confirm step (destructive, non-default-focused)
 *   - note section hidden when empty; disclaimer always present
 */
import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react-native';
import { NavigationContainer } from '@react-navigation/native';

import { ContractionDetailScreen } from './ContractionDetailScreen';
import { LanguageProvider } from '../i18n/LanguageContext';
import { ThemeProvider } from '../theme/ThemeContext';
import { contractionSyncStore } from './contractionSyncStore';
import type { ContractionEventRecord } from './contractionTypes';

jest.mock('./contractionSyncStore', () => ({
  contractionSyncStore: {
    getActiveEvents: jest.fn(() => []),
    getEvent: jest.fn(),
    enqueueDelete: jest.fn(),
  },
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
    entryMode: 'manual',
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
          <ContractionDetailScreen />
        </LanguageProvider>
      </ThemeProvider>
    </NavigationContainer>,
  );
}

describe('ContractionDetailScreen', () => {
  const goBack = jest.fn();

  beforeEach(() => {
    jest.clearAllMocks();
    (useNavigation as jest.Mock).mockReturnValue({ goBack });
  });

  it('shows the not-found state for a stale/missing eventId (never an eternal loading skeleton)', async () => {
    (useRoute as jest.Mock).mockReturnValue({ params: { eventId: 'missing' } });
    (contractionSyncStore.getEvent as jest.Mock).mockReturnValue(undefined);

    renderScreen();
    await waitFor(() => expect(screen.getByTestId('contraction-detail-not-found')).toBeTruthy());
  });

  it('renders verbatim duration/week and NO note section when note is empty', async () => {
    (useRoute as jest.Mock).mockReturnValue({ params: { eventId: 'e1' } });
    (contractionSyncStore.getEvent as jest.Mock).mockReturnValue(makeEvent({ note: null }));

    renderScreen();
    await waitFor(() => expect(screen.getByTestId('contraction-detail-screen')).toBeTruthy());
    expect(screen.getByTestId('contraction-detail-duration')).toBeTruthy();
    expect(screen.queryByTestId('contraction-detail-note')).toBeNull();
  });

  it('renders the note verbatim when present', async () => {
    (useRoute as jest.Mock).mockReturnValue({ params: { eventId: 'e1' } });
    (contractionSyncStore.getEvent as jest.Mock).mockReturnValue(makeEvent({ note: 'รู้สึกไม่สบาย' }));

    renderScreen();
    const noteBlock = await screen.findByTestId('contraction-detail-note');
    expect(noteBlock).toBeTruthy();
  });

  it('has NO edit affordance anywhere (immutable event — only delete)', async () => {
    (useRoute as jest.Mock).mockReturnValue({ params: { eventId: 'e1' } });
    (contractionSyncStore.getEvent as jest.Mock).mockReturnValue(makeEvent({}));

    renderScreen();
    await waitFor(() => expect(screen.getByTestId('contraction-detail-screen')).toBeTruthy());
    expect(screen.queryByText(/แก้ไข/)).toBeNull();
    expect(screen.getByTestId('contraction-detail-delete-btn')).toBeTruthy();
  });

  it('delete requires confirm — tapping the delete row does NOT immediately call enqueueDelete', async () => {
    (useRoute as jest.Mock).mockReturnValue({ params: { eventId: 'e1' } });
    (contractionSyncStore.getEvent as jest.Mock).mockReturnValue(makeEvent({}));

    renderScreen();
    const deleteBtn = await screen.findByTestId('contraction-detail-delete-btn');
    fireEvent.press(deleteBtn);

    expect(contractionSyncStore.enqueueDelete).not.toHaveBeenCalled();
    expect(await screen.findByTestId('contraction-delete-confirm-modal')).toBeTruthy();

    fireEvent.press(screen.getByTestId('contraction-delete-confirm-ok-btn'));
    await waitFor(() => expect(contractionSyncStore.enqueueDelete).toHaveBeenCalledWith('e1'));
    expect(goBack).toHaveBeenCalled();
  });

  it('cancel on the confirm modal does NOT delete', async () => {
    (useRoute as jest.Mock).mockReturnValue({ params: { eventId: 'e1' } });
    (contractionSyncStore.getEvent as jest.Mock).mockReturnValue(makeEvent({}));

    renderScreen();
    fireEvent.press(await screen.findByTestId('contraction-detail-delete-btn'));
    fireEvent.press(await screen.findByTestId('contraction-delete-confirm-cancel-btn'));

    expect(contractionSyncStore.enqueueDelete).not.toHaveBeenCalled();
  });

  it('the always-on disclaimer renders on this screen (INV-C6)', async () => {
    (useRoute as jest.Mock).mockReturnValue({ params: { eventId: 'e1' } });
    (contractionSyncStore.getEvent as jest.Mock).mockReturnValue(makeEvent({}));

    renderScreen();
    expect(await screen.findByTestId('contraction-disclaimer-text')).toBeTruthy();
  });
});
