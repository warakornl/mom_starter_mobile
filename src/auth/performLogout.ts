/**
 * performLogout — shared logout side-effect runner.
 *
 * Clears the auth tokens and EVERY health store (PDPA 1.1 appsec: no cross-account
 * data leak within one JS session), then runs onComplete (navigate away) LAST.
 * Every clear step is best-effort — a storage failure must never strand the user
 * in a half-logged-out state, so onComplete always runs.
 *
 * Callers (SettingsScreen) inject the real singleton stores; tests inject spies.
 *
 * Full-offline build (F1 — local-sqlite-schema.md §6/§8, 🔴 PDPA cross-account
 * leak gate): `wipeSqliteTables`, `resetConsentStore`, and
 * `resetLifecycleSnapshot` are REQUIRED (not optional). All three feed
 * directly into either the SQLite teardown registry or the C-1.1 gate's raw
 * inputs (lifecycle/consent) — a missed wipe of any of them means User B can
 * see User A's data (SQLite rows) or, worse, User A's cached
 * lifecycle/consent state (C-1.1 gate) before the next network fetch
 * overwrites it. Per §6.3 of the schema doc: the SQLite wipe (one
 * transaction) MUST complete before the SecureStore wipes are attempted, and
 * this whole sequence is FAIL-CLOSED — see runLogoutTeardown() below.
 */
export interface LogoutDeps {
  /** Clear the secure token storage (access + refresh). */
  clearTokens: () => Promise<void>;
  /**
   * Wipe every row from all 25 wipe-eligible SQLite tables, in ONE
   * transaction (sqliteTeardown.ts wipeAllSqliteTables — F1, local-sqlite-schema.md
   * §6.1/§6.3). REQUIRED — this covers supply_items/expenses (Phase A scope)
   * plus every other collection's record/outbox/watermark tables. A rejection
   * here is FAIL-CLOSED (see runLogoutTeardown): the next login is blocked
   * rather than allowing User B to log in over User A's un-wiped SQLite rows.
   */
  wipeSqliteTables: () => Promise<void>;
  /** Reset the supply-items sync store. */
  resetSupplyStore: () => void;
  /** Reset the kick-count sessions sync store (MOTHER-health K-8). */
  resetKickCountStore: () => void;
  /** Reset the calendar (appointments/reminders) sync store. */
  resetCalendarStore: () => void;
  /**
   * Reset the consent store (clears isGranted state so the next user starts
   * fresh). REQUIRED (promoted from optional, full-offline build F1) —
   * consent directly drives the C-1.1 gate; a missed wipe is a PDPA
   * cross-account leak more severe than most stores. FAIL-CLOSED (see
   * runLogoutTeardown): a rejection here blocks the next login.
   */
  resetConsentStore: () => void;
  /**
   * Wipe the persisted lifecycle/pregnancy-profile snapshot from SecureStore
   * (lifecycleSnapshotStore.reset() — full-offline build addition,
   * local-sqlite-schema.md §6.1 item 28). REQUIRED — this is the SECOND of
   * the two stores that directly drive the C-1.1 gate (the first is
   * resetConsentStore); a missed wipe here lets User A's cached
   * lifecycle/consent state (including 'ended') bleed into User B's session
   * until the next network fetch overwrites it. FAIL-CLOSED (see
   * runLogoutTeardown): a rejection here blocks the next login.
   */
  resetLifecycleSnapshot: () => Promise<void>;
  /**
   * Clear the durable consent queue (in-memory + persisted).
   * Prevents a prior-session queued consent entry from being POSTed under the
   * next user's token on the next foreground drain (N1 — PDPA cross-user leak).
   */
  resetConsentQueue?: () => Promise<void>;
  /**
   * Clear the durable profileVerbQueue (in-memory + persisted) — the direct-
   * REST offline-resilience adjunct queue for edit_profile/loss_event/
   * reopen/birth_event. Prevents a prior-session queued verb (e.g. a queued
   * loss-event) for User A from being POSTed under User B's token on the
   * next foreground drain (cross-user contamination guard, same posture as
   * resetConsentQueue — N1-parity).
   */
  resetProfileVerbQueue?: () => Promise<void>;
  /**
   * Reset the suggestion dismiss/snooze store (clears durable SecureStore too).
   * Prevents User A's dismissed/snoozed suggestions from appearing for User B
   * after a cold start (PDPA cross-account data leak — MUST clear on logout).
   */
  resetSuggestionStore?: () => void;
  /**
   * Reset the expenses sync store (financial data — cloud_storage gated).
   * Prevents User A's expense records from being visible to User B after
   * logout within the same JS session (PDPA cross-account isolation).
   */
  resetExpensesStore?: () => void;
  /**
   * Reset the self-log sync store (MOTHER-health SD-5 — general_health gated).
   * Prevents User A's self-log health data (weight, BP, swelling, lochia, symptom)
   * from leaking to User B after logout within the same JS session.
   * CRITICAL: a missing reset() here is a cross-account-leak bug (SD-5).
   * Required (not optional) — mirrors resetKickCountStore as a health-data isolation guard.
   */
  resetSelfLogStore: () => void;
  /**
   * Reset the medication plan sync store (MOTHER-health — general_health gated).
   * Prevents User A's medication plan data (name/dose ciphertext, schedule rules)
   * from leaking to User B after logout within the same JS session (SD-5).
   * CRITICAL: required (not optional) — same posture as resetSelfLogStore.
   */
  resetMedicationPlanStore: () => void;
  /**
   * Reset the medication log sync store (MOTHER-health — general_health gated).
   * Prevents User A's medication log data (taken/missed events, occurrence times)
   * from leaking to User B after logout within the same JS session (SD-5).
   * CRITICAL: required (not optional) — immutable events are still health data.
   */
  resetMedicationLogStore: () => void;
  /**
   * Reset the consumption mapping store (health→supply config, INV-ASD-9).
   * Prevents User A's activity→supply mapping config from leaking to User B
   * in the same JS session (PDPA SD-5 cross-account isolation).
   * Optional (backward-compat) — added alongside auto-stock-decrement feature.
   */
  resetConsumptionMappingStore?: () => void;
  /**
   * Reset the stock decrement marker store (on-device-only idempotency set,
   * INV-ASD-8). completionEventId is health-adjacent — NEVER logged (K-8/SD-5).
   * Clearing on logout prevents User A's skip-if-seen markers from suppressing
   * User B's first auto-decrement for the same event id (E-10 cross-account fence).
   * Optional (backward-compat) — added alongside auto-stock-decrement feature.
   */
  resetStockDecrementMarkerStore?: () => void;
  /** Clear the in-progress kick-count draft from secure store (best-effort). */
  clearKickCountDraft: () => Promise<void>;
  /** Runs LAST — navigate to the unauthenticated entry (e.g. Welcome). */
  onComplete: () => void;
}

/**
 * Module-level fail-closed latch (F1 §6.3): set to true whenever the
 * CRITICAL teardown trio (wipeSqliteTables / resetConsentStore /
 * resetLifecycleSnapshot) fails to complete. `isLoginBlockedByFailedLogout()`
 * lets the login flow check this BEFORE allowing a new sign-in — a stranded
 * failure here must never silently let User B log in over User A's un-wiped
 * SQLite rows or cached lifecycle/consent state.
 *
 * Deliberately module-level (not returned from performLogout) so existing
 * call sites that don't inspect the return value still get the safety net —
 * the login screen/flow calls isLoginBlockedByFailedLogout() independently.
 * clearLogoutBlock() is for the retry path (§6.3: "block the next login" —
 * not "block forever"): call it once a retried teardown succeeds.
 */
let logoutBlocked = false;

/** True if the last logout's critical teardown (SQLite + consent + lifecycle) failed. */
export function isLoginBlockedByFailedLogout(): boolean {
  return logoutBlocked;
}

/** Clears the fail-closed latch — call after a retried teardown succeeds. */
export function clearLogoutBlock(): void {
  logoutBlocked = false;
}

/**
 * Retries ONLY the critical teardown trio (wipeSqliteTables ->
 * resetConsentStore -> resetLifecycleSnapshot, same §6.3 order as
 * performLogout()) — the enforcement path for BLOCKER-B / F-1.
 *
 * Callers (the sign-in handler) call this when isLoginBlockedByFailedLogout()
 * is true, BEFORE accepting the new credentials. The latch is cleared ONLY
 * on success (never optimistically) so a still-failing device keeps blocking
 * sign-in rather than letting User B log in over User A's un-wiped residue.
 *
 * Only accepts the LogoutDeps subset it actually needs — callers pass the
 * same deps object used for the original performLogout() call (or an
 * equivalent built via buildCommonLogoutDeps()).
 *
 * @returns true if the retry succeeded (latch cleared), false if it failed
 *          again (latch remains set).
 */
export async function retryFailedLogoutTeardown(
  deps: Pick<LogoutDeps, 'wipeSqliteTables' | 'resetConsentStore' | 'resetLifecycleSnapshot'>,
): Promise<boolean> {
  try {
    await deps.wipeSqliteTables();
    deps.resetConsentStore();
    await deps.resetLifecycleSnapshot();
    logoutBlocked = false;
    return true;
  } catch {
    logoutBlocked = true;
    return false;
  }
}

export async function performLogout(deps: LogoutDeps): Promise<void> {
  try {
    await deps.clearTokens();
  } catch {
    // Token clear failure is non-fatal — continue clearing local state.
  }

  // ── F1 §6.3 CRITICAL teardown — fail-closed, SQLite BEFORE SecureStore ──
  //
  // wipeSqliteTables MUST complete before the SecureStore wipes are
  // attempted (schema doc §6.3 sequencing rule). Unlike the best-effort
  // resets below, a failure in ANY of these three sets logoutBlocked=true
  // so the next login can be refused — User A's SQLite rows or cached
  // lifecycle/consent state must never be visible to User B.
  try {
    await deps.wipeSqliteTables();
    deps.resetConsentStore();
    await deps.resetLifecycleSnapshot();
    logoutBlocked = false;
  } catch {
    logoutBlocked = true;
  }

  // Health-store isolation (order irrelevant — independent singletons). Each is
  // guarded so a synchronous throw in one still attempts the others and never
  // strands the user before onComplete.
  for (const reset of [deps.resetSupplyStore, deps.resetKickCountStore, deps.resetCalendarStore, deps.resetSelfLogStore, deps.resetMedicationPlanStore, deps.resetMedicationLogStore, ...(deps.resetSuggestionStore ? [deps.resetSuggestionStore] : []), ...(deps.resetExpensesStore ? [deps.resetExpensesStore] : []), ...(deps.resetConsumptionMappingStore ? [deps.resetConsumptionMappingStore] : []), ...(deps.resetStockDecrementMarkerStore ? [deps.resetStockDecrementMarkerStore] : [])]) {
    try {
      reset();
    } catch {
      // store reset failure is non-fatal
    }
  }
  await deps.clearKickCountDraft().catch(() => {
    // Draft clear is best-effort; never blocks logout.
  });
  if (deps.resetConsentQueue) {
    await deps.resetConsentQueue().catch(() => {
      // Queue clear is best-effort; never blocks logout.
    });
  }
  if (deps.resetProfileVerbQueue) {
    await deps.resetProfileVerbQueue().catch(() => {
      // Queue clear is best-effort; never blocks logout.
    });
  }
  deps.onComplete();
}
