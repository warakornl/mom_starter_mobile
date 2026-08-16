/**
 * SupplyItemPickerScreen — "Link an item" destination for AutoDecrementSettingsScreen.
 *
 * Purpose: lets the mother pick which existing supply item should be linked to
 * an auto-decrement activity type (diaper_change | feeding_formula | bathing).
 * Tapping an item enqueues a new ConsumptionMappingRecord via
 * consumptionMappingStore.enqueueCreate — this is the ONLY production code path
 * that creates a mapping (Bug #2 root-cause fix: previously no such caller existed,
 * so the decrement engine could never be configured).
 *
 * Entry: AutoDecrementSettingsScreen.onNavigateItemPicker(activityType).
 *
 * SD-9: route params carry only `activityType` (a closed string enum) — no
 * health values, no supply item data. This screen reads supply items from the
 * local store synchronously (offline-first, same pattern as AutoDecrementSettingsScreen).
 *
 * Suggested category surfaced first (informational grouping, not a hard filter —
 * any item may be linked to any activity type):
 *   diaper_change   → 'diapers'
 *   feeding_formula → 'feeding'
 *   bathing         → 'hygiene'
 *
 * FW-1 HARD: only the verbatim supply item name + i18n neutral copy is ever
 * rendered — zero brand/promo/buy/health-claim copy.
 *
 * A11y (containment rule): each item row is a standalone TouchableOpacity
 * sibling (never wrapped in accessible={true}); ≥48dp hit target.
 *
 * Security: NEVER log item names or ids (K-8). No health quantities rendered.
 *
 * Source: auto-stock-decrement-ui.md §2 (Link an item), Bug #2 fix spec.
 */

import React from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  FlatList,
  StyleSheet,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { v4 as uuidv4 } from 'uuid';

import type { TokenStorage } from '../auth/tokenStorage';
import { useT } from '../i18n/LanguageContext';
import { useTheme, type ThemeTokens } from '../theme/ThemeContext';
import { supplySyncStore } from '../sync/supplySyncStore';
import { consumptionMappingStore } from './consumptionMappingStore';
import { createConsumptionMappingSyncClient } from '../sync/syncClient';
import type {
  ConsumptionMappingRecord,
  MappingActivityType,
  SupplyCategory,
  SupplyItemRecord,
} from '../sync/syncTypes';

// ─── Props ────────────────────────────────────────────────────────────────────

export interface SupplyItemPickerScreenProps {
  tokenStorage: TokenStorage;
  apiBaseUrl: string;
  /** Which activity type the picked item will be linked to. */
  activityType: MappingActivityType;
  /** Called when the user presses back without picking (or after picking, if onPicked absent). */
  onBack?: () => void;
  /** Called after a successful pick (preferred over onBack when both are given). */
  onPicked?: () => void;
}

// ─── Constants ────────────────────────────────────────────────────────────────

/** Suggested (not enforced) category per activity type — informational grouping only. */
const SUGGESTED_CATEGORY: Record<MappingActivityType, SupplyCategory> = {
  diaper_change: 'diapers',
  feeding_formula: 'feeding',
  bathing: 'hygiene',
};

/** New mapping default per-use quantity (mother can change on Screen 1 later). */
const DEFAULT_QTY = 1;

// ─── Helpers ──────────────────────────────────────────────────────────────────

/**
 * Sort supply items so the suggested category for this activity type appears
 * first; all other live items follow (any item is linkable — informational
 * grouping only, never a hard filter — arch §4).
 */
function sortBySuggestedCategory(
  items: SupplyItemRecord[],
  activityType: MappingActivityType,
): SupplyItemRecord[] {
  const suggested = SUGGESTED_CATEGORY[activityType];
  const first: SupplyItemRecord[] = [];
  const rest: SupplyItemRecord[] = [];
  for (const item of items) {
    if (item.category === suggested) first.push(item);
    else rest.push(item);
  }
  return [...first, ...rest];
}

/** Returns how many leading items in the sorted list are "suggested" (matched category). */
function countSuggested(
  items: SupplyItemRecord[],
  activityType: MappingActivityType,
): number {
  const suggested = SUGGESTED_CATEGORY[activityType];
  return items.filter((i) => i.category === suggested).length;
}

/**
 * Fire-and-forget background push of the queued mapping mutation.
 * Errors are swallowed — mutation remains in the queue for the next sync cycle.
 * K-8: NEVER log item names, ids, or quantity values.
 */
function backgroundPush(props: SupplyItemPickerScreenProps): void {
  void (async () => {
    try {
      const tokens = await props.tokenStorage.load();
      if (tokens?.accessToken) {
        const client = createConsumptionMappingSyncClient(
          props.apiBaseUrl,
          consumptionMappingStore,
        );
        const cs = consumptionMappingStore.drainQueue();
        await client.push(
          cs,
          consumptionMappingStore.getWatermark() ?? '',
          tokens.accessToken,
          uuidv4(),
        );
      }
    } catch {
      // Silent — will retry on next sync cycle (K-8: no health data in logs)
    }
  })();
}

// ─── Screen ───────────────────────────────────────────────────────────────────

/**
 * Stateless (hook-free) screen — reads supplySyncStore synchronously on every
 * render (offline-first, no loading state — matches AutoDecrementSettingsScreen).
 */
export function SupplyItemPickerScreen(
  props: SupplyItemPickerScreenProps,
): React.JSX.Element {
  const { activityType, onBack, onPicked } = props;
  const { t } = useT();
  const { t: theme } = useTheme();
  const styles = makeStyles(theme);

  const items = sortBySuggestedCategory(supplySyncStore.getSupplyItems(), activityType);
  // How many leading rows belong to the suggested category — used to render a
  // "แนะนำ" (suggested) group label above them so the sort order is visible,
  // not just an invisible re-ordering (review fix). Only shown when there's
  // also a non-suggested item following (otherwise every row is "suggested"
  // and the label would be redundant noise).
  const suggestedCount = countSuggested(items, activityType);
  const showSuggestedLabel = suggestedCount > 0 && suggestedCount < items.length;

  function handlePick(item: SupplyItemRecord): void {
    const now = new Date().toISOString();
    const record: ConsumptionMappingRecord = {
      id: uuidv4(),
      activityType,
      supplyItemId: item.id,
      defaultQty: DEFAULT_QTY,
      // appsec 🟡1: ALWAYS create disabled. Enabling is a separate, explicit
      // action the mother takes from AutoDecrementSettingsScreen's toggle,
      // which enforces the live consent gate (CONSENT-1, handleToggle) before
      // ever enqueuing enabled=true. Creating pre-enabled here would let an
      // enabled=true mapping sync to the server before consent is confirmed
      // granted — a PDPA-audit inconsistency, even though the trigger engine
      // still re-gates consent at decrement time (functional §5.3 E-9).
      enabled: false,
      version: 0,
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    };
    consumptionMappingStore.enqueueCreate(record);
    backgroundPush(props);
    if (onPicked) {
      onPicked();
    } else {
      onBack?.();
    }
  }

  return (
    // Bug fix (safe-area top-inset gap): this screen is a full-bleed pushed
    // screen (own nav bar, no shared tab-bar wrapper) that previously had NO
    // safe-area handling at all (plain View root) — the nav bar/back button
    // rendered flush against the iOS status bar/notch. Matches the
    // CalendarSyncSettingsScreen / AutoDecrementSettingsScreen convention:
    // react-native-safe-area-context's SafeAreaView, edges=['top', 'bottom'].
    <SafeAreaView style={styles.root} edges={['top', 'bottom']}>
      {/* Nav bar */}
      <View style={styles.navBar}>
        <TouchableOpacity
          testID="supply-item-picker-back"
          onPress={onBack}
          style={styles.backBtn}
          accessibilityRole="button"
          accessibilityLabel={t('supplyItemPicker.backA11y')}
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
        >
          <Text style={styles.backText}>‹</Text>
        </TouchableOpacity>
        <Text style={styles.navTitle} role="heading" aria-level={1}>
          {t('supplyItemPicker.navTitle')}
        </Text>
      </View>

      {items.length === 0 ? (
        <View style={styles.emptyState}>
          <Text style={styles.emptyStateText}>
            {t('supplyItemPicker.emptyState')}
          </Text>
        </View>
      ) : (
        <FlatList
          style={styles.listFlex}
          data={items}
          keyExtractor={(item) => item.id}
          contentContainerStyle={styles.list}
          renderItem={({ item, index }) => (
            <View>
              {/*
               * "แนะนำ" (suggested) group label — shown once, above the first
               * suggested-category row (review fix: makes the sort order
               * visible instead of an invisible re-ordering). This is a
               * <Text> sibling of the row TouchableOpacity, never a wrapper
               * around it (containment rule).
               */}
              {showSuggestedLabel && index === 0 && (
                <Text style={styles.groupLabel}>
                  {t('supplyItemPicker.suggestedGroupLabel')}
                </Text>
              )}
              <TouchableOpacity
                testID="supply-item-picker-row"
                style={styles.row}
                onPress={() => handlePick(item)}
                accessibilityRole="button"
                accessibilityLabel={item.name}
              >
                {/* Verbatim item name — FW-1: no brand/promo copy. */}
                <Text style={styles.itemName} numberOfLines={1}>
                  {item.name}
                </Text>
              </TouchableOpacity>
            </View>
          )}
          ItemSeparatorComponent={() => <View style={styles.separator} />}
        />
      )}
    </SafeAreaView>
  );
}

// ─── Styles ───────────────────────────────────────────────────────────────────
// ALL values from ห้องแม่ tokens — ZERO inline hex/px literals (outside tokens.ts).

function makeStyles(t: ThemeTokens) {
  return StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: t.color.surface.base,
  },
  navBar: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: t.spacing[4],
    paddingVertical: t.spacing[3],
    backgroundColor: t.color.surface.base,
    borderBottomWidth: 1,
    borderBottomColor: t.color.surface.divider,
  },
  backBtn: {
    minWidth: 48,
    minHeight: 48,
    justifyContent: 'center',
    alignItems: 'flex-start',
  },
  backText: {
    color: t.color.accent.interactive,
    fontSize: t.type.body.size,
    lineHeight: t.type.body.lineHeight,
  },
  navTitle: {
    flex: 1,
    color: t.color.text.heading,
    fontSize: t.type.heading2.size,
    lineHeight: t.type.heading2.lineHeight,
    fontWeight: t.type.heading2.fontWeight,
    fontFamily: t.type.heading2.fontFamily,
  },
  emptyState: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: t.spacing[6],
  },
  emptyStateText: {
    color: t.color.text.secondary,
    fontSize: t.type.body.size,
    lineHeight: t.type.body.lineHeight,
    fontFamily: t.type.body.fontFamily,
    textAlign: 'center',
  },
  listFlex: {
    flex: 1,
  },
  list: {
    padding: t.spacing[4],
  },
  row: {
    minHeight: 48,
    justifyContent: 'center',
    paddingVertical: t.spacing[3],
    paddingHorizontal: t.spacing[3],
  },
  itemName: {
    color: t.color.text.heading,
    fontSize: t.type.bodyLarge.size,
    lineHeight: t.type.bodyLarge.lineHeight,
    fontFamily: t.type.bodyLarge.fontFamily,
  },
  // "แนะนำ" (suggested) group label — review fix, makes the suggested-first
  // sort visible. text.secondary (jade-600) at label size (15sp) satisfies R4.
  groupLabel: {
    color: t.color.text.secondary,
    fontSize: t.type.label.size,
    lineHeight: t.type.label.lineHeight,
    fontFamily: t.type.label.fontFamily,
    fontWeight: t.type.label.fontWeight,
    paddingHorizontal: t.spacing[3],
    paddingTop: t.spacing[2],
    paddingBottom: t.spacing[1],
  },
  separator: {
    height: 1,
    backgroundColor: t.color.surface.divider,
  },
});
}
