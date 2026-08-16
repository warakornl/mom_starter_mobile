/**
 * buildLogoutDeps — shared factory for the common (singleton-backed) subset
 * of LogoutDeps.
 *
 * Full-offline build (F1): LogoutDeps gained 3 new REQUIRED fields
 * (wipeSqliteTables, resetConsentStore, resetLifecycleSnapshot) plus an
 * existing set of ~13 optional/required store resets. Every call site
 * (RootNavigator x6, BottomTabNavigator, useAccountRights x2,
 * sessionExpiredRunner callers) was independently re-listing all of them —
 * this factory centralizes the singleton wiring so a new store/table only
 * needs adding here, not at every call site.
 *
 * Callers still supply `clearTokens` (needs the caller's TokenStorage
 * instance) and `onComplete` (navigation, varies per call site) explicitly:
 *
 *   performLogout({
 *     clearTokens: () => tokenStorage.clear(),
 *     ...buildCommonLogoutDeps(),
 *     onComplete: () => navigation.reset(...),
 *   })
 */
import { supplySyncStore } from '../sync/supplySyncStore';
import { kickCountSyncStore } from '../kickCount/kickCountSyncStore';
import { calendarSyncStore } from '../sync/calendarSyncStore';
import { clearDraft } from '../kickCount/kickCountDraftStore';
import { contractionSyncStore } from '../contractions/contractionSyncStore';
import { clearDraft as clearContractionDraftStore } from '../contractions/contractionDraftStore';
import { consentStore } from '../consent/consentStore';
import { resetConsentQueue } from '../consent/consentSync';
import { resetProfileVerbQueue } from '../pregnancy/profileVerbSyncSingleton';
import { suggestionStore } from '../suggestion/suggestionStore';
import { expensesSyncStore } from '../expenses/expensesSyncStore';
import { selfLogSyncStore } from '../selfLog/selfLogSyncStore';
import { medicationPlanSyncStore } from '../medication/medicationPlanSyncStore';
import { medicationLogSyncStore } from '../medication/medicationLogSyncStore';
import { vaccineRecordSyncStore } from '../vaccine/vaccineRecordSyncStore';
import { consumptionMappingStore } from '../autoStockDecrement/consumptionMappingStore';
import { stockDecrementMarkerStore } from '../autoStockDecrement/stockDecrementMarkerStore';
import { lifecycleSnapshotStore } from '../pregnancy/lifecycleSnapshotStore';
import { bootstrapDatabase } from '../db/dbBootstrap';
import { wipeAllSqliteTables } from '../db/sqliteTeardown';
import { pdfGenerationAuditStore } from '../pdfReport/pdfGenerationAudit';
import { createProductionPdfFileService } from '../pdfReport/pdfFileService';
import type { LogoutDeps } from './performLogout';
import type { AuthClient } from './authApiClient';
import type { TokenStorage } from './tokenStorage';

/**
 * Lazy production PDF file service singleton — mirrors DoctorPdfScreen.tsx's
 * own lazy singleton (dynamic-require-backed; must not be constructed at
 * module-eval time, which would crash Jest on the native module import).
 */
let _pdfFileSvc: ReturnType<typeof createProductionPdfFileService> | null = null;
function getPdfFileServiceForLogout() {
  if (!_pdfFileSvc) _pdfFileSvc = createProductionPdfFileService();
  return _pdfFileSvc;
}

/**
 * Every LogoutDeps field EXCEPT `clearTokens` and `onComplete` — the two
 * fields that must be supplied per call site.
 */
export type CommonLogoutDeps = Omit<LogoutDeps, 'clearTokens' | 'onComplete'>;

export function buildCommonLogoutDeps(): CommonLogoutDeps {
  return {
    // F1 §6.3 CRITICAL — SQLite wipe MUST run before the SecureStore wipes
    // (performLogout.ts sequences this; this factory just supplies the fn).
    wipeSqliteTables: async () => {
      const executor = bootstrapDatabase();
      wipeAllSqliteTables(executor);
    },
    resetSupplyStore: () => supplySyncStore.reset(),
    resetKickCountStore: () => kickCountSyncStore.reset(),
    resetContractionStore: () => contractionSyncStore.reset(),
    resetCalendarStore: () => calendarSyncStore.reset(),
    resetConsentStore: () => consentStore.reset(),
    resetLifecycleSnapshot: () => lifecycleSnapshotStore.reset(),
    resetSelfLogStore: () => selfLogSyncStore.reset(),
    resetMedicationPlanStore: () => medicationPlanSyncStore.reset(),
    resetMedicationLogStore: () => medicationLogSyncStore.reset(),
    resetVaccineRecordStore: () => vaccineRecordSyncStore.reset(),
    resetConsumptionMappingStore: () => consumptionMappingStore.reset(),
    resetStockDecrementMarkerStore: () => stockDecrementMarkerStore.reset(),
    resetConsentQueue: () => resetConsentQueue(),
    resetProfileVerbQueue: () => resetProfileVerbQueue(),
    resetSuggestionStore: () => suggestionStore.reset(),
    resetExpensesStore: () => expensesSyncStore.reset(),
    clearKickCountDraft: () => clearDraft(),
    clearContractionDraft: () => clearContractionDraftStore(),
    // task #81 Part B/C — compliance §3.2 (audit logout-wipe) + §4.2 (C-PDF-4
    // sweep, logout is one of the 3 required trigger points).
    resetPdfGenerationAuditStore: () => pdfGenerationAuditStore.reset(),
    sweepPdfFiles: async () => {
      await getPdfFileServiceForLogout().sweepStrayPdfFiles();
    },
  };
}

/**
 * Builds the `revokeServerSide` LogoutDeps fn (2.2 — POST /auth/logout via
 * authApiClient.logout()).
 *
 * Reads the CURRENT refresh token from `tokenStorage` (must be called BEFORE
 * clearTokens() clears it — performLogout.ts already sequences this: the
 * revokeServerSide dep runs as the very first step). If there is no stored
 * refresh token (e.g. already-cleared / never-logged-in edge cases), this is
 * a no-op — nothing to revoke.
 *
 * This function does NOT itself catch/swallow errors — performLogout.ts is
 * the single best-effort boundary (network/HTTP failures there never block
 * local logout). Keeping the try/catch centralized there (not duplicated in
 * every builder) avoids two different "best-effort" implementations drifting.
 *
 * NEVER logs the access/refresh token (matches authApiClient.ts's posture).
 */
export function buildRevokeServerSide(
  client: Pick<AuthClient, 'logout'>,
  tokenStorage: Pick<TokenStorage, 'load'>,
): () => Promise<void> {
  return async () => {
    const tokens = await tokenStorage.load();
    if (!tokens) return;
    await client.logout({ refreshToken: tokens.refreshToken }, tokens.accessToken);
  };
}
