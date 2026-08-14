/**
 * CalendarSyncPrivacyLevelScreen — CS-5 Privacy Level Picker
 *
 * Lets the user choose between two calendar event title strategies:
 *
 *   Generic     → "การแจ้งเตือน" on lock screen, "นัดตรวจครรภ์" in calendar app
 *                 (CS-TITLE-1 default — structurally prevents health leakage)
 *   Descriptive → Appointment title from the app (only for user_created entries;
 *                 from_suggestion entries still use "นัดตรวจครรภ์" — CAL-SA-11)
 *
 * CS-5b confirmation sheet: shown when user selects Descriptive to warn that
 * the appointment name will be visible on the lock screen / in calendar sync.
 *
 * Tokens: ห้องแม่ palette — consume theme.color/T.spacing/T.radius/T.type only.
 * Trace: screens spec §4, ui-spec CS-5/CS-5b, functional §4 (CAL-SA-10/11).
 *
 * SECURITY: no health data in props or navigation params (SD-9).
 * a11y: radio group pattern; selected state via accessibilityState.checked.
 */

import React, { useState } from 'react';
import {
  Text,
  TouchableOpacity,
  StyleSheet,
  ScrollView,
  Modal,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useTheme, type ThemeTokens } from '../../theme/ThemeContext';
import { useT } from '../../i18n/LanguageContext';

// ─── Types ────────────────────────────────────────────────────────────────────

export type PrivacyLevel = 'generic' | 'descriptive';

// ─── Props ────────────────────────────────────────────────────────────────────

export interface CalendarSyncPrivacyLevelScreenProps {
  /** The currently active privacy level. */
  currentLevel: PrivacyLevel;
  /** Called when the user confirms a new level selection. */
  onLevelSelected: (level: PrivacyLevel) => void;
  /** Navigate back to the settings hub. */
  onBack: () => void;
}

// ─── Component ────────────────────────────────────────────────────────────────

export function CalendarSyncPrivacyLevelScreen({
  currentLevel,
  onLevelSelected,
  onBack,
}: CalendarSyncPrivacyLevelScreenProps) {
  const { t } = useT();
  const { t: theme } = useTheme();
  const s = makeStyles(theme);
  const [pendingLevel, setPendingLevel] = useState<PrivacyLevel | null>(null);
  const [showConfirm, setShowConfirm]   = useState(false);

  function handleSelect(level: PrivacyLevel) {
    if (level === currentLevel) return;

    if (level === 'descriptive') {
      // CS-5b — warn before switching to descriptive
      setPendingLevel(level);
      setShowConfirm(true);
    } else {
      // Generic is always safe to select immediately
      onLevelSelected(level);
    }
  }

  function handleConfirm() {
    if (pendingLevel) {
      onLevelSelected(pendingLevel);
    }
    setPendingLevel(null);
    setShowConfirm(false);
  }

  function handleCancel() {
    setPendingLevel(null);
    setShowConfirm(false);
  }

  return (
    // UAT bug #120 (owner, real iPhone): this screen previously had ZERO
    // safe-area handling (plain `View` root) — the in-screen back button
    // below is the FIRST child, so it rendered flush against y=0, under the
    // status-bar clock/notch, both visually overlapping the clock and not
    // fully tappable (hit area started under the status bar). SafeAreaView
    // edges=['top'] applies the native top inset as padding so the back
    // button clears the status bar. No bottom-inset need here — this screen
    // ends in a ScrollView with its own bottom padding (s.scroll), not a
    // fixed footer row (unlike CalendarSyncSettingsScreen's disable row).
    <SafeAreaView style={s.screen} edges={['top']} testID="calendar-sync-privacy-level-screen">
      {/* Back button */}
      <TouchableOpacity
        style={s.backBtn}
        onPress={onBack}
        accessibilityRole="button"
        accessibilityLabel={t('calendarSync.back')}
        testID="privacy-level-back-btn"
      >
        <Text style={s.backBtnText}>{t('calendarSync.back')}</Text>
      </TouchableOpacity>

      <ScrollView contentContainerStyle={s.scroll}>
        {/* Screen heading */}
        <Text
          style={s.heading}
          accessibilityRole="header"
          testID="privacy-level-title"
        >
          {t('calendarSyncPrivacyLevel.title')}
        </Text>
        <Text style={s.subtitle}>{t('calendarSyncPrivacyLevel.subtitle')}</Text>

        {/* Radio group — a11y: role="radiogroup" via parent label.
            🟡 fix: was `accessible={false}` + accessibilityRole/Label on the
            SAME node — a contradiction: accessible={false} means this node is
            never exposed as an accessible element, so the radiogroup role/label
            were silently dropped. Removed accessible={false} so the group role
            actually takes effect; radiogroup does not collapse the child radio
            buttons (unlike accessible={true}), so each option stays individually
            focusable — containment rule is preserved. */}
        <View
          accessibilityRole="radiogroup"
          accessibilityLabel={t('calendarSyncPrivacyLevel.radioGroupA11yLabel')}
        >
          {/* Option A: Generic (recommended, default) */}
          <TouchableOpacity
            style={[
              s.option,
              currentLevel === 'generic' && s.optionSelected,
            ]}
            onPress={() => handleSelect('generic')}
            accessibilityRole="radio"
            accessibilityLabel={t('calendarSync.privacyGeneric')}
            accessibilityState={{ checked: currentLevel === 'generic' }}
            accessibilityHint={t('calendarSyncPrivacyLevel.genericA11yHint')}
            testID="privacy-level-generic-option"
          >
            <View style={s.optionHeader}>
              <View style={s.radioIndicator}>
                {currentLevel === 'generic' && (
                  <View style={s.radioDot} />
                )}
              </View>
              <Text style={s.optionLabel}>{t('calendarSync.privacyGeneric')}</Text>
              {/* Recommended badge */}
              <View style={s.badge}>
                <Text style={s.badgeText}>{t('calendarSyncPrivacyLevel.recommended')}</Text>
              </View>
            </View>
            <Text style={s.optionDesc}>{t('calendarSyncPrivacyLevel.genericDesc')}</Text>
            {/* Lock screen preview */}
            <View style={s.previewBox}>
              <Text style={s.previewLabel}>{t('calendarSyncPrivacyLevel.lockScreenPreview')}</Text>
              <Text style={s.previewValue}>{t('calendarSyncPrivacyLevel.lockScreenGeneric')}</Text>
            </View>
          </TouchableOpacity>

          {/* Option B: Descriptive */}
          <TouchableOpacity
            style={[
              s.option,
              currentLevel === 'descriptive' && s.optionSelected,
            ]}
            onPress={() => handleSelect('descriptive')}
            accessibilityRole="radio"
            accessibilityLabel={t('calendarSync.privacyDescriptive')}
            accessibilityState={{ checked: currentLevel === 'descriptive' }}
            accessibilityHint={t('calendarSyncPrivacyLevel.descriptiveA11yHint')}
            testID="privacy-level-descriptive-option"
          >
            <View style={s.optionHeader}>
              <View style={s.radioIndicator}>
                {currentLevel === 'descriptive' && (
                  <View style={s.radioDot} />
                )}
              </View>
              <Text style={s.optionLabel}>{t('calendarSync.privacyDescriptive')}</Text>
            </View>
            <Text style={s.optionDesc}>{t('calendarSyncPrivacyLevel.descriptiveDesc')}</Text>
            {/* Lock screen preview */}
            <View style={s.previewBox}>
              <Text style={s.previewLabel}>{t('calendarSyncPrivacyLevel.lockScreenPreview')}</Text>
              <Text style={s.previewValue}>{t('calendarSyncPrivacyLevel.lockScreenDescriptive')}</Text>
            </View>
          </TouchableOpacity>
        </View>
      </ScrollView>

      {/* CS-5b — Descriptive confirmation modal */}
      <Modal
        visible={showConfirm}
        transparent
        animationType="fade"
        onRequestClose={handleCancel}
        accessibilityViewIsModal
      >
        <View style={s.modalBackdrop}>
          <View style={s.confirmSheet}>
            <Text
              style={s.confirmTitle}
              accessibilityRole="header"
              accessibilityLiveRegion="assertive"
            >
              {t('calendarSyncPrivacyLevel.confirmTitle')}
            </Text>
            <Text style={s.confirmMsg}>{t('calendarSyncPrivacyLevel.confirmMsg')}</Text>
            <TouchableOpacity
              style={s.confirmPrimaryBtn}
              onPress={handleConfirm}
              testID="privacy-level-confirm-btn"
              accessibilityRole="button"
              accessibilityLabel={t('calendarSyncPrivacyLevel.confirmBtn')}
            >
              <Text style={s.confirmPrimaryBtnText}>{t('calendarSyncPrivacyLevel.confirmBtn')}</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={s.confirmCancelBtn}
              onPress={handleCancel}
              testID="privacy-level-cancel-btn"
              accessibilityRole="button"
              accessibilityLabel={t('calendarSync.disableCancel')}
            >
              <Text style={s.confirmCancelBtnText}>{t('calendarSync.disableCancel')}</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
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
    padding:       t.spacing[4],
    paddingBottom: t.spacing[2],
    minHeight:     48,
    justifyContent:'center',
  },
  backBtnText: {
    fontFamily: t.type.body.fontFamily,
    fontSize:   t.type.body.size,
    lineHeight: t.type.body.lineHeight,
    color:      t.color.accent.interactive,
  },
  scroll: {
    padding:       t.spacing[4],
    paddingBottom: t.spacing[10],
  },
  heading: {
    fontFamily:   t.type.heading1.fontFamily,
    fontSize:     t.type.heading1.size,
    lineHeight:   t.type.heading1.lineHeight,
    color:        t.color.text.heading,
    marginBottom: t.spacing[1],
  },
  subtitle: {
    fontFamily:   t.type.body.fontFamily,
    fontSize:     t.type.body.size,
    lineHeight:   t.type.body.lineHeight,
    color:        t.color.text.secondary,
    marginBottom: t.spacing[6],
  },
  option: {
    borderWidth:   1,
    borderColor:   t.color.surface.divider,
    borderRadius:  t.radius.md,
    padding:       t.spacing[4],
    marginBottom:  t.spacing[3],
    backgroundColor: t.color.surface.base,
  },
  optionSelected: {
    borderColor: t.color.accent.interactive,
    backgroundColor: t.color.surface.wash.amber,
  },
  optionHeader: {
    flexDirection:  'row',
    alignItems:     'center',
    gap:            t.spacing[2],
    marginBottom:   t.spacing[2],
  },
  radioIndicator: {
    width:        22,
    height:       22,
    borderRadius: 11,
    borderWidth:  2,
    borderColor:  t.color.accent.interactive,
    alignItems:   'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  radioDot: {
    width:        10,
    height:       10,
    borderRadius: 5,
    backgroundColor: t.color.accent.interactive,
  },
  optionLabel: {
    fontFamily: t.type.label.fontFamily,
    fontSize:   t.type.label.size,
    lineHeight: t.type.label.lineHeight,
    color:      t.color.text.primary,
    flex: 1,
  },
  badge: {
    backgroundColor: t.color.surface.wash.jade,
    borderRadius:    t.radius.sm,
    paddingVertical:   2,
    paddingHorizontal: t.spacing[2],
  },
  badgeText: {
    fontFamily: t.type.micro.fontFamily,
    fontSize:   t.type.micro.size,
    lineHeight: t.type.micro.lineHeight,
    color:      t.color.text.botanical,
  },
  optionDesc: {
    fontFamily: t.type.caption.fontFamily,
    fontSize:   t.type.caption.size,
    lineHeight: t.type.caption.lineHeight,
    color:      t.color.text.primary,
    marginLeft: t.spacing[6],
  },
  previewBox: {
    backgroundColor: t.color.surface.subtle,
    borderRadius:    t.radius.sm,
    padding:         t.spacing[3],
    marginTop:       t.spacing[3],
    marginLeft:      t.spacing[6],
  },
  // 🟡 fix: was color.text.secondary (jade-600) at 11sp — 4.21:1 FAILS AA
  // (BANNED per tokens.ts) AND breaks R4 (jade-600 requires ≥15sp). Switched to
  // text.primary (roselle-700, AAA at any size) — keeps the micro (11sp) size
  // for the small label without needing a font-size bump.
  previewLabel: {
    fontFamily: t.type.micro.fontFamily,
    fontSize:   t.type.micro.size,
    lineHeight: t.type.micro.lineHeight,
    color:      t.color.text.primary,
    marginBottom: t.spacing[1],
  },
  previewValue: {
    fontFamily: t.type.body.fontFamily,
    fontSize:   t.type.body.size,
    lineHeight: t.type.body.lineHeight,
    color:      t.color.text.primary,
  },
  // CS-5b modal
  modalBackdrop: {
    flex:            1,
    backgroundColor: t.scrim.color,
    justifyContent:  'center',
    paddingHorizontal: t.spacing[4],
  },
  confirmSheet: {
    backgroundColor: t.color.surface.base,
    borderRadius:    t.radius.lg,
    padding:         t.spacing[4],
  },
  confirmTitle: {
    fontFamily:   t.type.heading2.fontFamily,
    fontSize:     t.type.heading2.size,
    lineHeight:   t.type.heading2.lineHeight,
    color:        t.color.text.heading,
    marginBottom: t.spacing[3],
  },
  confirmMsg: {
    fontFamily:   t.type.body.fontFamily,
    fontSize:     t.type.body.size,
    lineHeight:   t.type.body.lineHeight,
    color:        t.color.text.primary,
    marginBottom: t.spacing[4],
  },
  confirmPrimaryBtn: {
    backgroundColor: t.color.accent.interactive,
    borderRadius:    t.radius.pill,
    minHeight:       t.button.primary.height,
    alignItems:      'center',
    justifyContent:  'center',
    paddingHorizontal: t.spacing[4],
    marginBottom:    t.spacing[2],
  },
  confirmPrimaryBtnText: {
    fontFamily: t.type.label.fontFamily,
    fontSize:   t.type.label.size,
    lineHeight: t.type.label.lineHeight,
    color:      t.color.text.onDark,
  },
  confirmCancelBtn: {
    borderWidth:     1,
    borderColor:     t.color.surface.divider,
    borderRadius:    t.radius.pill,
    minHeight:       t.button.primary.height,
    alignItems:      'center',
    justifyContent:  'center',
    paddingHorizontal: t.spacing[4],
  },
  confirmCancelBtnText: {
    fontFamily: t.type.body.fontFamily,
    fontSize:   t.type.body.size,
    lineHeight: t.type.body.lineHeight,
    color:      t.color.text.primary,
  },
});
}
