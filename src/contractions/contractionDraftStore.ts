/**
 * contractionDraftStore — encrypted at-rest storage for the local in-progress
 * contraction timer draft.
 *
 * 1:1 TEMPLATE: kickCountDraftStore.ts. Behavior spec §7.3 (CC-6 at-rest
 * posture): the in_progress draft holds pre-finalize health data (as
 * sensitive as a finalized event) and must NOT be stored in plaintext
 * AsyncStorage.
 *
 * Encryption mechanism (same as kick-count):
 *   expo-secure-store is used as the encrypted store:
 *   - iOS: Keychain Services (WHEN_UNLOCKED_THIS_DEVICE_ONLY — no iCloud
 *          backup of health data, appsec-1.2 parity).
 *   - Android: EncryptedSharedPreferences (Jetpack Security, AES-256-GCM).
 *
 * 1 draft per device (CT-9 / AC-SM-7):
 *   A single key `DRAFT_KEY` is used. saveDraft() always overwrites the
 *   previous draft. The BLOCKING of a second "เริ่ม" while a draft exists is
 *   enforced by the CALLER via contractionLogic.canStartNewDraft(loadDraft())
 *   BEFORE ever calling saveDraft() with a new draft — this store itself does
 *   not refuse a second write (that decision lives in the pure logic layer,
 *   testable in isolation); callers MUST check the gate first.
 *
 * Crypto-shred on cancel/finalize:
 *   clearDraft() calls SecureStore.deleteItemAsync(), leaving no plaintext
 *   residue.
 *
 * Loss disposition (OQ-C8 / §6.2): on lifecycle='ended' the draft is
 * RETAINED-but-silenced (never cleared here) — reaped only by the central
 * retention/crypto-shred GC, never by the loss switch itself. Callers gate
 * loadDraft()'s use behind isLossState, not this module.
 *
 * Security: never log any draft field.
 */

import * as SecureStore from 'expo-secure-store';
import type { ContractionDraft } from './contractionTypes';

// ─── Constants ────────────────────────────────────────────────────────────────

/**
 * The single keychain key used for the in-progress draft.
 * Deliberately DIFFERENT from kick-count's 'kick_count_draft' key — the two
 * modules' drafts are independent (a mother could in principle have both a
 * kick-count session and a contraction timer running at once).
 */
const DRAFT_KEY = 'contraction_draft';

const KEYCHAIN_OPTIONS: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
};

// ─── Public API ───────────────────────────────────────────────────────────────

/**
 * Persist the in-progress draft to the encrypted store.
 *
 * Always overwrites any existing draft (1 draft/device invariant) — callers
 * MUST have already checked contractionLogic.canStartNewDraft() before
 * calling this for a NEW draft (CT-9); this function does not itself guard
 * against overwriting a running draft.
 *
 * @throws If the secure store write fails. Caller MUST handle this and
 *   display the save-error state (mirrors kick-count SC-K1).
 */
export async function saveDraft(draft: ContractionDraft): Promise<void> {
  const serialized = JSON.stringify(draft);
  await SecureStore.setItemAsync(DRAFT_KEY, serialized, KEYCHAIN_OPTIONS);
}

/**
 * Load the in-progress draft from the encrypted store.
 *
 * Returns null when no draft exists, or when the stored value cannot be
 * parsed (corrupt entry — treated as no draft, safe default: do not resume).
 */
export async function loadDraft(): Promise<ContractionDraft | null> {
  const raw = await SecureStore.getItemAsync(DRAFT_KEY, KEYCHAIN_OPTIONS);
  if (raw === null || raw === undefined) return null;
  try {
    return JSON.parse(raw) as ContractionDraft;
  } catch {
    return null;
  }
}

/**
 * Remove the in-progress draft from the encrypted store (crypto-shred).
 *
 * Called after:
 *   - finalize: draft committed to a completed event (clear draft entry, CT-4)
 *   - cancel: mother chose to discard (CT-5)
 *   - birth-event mid-timer finalize (OQ-C8 §6.1)
 *
 * NOT called on loss (OQ-C8 §6.2) — the draft is retained-but-silenced there,
 * reaped only by the central retention/crypto-shred GC.
 *
 * @throws If the delete fails. Caller SHOULD retry on next app open.
 */
export async function clearDraft(): Promise<void> {
  await SecureStore.deleteItemAsync(DRAFT_KEY, KEYCHAIN_OPTIONS);
}
