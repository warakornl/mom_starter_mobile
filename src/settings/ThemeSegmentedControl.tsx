/**
 * ThemeSegmentedControl — 3-way theme selector (Task #67).
 *
 * Design: docs/frontend-spec/dark-mode-settings-toggle-and-token-audit.md §1.5
 * Behavior: docs/frontend-spec/theme-toggle-behavior.md §6
 *
 * Segment order (fixed): สว่าง (light) · มืด (dark) · ตามระบบ (system, rightmost).
 *
 * Selected-segment visual treatment (3 simultaneous non-colour-dependent
 * signals — survives grayscale/colour-blind rendering, per §1.3):
 *   1. Filled background — surface.wash.roselle (theme-aware).
 *   2. Checkmark glyph prefixed to the label.
 *   3. Label weight — T.type.label (600) selected vs T.type.body (400) unselected.
 *
 * U-3 (binding): the selected option reads from `value` (the mode enum),
 * NOT resolvedScheme — e.g. mode="system" + OS dark still highlights System,
 * not Dark.
 *
 * Accessibility (§1.5 + §4):
 *   - Segments row wrapped in accessibilityRole="radiogroup".
 *   - Each segment: accessibilityRole="radio", accessibilityState={{checked}}.
 *   - "System" label spells out what it means for screen-reader users.
 *   - Icons are decorative — hidden from the accessibility tree; the label
 *     lives on the parent radio element only.
 *   - Each segment minHeight 48dp (≥44dp requirement).
 */

import React from 'react';
import { View, Text, TouchableOpacity, StyleSheet } from 'react-native';

import { useT } from '../i18n/LanguageContext';
import { useTheme, type ThemeMode, type ThemeTokens } from '../theme/ThemeContext';
import { SETTINGS_TESTIDS } from './settingsScreenTestIds';

// ─── Props ────────────────────────────────────────────────────────────────────

export interface ThemeSegmentedControlProps {
  value: ThemeMode;
  onChange: (value: ThemeMode) => void;
}

// ─── Segment config (fixed order per §1.3) ─────────────────────────────────────

const SEGMENTS: Array<{
  mode: ThemeMode;
  testId: string;
  labelKey: 'settings.theme.light' | 'settings.theme.dark' | 'settings.theme.system';
  a11yLabelKey: 'settings.theme.light' | 'settings.theme.dark' | 'settings.theme.systemA11yLabel';
}> = [
  { mode: 'light', testId: SETTINGS_TESTIDS.themeOptLight, labelKey: 'settings.theme.light', a11yLabelKey: 'settings.theme.light' },
  { mode: 'dark', testId: SETTINGS_TESTIDS.themeOptDark, labelKey: 'settings.theme.dark', a11yLabelKey: 'settings.theme.dark' },
  { mode: 'system', testId: SETTINGS_TESTIDS.themeOptSystem, labelKey: 'settings.theme.system', a11yLabelKey: 'settings.theme.systemA11yLabel' },
];

// ─── Component ────────────────────────────────────────────────────────────────

export function ThemeSegmentedControl({
  value,
  onChange,
}: ThemeSegmentedControlProps): React.JSX.Element {
  const { t: translate } = useT();
  const { t } = useTheme();
  const styles = makeStyles(t);

  return (
    <View style={styles.card} testID={SETTINGS_TESTIDS.themeSelector}>
      <Text style={styles.rowLabel}>{translate('settings.theme.rowLabel')}</Text>
      <View
        style={styles.segmentsRow}
        accessibilityRole="radiogroup"
        accessibilityLabel={translate('settings.theme.radiogroupA11yLabel')}
      >
        {SEGMENTS.map((segment) => {
          const selected = value === segment.mode;
          return (
            <TouchableOpacity
              key={segment.mode}
              testID={segment.testId}
              style={[styles.segment, selected && styles.segmentSelected]}
              onPress={() => onChange(segment.mode)}
              accessibilityRole="radio"
              accessibilityState={{ checked: selected }}
              accessibilityLabel={translate(segment.a11yLabelKey)}
              activeOpacity={0.7}
            >
              {selected && (
                <Text
                  style={styles.checkmark}
                  accessibilityElementsHidden={true}
                  importantForAccessibility="no-hide-descendants"
                >
                  {'✓'}
                </Text>
              )}
              <Text
                style={[styles.segmentLabel, selected && styles.segmentLabelSelected]}
                accessibilityElementsHidden={true}
                importantForAccessibility="no-hide-descendants"
              >
                {translate(segment.labelKey)}
              </Text>
            </TouchableOpacity>
          );
        })}
      </View>
    </View>
  );
}

// ─── Styles — makeStyles(theme) factory (RN StyleSheet.create is evaluated
// once at load; this factory is called inside the component so it always
// reflects the CURRENT resolved scheme — Wave 3/craft-heuristic rule) ────────

function makeStyles(t: ThemeTokens) {
  return StyleSheet.create({
    card: {
      backgroundColor: t.color.surface.subtle,
      borderRadius: t.radius.md,
      borderWidth: 1,
      borderColor: t.color.surface.divider,
      paddingHorizontal: t.spacing[2],
      paddingVertical: t.spacing[2],
      minHeight: t.list.row.minHeight,
      marginBottom: 8,
    },
    rowLabel: {
      fontFamily: t.type.body.fontFamily,
      fontSize: t.type.body.size,
      lineHeight: t.type.body.lineHeight,
      color: t.color.text.heading,
      marginBottom: t.spacing[2],
    },
    segmentsRow: {
      flexDirection: 'row',
      gap: t.spacing[1],
    },
    segment: {
      flex: 1,
      minHeight: 48,
      minWidth: 88,
      borderRadius: t.radius.sm,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: t.spacing[1],
      paddingHorizontal: t.spacing[2],
      backgroundColor: 'transparent',
    },
    segmentSelected: {
      backgroundColor: t.color.surface.wash.roselle,
    },
    checkmark: {
      fontSize: t.type.caption.size,
      color: t.color.text.heading,
    },
    segmentLabel: {
      fontFamily: t.type.body.fontFamily,
      fontSize: t.type.body.size,
      lineHeight: t.type.body.lineHeight,
      fontWeight: t.type.body.fontWeight,
      color: t.color.text.primary,
    },
    segmentLabelSelected: {
      fontFamily: t.type.label.fontFamily,
      fontWeight: t.type.label.fontWeight,
      color: t.color.text.heading,
    },
  });
}
