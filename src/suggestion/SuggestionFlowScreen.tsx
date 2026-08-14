/**
 * SuggestionFlowScreen — "สิ่งที่น่าติดตามช่วงนี้" (Worth tracking this stage)
 *
 * Implements suggestion-flow-ui.md §1 full screen:
 * - Stage context strip (gestational week + stage)
 * - List of suggestion cards — one card per offerable suggestion
 * - Each card: capture-type glyph + title + reason + evidence ribbon
 * - Three actions per card: Start · Snooze (menu 3/7/14d) · Not for me
 * - Empty state when all suggestions handled or lifecycle = ended
 * - Persistent "not medical advice" footer (US-11)
 * - Dismissed list accessible from empty state (§3.1)
 *
 * States: list (populated) | empty / all-handled | loading (rare, sub-100ms)
 *
 * Data: local-first (B5). All Start/Snooze/Dismiss writes go to the local
 * suggestionStore (persisted via durable storage). Cards animate out on action.
 * The engine is re-run locally after each action — no network wait.
 *
 * Design tokens: design-system.md §1–§5 (rose/50 card surfaces, ink text,
 * evidence ribbon caption style, radius/lg cards, elev/1).
 *
 * Security: no health values logged, no tokens in props.
 *
 * testIDs:
 *   suggestion-flow-screen
 *   suggestion-card-{key}
 *   suggestion-card-start-{key}
 *   suggestion-card-snooze-{key}
 *   suggestion-card-dismiss-{key}
 *   suggestion-flow-empty
 *   suggestion-flow-back
 */

import React, { useState, useCallback } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  ScrollView,
  StyleSheet,
  Alert,
  Platform,
} from 'react-native';

import { getOfferable } from './suggestionEngine';
import { suggestionStore } from './suggestionStore';
import { SUGGESTION_CATALOG } from './suggestionCatalog';
import type { OfferableSuggestion, SuggestionKey, SuggestionCatalogEntry, AncFormPrefill } from './types';
import type { Stage } from '../pregnancy/gestationalAge';
import type { Lifecycle } from '../pregnancy/types';
import { useT } from '../i18n/LanguageContext';
import { useTheme, type ThemeTokens } from '../theme/ThemeContext';
import { buildAncStartPayload } from './ancHandleStart';
import { ANC_PREFILL_DATE, ANC_CATALOG_COPY } from './ancConfig';
import { getCategoryIcon } from './categoryIcon';
import { showPregnancyContent } from '../pregnancy/pregnancyContentGate';

// ─── Props ────────────────────────────────────────────────────────────────────

export interface SuggestionFlowScreenProps {
  /** Current lifecycle — used to filter suggestions. */
  lifecycle: Lifecycle;
  /**
   * C-1.1 (stop-pregnancy-tracking-change-spec.md §0.1 / AC-STOP-9c): whether
   * general_health consent is currently granted. When lifecycle='pregnant'
   * but this is false, the suggestion list must be suppressed exactly like
   * lifecycle='ended' — an independent trigger, raw/null-preserving (never
   * defaulted to true by the caller). Optional for backward-compat with
   * postpartum-only callers that never show pregnancy suggestions anyway.
   */
  generalHealthConsented?: boolean;
  /** Current trimester stage (T1/T2/T3); null when postpartum. */
  stage: Stage | null;
  /** Current gestational week (only meaningful when pregnant). */
  gestationalWeek: number;
  /**
   * Estimated due date (EDD) as 'YYYY-MM-DD'.
   * Required for the ANC cadence suggestion offerable predicate (§1.3 item 1).
   * Optional for screens that do not use the ANC suggestion.
   */
  edd?: string | null;
  /**
   * True when the caller has determined that at least one non-done
   * appointment/anc_visit exists in [today, nextTargetDate + WINDOW].
   * Passed through to the SuggestionContext for the ANC offerable predicate
   * (§1.3 item 4). Optional for backward-compat.
   */
  upcomingApptInWindow?: boolean;
  /** Navigate back. */
  onBack: () => void;
  /** Navigate to KickCountHome (for kick_count suggestions). */
  onKickCount?: () => void;
  /** Navigate to SuppliesScreen (for supplies suggestions). */
  onSupplies?: () => void;
  /** Navigate to CalendarScreen (for appointment/medication suggestions). */
  onCalendar?: () => void;
  /**
   * Called when the ANC suggestion Start tap opens the pre-filled
   * AppointmentFormScreen. The caller is responsible for rendering it.
   * Receives the prefill payload for the form.
   */
  onAncStart?: (prefill: AncFormPrefill) => void;
}

// ─── Capture-type icon — shared helper (categoryIcon.tsx) ────────────────────

// ─── Evidence glyph (shape + text — not colour alone; design-system §2.1) ────

const EVIDENCE_GLYPHS: Record<string, string> = {
  HIGH:     '●', // filled dot
  STRONG:   '◑', // half dot
  MODERATE: '○', // open dot
};

// ─── Snooze days ─────────────────────────────────────────────────────────────

const SNOOZE_OPTIONS = [3, 7, 14] as const;
type SnoozeDays = (typeof SNOOZE_OPTIONS)[number];

// ─── Suggestion card ──────────────────────────────────────────────────────────

function SuggestionCard({
  suggestion,
  onStart,
  onSnooze,
  onDismiss,
}: {
  suggestion: OfferableSuggestion;
  onStart: (key: SuggestionKey) => void;
  onSnooze: (key: SuggestionKey, days: SnoozeDays) => void;
  onDismiss: (key: SuggestionKey) => void;
}): React.JSX.Element {
  const { t, locale } = useT();
  const { t: theme } = useTheme();
  const cardStyles = makeCardStyles(theme);
  const { key, captureTarget, evidenceStrength, source } = suggestion;

  // ── ANC cadence card branch (FIX1 + FIX3) ──────────────────────────────────
  // The ANC card uses approved doctor-signed copy from ANC_CATALOG_COPY instead
  // of generic i18n keys (INV-A5). It also suppresses the unapproved reason
  // line (FIX3 / INV-A5) and renders the inline disclaimer + source ribbon (FIX1).
  const isAnc = key === 'anc_next_checkup';
  const isLocaleEn = locale === 'en';

  const titleKey = `suggestion.${key}.title` as Parameters<typeof t>[0];
  const evidenceKey = `suggestion.evidence.${evidenceStrength}` as Parameters<typeof t>[0];

  // For ANC, title comes from signed ANC_CATALOG_COPY (INV-A5);
  // for other keys, from the generic i18n catalog.
  const title = isAnc
    ? (isLocaleEn ? ANC_CATALOG_COPY.title.en : ANC_CATALOG_COPY.title.th)
    : t(titleKey);

  // FIX3: The ANC reason string ("การฝากครรภ์ตามนัด...") is NOT in the approved
  // §3.4 copy set — do NOT render it (rely on headline + disclaimer + ribbon).
  // For other keys, render the reason normally.
  const reasonKey = `suggestion.${key}.reason` as Parameters<typeof t>[0];
  const reason = isAnc ? null : t(reasonKey);

  // ANC disclaimer (INV-A6 — always-on, 100% visible, NEVER truncated)
  const ancDisclaimer = isAnc
    ? (isLocaleEn ? ANC_CATALOG_COPY.cardDisclaimer.en : ANC_CATALOG_COPY.cardDisclaimer.th)
    : null;

  // ANC source ribbon replaces the generic evidence ribbon (design-system §2.3)
  const ancSourceRibbon = isAnc
    ? (isLocaleEn ? ANC_CATALOG_COPY.sourceRibbon.en : ANC_CATALOG_COPY.sourceRibbon.th)
    : null;

  const evidenceLabel = t(evidenceKey);
  const sourcePrefix = t('suggestion.source.prefix');
  const evidenceGlyph = EVIDENCE_GLYPHS[evidenceStrength] ?? '○';
  const CaptureIcon = getCategoryIcon(captureTarget);
  const captureTypeA11y = t(`suggestion.captureType.${captureTarget}` as Parameters<typeof t>[0]);

  const startLabel = t('suggestion.action.start');
  const snoozeLabel = t('suggestion.action.snooze');
  const dismissLabel = t('suggestion.action.dismiss');
  const snoozeTitle = t('suggestion.action.snoozeTitle');
  const snooze3Label = t('suggestion.action.snooze3d');
  const snooze7Label = t('suggestion.action.snooze7d');
  const snooze14Label = t('suggestion.action.snooze14d');
  const cancelLabel = t('suggestion.action.snoozeCancel');

  // FIX1: For ANC, accessibilityLabel includes the full disclaimer + source ribbon
  // (screen-reader parity — INV-A6; disclaimer must not be skippable).
  const cardA11y = isAnc
    ? `Suggestion: ${title}. ${ancDisclaimer ?? ''}. ${ancSourceRibbon ?? ''}. Actions: ${startLabel}, ${snoozeLabel}, ${dismissLabel}.`
    : `Suggestion: ${title}. Reason: ${reason ?? ''}. ${evidenceLabel}. ${t('suggestion.banner.notMedicalAdvice')}. Actions: ${startLabel}, ${snoozeLabel}, ${dismissLabel}.`;

  function handleSnooze() {
    const options = [
      { text: snooze3Label, onPress: () => onSnooze(key, 3) },
      { text: snooze7Label, onPress: () => onSnooze(key, 7) },
      { text: snooze14Label, onPress: () => onSnooze(key, 14) },
      { text: cancelLabel, style: 'cancel' as const },
    ];
    Alert.alert(snoozeTitle, undefined, options, { cancelable: true });
  }

  // FIX (invisible accent bar): borderLeftColor was theme.color.surface.wash.amber
  // (amber-100 #FDF0D5, a very pale wash) against the card's own ivory-200
  // background — effectively invisible. Now uses the same visible
  // roselle/jade 3dp-equivalent accent convention as AccentRow.tsx
  // (theme.list.row.accentBar.pregnancy / .health), keyed by captureTarget so
  // kick-count/self-log read as "pregnancy" rows and appointment/medication/
  // supplies read as "health" rows.
  const accentBarColor =
    captureTarget === 'kick_count' || captureTarget === 'self_log'
      ? theme.list.row.accentBar.pregnancy   // roselle-500 #B85C78
      : theme.list.row.accentBar.health;     // jade-800 #2F5042

  return (
    <View
      testID={`suggestion-card-${key}`}
      style={[cardStyles.card, { borderLeftColor: accentBarColor }]}
      accessible={true}
      accessibilityLabel={cardA11y}
      accessibilityRole="none"
    >
      {/* Title row */}
      <View style={cardStyles.titleRow}>
        <View style={cardStyles.glyphIcon} accessibilityElementsHidden={true}>
          <CaptureIcon color={theme.color.text.heading} size={18} />
        </View>
        <Text style={cardStyles.title} accessibilityElementsHidden={true} numberOfLines={2}>
          {title}
        </Text>
      </View>

      {/* FIX3: Reason text — NOT rendered for ANC key (INV-A5: unapproved copy).
          Rendered normally for all other suggestion keys. */}
      {reason ? (
        <Text style={cardStyles.reason} accessibilityElementsHidden={true}>
          {reason}
        </Text>
      ) : null}

      {/* FIX1: ANC inline disclaimer (INV-A6 — always-on, 100% visible, never truncated,
          never behind a "read more"). Renders between headline and source ribbon.
          Only shown for the ANC cadence card. */}
      {ancDisclaimer ? (
        <Text
          testID={`suggestion-card-anc-disclaimer-${key}`}
          style={cardStyles.ancDisclaimer}
          accessibilityElementsHidden={true}
        >
          {ancDisclaimer}
        </Text>
      ) : null}

      {/* FIX1: ANC source ribbon replaces the generic evidence ribbon.
          For all other keys, the generic evidence ribbon renders as before. */}
      {isAnc && ancSourceRibbon ? (
        <View
          testID={`suggestion-card-anc-ribbon-${key}`}
          style={cardStyles.ribbon}
          accessibilityElementsHidden={true}
        >
          <Text style={cardStyles.ribbonText} numberOfLines={0}>
            {`${ancSourceRibbon} ›`}
          </Text>
        </View>
      ) : (
        <View style={cardStyles.ribbon} accessibilityElementsHidden={true}>
          <Text style={cardStyles.ribbonDot}>{evidenceGlyph}</Text>
          <Text style={cardStyles.ribbonText} numberOfLines={2}>
            {`${evidenceLabel} · ${sourcePrefix}${source} ›`}
          </Text>
        </View>
      )}

      {/* Three actions — §2.2: Start · Snooze · Not for me */}
      <View style={cardStyles.actions}>
        <TouchableOpacity
          testID={`suggestion-card-start-${key}`}
          style={cardStyles.startBtn}
          onPress={() => onStart(key)}
          accessibilityRole="button"
          accessibilityLabel={`${startLabel}: ${title} — ${captureTypeA11y}`}
          hitSlop={{ top: 4, bottom: 4, left: 4, right: 4 }}
        >
          <Text style={cardStyles.startBtnText}>{startLabel}</Text>
        </TouchableOpacity>

        <TouchableOpacity
          testID={`suggestion-card-snooze-${key}`}
          style={cardStyles.snoozeBtn}
          onPress={handleSnooze}
          accessibilityRole="button"
          accessibilityLabel={`${snoozeLabel}: ${title}`}
          hitSlop={{ top: 4, bottom: 4, left: 4, right: 4 }}
        >
          <Text style={cardStyles.snoozeBtnText}>{`${snoozeLabel} ▾`}</Text>
        </TouchableOpacity>

        <TouchableOpacity
          testID={`suggestion-card-dismiss-${key}`}
          style={cardStyles.dismissBtn}
          onPress={() => onDismiss(key)}
          accessibilityRole="button"
          accessibilityLabel={`${dismissLabel}: ${title}`}
          hitSlop={{ top: 4, bottom: 4, left: 4, right: 4 }}
        >
          <Text style={cardStyles.dismissBtnText}>{dismissLabel}</Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}

function makeCardStyles(t: ThemeTokens) {
  return StyleSheet.create({
  card: {
    backgroundColor: t.color.surface.subtle,
    borderRadius: t.radius.lg,
    borderWidth: 1,
    borderColor: t.color.surface.divider,
    padding: 16,
    gap: 10,
    ...t.elev[1],
    // borderLeftWidth/Color: base values here; borderLeftColor is overridden
    // per-card above (accentBarColor) to a visible roselle/jade tone — the
    // previous amber-100 wash default was invisible against the card bg.
    borderLeftWidth: t.list.row.accentBar.width, // 3dp — matches AccentRow
    borderLeftColor: t.list.row.accentBar.health, // jade-800 fallback
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
  },
  glyphIcon: {
    marginTop: 4, // aligns 18dp icon with the title's first line (bodyLarge lineHeight)
  },
  title: {
    flex: 1,
    fontFamily: t.type.label.fontFamily,
    fontSize: t.type.bodyLarge.size,
    lineHeight: t.type.bodyLarge.lineHeight,
    color: t.color.text.heading,
  },
  reason: {
    fontFamily: t.type.body.fontFamily,
    fontSize: t.type.body.size,
    lineHeight: t.type.body.lineHeight,
    color: t.color.text.primary,
  },
  // ANC inline disclaimer (INV-A6 — always-on, NEVER truncated)
  ancDisclaimer: {
    fontFamily: t.type.caption.fontFamily,
    fontSize: t.type.caption.size,
    lineHeight: t.type.caption.lineHeight,
    color: t.color.text.primary,
    marginTop: 8,
  },
  ribbon: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 6,
    paddingTop: 4,
    borderTopWidth: 1,
    borderTopColor: t.color.surface.divider,
  },
  ribbonDot: {
    fontFamily: t.type.micro.fontFamily,
    fontSize: t.type.micro.size,
    lineHeight: t.type.caption.lineHeight,
    color: t.color.text.primary,
    flexShrink: 0,
  },
  ribbonText: {
    flex: 1,
    fontFamily: t.type.caption.fontFamily,
    fontSize: t.type.caption.size,
    lineHeight: t.type.caption.lineHeight,
    color: t.color.text.primary,
  },
  actions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexWrap: 'wrap',
  },
  // Touch-target rule: ≥48dp (was 40dp — FIXED across all three action buttons).
  startBtn: {
    minHeight: 48,
    paddingHorizontal: 20,
    paddingVertical: 8,
    backgroundColor: t.button.primary.bg,
    borderRadius: t.radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
    minWidth: 80,
  },
  startBtnText: {
    fontFamily: t.type.label.fontFamily,
    fontSize: t.type.body.size,
    color: t.color.text.onDark,
  },
  snoozeBtn: {
    minHeight: 48,
    paddingHorizontal: 14,
    paddingVertical: 8,
    backgroundColor: t.color.surface.subtle,
    borderWidth: 1.5,
    borderColor: t.color.surface.divider,
    borderRadius: t.radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
    minWidth: 72,
  },
  snoozeBtnText: {
    fontFamily: t.type.label.fontFamily,
    fontSize: t.type.caption.size,
    color: t.color.text.heading,
  },
  dismissBtn: {
    minHeight: 48,
    paddingHorizontal: 10,
    paddingVertical: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dismissBtnText: {
    fontFamily: t.type.caption.fontFamily,
    fontSize: t.type.caption.size,
    color: t.color.text.primary,
  },
});
}

// ─── Dismissed suggestions section (§3.1) ─────────────────────────────────────

function DismissedSection({
  entries,
  onReenable,
}: {
  entries: SuggestionCatalogEntry[];
  onReenable: (key: SuggestionKey) => void;
}): React.JSX.Element {
  const { t } = useT();
  const { t: theme } = useTheme();
  const dismissedStyles = makeDismissedStyles(theme);
  const reenableLabel = t('suggestion.action.reenable');
  const sectionTitle = t('suggestion.dismissed.title');

  return (
    <View style={dismissedStyles.container} testID="suggestion-dismissed-section">
      <Text style={dismissedStyles.sectionTitle}>{sectionTitle}</Text>
      {entries.map((entry) => {
        const titleKey = `suggestion.${entry.key}.title` as Parameters<typeof t>[0];
        const title = t(titleKey);
        const DismissedIcon = getCategoryIcon(entry.captureTarget);
        return (
          <View key={entry.key} style={dismissedStyles.row} testID={`suggestion-dismissed-${entry.key}`}>
            <View style={dismissedStyles.glyph} accessibilityElementsHidden={true}>
              <DismissedIcon color={theme.color.text.primary} size={16} />
            </View>
            <Text style={dismissedStyles.title} numberOfLines={2}>{title}</Text>
            <TouchableOpacity
              testID={`suggestion-reenable-${entry.key}`}
              style={dismissedStyles.reenableBtn}
              onPress={() => onReenable(entry.key)}
              accessibilityRole="button"
              accessibilityLabel={`${reenableLabel}: ${title}`}
            >
              <Text style={dismissedStyles.reenableBtnText}>{reenableLabel}</Text>
            </TouchableOpacity>
          </View>
        );
      })}
    </View>
  );
}

function makeDismissedStyles(t: ThemeTokens) {
  return StyleSheet.create({
  container: {
    gap: 8,
    paddingTop: 8,
  },
  sectionTitle: {
    fontFamily: t.type.label.fontFamily,
    fontSize: t.type.caption.size,
    lineHeight: t.type.caption.lineHeight,
    color: t.color.text.primary,
    marginBottom: 4,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: t.color.surface.subtle,
    borderRadius: t.radius.md,
    borderWidth: 1,
    borderColor: t.color.surface.divider,
    padding: 12,
  },
  glyph: {
    flexShrink: 0,
  },
  title: {
    flex: 1,
    fontFamily: t.type.caption.fontFamily,
    fontSize: t.type.caption.size,
    lineHeight: t.type.caption.lineHeight,
    color: t.color.text.primary,
  },
  reenableBtn: {
    height: 32,
    paddingHorizontal: 12,
    borderWidth: 1,
    borderColor: t.color.accent.identity,
    borderRadius: t.radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  reenableBtnText: {
    fontFamily: t.type.label.fontFamily,
    fontSize: t.type.caption.size,
    color: t.color.text.primary,
  },
});
}

// ─── Main screen ──────────────────────────────────────────────────────────────

export function SuggestionFlowScreen({
  lifecycle,
  stage,
  gestationalWeek,
  edd,
  upcomingApptInWindow,
  generalHealthConsented,
  onBack,
  onKickCount,
  onSupplies,
  onCalendar,
  onAncStart,
}: SuggestionFlowScreenProps): React.JSX.Element {
  const { t } = useT();
  const { t: theme } = useTheme();
  const styles = makeStyles(theme);

  // C-1.1 / AC-STOP-9c (Gate 3): pregnant + consent-missing suppresses the
  // suggestion list exactly like lifecycle='ended' — an independent trigger.
  // showPregnancyContent is raw/null-preserving: an omitted
  // generalHealthConsented prop (undefined) suppresses, never defaults to
  // permitting content (no `?? true`). Only 'pregnant' is ever downgraded to
  // 'ended' here — 'postpartum' already bypasses the pregnancy-content gate
  // entirely in the engine (suggestionEngine.ts filters by lifecycle, not by
  // this predicate, for the postpartum catalog).
  const engineLifecycle: Lifecycle =
    lifecycle === 'pregnant' &&
    !showPregnancyContent({ lifecycle, generalHealthConsented: generalHealthConsented === true })
      ? 'ended'
      : lifecycle;

  // Compute offerable list from engine each render (pure, fast, local)
  const [tick, setTick] = useState(0);
  const recompute = useCallback(() => setTick((n) => n + 1), []);

  // Toggle for the dismissed-suggestions section (spec §3.1 "View hidden")
  const [showDismissed, setShowDismissed] = useState(false);

  // void tick is used to trigger re-render; suppress lint
  void tick;

  // Dismissed entries — mapped from keys → catalog for the "View hidden" section.
  // Dismiss is always recoverable via this section (spec §3.1).
  // NOTE: an undo toast (suggestion.hidden.toast / suggestion.hidden.undo) is
  // deferred; recoverability is guaranteed by the "View hidden" affordance below.
  const dismissedKeys = suggestionStore.getDismissedKeys();
  const dismissedEntries: SuggestionCatalogEntry[] = SUGGESTION_CATALOG.filter(
    (entry) => (dismissedKeys as string[]).includes(entry.key),
  );

  const suggestions: OfferableSuggestion[] = getOfferable(
    { lifecycle: engineLifecycle, stage, gestationalWeek, now: new Date(), edd, upcomingApptInWindow },
    suggestionStore.getState(),
  );

  // ── Stage context strip ─────────────────────────────────────────────────
  let stageStrip = '';
  if (lifecycle === 'pregnant' && stage) {
    const stageName = t(`stage.${stage}` as 'stage.T1' | 'stage.T2' | 'stage.T3');
    stageStrip = `${stageName} · ${t('home.weekDisplay', { n: gestationalWeek })}`;
  } else if (lifecycle === 'postpartum') {
    stageStrip = t('home.postpartumStage', { n: 0 });
  }

  // ── Handlers ────────────────────────────────────────────────────────────

  function handleStart(key: SuggestionKey) {
    // ── ANC cadence branch-on-KEY (Surface 4) ──────────────────────────────
    // Branch on the specific key (NOT captureTarget) because the ANC cadence
    // suggestion needs a pre-filled appointment form rather than the generic
    // calendar screen. Only this key uses the re-arm mechanism + AncFormPrefill.
    if (key === 'anc_next_checkup') {
      const payload = buildAncStartPayload({
        edd,
        gestationalWeek,
        now: new Date(),
        ancPrefillDateEnabled: ANC_PREFILL_DATE,
      });
      if (payload) {
        // resurfacesAt encodes the round-quiet window (LOAD-BEARING T00:00 parse
        // in buildAncStartPayload — stores re-arm timestamp in LOCAL midnight).
        suggestionStore.start(key, payload.resurfacesAt);
        recompute();
        onAncStart?.(payload.prefill);
        return;
      }
      // Fallthrough when payload is null (edd missing, past last target):
      // behave like a generic appointment tap so the mother is not stranded.
    }

    // ── Generic path (all non-ANC keys + ANC fallthrough) ──────────────────
    suggestionStore.start(key);
    recompute();
    const entry = suggestions.find((s) => s.key === key);
    if (!entry) return;
    switch (entry.captureTarget) {
      case 'kick_count':
        onKickCount?.();
        break;
      case 'supplies':
        onSupplies?.();
        break;
      case 'appointment':
      case 'medication':
      case 'self_log':
        onCalendar?.();
        break;
    }
  }

  function handleSnooze(key: SuggestionKey, days: SnoozeDays) {
    suggestionStore.snooze(key, days);
    recompute();
  }

  function handleDismiss(key: SuggestionKey) {
    suggestionStore.dismiss(key);
    recompute();
  }

  function handleReenable(key: SuggestionKey) {
    suggestionStore.reenable(key);
    recompute();
  }

  // ── Render ───────────────────────────────────────────────────────────────

  return (
    <View testID="suggestion-flow-screen" style={styles.container}>
      {/* Header */}
      <View style={styles.header}>
        <TouchableOpacity
          testID="suggestion-flow-back"
          style={styles.backBtn}
          onPress={onBack}
          accessibilityRole="button"
          accessibilityLabel={t('general.back')}
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
        >
          <Text style={styles.backBtnText}>{'‹ '}{t('general.back')}</Text>
        </TouchableOpacity>
        <Text style={styles.navTitle}>{t('suggestion.screen.title')}</Text>
      </View>

      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.scrollContent}
      >
        {/* Stage context strip */}
        {stageStrip ? (
          <View style={styles.stageStrip}>
            <Text style={styles.stageStripText}>{stageStrip}</Text>
            <Text style={styles.offersSubline}>{t('suggestion.screen.offers')}</Text>
          </View>
        ) : null}

        {/* Suggestion cards / empty state */}
        {suggestions.length > 0 ? (
          suggestions.map((suggestion) => (
            <SuggestionCard
              key={suggestion.key}
              suggestion={suggestion}
              onStart={handleStart}
              onSnooze={handleSnooze}
              onDismiss={handleDismiss}
            />
          ))
        ) : (
          <View testID="suggestion-flow-empty" style={styles.emptyState}>
            <Text style={styles.emptyText}>{t('suggestion.screen.empty')}</Text>
            {dismissedEntries.length > 0 && (
              <TouchableOpacity
                testID="suggestion-flow-view-hidden"
                style={styles.viewHiddenBtn}
                onPress={() => setShowDismissed((prev) => !prev)}
                accessibilityRole="button"
                accessibilityLabel={t('suggestion.screen.viewHidden')}
              >
                <Text style={styles.viewHiddenText}>{t('suggestion.screen.viewHidden')}</Text>
              </TouchableOpacity>
            )}
          </View>
        )}

        {/* Dismissed suggestions section — §3.1 "View hidden" affordance.
            Visible when toggled from empty state OR from the inline link below
            when active suggestions exist. Re-enable restores → 'offered'. */}
        {dismissedEntries.length > 0 && suggestions.length > 0 && (
          <TouchableOpacity
            testID="suggestion-flow-view-hidden"
            style={styles.viewHiddenBtn}
            onPress={() => setShowDismissed((prev) => !prev)}
            accessibilityRole="button"
            accessibilityLabel={t('suggestion.screen.viewHidden')}
          >
            <Text style={styles.viewHiddenText}>{t('suggestion.screen.viewHidden')}</Text>
          </TouchableOpacity>
        )}

        {showDismissed && dismissedEntries.length > 0 && (
          <DismissedSection entries={dismissedEntries} onReenable={handleReenable} />
        )}
      </ScrollView>

      {/* Persistent "not medical advice" footer (US-11) */}
      <View style={styles.footer}>
        <Text style={styles.footerText}>{t('suggestion.screen.notMedicalAdvice')}</Text>
      </View>
    </View>
  );
}

// ─── Styles — ห้องแม่ Phase 2 B4: full semantic theme.* migration ────────────────

function makeStyles(t: ThemeTokens) {
  return StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: t.color.surface.base,
  },

  header: {
    paddingHorizontal: 24,
    paddingTop: Platform.OS === 'ios' ? 56 : 24,
    paddingBottom: 12,
    backgroundColor: t.color.surface.base,
    borderBottomWidth: 1,
    borderBottomColor: t.color.surface.divider,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  backBtn: {
    minHeight: 44,
    justifyContent: 'center',
  },
  backBtnText: {
    fontFamily: t.type.label.fontFamily,
    fontSize: t.type.body.size,
    color: t.color.text.primary,
  },
  navTitle: {
    flex: 1,
    fontFamily: t.type.label.fontFamily,
    fontSize: t.type.heading2.size,
    lineHeight: t.type.heading2.lineHeight,
    color: t.color.text.heading,
    textAlign: 'center',
    marginRight: 60,
  },

  scroll: {
    flex: 1,
  },
  scrollContent: {
    padding: 24,
    gap: 16,
  },

  stageStrip: {
    gap: 4,
  },
  stageStripText: {
    fontFamily: t.type.label.fontFamily,
    fontSize: t.type.body.size,
    lineHeight: t.type.body.lineHeight,
    color: t.color.text.primary,
  },
  offersSubline: {
    fontFamily: t.type.caption.fontFamily,
    fontSize: t.type.caption.size,
    lineHeight: t.type.caption.lineHeight,
    color: t.color.text.primary,
  },

  emptyState: {
    alignItems: 'center',
    paddingTop: 48,
    gap: 16,
  },
  emptyText: {
    fontFamily: t.type.body.fontFamily,
    fontSize: t.type.body.size,
    lineHeight: t.type.body.lineHeight,
    color: t.color.text.primary,
    textAlign: 'center',
  },
  viewHiddenBtn: {
    paddingVertical: 8,
    paddingHorizontal: 16,
  },
  viewHiddenText: {
    fontFamily: t.type.caption.fontFamily,
    fontSize: t.type.caption.size,
    color: t.color.text.primary,
    textDecorationLine: 'underline',
  },

  footer: {
    paddingHorizontal: 24,
    paddingVertical: 12,
    borderTopWidth: 1,
    borderTopColor: t.color.surface.divider,
    backgroundColor: t.color.surface.base,
  },
  footerText: {
    fontFamily: t.type.caption.fontFamily,
    fontSize: t.type.caption.size,
    lineHeight: t.type.caption.lineHeight,
    color: t.color.text.primary,
    textAlign: 'center',
  },
});
}
