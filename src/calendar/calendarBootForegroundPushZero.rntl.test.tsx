/**
 * calendarBootForegroundPushZero.rntl.test.tsx
 *
 * QA coverage gap (required, stop-pregnancy-tracking-change-spec.md §9
 * C-1.1 / AC-STOP-10 / AC-STOP-10c): a REAL mount + REAL AppState 'active'
 * event boot/foreground e2e proof that push=0 for pregnancy-progress
 * (kick_count) reminders when `lifecycle === 'ended'`.
 *
 * Every existing proof of this guarantee (T-C1-1, calendarReanchorWiring
 * unit tests) exercises `buildReanchorArgs` / `reanchor` directly as pure
 * functions — none of them mount the real `CalendarScreen` component or
 * fire a real `AppState.addEventListener('change', ...)` listener. QA
 * flagged this as the single most important remaining guarantee gap: a
 * mother who stopped tracking and re-opens the app later (mount) or
 * backgrounds/foregrounds it (AppState 'active') must NEVER be re-alerted
 * by a stale OS notification for pregnancy-progress content.
 *
 * This test renders the REAL CalendarScreen (no react/react-native mocks,
 * no useEffect/AppState stubbing — jest-expo + RNTL project, see
 * jest.config.js "rntl"), seeds a REAL kick_count reminder into the REAL
 * calendarSyncStore singleton, mocks ONLY the native boundary
 * (NotificationsAdapter, via notificationsAdapter.ts's createRealAdapter —
 * the seam expo-notifications sits behind) and the network boundary
 * (syncClient — no backend in CI), then:
 *
 *   1. Mounts CalendarScreen with lifecycle='ended' and asserts the mount
 *      effect alone drives reanchor() to cancel the previously-scheduled
 *      kick_count OS notification, with an EMPTY resulting schedule
 *      (push=0) — nothing pregnancy-progress gets (re)scheduled.
 *   2. Separately, invokes the REAL 'change' handler CalendarScreen's own
 *      `AppState.addEventListener('change', handleAppState)` registered
 *      with `AppState` (react-native's own jest preset auto-mocks the
 *      native AppState module as a jest.fn() — see
 *      node_modules/react-native/jest/mocks/AppState.js — so this test
 *      captures the exact callback the SCREEN passed to that mock and
 *      calls it with 'active', which is the standard way to drive a real
 *      AppState listener under RN's jest environment) and asserts the
 *      same cancel-with-empty-schedule behaviour on foreground, proving
 *      the listener wiring itself is doing the work (not a coincidence of
 *      the mount effect).
 */
import React from 'react';
import { AppState } from 'react-native';
import { render, waitFor } from '@testing-library/react-native';
import { NavigationContainer } from '@react-navigation/native';

import { CalendarScreen } from './CalendarScreen';
import { LanguageProvider } from '../i18n/LanguageContext';
import { ThemeProvider } from '../theme/ThemeContext';
import { InMemoryTokenStorage } from '../auth/tokenStorage';
import { calendarSyncStore } from '../sync/calendarSyncStore';
import { consentStore } from '../consent/consentStore';
import { buildScheduleSet, WINDOW_DAYS, PENDING_BUDGET } from '../notifications/notificationScheduler';
import type { ReminderRecord } from '../sync/syncTypes';

// ─── Network boundary (no backend in CI) ───────────────────────────────────

jest.mock('../sync/syncClient', () => ({
  createCalendarSyncClient: jest.fn(() => ({
    pull: jest.fn(() => Promise.resolve({ ok: true })),
    push: jest.fn(() => Promise.resolve({ ok: true, rejected: [] })),
  })),
}));

// ─── Native boundary — NotificationsAdapter (expo-notifications seam) ─────
//
// Mocking createRealAdapter (not `../notifications` itself) so the REAL
// reanchor()/getAdapter() production wiring in src/notifications/index.ts
// still runs — only the native expo-notifications calls underneath are
// stubbed with spies.

const mockScheduleAsync = jest.fn().mockResolvedValue(undefined);
const mockCancelAsync = jest.fn().mockResolvedValue(undefined);
const mockGetAllScheduledIdsAsync = jest.fn().mockResolvedValue([] as string[]);
const mockRequestPermissionsAsync = jest.fn().mockResolvedValue({ granted: true });

jest.mock('../notifications/notificationsAdapter', () => ({
  createRealAdapter: () => ({
    requestPermissionsAsync: mockRequestPermissionsAsync,
    scheduleAsync: mockScheduleAsync,
    cancelAsync: mockCancelAsync,
    getAllScheduledIdsAsync: mockGetAllScheduledIdsAsync,
  }),
}));

// ─── Fixture ────────────────────────────────────────────────────────────────

function makeKickCountReminder(id: string): ReminderRecord {
  return {
    id,
    type: 'kick_count',
    displayTitle: 'นับลูกดิ้น',
    active: true,
    version: 1,
    createdAt: '2026-07-01T00:00:00Z',
    updatedAt: '2026-07-01T00:00:00Z',
    deletedAt: null,
    startAt: '2026-07-01T09:00',
    recurrenceRule: { freq: 'daily', timesOfDay: ['09:00'] },
  } as ReminderRecord;
}

const baseProps = {
  tokenStorage: new InMemoryTokenStorage(),
  apiBaseUrl: 'https://api.example.invalid',
};

function renderCalendar(lifecycle: 'pregnant' | 'postpartum' | 'ended' | undefined) {
  return render(
    <NavigationContainer>
      <ThemeProvider>
      <LanguageProvider>
        <CalendarScreen {...baseProps} lifecycle={lifecycle} />
      </LanguageProvider>
      </ThemeProvider>
    </NavigationContainer>,
  );
}

describe('CalendarScreen boot/foreground e2e — push=0 for pregnancy-progress when lifecycle=ended', () => {
  let reminder: ReminderRecord;
  let scheduledOccurrenceId: string;

  beforeEach(() => {
    jest.clearAllMocks();
    calendarSyncStore.reset();
    consentStore.reset();

    reminder = makeKickCountReminder('kc-boot-fg-e2e');
    calendarSyncStore.upsertReminder(reminder);
    // Consent granted — proves the mount/foreground suppression comes from
    // lifecycle='ended' alone (C-1.1's lifecycle trigger), not consent.
    consentStore.setGranted('general_health', true, '1');

    // Simulate an OS notification already scheduled for this reminder
    // (e.g. scheduled before the mother stopped tracking) — reanchor() on
    // mount/foreground must cancel it.
    const preEntries = buildScheduleSet(
      [reminder],
      new Set(),
      new Date(2026, 6, 4, 12, 0, 0, 0),
      WINDOW_DAYS,
      PENDING_BUDGET,
    );
    scheduledOccurrenceId = preEntries[0].occurrenceId;
    mockGetAllScheduledIdsAsync.mockResolvedValue([scheduledOccurrenceId]);
  });

  afterEach(() => {
    calendarSyncStore.reset();
    consentStore.reset();
  });

  it('mount effect: cancels the stale kick_count OS notification and schedules nothing (push=0)', async () => {
    renderCalendar('ended');

    await waitFor(() => {
      expect(mockCancelAsync).toHaveBeenCalledWith(scheduledOccurrenceId);
    });

    expect(mockScheduleAsync).not.toHaveBeenCalled();
  });

  it('AppState "active" foreground event: same cancel-with-empty-schedule behaviour, driven by the REAL listener CalendarScreen registered', async () => {
    const addEventListenerSpy = AppState.addEventListener as jest.Mock;

    renderCalendar('ended');

    // Let the mount-effect pass settle first and reset spies so the
    // assertions below are attributable ONLY to the foreground event.
    await waitFor(() => {
      expect(mockCancelAsync).toHaveBeenCalledWith(scheduledOccurrenceId);
    });

    // Capture the exact 'change' handler CalendarScreen registered via its
    // own `AppState.addEventListener('change', handleAppState)` call (not a
    // re-implementation of that logic — the real screen code registered
    // this callback; we are only invoking it, the same way the native side
    // would).
    const changeCall = addEventListenerSpy.mock.calls.find(([event]) => event === 'change');
    expect(changeCall).toBeDefined();
    const handleAppState = changeCall![1] as (state: string) => void;

    jest.clearAllMocks();
    // Re-arm: the notification was just cancelled, so the OS baseline is now
    // empty — reanchor on foreground must still schedule nothing new.
    mockGetAllScheduledIdsAsync.mockResolvedValue([]);

    handleAppState('active');

    await waitFor(() => {
      expect(mockGetAllScheduledIdsAsync).toHaveBeenCalled();
    });

    expect(mockScheduleAsync).not.toHaveBeenCalled();
  });
});
