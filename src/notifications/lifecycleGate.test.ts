/**
 * lifecycleGate.test.ts — TDD for the notification scheduler's C-1.1
 * lifecycle-aware pregnancy-progress reminder filter.
 *
 * stop-pregnancy-tracking-change-spec.md §7 / AC-STOP-10 / AC-STOP-10c:
 *   the lifecycle-aware scheduler must NEVER schedule/reanchor
 *   pregnancy-progress reminders (kick_count — same classification as
 *   CalendarScreen.filterLossStateItems) when lifecycle !== 'pregnant'
 *   (incl. 'ended') OR general_health consent is missing — fail-closed,
 *   without waiting for lifecycle to become 'ended'.
 *
 * Non-pregnancy-progress reminder types (medication, feeding, appointment,
 * supply_restock, custom) are NEVER filtered by this gate — only Account
 * Rights / user actions touch those.
 */

import { filterSchedulableReminders } from './lifecycleGate';
import type { ReminderRecord } from '../sync/syncTypes';

function reminder(overrides: Partial<ReminderRecord>): ReminderRecord {
  return {
    id: 'r1',
    type: 'kick_count',
    displayTitle: 'Kick count reminder',
    active: true,
    deletedAt: null,
    startAt: '2026-07-10T09:00',
    recurrenceRule: { freq: 'daily', interval: 1, timesOfDay: ['09:00'] },
    version: 1,
    ...overrides,
  } as ReminderRecord;
}

describe('filterSchedulableReminders (C-1.1 scheduler fail-close)', () => {
  it('keeps a kick_count reminder when lifecycle=pregnant and consent=true', () => {
    const reminders = [reminder({ id: 'kc1', type: 'kick_count' })];
    const result = filterSchedulableReminders(reminders, 'pregnant', true);
    expect(result.map((r) => r.id)).toEqual(['kc1']);
  });

  it('drops a kick_count reminder when lifecycle=ended (stop-tracking trigger)', () => {
    const reminders = [reminder({ id: 'kc1', type: 'kick_count' })];
    const result = filterSchedulableReminders(reminders, 'ended', true);
    expect(result.map((r) => r.id)).toEqual([]);
  });

  it('drops a kick_count reminder when pregnant but consent=false (C-1.1 GAP-A — independent of lifecycle)', () => {
    const reminders = [reminder({ id: 'kc1', type: 'kick_count' })];
    const result = filterSchedulableReminders(reminders, 'pregnant', false);
    expect(result.map((r) => r.id)).toEqual([]);
  });

  it('drops a kick_count reminder when lifecycle is null (unknown snapshot — fail-safe, never default to pregnant)', () => {
    const reminders = [reminder({ id: 'kc1', type: 'kick_count' })];
    const result = filterSchedulableReminders(reminders, null, true);
    expect(result.map((r) => r.id)).toEqual([]);
  });

  it('drops a kick_count reminder when lifecycle=postpartum', () => {
    const reminders = [reminder({ id: 'kc1', type: 'kick_count' })];
    const result = filterSchedulableReminders(reminders, 'postpartum', true);
    expect(result.map((r) => r.id)).toEqual([]);
  });

  it('NEVER filters non-pregnancy-progress reminder types (medication) regardless of lifecycle/consent', () => {
    const reminders = [reminder({ id: 'med1', type: 'medication' })];
    expect(filterSchedulableReminders(reminders, 'ended', true).map((r) => r.id)).toEqual(['med1']);
    expect(filterSchedulableReminders(reminders, 'pregnant', false).map((r) => r.id)).toEqual(['med1']);
    expect(filterSchedulableReminders(reminders, null, true).map((r) => r.id)).toEqual(['med1']);
  });

  it('NEVER filters feeding/appointment/supply_restock/custom types', () => {
    const reminders = [
      reminder({ id: 'f1', type: 'feeding' }),
      reminder({ id: 'a1', type: 'appointment' }),
      reminder({ id: 's1', type: 'supply_restock' }),
      reminder({ id: 'c1', type: 'custom' }),
    ];
    const result = filterSchedulableReminders(reminders, 'ended', false);
    expect(result.map((r) => r.id).sort()).toEqual(['a1', 'c1', 'f1', 's1']);
  });

  it('mixed set: keeps non-progress types and drops kick_count when ended', () => {
    const reminders = [
      reminder({ id: 'kc1', type: 'kick_count' }),
      reminder({ id: 'med1', type: 'medication' }),
    ];
    const result = filterSchedulableReminders(reminders, 'ended', true);
    expect(result.map((r) => r.id)).toEqual(['med1']);
  });

  it('never defaults consent to true: undefined consent input suppresses pregnancy-progress reminders', () => {
    const reminders = [reminder({ id: 'kc1', type: 'kick_count' })];
    const result = filterSchedulableReminders(reminders, 'pregnant', undefined as unknown as boolean);
    expect(result.map((r) => r.id)).toEqual([]);
  });
});
