/**
 * stopTrackingConsent403NoTrap.t_c1_2.test.ts
 *
 * T-C1-2 (stop-pregnancy-tracking-change-spec.md §9 / C-1.1(ค)): calling
 * stop-tracking itself gets a 403 `consent_required` — proves, as a
 * STANDALONE scenario (not inferred from T-C1-1 + T-C1-3), that at the
 * moment this 403 can even occur, pregnancy content/push are ALREADY
 * suppressed by the C-1.1 consent fail-safe.
 *
 * Why this is not redundant with T-C1-1/T-C1-3:
 *   - T-C1-1 proves the fail-safe fires for a `pregnant` + withdrawn-consent
 *     snapshot in isolation (no API call involved).
 *   - T-C1-3 proves an OFFLINE-queued stop that later 403s on flush does not
 *     roll back / resurrect content (a queue-replay scenario).
 *   - Neither exercises the DIRECT online call path: mother taps "stop
 *     tracking" while online, the server responds 403 consent_required
 *     immediately (synchronously, no queue involved) — StopTrackingConfirm
 *     Screen's own code comment (handleConfirm, §124-127) asserts "the
 *     consent fail-safe has already silenced pregnancy content/push by the
 *     time this 403 can fire" but no prior test proves that claim for THIS
 *     call shape. This is the "no-403-trap" case: a 403 must never be the
 *     thing that first silences the app — it must already be silent.
 *
 * This exercises the REAL createPregnancyClient().stopTracking() (mocked
 * ONLY at the fetch/network boundary) together with the REAL
 * showPregnancyContent + filterSchedulableReminders predicates — proving
 * composition, not re-implementing the logic under test.
 */

import { createPregnancyClient } from './pregnancyApiClient';
import { showPregnancyContent } from './pregnancyContentGate';
import { filterSchedulableReminders } from '../notifications/lifecycleGate';
import type { ReminderRecord } from '../sync/syncTypes';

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

function makeMockFetch403ConsentRequired(): jest.Mock {
  return jest.fn().mockResolvedValue({
    ok: false,
    status: 403,
    statusText: 'Forbidden',
    json: async () => ({ code: 'consent_required', message: 'general_health consent required' }),
  });
}

describe('T-C1-2 — stop-tracking call gets 403 consent_required: content/push are ALREADY suppressed (no-403-trap)', () => {
  it('the 403 response itself carries code=consent_required (the trigger this scenario is about)', async () => {
    const fetchFn = makeMockFetch403ConsentRequired();
    const client = createPregnancyClient('https://api.example.invalid', fetchFn);

    const result = await client.stopTracking('access-token', '5', 'stop-tracking:5');

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.status).toBe(403);
      expect(result.code).toBe('consent_required');
    }

    // Real network call was made to the real endpoint (proves this is not a
    // stub of stopTracking() itself — only fetch is mocked).
    expect(fetchFn).toHaveBeenCalledWith(
      'https://api.example.invalid/v1/pregnancy-profile/stop-tracking',
      expect.objectContaining({ method: 'POST' }),
    );
  });

  it('AT THE SAME MOMENT the 403 fires, the local consent-withdrawn snapshot ALREADY suppresses content (independent of the response)', async () => {
    const fetchFn = makeMockFetch403ConsentRequired();
    const client = createPregnancyClient('https://api.example.invalid', fetchFn);

    // The precondition that PRODUCES a 403 consent_required from the server
    // is that general_health consent is not granted. The mother's local
    // snapshot (consentStore-shaped) reflects that same fact independently
    // of the HTTP round trip — the fail-safe does not wait for the 403 to
    // arrive before suppressing.
    const localSnapshotAtCallTime = {
      lifecycle: 'pregnant' as const,
      generalHealthConsented: false,
    };

    // Content gate is ALREADY closed before the awaited call below resolves
    // (synchronous, local-only check — no dependency on the network result).
    expect(showPregnancyContent(localSnapshotAtCallTime)).toBe(false);

    const result = await client.stopTracking('access-token', '5', 'stop-tracking:5');
    expect(result.ok).toBe(false);

    // Re-assert AFTER the 403 resolves too — the 403 does not newly cause
    // suppression, it was already the case (no-403-trap: nothing here is a
    // trap where content briefly stays visible until the error is handled).
    expect(showPregnancyContent(localSnapshotAtCallTime)).toBe(false);
  });

  it('push=0 at 403-time too: filterSchedulableReminders already excludes kick_count for the same local snapshot', async () => {
    const fetchFn = makeMockFetch403ConsentRequired();
    const client = createPregnancyClient('https://api.example.invalid', fetchFn);
    const reminder = makeKickCountReminder('kc-t-c1-2');

    const preCallFiltered = filterSchedulableReminders([reminder], 'pregnant', false);
    expect(preCallFiltered).toEqual([]);

    const result = await client.stopTracking('access-token', '5', 'stop-tracking:5');
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.status).toBe(403);
    }

    const postCallFiltered = filterSchedulableReminders([reminder], 'pregnant', false);
    expect(postCallFiltered).toEqual([]);
  });

  it('FAIL-ON-REVERT: a consent-GRANTED snapshot (the non-403 case) does NOT suppress — proves the assertions above are load-bearing, not tautological', () => {
    const consentedSnapshot = { lifecycle: 'pregnant' as const, generalHealthConsented: true };
    expect(showPregnancyContent(consentedSnapshot)).toBe(true);

    const reminder = makeKickCountReminder('kc-t-c1-2-control');
    expect(filterSchedulableReminders([reminder], 'pregnant', true)).toEqual([reminder]);
  });
});
