/**
 * CalendarSyncSettingsScreen — CS-4 Calendar Sync Hub / Settings
 *
 * This is the primary management screen reached from the main Settings list.
 * It shows the sync status, lets the user toggle the feature on/off, and
 * navigates to sub-screens (privacy level, disable dialog, etc.).
 *
 * Entry point: Settings screen row "ซิงก์ปฏิทินในเครื่อง" → this screen.
 *
 * States:
 *  - DISABLED  (feature toggle OFF)           → CS-4 disabled view, toggle row
 *  - ENABLED   (feature toggle ON, consented)  → CS-4 enabled view, status badge
 *  - PENDING   (consent flow in progress)      → CalendarSyncConsentSheet modal
 *  - OS_DENIED (permission withdrawn on iOS/Android) → CS-6 attention banner
 *  - OFFLINE   (network unavailable)           → CS-9 offline strip (non-blocking)
 *
 * Tokens: ห้องแม่ palette — consume theme.color/theme.spacing/theme.radius/theme.type only.
 * Trace: screens spec §3, ui-spec CS-4/CS-6/CS-8/CS-9, compliance §4.
 *
 * SECURITY: no health data passed in navigation params (SD-9).
 * a11y: WCAG 2.1 AA+; 48dp targets; role + label on every interactive element.
 */

import React, { useState } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  Switch,
  StyleSheet,
  ScrollView,
  Alert,
  Linking,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useTheme, type ThemeTokens } from '../../theme/ThemeContext';
import { useT } from '../../i18n/LanguageContext';
import { CalendarSyncConsentSheet } from './CalendarSyncConsentSheet';

// ─── Props ────────────────────────────────────────────────────────────────────

export interface CalendarSyncSettingsScreenProps {
  /** Navigate to the privacy-level picker screen. */
  onNavigateToPrivacyLevel: () => void;
  /** Called when the user dismisses this screen. */
  onBack: () => void;
  /** Current feature-enabled state (drives the toggle). */
  featureEnabled?: boolean;
  /** Current privacy level: 'generic' | 'descriptive'. */
  privacyLevel?: 'generic' | 'descriptive';
  /** Whether consent is already granted. */
  consentGranted?: boolean;
  /** Whether OS calendar permission is granted. */
  osPermissionGranted?: boolean;
  /** Whether the device is offline (shows CS-9 strip). */
  isOffline?: boolean;
  /**
   * Handlers the screen invokes for state changes.
   * Wired to deviceCalendarBridge by the navigator host.
   */
  onGrantConsent?: () => Promise<void>;
  onDeclineConsent?: () => void;
  onDisableFeature?: (action: 'delete' | 'keep') => Promise<void>;
  onToggleOn?: () => void;
}

// ─── Component ────────────────────────────────────────────────────────────────

export function CalendarSyncSettingsScreen({
  onNavigateToPrivacyLevel,
  onBack,
  featureEnabled = false,
  privacyLevel = 'generic',
  consentGranted = false,
  osPermissionGranted = true,
  isOffline = false,
  onGrantConsent,
  onDeclineConsent,
  onDisableFeature,
  onToggleOn,
}: CalendarSyncSettingsScreenProps) {
  const { t } = useT();
  const { t: theme } = useTheme();
  const s = makeStyles(theme);
  const [showConsentSheet, setShowConsentSheet] = useState(false);

  // Toggle handler — if turning ON and no consent yet, show consent sheet first
  function handleToggle(value: boolean) {
    if (value && !consentGranted) {
      setShowConsentSheet(true);
      return;
    }
    if (value && onToggleOn) {
      onToggleOn();
      return;
    }
    if (!value) {
      handleDisable();
    }
  }

  function handleDisable() {
    Alert.alert(
      t('calendarSync.disableDialogTitle'),
      t('calendarSync.disableDialogMsg'),
      [
        {
          text: t('calendarSync.disableCancel'),
          style: 'cancel',
        },
        {
          text: t('calendarSync.disableDelete'),
          style: 'destructive',
          onPress: () => onDisableFeature?.('delete'),
        },
        {
          text: t('calendarSync.disableKeep'),
          onPress: () => onDisableFeature?.('keep'),
        },
      ],
    );
  }

  async function handleConsentGrant() {
    setShowConsentSheet(false);
    if (onGrantConsent) await onGrantConsent();
  }

  function handleConsentDecline() {
    setShowConsentSheet(false);
    onDeclineConsent?.();
  }

  // Privacy level display label
  const privacyLabel =
    privacyLevel === 'generic' ? t('calendarSync.privacyGeneric') : t('calendarSync.privacyDescriptive');

  // Status badge
  const statusLabel   = featureEnabled ? t('calendarSync.statusEnabled') : t('calendarSync.statusDisabled');
  const statusStyle   = featureEnabled ? s.statusEnabled : s.statusDisabled;

  return (
    // Bug fix (owner report "ไม่เว้นที่ไว้ให้ footer"): plain View gave no
    // bottom safe-area space, so the last row (privacy level / disable) sat
    // under/flush against the iOS home indicator. SafeAreaView edges=['bottom']
    // matches the convention already used by SettingsScreen.
    //
    // UAT bug #120: 'top' was missing from edges — the in-screen back button
    // below is the FIRST child, so it rendered flush against y=0, under the
    // status-bar clock/notch, and its hit area started under the status bar
    // (not tappable). Adding 'top' makes SafeAreaView apply the native top
    // inset as padding, pushing the back button below the status bar while
    // keeping the existing bottom-inset fix intact.
    <SafeAreaView style={s.screen} edges={['top', 'bottom']} testID="calendar-sync-settings-screen">
      {/* Back button */}
      <TouchableOpacity
        style={s.backBtn}
        onPress={onBack}
        accessibilityRole="button"
        accessibilityLabel={t('calendarSync.back')}
        testID="calendar-sync-back-btn"
      >
        <Text style={s.backBtnText}>{t('calendarSync.back')}</Text>
      </TouchableOpacity>

      <ScrollView contentContainerStyle={s.scroll}>
        {/* Screen heading */}
        <Text
          style={s.heading}
          accessibilityRole="header"
          testID="calendar-sync-settings-title"
        >
          {t('calendarSync.title')}
        </Text>
        <Text style={s.subtitle}>{t('calendarSync.subtitle')}</Text>

        {/* CS-9 Offline strip — non-blocking */}
        {isOffline && (
          <View
            style={s.offlineStrip}
            accessible
            accessibilityRole="alert"
            accessibilityLabel={t('calendarSync.offlineStrip')}
          >
            <Text style={s.offlineStripText}>{t('calendarSync.offlineStrip')}</Text>
          </View>
        )}

        {/* CS-6 OS permission denied banner */}
        {featureEnabled && !osPermissionGranted && (
          <View
            style={s.attentionBanner}
            accessible
            accessibilityRole="alert"
            accessibilityLabel={`${t('calendarSync.osDeniedTitle')}. ${t('calendarSync.osDeniedBody')}`}
          >
            <Text style={s.attentionTitle}>{t('calendarSync.osDeniedTitle')}</Text>
            <Text style={s.attentionBody}>{t('calendarSync.osDeniedBody')}</Text>
            <TouchableOpacity
              style={s.attentionBtn}
              // 🔴 fix: was a dead button (no onPress) — CS-6 recovery path was
              // unreachable. Opens the OS app-settings screen so the user can
              // re-grant calendar permission.
              onPress={() => { void Linking.openSettings(); }}
              accessibilityRole="button"
              accessibilityLabel={t('calendarSync.osDeniedBtn')}
              testID="calendar-sync-os-settings-btn"
            >
              <Text style={s.attentionBtnText}>{t('calendarSync.osDeniedBtn')}</Text>
            </TouchableOpacity>
          </View>
        )}

        {/* Status + Toggle row */}
        <View style={s.section}>
          <View
            style={s.row}
            accessible={false}
          >
            <View style={s.rowContent}>
              <Text style={s.rowLabel}>{t('calendarSync.toggleLabel')}</Text>
              <View style={statusStyle}>
                <Text style={s.statusText}>{statusLabel}</Text>
              </View>
            </View>
            <Switch
              value={featureEnabled}
              onValueChange={handleToggle}
              testID="calendar-sync-toggle"
              accessibilityRole="switch"
              accessibilityLabel={t('calendarSync.toggleLabel')}
              accessibilityState={{ checked: featureEnabled }}
              thumbColor={theme.color.surface.base}
              trackColor={{
                false: theme.color.surface.divider,
                true:  theme.color.accent.interactive,
              }}
            />
          </View>
        </View>

        {/* Privacy level row — only shown when enabled */}
        {featureEnabled && (
          <View style={s.section}>
            <TouchableOpacity
              style={s.row}
              onPress={onNavigateToPrivacyLevel}
              accessibilityRole="button"
              accessibilityLabel={`${t('calendarSync.privacyRow')}: ${privacyLabel}`}
              accessibilityHint={t('calendarSync.privacyRowA11yHint')}
              testID="calendar-sync-privacy-row"
            >
              <Text style={s.rowLabel}>{t('calendarSync.privacyRow')}</Text>
              <View style={s.rowRight}>
                <Text style={s.rowValue}>{privacyLabel}</Text>
                <Text style={s.chevron} aria-hidden>›</Text>
              </View>
            </TouchableOpacity>
          </View>
        )}

        {/* Disable row — only shown when enabled */}
        {featureEnabled && (
          <View style={s.section}>
            <TouchableOpacity
              style={s.row}
              onPress={handleDisable}
              accessibilityRole="button"
              accessibilityLabel={t('calendarSync.disableRow')}
              testID="calendar-sync-disable-btn"
            >
              <Text style={[s.rowLabel, s.destructive]}>{t('calendarSync.disableRow')}</Text>
            </TouchableOpacity>
          </View>
        )}
      </ScrollView>

      {/* CS-1 Consent sheet — shown when toggling on without consent */}
      <CalendarSyncConsentSheet
        visible={showConsentSheet}
        onGrant={handleConsentGrant}
        onDecline={handleConsentDecline}
      />
    </SafeAreaView>
  );
}

// ─── Styles — ห้องแม่ tokens only (no inline hex/px) ──────────────────────────

function makeStyles(t: ThemeTokens) {
  return StyleSheet.create({
  screen: {
    flex:            1,
    backgroundColor: t.color.surface.base,
  },
  backBtn: {
    padding:          t.spacing[4],
    paddingBottom:    t.spacing[2],
    minHeight:        48,
    justifyContent:   'center',
  },
  backBtnText: {
    fontFamily: t.type.body.fontFamily,
    fontSize:   t.type.body.size,
    lineHeight: t.type.body.lineHeight,
    color:      t.color.accent.interactive,
  },
  scroll: {
    padding:     t.spacing[4],
    paddingBottom: t.spacing[10],
  },
  heading: {
    fontFamily:  t.type.heading1.fontFamily,
    fontSize:    t.type.heading1.size,
    lineHeight:  t.type.heading1.lineHeight,
    color:       t.color.text.heading,
    marginBottom: t.spacing[1],
  },
  subtitle: {
    fontFamily: t.type.body.fontFamily,
    fontSize:   t.type.body.size,
    lineHeight: t.type.body.lineHeight,
    color:      t.color.text.secondary,
    marginBottom: t.spacing[6],
  },
  offlineStrip: {
    backgroundColor: t.color.surface.subtle,
    borderRadius:    t.radius.sm,
    padding:         t.spacing[3],
    marginBottom:    t.spacing[4],
  },
  offlineStripText: {
    fontFamily: t.type.caption.fontFamily,
    fontSize:   t.type.caption.size,
    lineHeight: t.type.caption.lineHeight,
    color:      t.color.text.primary,
  },
  attentionBanner: {
    backgroundColor: t.color.surface.wash.amber,
    borderRadius:    t.radius.md,
    padding:         t.spacing[4],
    marginBottom:    t.spacing[4],
  },
  attentionTitle: {
    fontFamily: t.type.label.fontFamily,
    fontSize:   t.type.label.size,
    lineHeight: t.type.label.lineHeight,
    color:      t.color.state.attention,
    marginBottom: t.spacing[1],
  },
  attentionBody: {
    fontFamily: t.type.caption.fontFamily,
    fontSize:   t.type.caption.size,
    lineHeight: t.type.caption.lineHeight,
    color:      t.color.text.primary,
    marginBottom: t.spacing[3],
  },
  attentionBtn: {
    alignSelf:    'flex-start',
    borderRadius: t.radius.pill,
    borderWidth:  1,
    borderColor:  t.color.state.attention,
    paddingVertical:   t.spacing[1],
    paddingHorizontal: t.spacing[3],
    minHeight: 48, // 🔴 fix: was 36 — below ≥48dp touch-target minimum
    justifyContent: 'center',
  },
  attentionBtnText: {
    fontFamily: t.type.label.fontFamily,
    fontSize:   t.type.label.size,
    lineHeight: t.type.label.lineHeight,
    color:      t.color.state.attention,
  },
  section: {
    backgroundColor: t.color.surface.base,
    borderColor:     t.color.surface.divider,
    borderWidth:     1,
    borderRadius:    t.radius.md,
    marginBottom:    t.spacing[3],
    overflow:        'hidden',
  },
  row: {
    flexDirection:  'row',
    alignItems:     'center',
    justifyContent: 'space-between',
    paddingVertical:   t.spacing[4],
    paddingHorizontal: t.spacing[4],
    minHeight:      56,
  },
  rowContent: {
    flex:       1,
    flexDirection: 'row',
    alignItems: 'center',
    gap:        t.spacing[2],
  },
  rowLabel: {
    fontFamily: t.type.body.fontFamily,
    fontSize:   t.type.body.size,
    lineHeight: t.type.body.lineHeight,
    color:      t.color.text.primary,
    flex: 1,
  },
  rowRight: {
    flexDirection: 'row',
    alignItems:    'center',
    gap:           t.spacing[1],
  },
  rowValue: {
    fontFamily: t.type.caption.fontFamily,
    fontSize:   t.type.caption.size,
    lineHeight: t.type.caption.lineHeight,
    color:      t.color.text.secondary,
  },
  chevron: {
    fontFamily: t.type.body.fontFamily,
    fontSize:   18,
    lineHeight: 22,
    color:      t.color.text.secondary,
  },
  statusEnabled: {
    backgroundColor: t.color.surface.wash.jade,
    borderRadius:    t.radius.sm,
    paddingVertical:   t.spacing[0],
    paddingHorizontal: t.spacing[2],
  },
  statusDisabled: {
    backgroundColor: t.color.surface.subtle,
    borderRadius:    t.radius.sm,
    paddingVertical:   t.spacing[0],
    paddingHorizontal: t.spacing[2],
  },
  statusText: {
    fontFamily: t.type.micro.fontFamily,
    fontSize:   t.type.micro.size,
    lineHeight: t.type.micro.lineHeight,
    color:      t.color.text.primary,
  },
  destructive: {
    color: t.color.state.error,
  },
});
}
