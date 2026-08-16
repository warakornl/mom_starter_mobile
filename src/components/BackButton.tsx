/**
 * BackButton — shared app-wide back-navigation affordance.
 *
 * Spec: docs/frontend-spec/back-button-standard.md
 *
 * Bare "‹" Text glyph (not an SVG — matches the already-proven icon-only
 * instances this converges), amber-700 accent-interactive color resolved via
 * useTheme() (never a static/hardcoded import), 48x48dp touch target,
 * hitSlop 8, always announces t('general.back') ("กลับ") to screen readers
 * even though the visual is icon-only.
 *
 * Usage rule (spec §2): every screen that mounts <BackButton> in its own
 * top bar MUST set `headerShown: false` on its matching Stack.Screen in
 * RootNavigator.tsx — otherwise the native OS header renders underneath/
 * instead of this component.
 */
import React from 'react';
import { Text, TouchableOpacity, StyleSheet } from 'react-native';

import { useT } from '../i18n/LanguageContext';
import { useTheme, type ThemeTokens } from '../theme/ThemeContext';

export interface BackButtonProps {
  onPress: () => void;
  testID?: string;
  accessibilityLabel?: string;
  color?: string;
  disabled?: boolean;
}

export function BackButton({
  onPress,
  testID,
  accessibilityLabel,
  color,
  disabled,
}: BackButtonProps): React.JSX.Element {
  const { t: translate } = useT();
  const { t } = useTheme();
  const styles = makeStyles(t);

  return (
    <TouchableOpacity
      testID={testID ?? 'back-btn'}
      style={styles.backBtn}
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? translate('general.back')}
      accessibilityState={{ disabled: !!disabled }}
      hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
      activeOpacity={0.6}
    >
      <Text
        style={[
          styles.glyph,
          !!color && { color },
          !!disabled && styles.glyphDisabled,
        ]}
      >
        {'‹'}
      </Text>
    </TouchableOpacity>
  );
}

function makeStyles(t: ThemeTokens) {
  return StyleSheet.create({
    backBtn: {
      minWidth: 48,
      minHeight: 48,
      justifyContent: 'center',
      alignItems: 'flex-start',
    },
    glyph: {
      color: t.color.accent.interactive,
      fontSize: t.type.heading2.size,
      fontFamily: t.type.heading2.fontFamily,
    },
    glyphDisabled: {
      color: t.color.text.secondary,
    },
  });
}
