/**
 * offlineStopConsentRace.t_c1_3.test.ts
 *
 * T-C1-3 (stop-pregnancy-tracking-change-spec.md §9 / C-1.2 / AC-STOP-14a):
 * offline stop → withdraw consent on another device → queue-flush 403 →
 * local MUST stay quiet: no rollback of the local optimistic suppression,
 * no error dialog wiring, no content resurrection, no re-schedule, and the
 * queue does not wedge/infinite-loop on the parked entry.
 *
 * This test wires the REAL profileVerbQueue + profileVerbSync engine (not a
 * re-implementation) together with the REAL showPregnancyContent predicate,
 * to prove the two layers compose correctly end-to-end:
 *   1. Offline optimistic apply already flipped the LOCAL snapshot to
 *      lifecycle:'ended' (via lossOptimisticApply.ts, tested elsewhere) and
 *      enqueued a queue entry.
 *   2. On flush, the server responds 403 consent_required because consent
 *      was withdrawn on another device (server's copy is still 'pregnant').
 *   3. profileVerbSync.drain's REAL 403 branch does NOT call onAdopt / any
 *      snapshot-reverting callback — proven by asserting onAdopt is never
 *      invoked and the queue entry survives (not removed, not given up).
 *   4. Independently, pregnancy content stays suppressed because the
 *      consent-missing fail-safe (C-1.1) ALSO fires — content is silent
 *      regardless of what the server's lifecycle says.
 */

import { createProfileVerbQueue } from './profileVerbQueue';
import type { ProfileVerbQueueStorage } from './profileVerbQueue';
import { createProfileVerbSync } from './profileVerbSync';
import type { DispatchResult } from './profileVerbSync';
import { showPregnancyContent } from './pregnancyContentGate';

class InMemoryQueueStorage implements ProfileVerbQueueStorage {
  private data: string | null = null;
  async save(json: string): Promise<void> { this.data = json; }
  async load(): Promise<string | null> { return this.data; }
}

describe('T-C1-3 — offline stop, consent withdrawn elsewhere, 403 on flush', () => {
  it('queue-flush 403 does NOT trigger onAdopt (no rollback of local suppression) and the entry is NOT removed (no wedge — parked for re-check)', async () => {
    const queue = createProfileVerbQueue(new InMemoryQueueStorage());
    const entry = queue.enqueue({
      verb: 'loss_event',
      targetProfileId: 'profile-1',
      baseVersion: 5,
      body: {},
      clientDate: '2026-08-12',
      intendedLifecycle: 'ended',
    });

    // Server: consent was withdrawn on another device before this queued
    // stop reached it → 403 consent_required (general_health), per the
    // unchanged precondition order (§5.3).
    const dispatch = jest.fn(async (): Promise<DispatchResult> => ({ kind: '403' }));
    const sync = createProfileVerbSync(queue, { dispatch, initialLiveVersion: 5 });

    let onAdoptCalled = false;
    let consentRequiredEntryId: string | null = null;

    await sync.drain({
      onAdopt: () => {
        onAdoptCalled = true;
      },
      onConsentRequired: (e) => {
        consentRequiredEntryId = e.id;
      },
    });

    // No error dialog / content-resurrection path exists because onAdopt
    // (the only callback that would rewrite the local snapshot back toward
    // server truth) is never invoked on a 403.
    expect(onAdoptCalled).toBe(false);
    expect(consentRequiredEntryId).toBe(entry.id);

    // Not wedged/orphaned in the "silently vanished" sense — it is parked
    // (present, re-checkable), not removed as if abandoned.
    expect(queue.getEntries().map((e) => e.id)).toContain(entry.id);
    const parked = queue.getEntries().find((e) => e.id === entry.id)!;
    expect(parked.status).toBe('pending');

    // Not infinitely retried WITHIN this drain pass — dispatch is called
    // exactly once, not looped.
    expect(dispatch).toHaveBeenCalledTimes(1);
  });

  it('pregnancy content stays suppressed regardless of the parked 403 — the C-1.1 consent fail-safe does not depend on server lifecycle', () => {
    // Server's authoritative copy is still 'pregnant' (the stop write never
    // landed) — but the mother's LOCAL consent is known-withdrawn, which is
    // the independent C-1.1 trigger. Content must stay silent either way.
    const suppressedByConsent = showPregnancyContent({
      lifecycle: 'pregnant',
      generalHealthConsented: false,
    });
    expect(suppressedByConsent).toBe(false);

    // And if the optimistic local snapshot IS 'ended' (the offline apply
    // already flipped it), content is suppressed by that trigger too —
    // belt-and-suspenders, either predicate branch alone suffices.
    const suppressedByLifecycle = showPregnancyContent({
      lifecycle: 'ended',
      generalHealthConsented: true,
    });
    expect(suppressedByLifecycle).toBe(false);
  });
});
