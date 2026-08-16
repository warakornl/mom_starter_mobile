/**
 * KeyboardAwareFormSheet — the Modal / bottom-sheet variant of the shared
 * keyboard-handling wrapper (spec §5.2).
 *
 * Wraps the SCROLLABLE CONTENT inside an existing `<Modal>` — it does not
 * own the Modal itself (every current bottom-sheet screen already owns its
 * own `<Modal animationType="slide">` + backdrop/handle chrome; duplicating
 * that here would diverge from each sheet's existing presentation).
 *
 * Behavior — identical contract to KeyboardAwareFormScreen (same tap-outside
 * dismiss, drag-to-dismiss, sticky-footer anchoring), with one addition per
 * spec §5.2 / §4 "Exceptions":
 *   - Inside a sheet, dismissal is sequenced keyboard-first: a tap on the
 *     sheet's own backdrop/handle should close the KEYBOARD on the first tap
 *     (via this wrapper's Pressable) and only close the SHEET on a second,
 *     separate tap (owned by the host screen's existing backdrop onPress —
 *     unchanged, not duplicated here). This component only ever calls
 *     `Keyboard.dismiss()`, never invokes any sheet-closing callback, so
 *     that sequencing falls out naturally without extra state.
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

export interface KeyboardAwareFormSheetProps {
  children: React.ReactNode;
  /** Sticky footer content — undefined = no footer (in-flow button stays where it is). */
  stickyFooter?: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  contentContainerStyle?: StyleProp<ViewStyle>;
  bottomOffset?: number;
  testID?: string;
  scrollViewProps?: Partial<ScrollViewProps>;
}

const DEFAULT_BOTTOM_OFFSET = 16; // T.spacing[4]

export function KeyboardAwareFormSheet({
  children,
  stickyFooter,
  style,
  contentContainerStyle,
  bottomOffset = DEFAULT_BOTTOM_OFFSET,
  testID,
  scrollViewProps,
}: KeyboardAwareFormSheetProps): React.JSX.Element {
  const { t: theme } = useTheme();
  const insets = useSafeAreaInsets();
  const styles = makeStyles(theme);

  return (
    <Pressable
      testID={testID}
      style={[styles.flex, style]}
      onPress={() => Keyboard.dismiss()}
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
    },
    scrollContent: {
      flexGrow: 1,
    },
    // Sticky footer — spec §2.1 (correction #4: TOP hairline, no shadow).
    // surface.subtle inside a sheet, per spec §2.1, to read as a distinct band.
    footer: {
      backgroundColor: t.color.surface.subtle,
      borderTopWidth: 1,
      borderTopColor: t.color.surface.divider,
      paddingHorizontal: t.spacing[6],
      paddingTop: t.spacing[4],
    },
  });
}
