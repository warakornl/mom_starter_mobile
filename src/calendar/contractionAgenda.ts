/**
 * contractionAgenda.ts — pure helper for surfacing completed contraction
 * events in the CalendarScreen selected-day agenda.
 *
 * 1:1 TEMPLATE: kickCountAgenda.ts. Mirrors its shape exactly (pure function,
 * injectable toCivilDate, sorted ascending, minimal display view-model).
 *
 * contraction-logging-ui.md §5.2: "▪ ท้องแข็ง  N ครั้ง  ›" per day, tap → S3
 * filtered to that day (or S3a if exactly one event). No per-row color/icon
 * variation by count or duration (INV-C2 test 3).
 *
 * Security (CC-6): NEVER console.log duration/interval/note or any event
 * field. The view model exposes only id + timeLabel for display.
 */

import { bucketCivilDay } from './civilDayBucketer';
import type { ContractionEventRecord } from '../contractions/contractionTypes';

export interface ContractionAgendaItem {
  id: string;
  /** HH:mm string derived from startedAt (floating-civil "YYYY-MM-DDTHH:mm"). */
  timeLabel: string;
}

/**
 * Filter and map contraction events to the calendar agenda view model for a
 * given selected civil date.
 *
 * @returns ContractionAgendaItem[] sorted by startedAt ascending. Returns []
 *          when no events fall on selectedDate.
 */
export function getContractionEventsForDate(
  events: ContractionEventRecord[],
  selectedDate: string,
  toCivilDate: (timestamp: string) => string = bucketCivilDay,
): ContractionAgendaItem[] {
  return events
    .filter((e) => toCivilDate(e.startedAt) === selectedDate)
    .sort((a, b) => a.startedAt.localeCompare(b.startedAt))
    .map((e) => ({
      id: e.id,
      timeLabel: e.startedAt.slice(11, 16),
    }));
}
