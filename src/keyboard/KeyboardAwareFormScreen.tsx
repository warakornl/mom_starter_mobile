/**
 * KeyboardAwareFormScreen — the ONE shared keyboard-handling wrapper for
 * full-screen (push-navigation) forms.
 *
 * Spec: docs/frontend-spec/keyboard-handling-ui.md (APPROVED-WITH-CHANGES).
 * design-reviewer corrections applied:
 *   1. FeedingLogScreen (not FormulaFeedSection) is the wrap target for that
 *      surface — this component is generic, used by whichever screen owns
 *      the scroll container.
 *   2. Screens whose primary CTA is a component-owned in-flow button (e.g.
 *      embedded sections) should NOT be forced into `stickyFooter` — the
 *      prop is opt-in (undefined = no footer rendered at all).
 *   4. The sticky footer uses a TOP hairline divider for the docked state,
 *      NOT a downward elev[1] shadow (wrong shadow direction against the
 *      screen edge) — shadow only applies in the raised-above-keyboard state
 *      (react-native-keyboard-controller's KeyboardStickyView repaints the
 *      same footer node in both states, so we keep the visual simple and
 *      consistent — top hairline always, no shadow toggle needed).
 *
 * Behavior (spec §1, §4):
 *   - `KeyboardAwareScrollView` (react-native-keyboard-controller) — resizes
 *     per-frame with the keyboard on both platforms (native show/hide curve,
 *     UI-thread driven), not RN core's iOS-only `KeyboardAvoidingView`.
 *   - `keyboardShouldPersistTaps="handled"` default (carried forward from
 *     LoginScreen / MedicationPlanFormSheet convention).
 *   - `keyboardDismissMode`: "interactive" (iOS) / "on-drag" (Android) —
 *     drag-to-dismiss (spec §4 secondary).
 *   - Tap-outside-to-dismiss: react-native-keyboard-controller does NOT ship
 *     a tap-outside prop on KeyboardAwareScrollView (verified against the
 *     installed 1.18.5 type defs) — implemented via an outer `Pressable`
 *     + `Keyboard.dismiss()` (spec §4 primary; correction #3).
 *   - Optional sticky footer (spec §2.1): `KeyboardStickyView`, rises with
 *     the keyboard, docks to the safe-area bottom when closed. Anchored
 *     with a TOP hairline (theme's `color.surface.divider`), no shadow.
 *
 * Multiline caret gap (spec §1.2): handled by KeyboardAwareScrollView's own
 * caret-position tracking — no extra work needed here.
 *
 * Reduced motion (spec §6): the scroll-follow animation tracks the native
 * keyboard show/hide curve 1:1 (positional, no decorative bounce/overshoot
 * easing of our own) — this already satisfies the reduced-motion
 * requirement with no extra `AccessibilityInfo.isReduceMotionEnabled()` branch needed.
 */

import React from 'react';
import {
  Keyboard,
  Platform,
  Pressable,
  StyleSheet,
  View,
  type ScrollViewProps,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import {
  KeyboardAwareScrollView,
  KeyboardStickyView,
} from 'react-native-keyboard-controller';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useTheme, type ThemeTokens } from '../theme/ThemeContext';

export interface KeyboardAwareFormScreenProps {
  children: React.ReactNode;
  /**
   * Sticky footer content (spec §2 — the primary action button band).
   * Undefined = no footer rendered; the screen's own in-flow button is used
   * instead (spec §2.2 exception / correction #2 embedded-section forms).
   */
  stickyFooter?: React.ReactNode;
  /** Outer container style (defaults to flex:1 + theme surface.base bg). */
  style?: StyleProp<ViewStyle>;
  /** Scroll content container style — merged after the wrapper's own padding-safety defaults. */
  contentContainerStyle?: StyleProp<ViewStyle>;
  /** Forwarded to KeyboardAwareScrollView — 16dp default per spec §1.1 (T.spacing[4]). */
  bottomOffset?: number;
  /** testID for the outer Pressable (dismiss-on-tap surface). */
  testID?: string;
  /** Any additional ScrollView props (e.g. refreshControl, horizontal chip rows nested inside are unaffected). */
  scrollViewProps?: Partial<ScrollViewProps>;
}

const DEFAULT_BOTTOM_OFFSET = 16; // T.spacing[4] — spec §1.1

export function KeyboardAwareFormScreen({
  children,
  stickyFooter,
  style,
  contentContainerStyle,
  bottomOffset = DEFAULT_BOTTOM_OFFSET,
  testID,
  scrollViewProps,
}: KeyboardAwareFormScreenProps): React.JSX.Element {
  const { t: theme } = useTheme();
  const insets = useSafeAreaInsets();
  const styles = makeStyles(theme);

  return (
    <Pressable
      testID={testID}
      style={[styles.flex, style]}
      onPress={() => Keyboard.dismiss()}
      // Do not steal a11y semantics from children — this Pressable is a
      // dismiss surface only, not an interactive control in its own right
      // (containment rule — a11y wave 1).
      accessible={false}
    >
      <KeyboardAwareScrollView
        style={styles.flex}
        contentContainerStyle={[styles.scrollContent, contentContainerStyle]}
        bottomOffset={bottomOffset}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'}
        {...scrollViewProps}
      >
        {children}
      </KeyboardAwareScrollView>
      {stickyFooter != null && (
        <KeyboardStickyView offset={{ closed: 0, opened: 0 }}>
          <View
            testID="keyboard-aware-sticky-footer"
            style={[
              styles.footer,
              { paddingBottom: Math.max(16, insets.bottom) },
            ]}
          >
            {stickyFooter}
          </View>
        </KeyboardStickyView>
      )}
    </Pressable>
  );
}

function makeStyles(t: ThemeTokens) {
  return StyleSheet.create({
    flex: {
      flex: 1,
      backgroundColor: t.color.surface.base,
    },
    scrollContent: {
      flexGrow: 1,
      padding: t.spacing[6],
    },
    // Sticky footer — spec §2.1 (correction #4: TOP hairline, no downward
    // shadow — shadow direction would be wrong against the screen edge for
    // the docked state).
    footer: {
      backgroundColor: t.color.surface.base,
      borderTopWidth: 1,
      borderTopColor: t.color.surface.divider,
      paddingHorizontal: t.spacing[6],
      paddingTop: t.spacing[4],
    },
  });
}
