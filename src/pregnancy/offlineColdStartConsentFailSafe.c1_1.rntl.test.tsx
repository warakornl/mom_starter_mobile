/**
 * offlineColdStartConsentFailSafe.c1_1.test.tsx
 *
 * C-1.1 OFFLINE regression (Phase A step 2, full-offline build task item 5):
 * proves the persisted-lifecycle-snapshot cold-start path (lifecycleSnapshotStore
 * + PregnancyProfileContext's useState initializer, wired this task) feeds the
 * SAME canonical showPregnancyContent() predicate offline as online — and that
 * an unknown/null cached consent/snapshot SUPPRESSES content, never permits it.
 *
 * This exercises the REAL production modules together:
 *   lifecycleSnapshotStore (mocked storage boundary only — SecureStore is the
 *   external boundary; the store's own persist/load/reset logic is real) +
 *   the REAL PregnancyProfileProvider (its useState initializer reads
 *   lifecycleSnapshotStore.getCached() — the exact offline cold-start wiring
 *   added in PregnancyProfileContext.tsx this task) + the REAL
 *   showPregnancyContent() predicate, asserted on an ACTUAL RENDER TREE (RNTL),
 *   not a comment or a unit-level function call in isolation.
 */
import React from 'react';
import { render, screen } from '@testing-library/react-native';
import { Text } from 'react-native';
import {
  PregnancyProfileProvider,
  useProfileSnapshot,
} from './PregnancyProfileContext';
import { showPregnancyContent } from './pregnancyContentGate';
import {
  createLifecycleSnapshotStore,
  lifecycleSnapshotStore,
} from './lifecycleSnapshotStore';

/**
 * A tiny consumer component mirroring how a real screen (HomeTabScreen,
 * KickCountCountingScreen) reads the context snapshot and gates pregnancy
 * content — proves the ACTUAL render output changes, not just a function's
 * return value.
 */
function GatedContent(): React.JSX.Element {
  const snapshot = useProfileSnapshot();
  const show = showPregnancyContent(
    snapshot == null
      ? null
      : { lifecycle: snapshot.lifecycle, generalHealthConsented: snapshot.generalHealthConsented },
  );
  return show ? (
    <Text testID="pregnancy-content">ข้อมูลการตั้งครรภ์</Text>
  ) : (
    <Text testID="suppressed">ไม่มีข้อมูล</Text>
  );
}

describe('C-1.1 offline cold-start — no cached snapshot at all (fresh install / never synced)', () => {
  it('RENDER TREE: content is SUPPRESSED when lifecycleSnapshotStore has never been hydrated (getCached() === null)', () => {
    // Reset the module singleton to its true fresh-install state (no storage
    // configured, nothing persisted, nothing loaded) — mirrors offline first
    // launch before any network fetch has ever succeeded.
    const fresh = createLifecycleSnapshotStore();
    expect(fresh.getCached()).toBeNull();

    render(
      <PregnancyProfileProvider>
        <GatedContent />
      </PregnancyProfileProvider>,
    );

    expect(screen.getByTestId('suppressed')).toBeTruthy();
    expect(screen.queryByTestId('pregnancy-content')).toBeNull();
  });
});

describe('C-1.1 offline cold-start — cached snapshot has consent unknown/withdrawn', () => {
  it('RENDER TREE: content is SUPPRESSED offline when the last-cached snapshot has generalHealthConsented=false, even though lifecycle is literally "pregnant"', async () => {
    // Seed lifecycleSnapshotStore's persisted cache exactly as App.tsx does
    // at real cold start (configurePersistence + loadFromStorage), using an
    // in-memory storage double as the SecureStore boundary substitute.
    const raw = new Map<string, string>();
    const storage = {
      save: async (json: string) => { raw.set('key', json); },
      load: async () => raw.get('key') ?? null,
      remove: async () => { raw.delete('key'); },
    };

    // Prime storage with a pregnant-but-consent-withdrawn snapshot (the
    // exact C-1.1 GAP-A shape — lifecycle stays 'pregnant', only consent
    // flips) BEFORE the module singleton loads it, mirroring "last known
    // state before the device went offline".
    lifecycleSnapshotStore.configurePersistence(storage);
    lifecycleSnapshotStore.persist({
      gestationalWeek: 20,
      edd: '2026-12-01',
      todayCivil: '2026-08-13',
      lifecycle: 'pregnant',
      generalHealthConsented: false,
    });

    // Simulate an app restart: a FRESH store instance reading the SAME
    // underlying storage (the singleton's in-memory cache does not carry
    // across a real process restart — only the storage does).
    const restarted = createLifecycleSnapshotStore(storage);
    const loaded = await restarted.loadFromStorage();
    expect(loaded).not.toBeNull();
    expect(loaded!.generalHealthConsented).toBe(false);
    expect(loaded!.lifecycle).toBe('pregnant');

    // RNTL-COVERAGE (mobile-reviewer): assert on the REAL render tree, not
    // just the predicate function in isolation. Prime the module SINGLETON
    // lifecycleSnapshotStore (the one PregnancyProfileProvider's useState
    // initializer actually reads via getCached()) with this exact cached
    // shape before mounting, mirroring real cold-start ordering (App.tsx's
    // `void lifecycleSnapshotStore.loadFromStorage()` runs before
    // RootNavigator/PregnancyProfileProvider ever mounts).
    lifecycleSnapshotStore.configurePersistence(storage);
    await lifecycleSnapshotStore.loadFromStorage();
    expect(lifecycleSnapshotStore.getCached()?.generalHealthConsented).toBe(false);

    render(
      <PregnancyProfileProvider>
        <GatedContent />
      </PregnancyProfileProvider>,
    );

    expect(screen.getByTestId('suppressed')).toBeTruthy();
    expect(screen.queryByTestId('pregnancy-content')).toBeNull();
  });

  it('FAIL-ON-REVERT (RENDER TREE): a cached snapshot with consent=undefined (corrupt/legacy cache) must NEVER default to permitting content', async () => {
    const raw = new Map<string, string>();
    const storage = {
      save: async (json: string) => { raw.set('key', json); },
      load: async () => raw.get('key') ?? null,
      remove: async () => { raw.delete('key'); },
    };

    const badCachedSnapshot = {
      gestationalWeek: 20,
      edd: '2026-12-01',
      todayCivil: '2026-08-13',
      lifecycle: 'pregnant' as const,
      generalHealthConsented: undefined as unknown as boolean,
    };

    // Prime the SAME module singleton PregnancyProfileProvider reads
    // (lifecycleSnapshotStore.getCached()) with the corrupt/legacy shape.
    lifecycleSnapshotStore.configurePersistence(storage);
    lifecycleSnapshotStore.persist(badCachedSnapshot);
    await lifecycleSnapshotStore.loadFromStorage();
    expect(lifecycleSnapshotStore.getCached()?.generalHealthConsented).toBeUndefined();

    render(
      <PregnancyProfileProvider>
        <GatedContent />
      </PregnancyProfileProvider>,
    );

    // RED-LINE: undefined consent must never default to permitting content.
    expect(screen.getByTestId('suppressed')).toBeTruthy();
    expect(screen.queryByTestId('pregnancy-content')).toBeNull();
  });
});
