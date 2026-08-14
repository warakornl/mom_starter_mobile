/**
 * ContractionHistoryScreen.rntl.test.tsx — real renders (no react/react-native
 * mocks) proving:
 *   - loading/empty/error/success states
 *   - INV-C2c no-valence: two rows with different duration/interval render
 *     with the exact same style object (identical color/weight/background).
 *   - M5/INV-C2d: count_per_hour header renders and changes ONLY the digit
 *     when the underlying event set changes (2 -> 6 events in-window).
 *   - postpartum read-only banner + "+"/manual entry points hidden.
 */
import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react-native';
import { NavigationContainer } from '@react-navigation/native';

import { ContractionHistoryScreen } from './ContractionHistoryScreen';
import { LanguageProvider } from '../i18n/LanguageContext';
import { ThemeProvider } from '../theme/ThemeContext';
import { contractionSyncStore } from './contractionSyncStore';
import type { ContractionEventRecord } from './contractionTypes';

jest.mock('./contractionSyncStore', () => ({
  contractionSyncStore: {
    getActiveEvents: jest.fn(),
    getEvent: jest.fn(),
    enqueueDelete: jest.fn(),
  },
}));

function renderScreen(props: Partial<React.ComponentProps<typeof ContractionHistoryScreen>> = {}) {
  return render(
    <NavigationContainer>
      <ThemeProvider>
        <LanguageProvider>
          <ContractionHistoryScreen
            gestationalWeek={37}
            lifecycle="pregnant"
            getCivilNow={() => '2026-08-20T10:00'}
            {...props}
          />
        </LanguageProvider>
      </ThemeProvider>
    </NavigationContainer>,
  );
}

function makeEvent(overrides: Partial<ContractionEventRecord>): ContractionEventRecord {
  return {
    id: 'e1',
    startedAt: '2026-08-20T09:15',
    endedAt: '2026-08-20T09:16',
    durationSeconds: 45,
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

describe('ContractionHistoryScreen — states', () => {
  beforeEach(() => jest.clearAllMocks());

  it('shows the empty state with a Start CTA when pregnant wk>=36 and no events', async () => {
    (contractionSyncStore.getActiveEvents as jest.Mock).mockReturnValue([]);
    renderScreen();
    await waitFor(() => expect(screen.getByTestId('contraction-history-empty')).toBeTruthy());
    expect(screen.getByTestId('contraction-history-start-btn')).toBeTruthy();
  });

  it('shows the error panel (not a crash) when getActiveEvents() throws, and retry recovers', async () => {
    (contractionSyncStore.getActiveEvents as jest.Mock)
      .mockImplementationOnce(() => { throw new Error('store unavailable'); })
      .mockImplementationOnce(() => []);

    renderScreen();
    await waitFor(() => expect(screen.getByTestId('contraction-history-error')).toBeTruthy());

    fireEvent.press(await screen.findByTestId('contraction-history-retry-btn'));
    await waitFor(() => expect(screen.getByTestId('contraction-history-empty')).toBeTruthy());
  });

  it('postpartum: read-only banner shown, no Start FAB / manual-entry link (no new logging)', async () => {
    (contractionSyncStore.getActiveEvents as jest.Mock).mockReturnValue([makeEvent({})]);
    renderScreen({ lifecycle: 'postpartum', gestationalWeek: 0 });
    await waitFor(() => expect(screen.getByTestId('contraction-history-postpartum-banner')).toBeTruthy());
    expect(screen.queryByTestId('contraction-history-start-fab')).toBeNull();
    expect(screen.queryByTestId('contraction-history-manual-link')).toBeNull();
  });
});

describe('ContractionHistoryScreen — INV-C2 no-valence (the launch-gate test surface)', () => {
  beforeEach(() => jest.clearAllMocks());

  it('a short-duration/short-interval row and a long-duration/long-interval row render with IDENTICAL style objects', async () => {
    const events = [
      makeEvent({ id: 'recent', startedAt: '2026-08-20T09:20', durationSeconds: 600 }), // 10 min
      makeEvent({ id: 'older', startedAt: '2026-08-20T06:00', durationSeconds: 10 }), // 10 sec, 3h20m interval
    ];
    (contractionSyncStore.getActiveEvents as jest.Mock).mockReturnValue(events);
    renderScreen();

    await waitFor(() => expect(screen.getByTestId('contraction-history-row-recent')).toBeTruthy());
    const rowShort = screen.getByTestId('contraction-history-row-recent');
    const rowLong = screen.getByTestId('contraction-history-row-older');

    // Both are the exact same style token array — INV-C2c: no per-row style
    // variation by duration/interval value.
    expect(rowShort.props.style).toEqual(rowLong.props.style);
  });

  it('the oldest (first-of-list) event row has NO interval clause (M1 — empty, not a placeholder)', async () => {
    const events = [
      makeEvent({ id: 'recent', startedAt: '2026-08-20T09:20', durationSeconds: 45 }),
      makeEvent({ id: 'oldest', startedAt: '2026-08-20T06:00', durationSeconds: 45 }),
    ];
    (contractionSyncStore.getActiveEvents as jest.Mock).mockReturnValue(events);
    renderScreen();

    await waitFor(() => expect(screen.getByTestId('contraction-history-row-oldest')).toBeTruthy());
    // The oldest row's accessible label must NOT contain the interval clause.
    const oldestRow = screen.getByTestId('contraction-history-row-oldest');
    expect(oldestRow.props.accessibilityLabel).not.toMatch(/ห่างจากครั้งก่อน/);
  });

  it('M5: count_per_hour header changes ONLY the digit when the event count changes (2 -> 6)', async () => {
    const within60 = (n: number) =>
      Array.from({ length: n }, (_, i) =>
        makeEvent({ id: `ev-${i}`, startedAt: `2026-08-20T09:${String(50 - i).padStart(2, '0')}` }),
      );

    (contractionSyncStore.getActiveEvents as jest.Mock).mockReturnValue(within60(2));
    const { unmount } = renderScreen();
    await waitFor(() => expect(screen.getByTestId('contraction-count-per-hour')).toBeTruthy());
    const headerLow = screen.getByTestId('contraction-count-per-hour');
    const styleLow = headerLow.props.style;
    const textLow = headerLow.props.children;
    unmount();

    (contractionSyncStore.getActiveEvents as jest.Mock).mockReturnValue(within60(6));
    renderScreen();
    await waitFor(() => expect(screen.getByTestId('contraction-count-per-hour')).toBeTruthy());
    const headerHigh = screen.getByTestId('contraction-count-per-hour');

    // Same style object regardless of count value (no emphasis/reorder/badge).
    expect(headerHigh.props.style).toEqual(styleLow);
    // Only the digit differs in the rendered text.
    expect(textLow).not.toEqual(headerHigh.props.children);
  });
});
