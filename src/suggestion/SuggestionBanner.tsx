/**
 * SuggestionBanner — single light banner for HomeScreen.
 *
 * Implements design-system.md §5.3 "Banner — suggestion (single, light)":
 *   - soft rose/50 background card
 *   - sprout/new glyph + one-line headline
 *   - quiet "View all" affordance → routes to SuggestionFlowScreen
 *   - dismiss (X) button → removes the top suggestion from view
 *   - "not medical advice" footnote (US-11)
 *
 * Shows only when there is ≥1 offerable suggestion (AC-29).
 * At most ONE suggestion banner is shown (design-system §5.3).
 *
 * Priority on HomeScreen: consent nudge FIRST (compliance-critical),
 * suggestion banner SECOND (per CLAUDE.md coordination note).
 *
 * Props:
 *   topSuggestion — the first offerable suggestion (from suggestionEngine)
 *   onAction      — navigates to the capture-target screen for this suggestion
 *   onDismiss     — dismisses the top suggestion (updates local store)
 *   onViewAll     — (optional) navigates to SuggestionFlowScreen
 *
 * testIDs: "suggestion-banner", "suggestion-banner-action", "suggestion-banner-dismiss",
 *          "suggestion-banner-view-all"
 *
 * Security: renders no health values, no tokens. Only i18n strings + suggestion key.
 */

import React from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
} from 'react-native';
import type { OfferableSuggestion } from './types';
import { useT } from '../i18n/LanguageContext';
import { useTheme, type ThemeTokens } from '../theme/ThemeContext';
import { getCategoryIcon } from './categoryIcon';
import { CloseIcon } from '../icons/CloseIcon';

// Capture-type icon — shared helper (categoryIcon.tsx), consistent with
// SuggestionFlowScreen.tsx. Rendered inside a decorative disc
// (accessibilityElementsHidden).

// ─── Props ────────────────────────────────────────────────────────────────────

export interface SuggestionBannerProps {
  /** The top suggestion to display. When null/undefined the banner is hidden. */
  topSuggestion: OfferableSuggestion | null | undefined;
  /** Navigate to the relevant feature screen for this suggestion. */
  onAction: () => void;
  /** Dismiss this suggestion (marks as dismissed in the store). */
  onDismiss: () => void;
  /** Navigate to the full SuggestionFlowScreen (optional). */
  onViewAll?: () => void;
}

// ─── Component ────────────────────────────────────────────────────────────────

export function SuggestionBanner({
  topSuggestion,
  onAction,
  onDismiss,
  onViewAll,
}: SuggestionBannerProps): React.JSX.Element | null {
  const { t } = useT();
  const { t: theme } = useTheme();
  const styles = makeStyles(theme);

  if (!topSuggestion) return null;

  const CategoryIcon = getCategoryIcon(topSuggestion.captureTarget);
  const titleKey = `suggestion.${topSuggestion.key}.title` as Parameters<typeof t>[0];
  const title = t(titleKey);
  const headline = t('suggestion.banner.headline');
  const notMedicalAdvice = t('suggestion.banner.notMedicalAdvice');
  const viewAllLabel = t('suggestion.banner.view');
  const dismissA11y = t('suggestion.banner.dismissA11y');
  const captureTypeLabel = t(`suggestion.captureType.${topSuggestion.captureTarget}` as Parameters<typeof t>[0]);
  const startLabel = t('suggestion.action.start');

  const cardA11y = `${headline}. ${title}. ${captureTypeLabel}. ${notMedicalAdvice}.`;

  return (
    <View
      testID="suggestion-banner"
      style={styles.card}
      accessible={false}
    >
      {/* Top row: glyph disc + headline + dismiss button */}
      <View style={styles.topRow}>
        <View style={styles.glyphDisc} accessibilityElementsHidden={true}>
          <CategoryIcon color={theme.color.text.primary} size={18} />
        </View>

        <View style={styles.textCol}>
          <Text style={styles.headline} numberOfLines={1} accessibilityElementsHidden={true}>
            {headline}
          </Text>
          <Text style={styles.title} numberOfLines={2}>
            {title}
          </Text>
        </View>

        <TouchableOpacity
          testID="suggestion-banner-dismiss"
          style={styles.dismissBtn}
          onPress={onDismiss}
          accessibilityRole="button"
          accessibilityLabel={dismissA11y}
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
        >
          <CloseIcon color={theme.color.text.primary} size={14} />
        </TouchableOpacity>
      </View>

      {/* Action row */}
      <View style={styles.actionRow}>
        <TouchableOpacity
          testID="suggestion-banner-action"
          style={styles.startBtn}
          onPress={onAction}
          accessibilityRole="button"
          accessibilityLabel={cardA11y}
          hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
        >
          <Text style={styles.startBtnText}>{startLabel}</Text>
        </TouchableOpacity>

        {onViewAll && (
          <TouchableOpacity
            testID="suggestion-banner-view-all"
            style={styles.viewAllBtn}
            onPress={onViewAll}
            accessibilityRole="button"
            accessibilityLabel={viewAllLabel}
            hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
          >
            <Text style={styles.viewAllText}>{viewAllLabel}</Text>
          </TouchableOpacity>
        )}
      </View>

      {/* Not medical advice footnote (US-11) */}
      <Text style={styles.disclaimer}>{notMedicalAdvice}</Text>
    </View>
  );
}

// ─── Styles — ห้องแม่ Phase 2 B4: full semantic theme.* migration ────────────────
// Card surface: theme.color.surface.wash.amber (amber-100) per B4 spec.
// CTA: theme.button.primary.bg (amber-700). Border: theme.color.surface.divider.

function makeStyles(t: ThemeTokens) {
  return StyleSheet.create({
  // Amber-100 surface card (B4 reskin — was rose/50)
  card: {
    backgroundColor: t.color.surface.wash.amber,
    borderRadius: t.radius.lg,
    borderWidth: 1,
    borderColor: t.color.surface.divider,
    padding: 16,
    gap: 10,
    ...t.elev[1],
  },

  topRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
  },

  // Glyph disc — ivory-200 subtle surface
  glyphDisc: {
    width: 36,
    height: 36,
    borderRadius: t.radius.md,
    backgroundColor: t.color.surface.subtle,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
    marginTop: 2,
  },
  textCol: {
    flex: 1,
    gap: 2,
  },

  headline: {
    fontFamily: t.type.caption.fontFamily,
    fontSize: t.type.caption.size,
    lineHeight: t.type.caption.lineHeight,
    color: t.color.text.primary,
  },

  title: {
    fontFamily: t.type.label.fontFamily,
    fontSize: t.type.body.size,
    lineHeight: t.type.body.lineHeight,
    color: t.color.text.heading,
  },

  dismissBtn: {
    width: 28,
    height: 28,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
    marginTop: -2,
  },
  // Actions
  actionRow: {
    flexDirection: 'row',
    gap: 8,
    alignItems: 'center',
  },

  // Touch-target rule: ≥48dp (was 36dp — FIXED; hitSlop above adds a further
  // 6dp buffer on each edge, hitSlop is a pointer-buffer only, not a
  // substitute for the ≥48dp minimum box).
  startBtn: {
    minHeight: 48,
    paddingHorizontal: 16,
    paddingVertical: 8,
    backgroundColor: t.button.primary.bg,
    borderRadius: t.radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  startBtnText: {
    fontFamily: t.type.label.fontFamily,
    fontSize: t.type.caption.size,
    color: t.color.text.onDark,
  },

  viewAllBtn: {
    minHeight: 48,
    paddingHorizontal: 12,
    paddingVertical: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  viewAllText: {
    fontFamily: t.type.label.fontFamily,
    fontSize: t.type.caption.size,
    color: t.color.text.primary,
    textDecorationLine: 'underline',
  },

  disclaimer: {
    fontFamily: t.type.micro.fontFamily,
    fontSize: t.type.micro.size,
    lineHeight: t.type.micro.lineHeight,
    color: t.color.text.primary,
  },
});
}
