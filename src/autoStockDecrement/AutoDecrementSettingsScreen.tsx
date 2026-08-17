/**
 * AutoDecrementSettingsScreen — Screen 1 of the auto-stock-decrement feature.
 *
 * Purpose: the mother configures which activities auto-decrement which supply items.
 * Three activity types are always listed: diaper_change, feeding_formula, bathing.
 * The formula section is dual-gated (infant_feeding + general_health — INV-ASD-1).
 * Diaper and bathing are gated by general_health (INV-ASD-3).
 *
 * Offline-first design: the screen reads from the in-memory store synchronously on
 * every render — no loading state, no loading spinner, no blank screen. The store
 * is always populated from the local DB. Background sync (pull/push) is initiated
 * externally (by the navigator or sync service) and does NOT block the render.
 *
 * This component is intentionally hook-free (except useT which is safely mocked in
 * unit tests and reads from React context in production). Structural/a11y/token unit
 * tests call this component as a plain function to traverse the React element tree.
 * Interactive mutation tests (toggle, unlink, re-render) live in RNTL integration
 * tests in the navigation test suite (Commit 11).
 *
 * States (spec §1.1):
 *   Empty       — all activity types listed; no items linked (never blank screen)
 *   Populated   — per linked item: verbatim name · unit label · toggle · unlink
 *   Consent-gated — missing consent → disabled section with advisory copy
 *
 * FW-1 HARD (§7.1): formula section renders ONLY verbatim item name + integer +
 * neutral Thai verb. No brand/product/buy/promo/health-claim copy ANYWHERE on
 * this screen (not just the formula section). scanForFW1Violations on CI.
 *
 * A11y (containment rule):
 *   - Toggle = own <Switch> sibling, never wrapped in accessible={true} View.
 *   - Section header = <Text> with no interactive children in same accessible container.
 *   - All interactive elements ≥ 48dp hit targets.
 *   - accessibilityRole, accessibilityLabel, accessibilityState set on all controls.
 *
 * Security:
 *   - NEVER log item names, defaultQty, onHandQty, or usesRemaining (K-8 / SD-5).
 *   - SD-9: no health values in route params (settings navigate to sub-unit setup
 *     by ID only — caller fetches data on target screen).
 *   - INV-ASD-8: usesRemainingInOpenContainer is never rendered, never logged.
 *
 * Source:
 *   auto-stock-decrement-ui.md §2, auto-stock-decrement-screens.md §1,
 *   auto-stock-decrement-functional.md §9.
 */

import React, { useState, useEffect } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  ScrollView,
  Switch,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { v4 as uuidv4 } from 'uuid';

import type { TokenStorage } from '../auth/tokenStorage';
import { useT } from '../i18n/LanguageContext';
import { useTheme, type ThemeTokens } from '../theme/ThemeContext';
import { CloseIcon } from '../icons/CloseIcon';
import { BackButton } from '../components/BackButton';
import { consumptionMappingStore, checkEnableGate } from './consumptionMappingStore';
import { supplySyncStore } from '../sync/supplySyncStore';
import { consentStore } from '../consent/consentStore';
import { createConsumptionMappingSyncClient } from '../sync/syncClient';
import type { ConsumptionMappingRecord, MappingActivityType } from '../sync/syncTypes';
import type { ConsentType } from '../consent/types';

// ─── Props ────────────────────────────────────────────────────────────────────

export interface AutoDecrementSettingsScreenProps {
  tokenStorage: TokenStorage;
  apiBaseUrl: string;
  /** Called when the user presses the back button. */
  onBack?: () => void;
  /** Called to navigate to sub-unit setup for an item (SD-9: pass id only). */
  onNavigateSubUnitSetup?: (supplyItemId: string) => void;
  /** Called to open item picker for linking. */
  onNavigateItemPicker?: (activityType: MappingActivityType) => void;
  /** Called to navigate to consent flow. */
  onNavigateConsent?: (consentType: ConsentType) => void;
  /**
   * Optional navigation object (subset of React Navigation's prop), used ONLY
   * to subscribe to the 'focus' event (bug fix — see forceRerender-on-focus
   * effect below). Screen stays hook-minimal/testable-as-plain-function:
   * omit this prop and the screen behaves exactly as before (no subscription).
   */
  navigation?: { addListener: (event: 'focus', cb: () => void) => () => void };
}

// ─── Types ────────────────────────────────────────────────────────────────────

interface ActivitySection {
  activityType: MappingActivityType;
  labelKey: string;
  requiredConsents: ConsentType[];
}

// ─── Constants ────────────────────────────────────────────────────────────────

/**
 * Fixed list of auto-decrement-capable activity types.
 * Always shown (even if no mappings) — never a blank screen (spec §1.1).
 * Order: care activities first, formula last (FW-1 separation).
 */
const ACTIVITY_SECTIONS: ActivitySection[] = [
  {
    activityType: 'diaper_change',
    labelKey: 'autoDecrement.activity.diaperChange',
    requiredConsents: ['general_health'],
  },
  {
    activityType: 'feeding_formula',
    labelKey: 'autoDecrement.activity.formulaFeed',
    requiredConsents: ['infant_feeding', 'general_health'],
  },
  {
    activityType: 'bathing',
    labelKey: 'autoDecrement.activity.bathing',
    requiredConsents: ['general_health'],
  },
];

// ─── Helpers ──────────────────────────────────────────────────────────────────

function hasAllConsents(consents: ConsentType[]): boolean {
  return consents.every((c) => consentStore.isGranted(c));
}

/**
 * Fire-and-forget background push of queued mutations.
 * Errors are swallowed — mutations remain in the queue for the next sync cycle.
 * K-8: NEVER log health data, item names, or quantity values.
 */
function backgroundPush(props: AutoDecrementSettingsScreenProps): void {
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
 * Stateless (hook-free) screen that renders current store state synchronously.
 *
 * Offline-first: the in-memory store always holds the latest local data. No
 * loading spinner needed. Mutations write to the store synchronously and enqueue
 * a background push. Re-render after mutations is triggered by the caller (e.g.
 * navigator re-mounts on back-and-forward, or parent passes a refreshKey prop).
 *
 * ALL section content is inlined (no helper sub-components) so that unit tests
 * calling the component as a plain function can traverse the full element tree.
 * Interactive mutation / re-render tests use RNTL (navigation test suite, Commit 11).
 *
 * A11y (containment rule):
 *   - Section header = <Text> sibling ONLY — never a wrapper with accessible={true}
 *     around an interactive child (containment rule).
 *   - Toggle = <Switch> sibling of the item label, NEVER inside accessible={true}.
 *   - All interactive controls ≥ 48dp hit target.
 *
 * FW-1: only i18n keys and verbatim item names are rendered — zero hardcoded copy.
 */
export function AutoDecrementSettingsScreen(
  props: AutoDecrementSettingsScreenProps,
): React.JSX.Element {
  const {
    onBack,
    onNavigateSubUnitSetup,
    onNavigateItemPicker,
    onNavigateConsent,
    navigation,
  } = props;

  // useT is mocked as a plain function in unit tests — safe to call here.
  // In production it reads from React context (the reconciler calls this normally).
  const { t } = useT();
  const { t: theme } = useTheme();
  const styles = makeStyles(theme);

  // Re-render tick — bumped after every store mutation (toggle/unlink) so the
  // screen re-reads the in-memory store and reflects the new state. Without
  // this, handleToggle/handleUnlink write to the store but nothing tells React
  // to re-render, so the Switch never visually flips and unlinked rows never
  // disappear (review fix — mutation-without-re-render bug).
  const [, forceRerender] = useState(0);

  /**
   * Bug fix (owner report "ไม่สามารถเชื่อมต่อของใช้ได้" — can't link supplies):
   * this screen reads consumptionMappingStore.getAll() synchronously at render
   * time (offline-first, no loading state). Navigating to SupplyItemPickerScreen,
   * picking an item (enqueueCreate), then goBack() does NOT remount this screen
   * — React Navigation keeps prior screens mounted. With no focus subscription,
   * this screen never re-ran, so the newly linked item never appeared, even
   * though the store write succeeded. Subscribing to 'focus' and bumping the
   * same forceRerender tick used by toggle/unlink fixes this at the root.
   * Optional-navigation-prop keeps the screen testable as a plain function
   * (existing unit tests omit `navigation` and are unaffected).
   */
  useEffect(() => {
    if (!navigation) return;
    const unsubscribe = navigation.addListener('focus', () => {
      forceRerender((n) => n + 1);
    });
    return unsubscribe;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [navigation]);

  // Synchronous reads — in-memory store is always populated from local DB.
  // No loading state: offline-first means data is always available locally.
  const mappings = consumptionMappingStore.getAll();

  // ── Handlers ──

  function handleToggle(mapping: ConsumptionMappingRecord, enabled: boolean): void {
    // CONSENT-1: guard enabling with live consent check (INV-ASD-1/3).
    // When enabled=true, verify all required consents for this activity type are
    // currently granted BEFORE enqueuing. Never enqueue enabled=true under a
    // missing consent — that would write a mapping-enabled state that would skip
    // the engine's gate on the next trigger, silently bypassing the consent check.
    if (enabled) {
      const section = ACTIVITY_SECTIONS.find((s) => s.activityType === mapping.activityType);
      if (section && !hasAllConsents(section.requiredConsents)) {
        // Bug A fix: consent is missing (e.g. revoked, or a stale sync record
        // between render and tap). The old code silently `return`ed here — the
        // controlled <Switch value={mapping.enabled}> just bounced back to OFF
        // with zero feedback, so the mother had no idea why enabling failed.
        // The gate itself is UNCHANGED (still never enqueues enabled:true
        // without consent) — this only adds non-silent routing to the consent
        // flow, mirroring MedicationPlanFormSheet's consentNudge → onManageConsents
        // pattern. Route to the first missing required consent so the mother
        // can actually grant it and come back to enable the toggle.
        const missing = section.requiredConsents.find((c) => !consentStore.isGranted(c));
        onNavigateConsent?.(missing ?? section.requiredConsents[0]!);
        return;
      }

      // D-4 steer-to-pack gate (dead-prop bug fix): checkEnableGate requires the
      // linked item's usesPerContainer >= 2. Previously this screen never
      // re-checked the gate before enqueueing — the ONLY enforcement was the
      // decrementTriggerEngine backstop, which silently skips ineligible
      // mappings at trigger time. The mother saw the toggle "not work" with
      // zero explanation. Mirrors the CONSENT-1 pattern above: re-check live,
      // never enqueue enabled:true under a failing gate, and route (non-silent)
      // to SubUnitSetup so she can actually set the pack size and come back.
      const linkedItemForGate = mapping.supplyItemId
        ? supplySyncStore.getSupplyItem(mapping.supplyItemId)
        : undefined;
      const gateOk = checkEnableGate({
        supplyItemId: mapping.supplyItemId,
        usesPerContainer: linkedItemForGate?.usesPerContainer,
      });
      if (!gateOk) {
        if (mapping.supplyItemId) {
          onNavigateSubUnitSetup?.(mapping.supplyItemId);
        }
        return;
      }
    }
    const updated: ConsumptionMappingRecord = {
      ...mapping,
      enabled,
      version: mapping.version + 1,
      updatedAt: new Date().toISOString(),
    };
    consumptionMappingStore.enqueueUpdate(updated);
    backgroundPush(props);
    // Re-render so the Switch reflects the new store state immediately.
    forceRerender((n) => n + 1);
  }

  function handleUnlink(mapping: ConsumptionMappingRecord): void {
    consumptionMappingStore.enqueueDelete(mapping.id);
    backgroundPush(props);
    // Re-render so the unlinked row disappears immediately.
    forceRerender((n) => n + 1);
  }

  // ── Render ──

  return (
    // Bug fix (owner report "ไม่เว้นที่ไว้ให้ footer"): plain View gave no
    // bottom safe-area space, so the last section's content sat under/flush
    // against the iOS home indicator. SafeAreaView edges=['bottom'] matched
    // SettingsScreen's convention — but SettingsScreen is a TAB ROOT screen
    // already nested inside BottomTabNavigator's own top-inset-owning
    // SafeAreaView, so it only needs 'bottom' itself. AutoDecrementSettingsScreen
    // is a full-bleed PUSHED screen (own nav bar, no shared wrapper) — the
    // correct reference is CalendarSyncSettingsScreen (the same kind of pushed
    // settings sub-screen), which uses edges={['top', 'bottom']}. Without 'top'
    // here, the nav bar/back button render flush against the iOS status
    // bar/notch (root-cause of the "jammed at the top" bug across this
    // screen's sub-menus).
    <SafeAreaView style={styles.root} edges={['top', 'bottom']} testID="autodecrement-settings-screen">
      {/* Nav bar */}
      <View style={styles.navBar}>
        <BackButton
          testID="autodecrement-back-btn"
          onPress={onBack ?? (() => {})}
          accessibilityLabel={t('autoDecrement.backToSupplies')}
        />
        <Text style={styles.navTitle} role="heading" aria-level={1}>
          {t('autoDecrement.navTitle')}
        </Text>
      </View>

      {/* Always show all 3 activity sections (offline-first — never blank screen §1.1) */}
      <ScrollView contentContainerStyle={styles.scrollContent}>
        {ACTIVITY_SECTIONS.map((section) => {
          const consentGranted = hasAllConsents(section.requiredConsents);
          const sectionMappings = mappings.filter(
            (m) => m.activityType === section.activityType,
          );

          return (
            <View key={section.activityType} style={styles.section}>
              {/*
               * Section header — <Text> sibling ONLY; never wraps toggles.
               * (containment rule: accessible={true} on a View collapses subtree on iOS)
               */}
              <Text
                style={styles.sectionTitle}
                role="heading"
                aria-level={2}
              >
                {t(section.labelKey as Parameters<typeof t>[0])}
              </Text>

              {/* Consent-gated advisory — shown when any required consent is missing */}
              {!consentGranted && (
                <View style={styles.consentAdvisory}>
                  <Text style={styles.advisoryText}>
                    {t('autoDecrement.advisory.consentRequired')}
                  </Text>
                  {onNavigateConsent && (
                    <TouchableOpacity
                      testID={`autodecrement-consent-cta-${section.activityType}`}
                      style={styles.advisoryLink}
                      onPress={() => onNavigateConsent(section.requiredConsents[0]!)}
                      accessibilityRole="button"
                      accessibilityLabel={t('autoDecrement.advisory.consentCta')}
                    >
                      <Text style={styles.advisoryLinkText}>
                        {t('autoDecrement.advisory.consentCta')}
                      </Text>
                    </TouchableOpacity>
                  )}
                </View>
              )}

              {/* Mapped items — only shown when consent is granted */}
              {consentGranted && sectionMappings.map((mapping) => {
                // Resolve the verbatim item name from the supply store — mapping.supplyItemId
                // is only a UUID FK (INV-ASD-9 soft ref) and must never be rendered directly.
                // Fall back gracefully to the "not linked" copy if the item cannot be found
                // (e.g. deleted elsewhere, or the store hasn't pulled it yet).
                const linkedItem = mapping.supplyItemId
                  ? supplySyncStore.getSupplyItem(mapping.supplyItemId)
                  : undefined;
                const itemDisplayName =
                  linkedItem?.name ?? t('autoDecrement.advisory.noItemLinked');

                // Pack-size (usesPerContainer) display for the affordance below —
                // dead-prop bug fix (D-4): the mother needs to SEE the current
                // pack size and have a way to open SubUnitSetup to change it.
                const usesPerContainer = linkedItem?.usesPerContainer;
                // Display state MUST match the D-4 enable-gate (checkEnableGate
                // requires >= 2). A pack size of 1 (or null) is NOT a valid pack,
                // so it reads as "not set" — otherwise "จำนวนต่อแพ็ก: 1" would look
                // configured while the toggle still bounces to SubUnitSetup
                // (design/mobile-reviewer: state/gate mismatch at ===1).
                const packSizeText =
                  usesPerContainer != null && usesPerContainer >= 2
                    ? `${t('autoDecrement.packSize.label')} ${usesPerContainer}`
                    : t('autoDecrement.packSize.notSet');

                return (
                <React.Fragment key={mapping.id}>
                <View style={styles.mappingRow}>
                  {/* Verbatim item name — FW-1 ✓: no brand copy, just the supply item name */}
                  <Text style={styles.itemName} numberOfLines={1}>
                    {itemDisplayName}
                  </Text>

                  {/* Unit label */}
                  <Text style={styles.unitLabel}>
                    {section.activityType === 'feeding_formula'
                      ? t('autoDecrement.unit.meal')
                      : section.activityType === 'diaper_change'
                        ? t('autoDecrement.unit.piece')
                        : t('autoDecrement.unit.time')}
                  </Text>

                  {/*
                   * Toggle — SIBLING of the label, NEVER wrapped in accessible={true}.
                   * Containment rule: accessible={true} on the row View would collapse
                   * the Switch into the View's a11y element, making it untappable on iOS.
                   */}
                  <Switch
                    testID={`autodecrement-toggle-${mapping.id}`}
                    value={mapping.enabled}
                    onValueChange={(val) => handleToggle(mapping, val)}
                    accessibilityRole="switch"
                    accessibilityLabel={t('autoDecrement.toggle.a11yLabel')}
                    accessibilityState={{ checked: mapping.enabled }}
                    trackColor={{
                      false: theme.color.surface.divider,
                      true: theme.color.accent.interactive,
                    }}
                  />

                  {/* Unlink button */}
                  <TouchableOpacity
                    style={styles.unlinkBtn}
                    onPress={() => handleUnlink(mapping)}
                    accessibilityRole="button"
                    accessibilityLabel={t('autoDecrement.unlinkItem.a11yLabel')}
                    hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                  >
                    <CloseIcon color={theme.color.text.primary} size={17} />
                  </TouchableOpacity>
                </View>

                {/*
                 * Pack-size ("set usesPerContainer") affordance — dead-prop bug fix.
                 * Own row, sibling of mappingRow (containment rule: not wrapped in
                 * accessible={true}). This is the ONLY control that can open
                 * SubUnitSetupScreen for this mapping's linked item — without it,
                 * usesPerContainer could never be set and the D-4 enable-gate
                 * (checkEnableGate, >= 2) could never pass, making the toggle
                 * permanently inert (owner report "ระบุจำนวนไม่ได้").
                 */}
                <TouchableOpacity
                  key={`${mapping.id}-subunit-setup`}
                  testID={`autodecrement-subunit-setup-${mapping.id}`}
                  style={styles.packSizeRow}
                  onPress={() => {
                    if (mapping.supplyItemId) {
                      onNavigateSubUnitSetup?.(mapping.supplyItemId);
                    }
                  }}
                  accessibilityRole="button"
                  accessibilityLabel={`${t('autoDecrement.packSize.a11yLabel')} ${itemDisplayName} ${packSizeText}`}
                >
                  <Text style={styles.packSizeText}>{packSizeText}</Text>
                  {/* decorative — hidden from SR (the row's own a11yLabel carries the meaning) */}
                  <Text style={styles.packSizeChevron} aria-hidden>{'›'}</Text>
                </TouchableOpacity>
                </React.Fragment>
                );
              })}

              {/* "Link an item" affordance — always shown when consent is granted (§1.1) */}
              {consentGranted && (
                <TouchableOpacity
                  style={styles.linkBtn}
                  onPress={() => onNavigateItemPicker?.(section.activityType)}
                  accessibilityRole="button"
                  accessibilityLabel={t('autoDecrement.linkItem')}
                >
                  <Text style={styles.linkBtnText}>
                    {t('autoDecrement.linkItem')}
                  </Text>
                </TouchableOpacity>
              )}
            </View>
          );
        })}
      </ScrollView>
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
  navTitle: {
    flex: 1,
    color: t.color.text.heading,
    fontSize: t.type.heading2.size,
    lineHeight: t.type.heading2.lineHeight,
    fontWeight: t.type.heading2.fontWeight,
    fontFamily: t.type.heading2.fontFamily,
  },
  scrollContent: {
    paddingVertical: t.spacing[4],
  },
  section: {
    marginHorizontal: t.spacing[4],
    marginBottom: t.spacing[6],
    backgroundColor: t.color.surface.base,
    borderRadius: t.radius.md,
    padding: t.spacing[4],
    borderWidth: 1,
    borderColor: t.color.surface.divider,
  },
  sectionTitle: {
    color: t.color.text.botanical,
    fontSize: t.type.heading2.size,
    lineHeight: t.type.heading2.lineHeight,
    fontWeight: t.type.heading2.fontWeight,
    fontFamily: t.type.heading2.fontFamily,
    marginBottom: t.spacing[3],
  },
  consentAdvisory: {
    backgroundColor: t.color.surface.wash.amber,
    borderRadius: t.radius.sm,
    padding: t.spacing[3],
    marginBottom: t.spacing[3],
  },
  advisoryText: {
    color: t.color.text.heading,
    fontSize: t.type.body.size,
    lineHeight: t.type.body.lineHeight,
    fontFamily: t.type.body.fontFamily,
  },
  advisoryLink: {
    marginTop: t.spacing[2],
    minHeight: 48,
    justifyContent: 'center',
  },
  advisoryLinkText: {
    color: t.color.accent.interactive,
    fontSize: t.type.label.size,
    lineHeight: t.type.label.lineHeight,
    fontFamily: t.type.label.fontFamily,
    fontWeight: t.type.label.fontWeight,
  },
  mappingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: t.spacing[3],
    borderBottomWidth: 1,
    borderBottomColor: t.color.surface.divider,
    gap: t.spacing[2],
  },
  itemName: {
    flex: 1,
    color: t.color.text.heading,
    fontSize: t.type.bodyLarge.size,
    lineHeight: t.type.bodyLarge.lineHeight,
    fontFamily: t.type.bodyLarge.fontFamily,
  },
  // Pack-size ("set usesPerContainer") affordance row — dead-prop bug fix.
  // Own row (sibling of mappingRow), min 48dp hit target, no accessible={true}
  // wrapper (containment rule — this row IS the interactive element itself).
  packSizeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 48,
    paddingVertical: t.spacing[2],
    paddingHorizontal: t.spacing[1],
    borderBottomWidth: 1,
    borderBottomColor: t.color.surface.divider,
  },
  packSizeText: {
    color: t.color.text.primary,
    fontSize: t.type.body.size,
    lineHeight: t.type.body.lineHeight,
    fontFamily: t.type.body.fontFamily,
  },
  packSizeChevron: {
    color: t.color.text.secondary,
    fontSize: t.type.bodyLarge.size,
    lineHeight: t.type.bodyLarge.lineHeight,
    fontFamily: t.type.bodyLarge.fontFamily,
  },
  unitLabel: {
    color: t.color.text.primary,
    fontSize: t.type.caption.size,
    lineHeight: t.type.caption.lineHeight,
    fontFamily: t.type.caption.fontFamily,
  },
  unlinkBtn: {
    minWidth: 48,
    minHeight: 48,
    justifyContent: 'center',
    alignItems: 'center',
  },
  linkBtn: {
    marginTop: t.spacing[3],
    minHeight: 48,
    justifyContent: 'center',
  },
  linkBtnText: {
    color: t.color.accent.interactive,
    fontSize: t.type.label.size,
    lineHeight: t.type.label.lineHeight,
    fontFamily: t.type.label.fontFamily,
    fontWeight: t.type.label.fontWeight,
  },
});
}
