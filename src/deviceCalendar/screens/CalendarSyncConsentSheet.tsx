/**
 * CalendarSyncConsentSheet — CS-1 In-App Consent + Explainer Sheet
 *
 * HARD ORDERING (explainer-before-prompt, CAL-SCR-10):
 *   [1] Mother taps "เพิ่มลงปฏิทิน"
 *   [2] THIS SHEET appears (explainer + §1 consent copy + §2 propagation disclosure)
 *   [3] ONLY after tapping "เปิดการเพิ่มลงปฏิทิน" → OS permission prompt fires
 *
 * Legal copy: USE VERBATIM from calendar-sync-consent-copy.md v1.0.
 * Swipe-to-dismiss: DISABLED (ม.19 — explicit choice required).
 * Default OFF (ไม่ pre-tick, ไม่ default เปิด — AC-1.5, ม.19).
 *
 * Tokens: ห้องแม่ palette — consume theme.color/theme.spacing/theme.radius/theme.type only.
 * Trace: screens spec §2, functional §5.1, compliance §5, legal copy-doc v1.0.
 *
 * SECURITY: no health data in props or navigation params (SD-9).
 */

import React, { useEffect, useRef, useState } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  ScrollView,
  Modal,
  ActivityIndicator,
} from 'react-native';
import { useTheme, type ThemeTokens } from '../../theme/ThemeContext';
/**
 * How long the CS-1b decline-reassurance state stays visible before the sheet
 * auto-dismisses (calls onDecline()). Gives the user time to read
 * "ไม่เป็นไรค่ะ นัดของคุณยังอยู่ครบ…" before the modal closes.
 * 🔴 fix: previously callers hid/popped the modal in the SAME tick as decline
 * (setShowConsentSheet(false) / navigation.goBack()), so this state never
 * rendered even though the internal `declined` flag was set correctly.
 */
const DECLINE_REASSURANCE_MS = 2200;

// ─── Props ────────────────────────────────────────────────────────────────────

export interface CalendarSyncConsentSheetProps {
  /** Called when mother taps "เปิดการเพิ่มลงปฏิทิน" (grant). */
  onGrant: () => Promise<void>;
  /** Called when mother taps "ไม่ใช่ตอนนี้" (decline). */
  onDecline: () => void;
  /** Whether the sheet is visible. */
  visible: boolean;
  /** Current locale for bilingual display. */
  locale?: 'th' | 'en';
}

// ─── Legal copy (VERBATIM — calendar-sync-consent-copy.md v1.0) ───────────────

const COPY = {
  title_th:             'เพิ่มนัดของคุณลงปฏิทินในเครื่อง',
  title_en:             "Add your appointments to your phone's calendar",
  data_copy_th:
    'นัดฝากครรภ์ (ANC) ของคุณถือเป็น "ข้อมูลสุขภาพ" ที่กฎหมายคุ้มครองเป็นพิเศษ' +
    ' ถ้าคุณเปิดสิ่งนี้ แอปจะนำ วันและเวลานัด ของคุณไปสร้างเป็นรายการในปฏิทินของเครื่องนี้',
  data_copy_en:
    'Your antenatal (ANC) appointments count as "health data," which the law protects specially.' +
    " If you turn this on, the app will add the date and time of your appointments as events in this phone's calendar.",
  purpose_copy_th:
    'เพื่อให้คุณเห็นนัดของคุณในปฏิทินที่คุณใช้ทุกวัน จะได้ไม่ลืมไปตรวจตามกำหนด' +
    ' เราใช้ข้อมูลนี้เพื่อ "เพิ่มลงปฏิทิน" เท่านั้น ไม่นำไปวินิจฉัย ไม่วิเคราะห์ และไม่ทำโฆษณา',
  purpose_copy_en:
    "So you can see your appointments in the calendar you use every day and won’t miss a visit." +
    ' We use this only to “add them to your calendar” — never to diagnose, analyse, or advertise.',
  propagation_title_th: 'สิ่งที่ควรรู้',
  propagation_th:
    'แอปจะเขียนนัดลง "ปฏิทินของเครื่องนี้" เท่านั้น' +
    ' ถ้าคุณผูกบัญชี Google หรือ iCloud ไว้กับเครื่องอยู่แล้ว ระบบของโทรศัพท์เอง (ไม่ใช่แอปเรา)' +
    ' อาจซิงก์รายการเหล่านี้ขึ้นบัญชีนั้นต่อ ซึ่ง อาจถูกเก็บบนเซิร์ฟเวอร์นอกประเทศไทย' +
    ' ส่วนนี้อยู่ใต้ บัญชีและการตั้งค่าของคุณเอง ไม่ได้ผ่านเซิร์ฟเวอร์ของเรา' +
    ' คุณจัดการหรือปิดการซิงก์นี้ได้ในการตั้งค่าบัญชีของโทรศัพท์',
  propagation_en:
    'Good to know: the app writes appointments only to “this phone’s calendar.”' +
    ' If you already have a Google or iCloud account linked to this phone, the phone’s own system (not our app)' +
    ' may sync these events on to that account, which may be stored on servers outside Thailand.' +
    ' That part is under your own account and settings, not our servers.' +
    ' You can manage or turn off that sync in your phone’s account settings.',
  withdraw_th:
    'คุณ ปิดหรือถอนได้ทุกเมื่อ ที่ บัญชี › จัดการความยินยอม' +
    ' เมื่อปิด เราจะหยุดเพิ่มนัดใหม่ และจะถามคุณว่าจะให้ลบนัดที่แอปเคยเพิ่มไว้หรือเก็บไว้',
  withdraw_en:
    'You can turn this off or withdraw anytime in Account › Manage Permissions.' +
    ' When you turn it off, we stop adding new appointments and ask whether to remove the ones the app already added, or keep them.',
  version:       'เวอร์ชันข้อความ v1.0',
  grant_btn_th:  'เปิดการเพิ่มลงปฏิทิน',
  grant_btn_en:  'Turn on calendar sync',
  decline_btn_th:'ไม่ใช่ตอนนี้',
  decline_btn_en:'Not now',
  decline_note_th:
    'ไม่เป็นไรค่ะ นัดของคุณยังอยู่ครบในแอป เพียงแต่จะไม่ถูกเพิ่มลงปฏิทินของเครื่อง เปิดได้ทุกเมื่อภายหลัง',
  decline_note_en:
    "That's okay — your appointments still stay in the app; they just won't be added to your phone's calendar. You can turn this on later anytime.",
  close_btn:     'ปิด / Close',
} as const;

// ─── Component ────────────────────────────────────────────────────────────────

export function CalendarSyncConsentSheet({
  visible,
  onGrant,
  onDecline,
  locale = 'th',
}: CalendarSyncConsentSheetProps) {
  const { t: theme } = useTheme();
  const s = makeStyles(theme);
  const [declined, setDeclined] = useState(false);
  const [loading,  setLoading]  = useState(false);
  const autoDismissTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const th = locale === 'th';

  // Clear any pending auto-dismiss timer on unmount (avoid calling onDecline
  // on an unmounted parent / leaking a timer across re-renders).
  useEffect(() => {
    return () => {
      if (autoDismissTimerRef.current) clearTimeout(autoDismissTimerRef.current);
    };
  }, []);

  async function handleGrant() {
    setLoading(true);
    try {
      await onGrant();
    } finally {
      setLoading(false);
    }
  }

  function handleDecline() {
    // 🔴 fix: render the CS-1b reassurance FIRST (declined=true) and defer
    // onDecline() — the actual dismiss signal to the parent — until after a
    // short delay. Previously onDecline() was called synchronously here, and
    // both callers (CalendarSyncSettingsScreen / RootNavigator) hide/pop the
    // modal in that same tick, so the reassurance branch below was unreachable
    // even though `declined` was set correctly.
    setDeclined(true);
    if (autoDismissTimerRef.current) clearTimeout(autoDismissTimerRef.current);
    autoDismissTimerRef.current = setTimeout(() => {
      onDecline();
    }, DECLINE_REASSURANCE_MS);
  }

  function handleDeclineCloseNow() {
    // Manual close — user tapped "ปิด / Close" before the auto-dismiss timer
    // fired. Cancel the timer and dismiss immediately (no double-call).
    if (autoDismissTimerRef.current) {
      clearTimeout(autoDismissTimerRef.current);
      autoDismissTimerRef.current = null;
    }
    setDeclined(false);
    onDecline();
  }

  if (declined) {
    // CS-1b — Post-decline reassurance state.
    // `visible={true}` unconditionally (not the `visible` prop): this state
    // must render regardless of what the parent's visibility flag has become,
    // since the parent may have already flipped it to hide/pop the sheet.
    // The auto-dismiss timer above is what actually ends this state.
    return (
      <Modal
        visible
        transparent
        animationType="slide"
        onRequestClose={() => {/* swipe-to-dismiss disabled — ม.19 */}}
        accessibilityViewIsModal
      >
        <View style={s.backdrop}>
          <View style={s.sheet}>
            <View style={s.scrollContent}>
              <Text
                style={s.body}
                testID="consent-cal-decline-note"
                accessibilityRole="text"
                accessibilityLiveRegion="assertive"
              >
                {th ? COPY.decline_note_th : COPY.decline_note_en}
              </Text>
              <View style={s.stickyButtons}>
                <TouchableOpacity
                  style={s.quietBtnBordered}
                  onPress={handleDeclineCloseNow}
                  testID="consent-cal-decline-close-btn"
                  accessibilityRole="button"
                  accessibilityLabel={COPY.close_btn}
                >
                  <Text style={s.quietBtnText}>{COPY.close_btn}</Text>
                </TouchableOpacity>
              </View>
            </View>
          </View>
        </View>
      </Modal>
    );
  }

  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      onRequestClose={() => {/* swipe-to-dismiss disabled — ม.19 */}}
      accessibilityViewIsModal
    >
      <View style={s.backdrop}>
        <View style={s.sheet}>
          <ScrollView contentContainerStyle={s.scrollContent}>
            {/* Title — heading level 2 */}
            <Text
              style={s.headline}
              accessibilityRole="header"
              accessibilityLiveRegion="assertive"
            >
              {th ? COPY.title_th : COPY.title_en}
            </Text>

            <View style={s.divider} />

            {/* §1 data_copy — VERBATIM */}
            <Text style={s.body} accessibilityRole="text">
              {th ? COPY.data_copy_th : COPY.data_copy_en}
            </Text>

            {/* §1 purpose_copy — VERBATIM */}
            <Text style={[s.body, s.mt12]} accessibilityRole="text">
              {th ? COPY.purpose_copy_th : COPY.purpose_copy_en}
            </Text>

            {/* §2 Propagation disclosure box */}
            <View
              style={s.infoBox}
              accessible
              accessibilityLabel={
                COPY.propagation_title_th + ': ' +
                (th ? COPY.propagation_th : COPY.propagation_en)
              }
            >
              {/* 🟡 KNOWN GAP (reported, not fixed here): no propagation_title_en
                  exists in the VERBATIM legal-copy set (calendar-sync-consent-copy.md
                  v1.0) — renders the Thai title even when locale='en'. Do NOT
                  invent EN legal copy client-side; needs a doc-owner-approved
                  EN string added to the copy doc + this COPY object. */}
              <Text style={s.infoBoxTitle} accessible={false}>
                {COPY.propagation_title_th}
              </Text>
              <Text style={s.caption} accessible={false}>
                {th ? COPY.propagation_th : COPY.propagation_en}
              </Text>
            </View>

            {/* §1 withdraw_copy — VERBATIM */}
            <Text style={[s.caption, s.mt12]} accessibilityRole="text">
              {th ? COPY.withdraw_th : COPY.withdraw_en}
            </Text>

            <Text style={[s.captionMuted, s.mt8]}>{COPY.version}</Text>
            <View style={s.divider} />
          </ScrollView>

          {/* Sticky action buttons — outside ScrollView so always visible */}
          <View style={s.stickyButtons}>
            <TouchableOpacity
              style={[s.primaryBtn, loading && s.primaryBtnDisabled]}
              onPress={handleGrant}
              disabled={loading}
              testID="consent-cal-grant-btn"
              accessibilityRole="button"
              accessibilityLabel={
                th
                  ? 'เปิดการเพิ่มนัดลงปฏิทินในเครื่อง'
                  : 'Turn on calendar sync'
              }
              accessibilityHint={
                th
                  ? 'แอปจะขอสิทธิ์ปฏิทินหลังจากนี้'
                  : 'App will request calendar permission next'
              }
              accessibilityState={{ busy: loading }}
            >
              {loading ? (
                <ActivityIndicator color={theme.color.text.onDark} />
              ) : (
                <Text style={s.primaryBtnText}>
                  {th ? COPY.grant_btn_th : COPY.grant_btn_en}
                </Text>
              )}
            </TouchableOpacity>

            <TouchableOpacity
              style={s.quietBtn}
              onPress={handleDecline}
              disabled={loading}
              testID="consent-cal-decline-btn"
              accessibilityRole="button"
              accessibilityLabel={
                th
                  ? 'ไม่ใช่ตอนนี้ ปิดหน้าต่างนี้'
                  : 'Not now, close this sheet'
              }
            >
              <Text style={s.quietBtnText}>
                {th ? COPY.decline_btn_th : COPY.decline_btn_en}
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      </View>
    </Modal>
  );
}

// ─── Styles — ห้องแม่ tokens only (no inline hex/px) ──────────────────────────

function makeStyles(t: ThemeTokens) {
  return StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: t.scrim.color,
    justifyContent: 'flex-end',
  },
  sheet: {
    backgroundColor: t.color.surface.base,
    borderTopLeftRadius: t.radius.lg,
    borderTopRightRadius: t.radius.lg,
    maxHeight: '92%' as unknown as number,  // RN accepts string for maxHeight
  },
  scrollContent: {
    padding: t.spacing[4],
    paddingBottom: t.spacing[2],
  },
  headline: {
    fontFamily: t.type.heading2.fontFamily,
    fontSize:   t.type.heading2.size,
    lineHeight: t.type.heading2.lineHeight,
    color:      t.color.text.heading,
    marginBottom: t.spacing[3],
  },
  body: {
    fontFamily: t.type.body.fontFamily,
    fontSize:   t.type.body.size,
    lineHeight: t.type.body.lineHeight,
    color:      t.color.text.primary,
  },
  caption: {
    fontFamily: t.type.caption.fontFamily,
    fontSize:   t.type.caption.size,
    lineHeight: t.type.caption.lineHeight,
    color:      t.color.text.primary,
  },
  captionMuted: {
    fontFamily: t.type.caption.fontFamily,
    fontSize:   t.type.caption.size,
    lineHeight: t.type.caption.lineHeight,
    color:      t.color.text.secondary,
  },
  infoBox: {
    backgroundColor: t.color.surface.subtle,
    borderColor:     t.color.surface.divider,
    borderWidth:     1,
    borderRadius:    t.radius.md,
    padding:         t.spacing[4],
    marginTop:       t.spacing[3],
  },
  infoBoxTitle: {
    fontFamily: t.type.label.fontFamily,
    fontSize:   t.type.label.size,
    lineHeight: t.type.label.lineHeight,
    color:      t.color.text.primary,
    marginBottom: t.spacing[1],
  },
  divider: {
    height:          1,
    backgroundColor: t.color.surface.divider,
    marginVertical:  t.spacing[3],
  },
  mt12: { marginTop: t.spacing[3] },
  mt8:  { marginTop: t.spacing[2] },
  stickyButtons: {
    padding:    t.spacing[4],
    paddingTop: t.spacing[2],
    gap:        t.spacing[2],
  },
  primaryBtn: {
    backgroundColor: t.color.accent.interactive,
    borderRadius:    t.radius.pill,
    minHeight:       t.button.primary.height,
    alignItems:      'center',
    justifyContent:  'center',
    paddingHorizontal: t.spacing[4],
  },
  primaryBtnDisabled: {
    opacity: 0.6,
  },
  primaryBtnText: {
    fontFamily: t.type.label.fontFamily,
    fontSize:   t.type.label.size,
    lineHeight: t.type.label.lineHeight,
    color:      t.color.text.onDark,
  },
  quietBtn: {
    borderRadius:    t.radius.pill,
    minHeight:       t.button.primary.height,
    alignItems:      'center',
    justifyContent:  'center',
    paddingHorizontal: t.spacing[4],
  },
  quietBtnBordered: {
    borderWidth:     1,
    borderColor:     t.color.surface.divider,
    borderRadius:    t.radius.pill,
    minHeight:       t.button.primary.height,
    alignItems:      'center',
    justifyContent:  'center',
    paddingHorizontal: t.spacing[4],
  },
  quietBtnText: {
    fontFamily: t.type.body.fontFamily,
    fontSize:   t.type.body.size,
    lineHeight: t.type.body.lineHeight,
    color:      t.color.text.primary,
  },
});
}
