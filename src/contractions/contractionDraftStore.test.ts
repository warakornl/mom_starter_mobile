/**
 * contractionDraftStore tests — TDD (failing first).
 *
 * 1:1 mirror of kickCountDraftStore.test.ts. The draft store uses
 * expo-secure-store for encrypted-at-rest storage (mirrors K-8 posture,
 * §7.3 of the behavior spec — CC-6). expo-secure-store is mocked (native module).
 *
 * Covers:
 *  - saveDraft() persists encrypted draft
 *  - loadDraft() retrieves and parses draft
 *  - clearDraft() removes draft (crypto-shred semantics)
 *  - Only 1 draft at a time (1 key per device — CT-9 one-draft-per-device)
 *  - null when no draft exists
 *  - AC-SM-7: canStartNewDraft() gate proven against the ACTUAL store contents
 *    (integration between contractionLogic.canStartNewDraft and this store)
 */

const secureStoreData: Record<string, string> = {};
const mockSetItemAsync = jest.fn((key: string, value: string) => {
  secureStoreData[key] = value;
  return Promise.resolve();
});
const mockGetItemAsync = jest.fn((key: string) => {
  return Promise.resolve(secureStoreData[key] ?? null);
});
const mockDeleteItemAsync = jest.fn((key: string) => {
  delete secureStoreData[key];
  return Promise.resolve();
});

jest.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'WHEN_UNLOCKED_THIS_DEVICE_ONLY',
  setItemAsync: mockSetItemAsync,
  getItemAsync: mockGetItemAsync,
  deleteItemAsync: mockDeleteItemAsync,
}));

import { saveDraft, loadDraft, clearDraft } from './contractionDraftStore';
import { canStartNewDraft } from './contractionLogic';
import type { ContractionDraft } from './contractionTypes';

function makeDraft(overrides: Partial<ContractionDraft> = {}): ContractionDraft {
  return {
    localDraftId: 'draft-c-uuid-0001',
    startedAt: '2026-08-20T09:15',
    gestationalWeekAtStart: 36,
    note: null,
    ...overrides,
  };
}

describe('contractionDraftStore (encrypted store, mirrors kickCountDraftStore)', () => {
  beforeEach(() => {
    Object.keys(secureStoreData).forEach((k) => delete secureStoreData[k]);
    mockSetItemAsync.mockClear();
    mockGetItemAsync.mockClear();
    mockDeleteItemAsync.mockClear();
  });

  it('saveDraft() stores draft via expo-secure-store', async () => {
    const draft = makeDraft();
    await saveDraft(draft);
    const raw = secureStoreData['contraction_draft'];
    expect(raw).toBeDefined();
    const parsed = JSON.parse(raw!);
    expect(parsed.localDraftId).toBe(draft.localDraftId);
    expect(parsed.startedAt).toBe(draft.startedAt);
  });

  it('uses a DIFFERENT keychain key than kick-count (no cross-feature collision)', async () => {
    await saveDraft(makeDraft());
    expect(secureStoreData['contraction_draft']).toBeDefined();
    expect(secureStoreData['kick_count_draft']).toBeUndefined();
  });

  it('loadDraft() returns the stored draft', async () => {
    const draft = makeDraft({ gestationalWeekAtStart: 38 });
    await saveDraft(draft);
    const loaded = await loadDraft();
    expect(loaded).not.toBeNull();
    expect(loaded!.localDraftId).toBe(draft.localDraftId);
    expect(loaded!.gestationalWeekAtStart).toBe(38);
  });

  it('loadDraft() returns null when no draft exists', async () => {
    const loaded = await loadDraft();
    expect(loaded).toBeNull();
  });

  it('loadDraft() returns null for corrupt entries (safe default: do not resume)', async () => {
    secureStoreData['contraction_draft'] = 'not-json{{{';
    const loaded = await loadDraft();
    expect(loaded).toBeNull();
  });

  it('clearDraft() removes the draft (crypto-shred)', async () => {
    await saveDraft(makeDraft());
    await clearDraft();
    const loaded = await loadDraft();
    expect(loaded).toBeNull();
  });

  it('saveDraft() overwrites the existing draft (1 draft per device — CT-9 storage invariant)', async () => {
    await saveDraft(makeDraft({ localDraftId: 'first-draft' }));
    await saveDraft(makeDraft({ localDraftId: 'second-draft' }));
    const loaded = await loadDraft();
    expect(loaded!.localDraftId).toBe('second-draft');
  });

  it('draft includes note field', async () => {
    const draft = makeDraft({ note: 'บันทึกเพิ่มเติม' });
    await saveDraft(draft);
    const loaded = await loadDraft();
    expect(loaded!.note).toBe('บันทึกเพิ่มเติม');
  });

  // ── appsec parity: WHEN_UNLOCKED_THIS_DEVICE_ONLY (iCloud backup leak prevention) ──

  it('saveDraft() passes keychainAccessible=WHEN_UNLOCKED_THIS_DEVICE_ONLY', async () => {
    await saveDraft(makeDraft());
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const callArgs = mockSetItemAsync.mock.calls[0] as any[];
    expect(callArgs[2]).toMatchObject({ keychainAccessible: 'WHEN_UNLOCKED_THIS_DEVICE_ONLY' });
  });

  it('loadDraft() passes keychainAccessible=WHEN_UNLOCKED_THIS_DEVICE_ONLY', async () => {
    await loadDraft();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const callArgs = mockGetItemAsync.mock.calls[0] as any[];
    expect(callArgs[1]).toMatchObject({ keychainAccessible: 'WHEN_UNLOCKED_THIS_DEVICE_ONLY' });
  });

  it('clearDraft() passes keychainAccessible=WHEN_UNLOCKED_THIS_DEVICE_ONLY', async () => {
    await clearDraft();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const callArgs = mockDeleteItemAsync.mock.calls[0] as any[];
    expect(callArgs[1]).toMatchObject({ keychainAccessible: 'WHEN_UNLOCKED_THIS_DEVICE_ONLY' });
  });

  // ── AC-SM-7 fail-on-revert: canStartNewDraft() wired against REAL store state ──

  it('AC-SM-7: a second "เริ่ม" is BLOCKED — canStartNewDraft(loadDraft()) is false while a draft exists, and the first draft is untouched', async () => {
    const first = makeDraft({ localDraftId: 'first-draft', startedAt: '2026-08-20T09:15' });
    await saveDraft(first);

    const existing = await loadDraft();
    expect(canStartNewDraft(existing)).toBe(false);

    // Simulate a stray second "เริ่ม" attempt: per CT-9, the caller must NOT
    // call saveDraft() with a new draft when canStartNewDraft() is false.
    // Prove the invariant end-to-end: since the real caller respects the
    // gate, the store must still show the FIRST draft, unmodified.
    if (canStartNewDraft(existing)) {
      await saveDraft(makeDraft({ localDraftId: 'second-draft-SHOULD-NOT-HAPPEN' }));
    }
    const stillFirst = await loadDraft();
    expect(stillFirst!.localDraftId).toBe('first-draft');
    expect(stillFirst!.startedAt).toBe('2026-08-20T09:15');
  });

  it('after the first draft is cleared (finalize/cancel), a new start is allowed again', async () => {
    await saveDraft(makeDraft({ localDraftId: 'first-draft' }));
    await clearDraft();
    const existing = await loadDraft();
    expect(canStartNewDraft(existing)).toBe(true);
  });
});
