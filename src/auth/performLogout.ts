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
  /**
   * BEST-EFFORT server-side session revocation (2.2 — POST /auth/logout via
   * authApiClient.logout()). Called as the very FIRST step, before
   * clearTokens/teardown, so the request still carries the (still-valid)
   * refresh/access tokens. A network failure, timeout, or non-2xx response
   * here MUST NEVER block or fail the local logout — this is a best-effort
   * courtesy call to revoke the refresh-token family server-side; the local
   * teardown proceeds unconditionally either way (performLogout catches any
   * rejection). Optional (backward-compat) — omitted call sites/tests keep
   * working as pure local-only logout.
   */
  revokeServerSide?: () => Promise<void>;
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
   * Reset the vaccine-record sync store (MOTHER-health — general_health gated).
   * Prevents User A's vaccine history data (vaccineName/brand/dose ciphertext,
   * administeredOn dates) from leaking to User B after logout within the same
   * JS session (SD-5). Optional (backward-compat) — same posture as
   * resetExpensesStore/resetConsumptionMappingStore.
   */
  resetVaccineRecordStore?: () => void;
  /**
   * Reset the contraction-events sync store (MOTHER-health — general_health
   * gated, TASK #133). Prevents User A's contraction timer/manual-entry data
   * (duration/entry timestamps, note ciphertext) from leaking to User B after
   * logout within the same JS session (behavior spec §7.3, mirrors CC-6).
   * CRITICAL: required (not optional) — same posture as resetKickCountStore.
   */
  resetContractionStore: () => void;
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
  /**
   * Wipe the mobile-local-only Doctor-PDF generation audit trail
   * (pdfGenerationAuditStore.reset()). Compliance on-device-pdf-doctor-pdpa.md
   * §3.2 posture: "โดน logout-wipe" — this metadata-only history must not
   * survive across accounts on the same device. Optional (backward-compat) —
   * added alongside the task #81 step-up/audit/file-cleanup hardening.
   */
  resetPdfGenerationAuditStore?: () => Promise<void>;
  /**
   * Best-effort sweep of any leftover Doctor-PDF temp files in the cache
   * directory (compliance §4.2, C-PDF-4 — rn-mobile-dev OWNED). Logout is
   * one of the three required sweep trigger points (startup/foreground,
   * logout, stop-tracking). Optional (backward-compat).
   */
  sweepPdfFiles?: () => Promise<void>;
  /** Clear the in-progress kick-count draft from secure store (best-effort). */
  clearKickCountDraft: () => Promise<void>;
  /**
   * Clear the in-progress contraction-timer draft from secure store
   * (best-effort, TASK #133 — mirrors clearKickCountDraft 1:1). Required
   * (not optional): a missed clear leaves User A's in-flight timer draft
   * (start time, gestational-week snapshot, note) readable by User B on the
   * same device (CT-9/OQ-C8 posture, behavior spec §7.3).
   */
  clearContractionDraft: () => Promise<void>;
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
 *
 * 2.3 PDPA ม.26/ม.37 FIX: this in-memory flag alone RESETS on app restart —
 * if teardown fails and the user kills/restarts the app, the latch would
 * silently clear while User A's data still sits un-wiped in SQLite, letting
 * User B log in over it (cross-account leak). The flag is now backed by
 * durable storage (see LogoutBlockStorage below): every write to
 * `logoutBlocked` also persists (or clears) a durable marker, and
 * `loadLogoutBlockFromStorage()` restores this in-memory flag from that
 * durable marker.
 *
 * F-1 (appsec #86, restart race) FIX: App.tsx kicks
 * `loadLogoutBlockFromStorage()` off at startup but deliberately does NOT
 * await it (`void ...` — it must not block the splash screen), so the
 * restore can still be in flight when the login screen is reachable. The
 * ACTUAL fail-closed guarantee is therefore NOT "loaded before the login
 * screen can be reached" — it is enforced at the single point every sign-in
 * attempt passes through: `handleSignIn()` (loginScreenLogic.ts) `await`s
 * `ensureLogoutBlockLoaded()` (a memoized wrapper around this same
 * `loadLogoutBlockFromStorage()` call, see below) as its FIRST step, before
 * ever reading `isLoginBlockedByFailedLogout()`. That await joins the
 * still-in-flight startup load (or resolves immediately once it has already
 * settled), so a fast login on a slow device can no longer read the
 * pre-restore default of `false`.
 */
let logoutBlocked = false;

/**
 * Durable storage seam for the fail-closed latch (2.3). Same shape as
 * ConsentPersistStorage/LifecycleSnapshotStorage — production binding is
 * expo-secure-store with WHEN_UNLOCKED_THIS_DEVICE_ONLY (device-only, no
 * iCloud/Google backup), configured once at app startup via
 * `configureLogoutBlockPersistence()`. Tests inject an in-memory double.
 */
export interface LogoutBlockStorage {
  save(json: string): Promise<void>;
  load(): Promise<string | null>;
  /** Deletes the key entirely — used when the latch clears. */
  remove(): Promise<void>;
}

let _logoutBlockStorage: LogoutBlockStorage | undefined;

/** Inject durable storage for the fail-closed latch (call once at app startup). */
export function configureLogoutBlockPersistence(storage: LogoutBlockStorage): void {
  _logoutBlockStorage = storage;
}

/**
 * Marker value persisted when the latch is set. Not sensitive (no tokens/PII)
 * — just a boolean-ish flag — but namespaced/versioned like the other
 * SecureStore-backed stores for forward compatibility.
 */
const LOGOUT_BLOCK_MARKER = JSON.stringify({ blocked: true, v: 1 });

/**
 * Fire-and-forget persist of the latch's CURRENT value to durable storage.
 * Never throws — a failed persist here must not crash the caller; the
 * in-memory latch is still correct for the rest of this JS session, and
 * loadLogoutBlockFromStorage() only matters across a genuine restart (best
 * effort, same posture as consentStore.saveToStorage()).
 */
function persistLogoutBlock(blocked: boolean): void {
  if (!_logoutBlockStorage) return;
  const storage = _logoutBlockStorage;
  if (blocked) {
    void storage.save(LOGOUT_BLOCK_MARKER).catch(() => {
      // best-effort — see doc comment above
    });
  } else {
    void storage.remove().catch(() => {
      // best-effort — see doc comment above
    });
  }
}

/** Sets the in-memory latch AND (fire-and-forget) persists the change. */
function setLogoutBlocked(blocked: boolean): void {
  logoutBlocked = blocked;
  persistLogoutBlock(blocked);
}

/** True if the last logout's critical teardown (SQLite + consent + lifecycle) failed. */
export function isLoginBlockedByFailedLogout(): boolean {
  return logoutBlocked;
}

/** Clears the fail-closed latch — call after a retried teardown succeeds. */
export function clearLogoutBlock(): void {
  setLogoutBlocked(false);
}

/**
 * Restores the in-memory latch from durable storage (2.3). Kicked off (unawaited)
 * at app startup; handleSignIn additionally awaits ensureLogoutBlockLoaded() before
 * its latch check, so the block is enforced even if this load has not settled yet —
 * mirrors lifecycleSnapshotStore.loadFromStorage() / consentStore.loadFromStorage().
 *
 * This is what makes the block survive a genuine app restart: a fresh JS
 * module evaluation always starts with `logoutBlocked = false` in memory,
 * but if a PRIOR session persisted a block (teardown failed and the app was
 * killed before a successful retry), this restores it before handleSignIn's
 * isLoginBlockedByFailedLogout() check can ever run.
 *
 * No-op (leaves the in-memory value as-is) if no storage has been configured,
 * or if reading storage throws (fail-open on read error is intentional here —
 * loadLogoutBlockFromStorage() enhances the safety net across restarts; it is
 * not the ONLY gate. The synchronous in-memory check inside the same session
 * still catches same-session failures regardless of storage availability).
 */
export async function loadLogoutBlockFromStorage(): Promise<void> {
  if (!_logoutBlockStorage) return;
  try {
    const raw = await _logoutBlockStorage.load();
    logoutBlocked = Boolean(raw);
  } catch {
    // Unreadable storage — leave the in-memory value unchanged.
  }
}

/**
 * Memoized in-flight/settled loadLogoutBlockFromStorage() promise (F-1,
 * appsec option B — closes the "restart race" gap left by App.tsx's
 * fire-and-forget `void loadLogoutBlockFromStorage()` call).
 *
 * App.tsx kicks the load off at startup but does NOT await it (by design —
 * it must not block the splash screen). That leaves a window on a slow
 * device/cold start where the login screen is reachable and
 * isLoginBlockedByFailedLogout() still synchronously reads the pre-load
 * default (`false`) even though a PRIOR session persisted a block — a fast
 * login can slip through before the restore finishes (cross-account leak,
 * PDPA ม.26/ม.37).
 *
 * ensureLogoutBlockLoaded() closes that window at the single point every
 * sign-in attempt already passes through: handleSignIn() in
 * loginScreenLogic.ts awaits this FIRST, before calling
 * isLoginBlockedByFailedLogout(). The promise is memoized module-level so:
 *  - the FIRST call (whether from App.tsx's fire-and-forget kickoff or from
 *    handleSignIn) starts loadLogoutBlockFromStorage() exactly once;
 *  - every subsequent call (including a concurrent one from a fast tap)
 *    returns the SAME promise — awaiting it either joins the still-in-flight
 *    load or resolves immediately if it already settled;
 *  - no double-load, no lost update, no possibility of handleSignIn racing
 *    ahead of the restore.
 *
 * Deliberately does not reset the memo on failure — loadLogoutBlockFromStorage()
 * itself never rejects (it catches internally and leaves the in-memory value
 * unchanged on an unreadable store), so "settled" and "successfully
 * attempted" are the same event here.
 */
let _logoutBlockLoadPromise: Promise<void> | undefined;

/**
 * Ensures loadLogoutBlockFromStorage() has been kicked off and returns the
 * SAME promise on every call (memoized) — see doc comment above.
 *
 * Callers that need to be certain the restart-restored latch is in memory
 * before checking isLoginBlockedByFailedLogout() (currently: handleSignIn())
 * MUST `await` this — the fail-closed guarantee depends on it.
 */
export function ensureLogoutBlockLoaded(): Promise<void> {
  if (!_logoutBlockLoadPromise) {
    _logoutBlockLoadPromise = loadLogoutBlockFromStorage();
  }
  return _logoutBlockLoadPromise;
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
    setLogoutBlocked(false);
    return true;
  } catch {
    setLogoutBlocked(true);
    return false;
  }
}

export async function performLogout(deps: LogoutDeps): Promise<void> {
  // ── 2.2: server-side revocation — BEST-EFFORT, FIRST step ──────────────
  //
  // Must run BEFORE clearTokens() so the request still carries the
  // (still-valid) refresh/access tokens. A network/HTTP failure here must
  // NEVER block or fail the local logout — catch and proceed unconditionally.
  if (deps.revokeServerSide) {
    try {
      await deps.revokeServerSide();
    } catch {
      // Best-effort — server-side revocation failure never blocks local logout.
    }
  }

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
    setLogoutBlocked(false);
  } catch {
    setLogoutBlocked(true);
  }

  // Health-store isolation (order irrelevant — independent singletons). Each is
  // guarded so a synchronous throw in one still attempts the others and never
  // strands the user before onComplete.
  for (const reset of [deps.resetSupplyStore, deps.resetKickCountStore, deps.resetCalendarStore, deps.resetSelfLogStore, deps.resetMedicationPlanStore, deps.resetMedicationLogStore, deps.resetContractionStore, ...(deps.resetSuggestionStore ? [deps.resetSuggestionStore] : []), ...(deps.resetExpensesStore ? [deps.resetExpensesStore] : []), ...(deps.resetConsumptionMappingStore ? [deps.resetConsumptionMappingStore] : []), ...(deps.resetStockDecrementMarkerStore ? [deps.resetStockDecrementMarkerStore] : []), ...(deps.resetVaccineRecordStore ? [deps.resetVaccineRecordStore] : [])]) {
    try {
      reset();
    } catch {
      // store reset failure is non-fatal
    }
  }
  await deps.clearKickCountDraft().catch(() => {
    // Draft clear is best-effort; never blocks logout.
  });
  await deps.clearContractionDraft().catch(() => {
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
  if (deps.resetPdfGenerationAuditStore) {
    await deps.resetPdfGenerationAuditStore().catch(() => {
      // Best-effort — a failed audit wipe must never block logout.
    });
  }
  if (deps.sweepPdfFiles) {
    await deps.sweepPdfFiles().catch(() => {
      // Best-effort — a failed sweep must never block logout; the next
      // startup/foreground sweep (C-PDF-4) is the safety net.
    });
  }
  deps.onComplete();
}
