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
import { consentStore } from '../consent/consentStore';
import { resetConsentQueue } from '../consent/consentSync';
import { resetProfileVerbQueue } from '../pregnancy/profileVerbSyncSingleton';
import { suggestionStore } from '../suggestion/suggestionStore';
import { expensesSyncStore } from '../expenses/expensesSyncStore';
import { selfLogSyncStore } from '../selfLog/selfLogSyncStore';
import { medicationPlanSyncStore } from '../medication/medicationPlanSyncStore';
import { medicationLogSyncStore } from '../medication/medicationLogSyncStore';
import { consumptionMappingStore } from '../autoStockDecrement/consumptionMappingStore';
import { stockDecrementMarkerStore } from '../autoStockDecrement/stockDecrementMarkerStore';
import { lifecycleSnapshotStore } from '../pregnancy/lifecycleSnapshotStore';
import { bootstrapDatabase } from '../db/dbBootstrap';
import { wipeAllSqliteTables } from '../db/sqliteTeardown';
import type { LogoutDeps } from './performLogout';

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
    resetCalendarStore: () => calendarSyncStore.reset(),
    resetConsentStore: () => consentStore.reset(),
    resetLifecycleSnapshot: () => lifecycleSnapshotStore.reset(),
    resetSelfLogStore: () => selfLogSyncStore.reset(),
    resetMedicationPlanStore: () => medicationPlanSyncStore.reset(),
    resetMedicationLogStore: () => medicationLogSyncStore.reset(),
    resetConsumptionMappingStore: () => consumptionMappingStore.reset(),
    resetStockDecrementMarkerStore: () => stockDecrementMarkerStore.reset(),
    resetConsentQueue: () => resetConsentQueue(),
    resetProfileVerbQueue: () => resetProfileVerbQueue(),
    resetSuggestionStore: () => suggestionStore.reset(),
    resetExpensesStore: () => expensesSyncStore.reset(),
    clearKickCountDraft: () => clearDraft(),
  };
}
