import { getContractionEventsForDate } from './contractionAgenda';
import type { ContractionEventRecord } from '../contractions/contractionTypes';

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

describe('getContractionEventsForDate', () => {
  it('returns [] when no events match the selected date', () => {
    const result = getContractionEventsForDate([makeEvent({ startedAt: '2026-08-19T09:15' })], '2026-08-20');
    expect(result).toEqual([]);
  });

  it('filters to only the selected date and extracts HH:mm from floating-civil startedAt', () => {
    const events = [
      makeEvent({ id: 'a', startedAt: '2026-08-20T09:15' }),
      makeEvent({ id: 'b', startedAt: '2026-08-19T14:00' }),
    ];
    const result = getContractionEventsForDate(events, '2026-08-20');
    expect(result).toEqual([{ id: 'a', timeLabel: '09:15' }]);
  });

  it('sorts matching events ascending by startedAt', () => {
    const events = [
      makeEvent({ id: 'late', startedAt: '2026-08-20T14:00' }),
      makeEvent({ id: 'early', startedAt: '2026-08-20T09:15' }),
    ];
    const result = getContractionEventsForDate(events, '2026-08-20');
    expect(result.map((r) => r.id)).toEqual(['early', 'late']);
  });

  it('view model does NOT expose duration/interval/note (K-8/CC-6 minimization)', () => {
    const result = getContractionEventsForDate([makeEvent()], '2026-08-20');
    expect(Object.keys(result[0])).toEqual(['id', 'timeLabel']);
  });
});
