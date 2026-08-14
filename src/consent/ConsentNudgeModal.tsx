/**
 * ConsentNudgeModal — shared JIT consent nudge for the general_health gate.
 *
 * Used by:
 *   CaptureScreen  — testIDPrefix="capture"  (capture-consent-*)
 *   CalendarScreen — testIDPrefix="calendar" (calendar-consent-*)
 *
 * Shipped posture (§B.4 / MR-E1):
 *   - Show when a health write is attempted but general_health is not yet granted.
 *   - Grant:    POST consent → optimistic store update → drain held payload.
 *   - Not-now:  clear held payload (same-session lifetime; no persistence).
 *
 * SECURITY: no health data logged in this component.
 *
 * testIDs (per screen):
 *   CaptureScreen  → capture-consent-modal, capture-consent-grant, capture-consent-not-now
 *   CalendarScreen → calendar-consent-modal, calendar-consent-grant, calendar-consent-not-now
 */

import React from 'react';
import {
  Modal,
  View,
  Text,
  TouchableOpacity,
  ScrollView,
  ActivityIndicator,
  StyleSheet,
} from 'react-native';
import { useTheme, type ThemeTokens } from '../theme/ThemeContext';
// ─── Props ────────────────────────────────────────────────────────────────────

export interface ConsentNudgeModalProps {
  visible: boolean;
  isLoading: boolean;
  onGrant: () => void;
  onNotNow: () => void;
  title: string;
  body: string;
  grantLabel: string;
  notNowLabel: string;
  changeLaterNote: string;
  /**
   * testID prefix for the modal and its buttons.
   * Defaults to "capture" for backward compatibility with CaptureScreen.
   * CalendarScreen passes "calendar".
   */
  testIDPrefix?: string;
}

// ─── Component ────────────────────────────────────────────────────────────────

export function ConsentNudgeModal({
  visible,
  isLoading,
  onGrant,
  onNotNow,
  title,
  body,
  grantLabel,
  notNowLabel,
  changeLaterNote,
  testIDPrefix = 'capture',
}: ConsentNudgeModalProps): React.JSX.Element {
  const { t: theme } = useTheme();
  const styles = makeStyles(theme);
  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      onRequestClose={onNotNow}
      accessibilityViewIsModal
    >
      <View style={styles.overlay}>
        <View
          testID={`${testIDPrefix}-consent-modal`}
          style={styles.sheet}
        >
          <ScrollView
            contentContainerStyle={styles.content}
            showsVerticalScrollIndicator={false}
          >
            <Text style={styles.title}>{title}</Text>
            <Text style={styles.body}>{body}</Text>
            <TouchableOpacity
              testID={`${testIDPrefix}-consent-grant`}
              style={[styles.grantBtn, isLoading && styles.grantBtnLoading]}
              onPress={isLoading ? undefined : onGrant}
              disabled={isLoading}
              accessibilityRole="button"
              accessibilityLabel={grantLabel}
              accessibilityState={{ disabled: isLoading }}
            >
              {isLoading
                ? <ActivityIndicator color={theme.color.text.onDark} />
                : <Text style={styles.grantBtnText}>{grantLabel}</Text>}
            </TouchableOpacity>
            <TouchableOpacity
              testID={`${testIDPrefix}-consent-not-now`}
              style={styles.notNowBtn}
              onPress={onNotNow}
              disabled={isLoading}
              accessibilityRole="button"
              accessibilityLabel={notNowLabel}
            >
              <Text style={[styles.notNowText, isLoading && styles.notNowDisabled]}>
                {notNowLabel}
              </Text>
            </TouchableOpacity>
            <Text style={styles.changeLaterNote}>{changeLaterNote}</Text>
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

// ─── Styles — ห้องแม่ Phase 2 B4: full semantic T.* migration ────────────────

function makeStyles(t: ThemeTokens) {
  return StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: t.scrim.color,
    justifyContent: 'flex-end',
  },
  sheet: {
    backgroundColor: t.color.surface.base,
    borderTopLeftRadius: t.radius.lg,
    borderTopRightRadius: t.radius.lg,
    maxHeight: '80%',
  },
  content: {
    padding: 24,
    paddingBottom: 40,
    gap: 12,
  },
  title: {
    fontFamily: t.type.label.fontFamily,
    fontSize: t.type.heading2.size,
    lineHeight: t.type.heading2.lineHeight,
    color: t.color.text.heading,
  },
  body: {
    fontFamily: t.type.body.fontFamily,
    fontSize: t.type.body.size,
    lineHeight: t.type.body.lineHeight,
    color: t.color.text.primary,
  },
  grantBtn: {
    height: t.button.primary.height,
    backgroundColor: t.button.primary.bg,
    borderRadius: t.radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 8,
  },
  grantBtnLoading: {
    backgroundColor: t.scrim.amber,
  },
  grantBtnText: {
    fontFamily: t.type.label.fontFamily,
    fontSize: t.type.body.size,
    color: t.color.text.onDark,
  },
  notNowBtn: {
    height: 48,
    alignItems: 'center',
    justifyContent: 'center',
  },
  notNowText: {
    fontFamily: t.type.body.fontFamily,
    fontSize: t.type.body.size,
    // Quiet/cancel action ink — matches ManageConsentsScreen's sheetQuietBtnLabel
    // fix (cluster 6 review): calm confirmed-choice heading ink, not body-copy
    // primary ink and never the reserved error/alarm color.
    color: t.color.text.heading,
  },
  notNowDisabled: { opacity: 0.5 },
  changeLaterNote: {
    fontFamily: t.type.micro.fontFamily,
    fontSize: t.type.micro.size,
    lineHeight: t.type.micro.lineHeight,
    color: t.color.text.primary,
    textAlign: 'center',
  },
});
}
