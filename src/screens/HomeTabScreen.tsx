/**
 * HomeTabScreen — Home tab (Mother's Room flagship re-skin; §4.1).
 *
 * v3 mother-room (mother-room-build-spec.md §4.1, §4.2, §4.3).
 * Re-skinned in place — all business logic, navigation callbacks, and
 * screen-state transitions are UNCHANGED from v2.
 *
 * Responsibilities (unchanged):
 *   1. Profile GET + lifecycle branching.
 *   2. Updates PregnancyProfileContext via useProfileSnapshotSetter().
 *   3. Renders Mother's Room layout per §4.1:
 *        Greeting bar → week hero → JasmineDivider → baby subtitle
 *        → progress line → [hairline] → AccentRow data rows → amber CTA.
 *   4. Screen states (§4.1 state matrix): loading, empty, error, offline,
 *        populated, loss (lifecycle='ended'), needs-onboarding.
 *
 * Key Mother's Room visual changes from v2 (§1.8 / §4.1):
 *   - Week hero: flat (no card border), 32sp Sarabun-SemiBold roselle-900.
 *   - JasmineDivider between week hero text and baby-size subtitle.
 *   - Progress: 4dp amber-600 fill on ivory-200 track.
 *   - Data rows: AccentRow (3dp left accent bar).
 *   - CTA: ONE amber card (amber-700, 52dp, elev/1).
 *   - Loss state (lifecycle='ended'): week hero hidden; date in heading1 style;
 *       kick-count row hidden.
 *   - Fonts: Sarabun-SemiBold / Sarabun-Regular throughout (no IBMPlexSans).
 *   - Colors: all via theme.color.* (no inline hex).
 *
 * Constraint (§6B): MUST NOT embed VirtualizedList, FlatList, or CalendarScreen.
 *
 * Navigation callbacks:
 *   onLogout             → performLogout + reset to Welcome
 *   onNeedsProfile       → reset to ProfileSetup (GET 404)
 *   onBirthEvent(v)      → navigate to BirthEvent (T3 only)
 *   onSuggestions        → navigate to Suggestions
 *   onKickCount          → navigate to KickCountHome (pregnant wk≥32 kick row tap)
 *   onSupplies           → switch to Supplies tab
 *   onCalendar           → switch to Calendar tab
 *   onDoctorReport       → navigate to DoctorReport
 *   onCapture            → navigate to CaptureScreen (amber CTA tap)
 *   WeeklyMilestoneSheet → managed internally (week-zone tap → internal state; §4.2)
 *
 * Security: never log accessToken or health field values (SD-9).
 */

import React, { useState, useEffect, useCallback, useRef } from 'react';
import { useFocusEffect } from '@react-navigation/native';
import {
  View,
  Text,
  TouchableOpacity,
  Pressable,
  StyleSheet,
  SafeAreaView,
  ScrollView,
  AppState,
  type AppStateStatus,
} from 'react-native';
import type { TokenStorage } from '../auth/tokenStorage';
import { createPregnancyClient } from '../pregnancy/pregnancyApiClient';
import {
  computeGestationalAge,
  localCivilToday,
} from '../pregnancy/gestationalAge';
import { computePostpartumAge } from '../pregnancy/postpartumAge';
import type { GestationalAge, Stage } from '../pregnancy/gestationalAge';
import type { PostpartumAge } from '../pregnancy/postpartumAge';
import type { PregnancyProfile } from '../pregnancy/types';
import { useProfileSnapshotSetter } from '../pregnancy/PregnancyProfileContext';
import { useT } from '../i18n/LanguageContext';
import { formatCivilDate } from '../i18n/messages';
import { consentStore } from '../consent/consentStore';
import { createConsentApiClient } from '../consent/consentApiClient';
import { drainConsentQueue } from '../consent/consentSync';
import { runHomeTabProfileVerbDrain } from './homeTabProfileVerbDrain';
import { applyAdoptedProfileToHomeTab } from './homeTabAdoptOnDrain';
import { getOfferable } from '../suggestion/suggestionEngine';
import { suggestionStore } from '../suggestion/suggestionStore';
import { SuggestionBanner } from '../suggestion/SuggestionBanner';
import type { SuggestionKey, OfferableSuggestion } from '../suggestion/types';
import { resolveCalendarDashboardSections } from './calendarDashboardSections';
import { showPregnancyContent } from '../pregnancy/pregnancyContentGate';
import { resolveSuggestionAction } from './calendarTabSuggestionRouting';
import { loadProfileIntoSnapshot } from './homeTabSnapshotLoader';
import { useTheme, type ThemeTokens } from '../theme/ThemeContext';
import {
  StageT1Icon,
  StageT2Icon,
  StageT3Icon,
  PostpartumStageIcon,
} from '../icons';
import { BabySizeSection } from '../home/BabySizeSection';
import { AccentRow } from '../home/AccentRow';
import { JasmineDivider } from '../illustrations/JasmineDivider';
import { WeeklyMilestoneSheet } from './WeeklyMilestoneSheet';

// ─── Props ────────────────────────────────────────────────────────────────────

export interface HomeTabScreenProps {
  tokenStorage: TokenStorage;
  apiBaseUrl: string;
  /** Route through performLogout + reset to Welcome on session expiry. */
  onLogout: () => void;
  /** Reset to ProfileSetup (GET 404). Tab bar suppressed. */
  onNeedsProfile: () => void;
  /** Navigate to BirthEvent (T3 only). Passes current profile version for If-Match header. */
  onBirthEvent: (profileVersion: number) => void;
  /** Navigate to SuggestionFlowScreen. */
  onSuggestions?: () => void;
  /** Navigate to KickCountHomeScreen (pregnant wk≥32 kick-count row tapped). */
  onKickCount?: () => void;
  /**
   * Navigate to ContractionHistoryScreen (pregnant wk≥36 contraction row
   * tapped — TASK #135). Mirrors kick-count's single-tap-target row pattern
   * (AccentRow supports one onPress): row → history (S3); S1 timer is
   * reachable from history's own "+" FAB (contraction-logging-ui.md §5.1/§6.1
   * both list History "+" FAB as an S1 entry point).
   */
  onContraction?: () => void;
  /** Switch to the Supplies tab (suggestion CTA). */
  onSupplies?: () => void;
  /** Switch to the Calendar tab (suggestion CTA). */
  onCalendar?: () => void;
  /**
   * Navigate to DoctorReport root-stack screen.
   * Spec §3.3: only called when snapshot !== null.
   */
  onDoctorReport: () => void;
  /**
   * Navigate to CaptureScreen (amber CTA tap / loss-state CTA).
   * §4.1: amber CTA → CaptureScreen.
   */
  onCapture?: () => void;
  /**
   * Navigate to FeedingLogScreen (Bug #4 — entry moved here from Supplies tab).
   * POSTPARTUM ONLY (Task #121 fix): infant_feeding is a postpartum feature —
   * it must never appear while lifecycle==='pregnant' (there is no baby to
   * feed yet). NOT shown in the pregnant branch, and hidden in loss state too.
   * SD-9: no health data in this prop — it is a navigation callback only.
   * FW-1: row label is a neutral Thai verb ("บันทึกการให้นม") only.
   */
  onFeedingLog?: () => void;
  // WeeklyMilestoneSheet is managed internally — week-zone tap opens it via local state (§4.2).
}

// ─── Screen state ─────────────────────────────────────────────────────────────

type ScreenState =
  | { kind: 'loading' }
  | { kind: 'pregnant'; profile: PregnancyProfile; ga: GestationalAge }
  | { kind: 'postpartum'; profile: PregnancyProfile; pp: PostpartumAge }
  | { kind: 'needs-onboarding' }
  | { kind: 'error'; message: string };

// ─── Stage icon helpers ───────────────────────────────────────────────────────

const STAGE_ICONS: Record<Stage, React.FC<{ color: string; size: number }>> = {
  T1: StageT1Icon,
  T2: StageT2Icon,
  T3: StageT3Icon,
};

// ─── Mother's Room Progress Bar (§4.1: amber-600 fill, 4dp) ─────────────────

function ProgressLine({ progress }: { progress: number }): React.JSX.Element {
  const { t } = useT();
  const { t: theme } = useTheme();
  const progressStyles = makeProgressStyles(theme);
  const pct = Math.round(Math.max(0, Math.min(100, progress * 100)));
  return (
    <View
      style={progressStyles.container}
      accessibilityRole="progressbar"
      accessibilityValue={{ min: 0, max: 100, now: pct }}
      accessibilityLabel={t('home.progressA11y', { pct })}
    >
      <View style={progressStyles.track}>
        {/* Filled segment — amber-600 */}
        <View style={[progressStyles.fill, { flex: pct }]} />
        {/* Remaining segment — ivory-200 track */}
        {100 - pct > 0 && (
          <View style={[progressStyles.remain, { flex: 100 - pct }]} />
        )}
      </View>
      <Text style={progressStyles.label}>{`${pct}%`}</Text>
    </View>
  );
}

function makeProgressStyles(t: ThemeTokens) {
  return StyleSheet.create({
  container: { gap: t.spacing[1] },
  track: {
    flexDirection: 'row',
    height: t.progress.height,              // 4dp — §4.1
    borderRadius: t.radius.pill,
    overflow: 'hidden',
    backgroundColor: t.progress.track.color, // #E8DDD5 divider
  },
  fill: {
    height: t.progress.height,
    backgroundColor: t.progress.fill.color, // amber-600 #B8720E
  },
  remain: {
    height: t.progress.height,
    backgroundColor: t.progress.track.color,
  },
  label: {
    fontFamily: t.type.caption.fontFamily,  // Sarabun-Regular
    fontSize: t.type.caption.size,          // 13sp
    lineHeight: t.type.caption.lineHeight,  // 21sp
    color: t.color.text.botanical,          // jade-800 #2F5042 — AAA at any size (R4 §0)
    textAlign: 'right',
  },
});
}

// ─── Week Hero Zone (§4.1 flat, no card) ──────────────────────────────────────
//
// §4.2: The entire zone is a single tappable area → opens WeeklyMilestoneSheet.
// Touch target ≥56dp (enforced via minHeight on Pressable).

function WeekHeroZone({
  profile,
  ga,
  isLoss,
  onPress,
}: {
  profile: PregnancyProfile;
  ga?: GestationalAge;
  isLoss: boolean;
  onPress?: () => void;
}): React.JSX.Element {
  const { t, locale } = useT();
  const { t: theme } = useTheme();
  const weekHeroStyles = makeWeekHeroStyles(theme);

  // §4.1 Loss state: date replaces week counter (heading1: 24sp Sarabun-SemiBold)
  const lossDate = profile.edd
    ? formatCivilDate(profile.edd, locale)
    : formatCivilDate(localCivilToday(), locale);

  const weekLabel = ga
    ? ga.suppressDayDisplay
      ? t('home.weekDisplay', { n: ga.displayedWeek })
      : ga.gestationalDay > 0
        ? t('home.weekDisplayDays', { n: ga.displayedWeek, d: ga.gestationalDay })
        : t('home.weekDisplay', { n: ga.displayedWeek })
    : '';

  // §4.1: Baby-size subtitle — shown at 15sp jade-600 (meets R4: exactly 15sp).
  // The BabySizeSection renders its own subtitle; we show a flat text line here.
  const a11yLabel = isLoss ? lossDate : weekLabel;

  return (
    <Pressable
      testID="home-week-hero"
      style={weekHeroStyles.zone}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${a11yLabel} ${t('home.tapForMilestone')}`}
      // §4.2: minimum 56dp height for the tappable zone
    >
      {/* §4.1 Loss state: show date in heading1 style; hide week counter */}
      {isLoss ? (
        <Text
          testID="home-week-hero-text"
          style={weekHeroStyles.lossDateText}
          accessibilityRole="text"
        >
          {lossDate}
        </Text>
      ) : (
        <Text
          testID="home-week-hero-text"
          style={weekHeroStyles.weekText}
          accessibilityRole="text"
          accessibilityLabel={weekLabel}
        >
          {weekLabel}
        </Text>
      )}

      {/* §4.1: JasmineDivider between week hero text and baby-size subtitle */}
      {/* §3.1: decorative — hidden from a11y tree */}
      <JasmineDivider color={theme.color.accent.botanical} />
    </Pressable>
  );
}

function makeWeekHeroStyles(t: ThemeTokens) {
  return StyleSheet.create({
  zone: {
    minHeight: 56,                        // §4.2: minimum tappable zone height
    paddingHorizontal: t.spacing[0],      // flush with scroll content
    paddingTop: t.spacing[2],             // 8dp top breathing room
    paddingBottom: t.spacing[2],          // 8dp below divider before subtitle
    gap: t.spacing[2],                    // 8dp between week text and jasmine divider
  },
  weekText: {
    fontFamily: t.type.display.fontFamily,  // Sarabun-SemiBold
    fontSize: t.type.display.size,          // 32sp
    lineHeight: t.type.display.lineHeight,  // 52sp — §0 R2 ≥1.6× Thai rule
    color: t.color.text.heading,            // roselle-900 #4A2230
  },
  lossDateText: {
    // §4.1 Loss state: "10 กรกฎาคม 2569" Sarabun/600 24sp (type.heading1)
    fontFamily: t.type.heading1.fontFamily, // Sarabun-SemiBold
    fontSize: t.type.heading1.size,         // 24sp
    lineHeight: t.type.heading1.lineHeight, // 39sp — §0 R2 ≥1.6× Thai rule
    color: t.color.text.heading,            // roselle-900 #4A2230
  },
});
}

// ─── Greeting bar (§4.1 flat, not a card) ─────────────────────────────────────
// Sarabun/400 15sp roselle-700; no background card.

function GreetingBar(): React.JSX.Element {
  const { t } = useT();
  const { t: theme } = useTheme();
  const greetingStyles = makeGreetingStyles(theme);
  return (
    <View style={greetingStyles.bar}>
      <Text
        style={greetingStyles.text}
        accessibilityRole="text"
      >
        {t('home.greeting')}
      </Text>
    </View>
  );
}

function makeGreetingStyles(t: ThemeTokens) {
  return StyleSheet.create({
  bar: {
    paddingVertical: t.spacing[1],    // 4dp
  },
  text: {
    fontFamily: t.type.body.fontFamily,   // Sarabun-Regular
    fontSize: t.type.body.size,           // 15sp
    lineHeight: t.type.body.lineHeight,   // 25sp
    color: t.color.text.primary,          // roselle-700 #7A3A52 (7.70:1 AAA)
  },
});
}

// ─── StageBanner (stage label + week, for non-loss pregnant mode) ─────────────
// Now minimal — the week hero zone handles the big display number.
// StageBanner shows just the stage name + T3 birth CTA.

function StageBadge({
  profile,
  ga,
  onBirthEvent,
}: {
  profile: PregnancyProfile;
  ga: GestationalAge;
  onBirthEvent: () => void;
}): React.JSX.Element {
  const { t } = useT();
  const { t: theme } = useTheme();
  const stageBadgeStyles = makeStageBadgeStyles(theme);
  const stage = ga.currentStage;
  const stageName = t(`stage.${stage}` as 'stage.T1' | 'stage.T2' | 'stage.T3');
  const StageIcon = STAGE_ICONS[stage];
  const isT3 = stage === 'T3';

  return (
    <View style={stageBadgeStyles.outer}>
      {/*
        A11Y FIX: the stage label row is decorative-summary text only, so it is
        collapsed via accessibilityElementsHidden — but the T3 birth-event CTA
        MUST live OUTSIDE this hidden container (containment rule: an
        accessibilityElementsHidden subtree swallows ALL descendants on
        VoiceOver, including nested TouchableOpacity — making the birth CTA
        permanently unreachable to a screen-reader user). Previously the CTA
        was a sibling INSIDE stageBadgeStyles.row (hidden), so a VoiceOver user
        could never register a birth event. Moved to a true sibling below.
      */}
      <View style={stageBadgeStyles.row} accessibilityElementsHidden={true}>
        <StageIcon color={theme.color.accent.identity} size={20} />
        <Text style={stageBadgeStyles.label}>{stageName}</Text>
      </View>
      {isT3 && (
        <TouchableOpacity
          testID="home-birth-cta"
          style={stageBadgeStyles.birthCta}
          onPress={onBirthEvent}
          accessibilityRole="button"
          accessibilityLabel={t('home.birthCtaA11y')}
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
        >
          <Text style={stageBadgeStyles.birthCtaText}>{t('home.birthCta')}</Text>
        </TouchableOpacity>
      )}
    </View>
  );
}

function makeStageBadgeStyles(t: ThemeTokens) {
  return StyleSheet.create({
  outer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: t.spacing[2],
    flexWrap: 'wrap',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: t.spacing[2],
  },
  label: {
    fontFamily: t.type.label.fontFamily,    // Sarabun-SemiBold
    fontSize: t.type.label.size,            // 15sp
    lineHeight: t.type.label.lineHeight,    // 24sp
    color: t.color.text.primary,            // roselle-900 #4A2230
  },
  birthCta: {
    marginLeft: t.spacing[1],
    paddingVertical: t.spacing[1],          // 4dp vertical padding for tap target
    minHeight: 48,                          // a11y touch-target rule: ≥48dp
    justifyContent: 'center',
  },
  birthCtaText: {
    fontFamily: t.type.label.fontFamily,    // Sarabun-SemiBold
    fontSize: t.type.label.size,            // 15sp
    color: t.color.accent.interactive,      // amber-700 #9A5F0A — sole interactive accent
    textDecorationLine: 'underline',
  },
});
}

// ─── Postpartum banner (unchanged except font + color tokens) ────────────────

function PostpartumBanner({ profile, pp }: { profile: PregnancyProfile; pp: PostpartumAge }): React.JSX.Element {
  const { t, locale } = useT();
  const { t: theme } = useTheme();
  const ppBannerStyles = makePpBannerStyles(theme);
  let ageLabel: string;
  if (pp.postpartumWeek < 1) {
    ageLabel = t('home.babyAgeDays', { n: pp.postpartumDays });
  } else if (pp.postpartumDay === 0) {
    ageLabel = t('home.babyAgeWeeks', { n: pp.postpartumWeek });
  } else {
    ageLabel = t('home.babyAgeWeeksAndDays', { n: pp.postpartumWeek, d: pp.postpartumDay });
  }
  const stageLabel = t('home.postpartumStage', { n: pp.postpartumWeek });
  const birthDateFormatted = profile.birthDate ? formatCivilDate(profile.birthDate, locale) : '';

  return (
    <View
      testID="home-postpartum-banner"
      style={ppBannerStyles.card}
      accessibilityRole="text"
      accessibilityLabel={`${stageLabel} — ${ageLabel}`}
    >
      <PostpartumStageIcon color={theme.color.accent.botanical} size={28} />
      <View style={ppBannerStyles.textCol}>
        <Text style={ppBannerStyles.stageLabel} accessibilityElementsHidden={true}>{stageLabel}</Text>
        <Text style={ppBannerStyles.ageLabel}>{ageLabel}</Text>
        {birthDateFormatted ? (
          <Text style={ppBannerStyles.birthdateLine} accessibilityElementsHidden={true}>
            {t('home.birthDateLine', { date: birthDateFormatted })}
          </Text>
        ) : null}
      </View>
    </View>
  );
}

function makePpBannerStyles(t: ThemeTokens) {
  return StyleSheet.create({
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: t.color.surface.subtle, // ivory-200 #F5EDE6 (warm, not green)
    borderRadius: t.radius.md,               // 12dp
    borderWidth: 1,
    borderColor: t.color.surface.divider,    // #E8DDD5
    padding: t.spacing[4],                   // 16dp
    gap: t.spacing[3],                       // 12dp
  },
  textCol: { flex: 1, gap: t.spacing[1] },
  stageLabel: {
    fontFamily: t.type.label.fontFamily,     // Sarabun-SemiBold
    fontSize: t.type.label.size,             // 15sp
    lineHeight: t.type.label.lineHeight,     // 24sp
    color: t.color.text.botanical,           // jade-800 #2F5042
  },
  ageLabel: {
    fontFamily: t.type.heading2.fontFamily,  // Sarabun-SemiBold
    fontSize: t.type.heading2.size,          // 20sp
    lineHeight: t.type.heading2.lineHeight,  // 33sp
    color: t.color.text.heading,             // roselle-900 #4A2230
  },
  birthdateLine: {
    fontFamily: t.type.caption.fontFamily,   // Sarabun-Regular
    fontSize: t.type.caption.size,           // 13sp
    lineHeight: t.type.caption.lineHeight,   // 21sp
    color: t.color.text.botanical,           // jade-800 #2F5042 (safe AAA at 13sp)
  },
});
}

// ─── Postpartum day card ───────────────────────────────────────────────────────

function PostpartumDayCard({ pp }: { pp: PostpartumAge }): React.JSX.Element {
  const { t } = useT();
  const { t: theme } = useTheme();
  const ppCardStyles = makePpCardStyles(theme);
  return (
    <View
      style={ppCardStyles.card}
      accessibilityRole="text"
      accessibilityLabel={`${pp.postpartumDays} ${t('home.daysSinceBirth')}`}
    >
      <Text style={ppCardStyles.number}>{pp.postpartumDays}</Text>
      <Text style={ppCardStyles.label}>{t('home.daysSinceBirth')}</Text>
    </View>
  );
}

function makePpCardStyles(t: ThemeTokens) {
  return StyleSheet.create({
  card: {
    backgroundColor: t.color.surface.base,  // ivory-100 #FBF6F1
    borderRadius: t.radius.md,              // 12dp
    borderWidth: 1,
    borderColor: t.color.surface.divider,   // #E8DDD5
    padding: t.spacing[6],                  // 24dp
    alignItems: 'flex-start',
  },
  number: {
    fontFamily: t.type.display.fontFamily,  // Sarabun-SemiBold
    fontSize: t.type.display.size,          // 32sp
    lineHeight: t.type.display.lineHeight,  // 52sp
    color: t.color.accent.botanical,        // jade-800 #2F5042
  },
  label: {
    fontFamily: t.type.body.fontFamily,     // Sarabun-Regular
    fontSize: t.type.body.size,             // 15sp
    lineHeight: t.type.body.lineHeight,     // 25sp
    color: t.color.text.secondary,          // jade-600 #4A7A5C — ≥15sp ✓ (R4)
  },
});
}

// ─── Loading skeleton (§4.1 state 1) ─────────────────────────────────────────

function Skeleton(): React.JSX.Element {
  const { t } = useT();
  const { t: theme } = useTheme();
  const skelStyles = makeSkelStyles(theme);
  return (
    <View style={skelStyles.container} accessibilityLabel={t('home.loading')}>
      {/* Week-hero bone: 32sp × 52LH */}
      <View style={skelStyles.heroBone} />
      {/* Jasmine divider bone: thin horizontal line */}
      <View style={skelStyles.dividerBone} />
      {/* Data row bones (56dp each) */}
      <View style={[skelStyles.bone, { height: 56 }]} />
      <View style={[skelStyles.bone, { height: 56 }]} />
      {/* CTA button bone: 52dp */}
      <View style={[skelStyles.bone, { height: theme.button.primary.height, borderRadius: theme.radius.md }]} />
    </View>
  );
}

function makeSkelStyles(t: ThemeTokens) {
  return StyleSheet.create({
  container: { gap: t.spacing[3] },   // 12dp
  heroBone: {
    height: t.type.display.lineHeight,  // 52dp (matches week hero line-height)
    borderRadius: t.radius.sm,          // 6dp
    backgroundColor: t.skeleton.color,  // ivory-200 #F5EDE6
    width: '60%',
  },
  dividerBone: {
    height: 1,
    backgroundColor: t.skeleton.color,
    width: '100%',
  },
  bone: {
    height: 24,
    borderRadius: t.radius.sm,
    backgroundColor: t.skeleton.color,
    width: '100%',
  },
});
}

// ─── Amber CTA Card (§4.1 ONE per screen; sole interactive accent) ────────────

function AmberCtaCard({
  label,
  onPress,
}: {
  label: string;
  onPress?: () => void;
}): React.JSX.Element {
  const { t: theme } = useTheme();
  const ctaStyles = makeCtaStyles(theme);
  return (
    <TouchableOpacity
      testID="home-amber-cta"
      style={ctaStyles.card}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
    >
      <Text style={ctaStyles.label}>{label}</Text>
      <Text style={ctaStyles.arrow} accessibilityElementsHidden={true}>{'→'}</Text>
    </TouchableOpacity>
  );
}

function makeCtaStyles(t: ThemeTokens) {
  return StyleSheet.create({
  card: {
    backgroundColor: t.button.primary.bg,       // amber-700 #9A5F0A
    borderRadius: t.button.primary.radius,       // 12dp (radius.md)
    height: t.button.primary.height,             // 52dp
    paddingHorizontal: t.spacing[4],             // 16dp
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    // §1.3 elev/1: warm shadow
    shadowColor: t.elev[1].shadowColor,
    shadowOffset: t.elev[1].shadowOffset,
    shadowOpacity: t.elev[1].shadowOpacity,
    shadowRadius: t.elev[1].shadowRadius,
    elevation: t.elev[1].elevation,
  },
  label: {
    fontFamily: t.type.label.fontFamily,   // Sarabun-SemiBold
    fontSize: t.type.label.size,           // 15sp
    lineHeight: t.type.label.lineHeight,   // 24sp
    color: t.button.primary.text,          // #FFFFFF
  },
  arrow: {
    fontFamily: t.type.label.fontFamily,
    fontSize: t.type.label.size,
    color: t.button.primary.text,
  },
});
}

// ─── Error panel (§4.1 state 3) ───────────────────────────────────────────────
//
// FIX (offline state): §4.1's state matrix promises a distinct, calm "offline"
// state (theme.offlinePill token exists precisely for this) rather than collapsing
// every failure into the generic error panel. `isOffline` renders the calm
// offlinePill treatment (same visual language as KickCountHomeScreen /
// ExpensesScreen / MedicationPlanListScreen's offline pills) instead of the
// alarming heading + retry-only panel.
//
// KNOWN GAP (reported — see PR notes): the network-error signal is currently
// approximated from `message === 'Network request failed'` (the literal
// string RN's fetch polyfill throws on a real network failure, and the same
// string other API clients in this codebase — e.g. consentApiClient.ts,
// syncClient.ts — normalize into `code: 'network_error'`). pregnancyApiClient
// .getProfile() does NOT wrap its fetchFn call in try/catch and GetProfileResult
// has no `code`/`status:0` network variant, so a true `code === 'network_error'`
// check is not available at this layer without an upstream contract change to
// pregnancyApiClient.ts / types.ts / homeTabSnapshotLoader.ts (out of scope for
// this pass — those files are outside rn-mobile-dev's edit list for this task).

function ErrorPanel({
  onRetry,
  isOffline = false,
}: {
  onRetry: () => void;
  isOffline?: boolean;
}): React.JSX.Element {
  const { t } = useT();
  const { t: theme } = useTheme();
  const errorStyles = makeErrorStyles(theme);

  if (isOffline) {
    return (
      <View style={errorStyles.panel}>
        <View
          style={errorStyles.offlinePill}
          accessibilityLiveRegion="polite"
          testID="home-offline-pill"
        >
          <Text style={errorStyles.offlinePillText}>{t('home.errorSubline')}</Text>
        </View>
        <TouchableOpacity
          style={errorStyles.retryBtn}
          onPress={onRetry}
          accessibilityRole="button"
          accessibilityLabel={t('general.retry')}
        >
          <Text style={errorStyles.retryBtnText}>{t('general.retry')}</Text>
        </TouchableOpacity>
      </View>
    );
  }

  return (
    <View style={errorStyles.panel}>
      <Text style={errorStyles.headline}>{t('home.errorHeadline')}</Text>
      <Text style={errorStyles.body}>{t('home.errorSubline')}</Text>
      <TouchableOpacity
        style={errorStyles.retryBtn}
        onPress={onRetry}
        accessibilityRole="button"
        accessibilityLabel={t('general.retry')}
      >
        <Text style={errorStyles.retryBtnText}>{t('general.retry')}</Text>
      </TouchableOpacity>
    </View>
  );
}

function makeErrorStyles(t: ThemeTokens) {
  return StyleSheet.create({
  panel: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: t.spacing[8],      // 32dp
    gap: t.spacing[4],          // 16dp
    backgroundColor: t.errorPanel.bg, // ivory-100 #FBF6F1
  },
  headline: {
    fontFamily: t.type.heading2.fontFamily, // Sarabun-SemiBold
    fontSize: t.type.heading2.size,         // 20sp
    lineHeight: t.type.heading2.lineHeight, // 33sp
    color: t.errorPanel.headline,           // roselle-900 #4A2230
    textAlign: 'center',
  },
  body: {
    fontFamily: t.type.body.fontFamily,     // Sarabun-Regular
    fontSize: t.type.body.size,             // 15sp — §0 R4: jade-600 ≥15sp ✓
    lineHeight: t.type.body.lineHeight,     // 25sp
    color: t.errorPanel.body,               // jade-600 #4A7A5C (at 15sp — R4 ✓)
    textAlign: 'center',
  },
  // Offline pill — calm, non-alarming treatment (§4.1 state matrix "offline"
  // distinct from "error"). Same token pattern as KickCountHomeScreen §B3.
  offlinePill: {
    backgroundColor: t.offlinePill.bg,      // ivory-200 #F5EDE6
    borderRadius: t.radius.pill,
    paddingHorizontal: t.spacing[4],        // 16dp
    paddingVertical: t.spacing[2],          // 8dp
  },
  offlinePillText: {
    fontFamily: t.type.body.fontFamily,     // Sarabun-Regular
    fontSize: t.type.body.size,             // 15sp — R4 ≥15sp ✓
    lineHeight: t.type.body.lineHeight,     // 25sp
    color: t.offlinePill.text,              // jade-600 #4A7A5C (at ≥15sp)
    textAlign: 'center',
  },
  retryBtn: {
    height: t.button.primary.height,        // 52dp
    paddingHorizontal: t.spacing[8],        // 32dp
    backgroundColor: t.button.primary.bg,   // amber-700 #9A5F0A
    borderRadius: t.radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  retryBtnText: {
    fontFamily: t.type.label.fontFamily,    // Sarabun-SemiBold
    fontSize: t.type.label.size,            // 15sp
    lineHeight: t.type.label.lineHeight,    // 24sp
    color: t.button.primary.text,           // #FFFFFF
  },
});
}

// ─── Hairline divider ─────────────────────────────────────────────────────────

function Hairline(): React.JSX.Element {
  const { t: theme } = useTheme();
  const hairlineStyles = makeHairlineStyles(theme);
  return (
    <View
      style={hairlineStyles.line}
      accessibilityElementsHidden={true}
      // @ts-ignore
      importantForAccessibility="no-hide-descendants"
    />
  );
}

function makeHairlineStyles(t: ThemeTokens) {
  return StyleSheet.create({
  line: {
    height: 1,
    backgroundColor: t.color.surface.divider, // #E8DDD5
  },
});
}

// ─── Component ────────────────────────────────────────────────────────────────

export function HomeTabScreen({
  tokenStorage,
  apiBaseUrl,
  onLogout,
  onNeedsProfile,
  onBirthEvent,
  onSuggestions,
  onKickCount,
  onContraction,
  onSupplies,
  onCalendar,
  onDoctorReport,
  onCapture,
  onFeedingLog,
}: HomeTabScreenProps): React.JSX.Element {
  const { t } = useT();
  const { t: theme } = useTheme();
  const styles = makeStyles(theme);
  const setSnapshot = useProfileSnapshotSetter();

  const [state, setState] = useState<ScreenState>({ kind: 'loading' });
  const [suggestionTick, setSuggestionTick] = useState(0);
  // §4.2: WeeklyMilestoneSheet visibility — lifted here so isLoss can be threaded in.
  const [milestoneSheetVisible, setMilestoneSheetVisible] = useState(false);

  const loadedEdd = useRef<string | null>(null);
  const loadedBirthDate = useRef<string | null>(null);

  const recomputeFromEdd = useCallback((edd: string): GestationalAge => {
    return computeGestationalAge(edd, localCivilToday());
  }, []);

  const recomputeFromBirthDate = useCallback((birthDate: string): PostpartumAge => {
    return computePostpartumAge(birthDate, localCivilToday());
  }, []);

  const loadProfile = useCallback(async () => {
    const tokens = await tokenStorage.load();
    const accessToken = tokens?.accessToken ?? null;

    await consentStore.loadFromStorage();
    await suggestionStore.loadFromStorage();

    try {
      const consentClient = createConsentApiClient(apiBaseUrl);
      const consentsResult = await consentClient.getConsents(accessToken ?? '');
      if (accessToken && consentsResult.ok) {
        consentStore.hydrate(consentsResult.page.items);
      }
    } catch {
      // network error — cached consent state preserved
    }

    const todayCivil = localCivilToday();
    const client = createPregnancyClient(apiBaseUrl);

    await loadProfileIntoSnapshot({
      accessToken,
      getProfile: (token, today) => client.getProfile(token, today),
      todayCivil,
      generalHealthConsented: consentStore.isGranted('general_health'),
      setSnapshot,
      onLogout,
      onNeedsProfile: () => setState({ kind: 'needs-onboarding' }),
      onPregnant: (profile, ga) => {
        loadedEdd.current = profile.edd;
        loadedBirthDate.current = null;
        const freshGa = recomputeFromEdd(profile.edd);
        setState({ kind: 'pregnant', profile, ga: freshGa });
        void ga;
      },
      onPostpartum: (profile, pp) => {
        loadedBirthDate.current = profile.birthDate ?? null;
        loadedEdd.current = null;
        const freshPp = recomputeFromBirthDate(profile.birthDate!);
        setState({ kind: 'postpartum', profile, pp: freshPp });
        void pp;
      },
      onError: (message) => setState({ kind: 'error', message }),
    });
  }, [tokenStorage, apiBaseUrl, onLogout, recomputeFromEdd, recomputeFromBirthDate, setSnapshot]);

  useFocusEffect(
    useCallback(() => {
      void loadProfile();
    }, [loadProfile]),
  );

  useEffect(() => {
    if (state.kind === 'needs-onboarding') {
      onNeedsProfile();
    }
  }, [state.kind, onNeedsProfile]);

  useEffect(() => {
    function handleAppState(next: AppStateStatus): void {
      if (next !== 'active') return;
      void drainConsentQueue(tokenStorage, apiBaseUrl);

      // profileVerbQueue drain host (OR-STRUCT-1): same AppState 'active'
      // handler as drainConsentQueue, per
      // docs/architecture/direct-rest-offline-resilience-architecture.md §1.3.
      // Only attempt a drain once a profile is actually loaded (we need its
      // version to seed resolveIfMatch on the first drain this session).
      const currentVersion =
        state.kind === 'pregnant' || state.kind === 'postpartum'
          ? state.profile.version
          : null;
      if (currentVersion !== null) {
        void runHomeTabProfileVerbDrain({
          tokenStorage,
          apiBaseUrl,
          liveProfileVersion: currentVersion,
          onAdopt: (profile) => {
            // §9: adopt the server-confirmed profile — settle the pending-sync
            // state + rewrite the shared ProfileSnapshot. Extracted to
            // homeTabAdoptOnDrain.ts (RED-LINE-tested: raw lifecycle wiring,
            // GAP-2-safe — no `?? 'pregnant'`) so the real production logic
            // is independently unit-testable without a component renderer.
            applyAdoptedProfileToHomeTab({
              profile,
              generalHealthConsented: consentStore.isGranted('general_health'),
              setState,
              setSnapshot,
              setLoadedEdd: (edd) => { loadedEdd.current = edd; },
              setLoadedBirthDate: (birthDate) => { loadedBirthDate.current = birthDate; },
            });
          },
          // FOLLOW-UP (US-5 / offline-resilience epic, tracked — NOT built this
          // pass, scope-controlled per owner instruction): onGiveUp and
          // onConsentRequired are intentionally NOT wired here yet. A queued
          // verb that exhausts retries (give-up) or hits a 403 consent-required
          // park currently has NO visible surface on this screen — the mother
          // sees nothing change (calm, but silent). This is SAFE (proven:
          // profileVerbSync.test.ts "a loss give-up NEVER calls onAdopt" — no
          // false success, no snapshot/state mutation happens on give-up), but
          // it means US-5's calm "ยังไม่บันทึก — แตะเพื่อลองใหม่" give-up
          // pill has no home yet. Build alongside the reopen/birth/edit
          // producer UI surfaces in the same follow-up wave — do NOT bolt on
          // a one-off pill here without the full UX pass (design-reviewer
          // scope).
        });
      }

      if (loadedEdd.current) {
        const ga = recomputeFromEdd(loadedEdd.current);
        setState((prev) => prev.kind === 'pregnant' ? { ...prev, ga } : prev);
      } else if (loadedBirthDate.current) {
        const pp = recomputeFromBirthDate(loadedBirthDate.current);
        setState((prev) => prev.kind === 'postpartum' ? { ...prev, pp } : prev);
      }
    }
    const sub = AppState.addEventListener('change', handleAppState);
    return () => sub.remove();
  }, [recomputeFromEdd, recomputeFromBirthDate, tokenStorage, apiBaseUrl, state, setSnapshot]);

  // ─── Loading (§4.1 state 1) ───────────────────────────────────────────────

  if (state.kind === 'loading') {
    return (
      <SafeAreaView style={styles.container}>
        <View style={styles.content}>
          <Skeleton />
        </View>
      </SafeAreaView>
    );
  }

  // ─── Error / Offline (§4.1 state 3 / state matrix "offline") ─────────────
  // See ErrorPanel's "KNOWN GAP" comment above: `message === 'Network request
  // failed'` is the best-effort signal available at this layer today (RN's
  // fetch polyfill's literal rejection text, matching the `network_error`
  // convention already used by consentApiClient/syncClient/accountApiClient
  // elsewhere in this codebase).

  if (state.kind === 'error') {
    const isOffline = state.message === 'Network request failed';
    return (
      <SafeAreaView style={styles.container}>
        <ErrorPanel onRetry={() => void loadProfile()} isOffline={isOffline} />
      </SafeAreaView>
    );
  }

  // ─── Needs-onboarding (§4.1 state 7) — reset via useEffect above ─────────

  if (state.kind === 'needs-onboarding') {
    return (
      <SafeAreaView style={styles.container}>
        <View style={styles.content}>
          <Skeleton />
        </View>
      </SafeAreaView>
    );
  }

  // ─── Derived consent + suggestion state ───────────────────────────────────

  const generalHealthGranted = consentStore.isGranted('general_health');
  void suggestionTick;

  function handleResolveSuggestionAction(captureTarget: import('../suggestion/types').CaptureTarget): () => void {
    return resolveSuggestionAction(captureTarget, { onKickCount, onSupplies, onCalendar });
  }

  function handleSuggestionDismiss(key: SuggestionKey): void {
    suggestionStore.dismiss(key);
    setSuggestionTick((n) => n + 1);
  }

  // ─── Postpartum mode ──────────────────────────────────────────────────────

  if (state.kind === 'postpartum') {
    const { profile, pp } = state;

    const ppOfferables: OfferableSuggestion[] = getOfferable(
      { lifecycle: 'postpartum', stage: null, gestationalWeek: 0, now: new Date() },
      suggestionStore.getState(),
    );
    const ppTopSuggestion = ppOfferables[0] ?? null;

    const sections = resolveCalendarDashboardSections({
      lifecycle: 'postpartum',
      gestationalWeek: 0,
      generalHealthGranted,
      hasOfferableSuggestion: ppTopSuggestion !== null,
    });

    return (
      <SafeAreaView style={styles.container}>
        <ScrollView style={styles.scroll} contentContainerStyle={styles.scrollContent}>
          <GreetingBar />
          <Hairline />
          <PostpartumBanner profile={profile} pp={pp} />
          {sections.showPostpartumDayCard && <PostpartumDayCard pp={pp} />}
          <BabySizeSection variant="postpartum" pp={pp} />

          {/*
            Contraction (ท้องแข็ง) row — postpartum, READ-ONLY (Defect 2,
            behavior spec AC-GATE-3 / contraction-logging-ui.md §2:
            "lifecycle === 'postpartum' -> Home/Calendar entry row stays
            visible but read-only-history: tapping opens S3 (history) ...
            no S1/S2 entry point is offered". Always shown postpartum (no
            history-exists conditional — the spec table has no such
            qualifier; existing events remain read-only + PDF-eligible
            until the retention window ends). Reuses onContraction (the
            SAME History-only navigation the pregnant-branch row already
            uses) — there is no separate "+"/timer affordance wired here,
            so no new-entry path is offered postpartum.
          */}
          <AccentRow
            type="health"
            title={t('home.contractionCard')}
            value={t('contraction.homeRowLabel')}
            onPress={onContraction}
            accessibilityLabel={t('home.contractionCard')}
          />

          {sections.showSuggestionBanner && ppTopSuggestion && (
            <SuggestionBanner
              topSuggestion={ppTopSuggestion}
              onAction={handleResolveSuggestionAction(ppTopSuggestion.captureTarget)}
              onDismiss={() => handleSuggestionDismiss(ppTopSuggestion.key)}
              onViewAll={onSuggestions}
            />
          )}
          {/* §4.1: Amber CTA — sole interactive accent */}
          <AmberCtaCard
            label={t('home.captureToday')}
            onPress={onCapture}
          />

          {/*
           * Bug #4 / Task #121: feeding-log entry — POSTPARTUM ONLY. infant_feeding is
           * a postpartum feature and must never appear during pregnancy (Task #121
           * removed the equivalent row from the pregnant branch above).
           * Inlined (not a helper sub-component) so plain-function-call unit tests can
           * traverse the full element tree without a renderer (same convention as the
           * Doctor Report row above / AutoDecrementSettingsScreen's all-inline body).
           */}
          <TouchableOpacity
            testID="home-feeding-log-row"
            style={styles.doctorReportRow}
            onPress={onFeedingLog}
            accessibilityRole="button"
            accessibilityLabel={t('home.feedingLog')}
          >
            <Text style={styles.doctorReportLabel}>{t('home.feedingLog')}</Text>
          </TouchableOpacity>
        </ScrollView>
      </SafeAreaView>
    );
  }

  // ─── Pregnant mode ────────────────────────────────────────────────────────

  const { profile, ga } = state;

  // §4.1 Loss state + C-1.1 consent fail-safe: pregnancy content (week hero,
  // kick-count row, progress bar, baby-size, feeding-log entry) hides when
  // EITHER lifecycle!=='pregnant' (incl. 'ended') OR general_health consent
  // is missing/withdrawn — two independent suppression triggers
  // (stop-pregnancy-tracking-change-spec.md §0.1 / C-1.1). `isLoss` here is
  // the "suppress pregnancy content" predicate — its name is kept for the
  // existing !isLoss guards below (same value, extended trigger set), not a
  // literal lifecycle check.
  const isLoss = !showPregnancyContent({
    lifecycle: profile.lifecycle,
    generalHealthConsented: generalHealthGranted,
  });

  const pregnantOfferables: OfferableSuggestion[] = getOfferable(
    {
      lifecycle: isLoss ? 'ended' : 'pregnant',
      stage: isLoss ? null : ga.currentStage,
      gestationalWeek: isLoss ? 0 : ga.gestationalWeek,
      now: new Date(),
    },
    suggestionStore.getState(),
  );
  const pregnantTopSuggestion = pregnantOfferables[0] ?? null;

  const sections = resolveCalendarDashboardSections({
    lifecycle: isLoss ? 'ended' : 'pregnant',
    gestationalWeek: isLoss ? 0 : ga.gestationalWeek,
    generalHealthGranted,
    hasOfferableSuggestion: pregnantTopSuggestion !== null,
  });

  return (
    <SafeAreaView style={styles.container}>
      <ScrollView style={styles.scroll} contentContainerStyle={styles.scrollContent}>

        {/* §4.1: Greeting bar (flat, not a card) */}
        <GreetingBar />
        <Hairline />

        {/* §4.1: Stage badge (minimized — week hero now carries the number) */}
        {!isLoss && sections.showStageBanner && (
          <StageBadge
            profile={profile}
            ga={ga}
            onBirthEvent={() => onBirthEvent(profile.version)}
          />
        )}

        {/*
          §4.1 + §4.2: Week hero zone — tappable → opens WeeklyMilestoneSheet.
          Contains week text + JasmineDivider + (baby subtitle after zone).
          Loss state: shows date instead of week.
        */}
        <WeekHeroZone
          profile={profile}
          ga={isLoss ? undefined : ga}
          isLoss={isLoss}
          onPress={() => setMilestoneSheetVisible(true)}
        />

        {/* §4.1: Baby-size subtitle at 15sp jade-600 (R4: ≥15sp ✓) */}
        {!isLoss && ga.gestationalWeek >= 5 && (
          <BabySizeSection variant="pregnant" ga={ga} />
        )}

        {/* §4.1: Progress line (amber-600 fill, 4dp track) */}
        {!isLoss && sections.showProgressBar && (
          <View style={styles.section}>
            <Text style={styles.sectionLabel}>{t('home.pregnancyProgress')}</Text>
            <ProgressLine progress={ga.progress} />
          </View>
        )}

        <Hairline />

        {/* §4.1: Data list rows — AccentRow (3dp left accent bar) */}
        {/* Kick-count (pregnancy row: roselle-500 bar); hidden in loss state */}
        {!isLoss && sections.showKickCountCard && (
          <AccentRow
            type="pregnancy"
            title={t('kick.countCard')}
            value={t('home.kickCountToday')}
            onPress={onKickCount}
            accessibilityLabel={t('kick.countCard')}
          />
        )}

        {/*
          Contraction (ท้องแข็ง) row — TASK #135, contraction-logging-ui.md
          §5.1: health-tracking family (jade-800 accent bar, NOT the
          roselle-500 pregnancy-identity bar kick-count uses — this is a
          health-observation module, not an identity/milestone one). Row tap
          → history (S3); S1 timer reachable from history's own "+" FAB
          (mirrors kick-count's existing single-tap-target row precedent).
          M5/INV-C2 no-valence: value is a plain descriptive label — never
          changes color/weight/icon by value.
        */}
        {!isLoss && sections.showContractionCard && (
          <AccentRow
            type="health"
            title={t('home.contractionCard')}
            value={t('contraction.homeRowLabel')}
            onPress={onContraction}
            accessibilityLabel={t('home.contractionCard')}
          />
        )}

        {/* §4.1: Suggestion banner (consented + offerable) */}
        {sections.showSuggestionBanner && pregnantTopSuggestion && (
          <SuggestionBanner
            topSuggestion={pregnantTopSuggestion}
            onAction={handleResolveSuggestionAction(pregnantTopSuggestion.captureTarget)}
            onDismiss={() => handleSuggestionDismiss(pregnantTopSuggestion.key)}
            onViewAll={onSuggestions}
          />
        )}

        {/* §4.1: Amber CTA card (ONE per screen; sole interactive accent amber-700) */}
        {/* §4.1 Loss state: CTA text changes to "บันทึกความรู้สึกวันนี้" */}
        <AmberCtaCard
          label={isLoss ? t('home.captureFeeling') : t('home.captureToday')}
          onPress={onCapture}
        />

        {/* Doctor Report entry row (§3.3: always visible — below amber CTA) */}
        <TouchableOpacity
          testID="home-tab-doctor-report-row"
          style={styles.doctorReportRow}
          onPress={onDoctorReport}
          accessibilityRole="button"
          accessibilityLabel={t('pdf.screen.builderTitle')}
        >
          <Text style={styles.doctorReportLabel}>{t('home.doctorReport')}</Text>
        </TouchableOpacity>

      </ScrollView>

      {/* §4.2: WeeklyMilestoneSheet — Modal owned here so isLoss can be threaded in.
          Week-zone tap (onPress above) → setMilestoneSheetVisible(true).
          CTA → onCapture (navigates to CaptureScreen).
          FIX (permanent-skeleton bug): gestationalWeek is now threaded through
          so the sheet can resolve real weekly content itself (see
          WeeklyMilestoneSheet.tsx WEEKLY_MILESTONE_CATALOG) instead of
          rendering with no `content` prop at all (which was a permanent
          loading skeleton — resolveState(undefined) always returned 'loading'). */}
      <WeeklyMilestoneSheet
        visible={milestoneSheetVisible}
        onClose={() => setMilestoneSheetVisible(false)}
        onNavigateToCapture={() => {
          setMilestoneSheetVisible(false);
          onCapture?.();
        }}
        isLoss={isLoss}
        gestationalWeek={isLoss ? undefined : ga.gestationalWeek}
      />
    </SafeAreaView>
  );
}

// ─── Styles ───────────────────────────────────────────────────────────────────

function makeStyles(t: ThemeTokens) {
  return StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: t.color.surface.base,  // ivory-100 #FBF6F1
  },
  scroll: { flex: 1 },
  scrollContent: {
    paddingHorizontal: t.spacing[4],   // 16dp
    paddingVertical: t.spacing[6],     // 24dp top + bottom
    gap: t.spacing[4],                 // 16dp between sections
  },
  content: {
    flex: 1,
    padding: t.spacing[6],             // 24dp
  },

  section: { gap: t.spacing[2] },     // 8dp label-to-content

  sectionLabel: {
    fontFamily: t.type.label.fontFamily,          // Sarabun-SemiBold
    fontSize: t.type.label.size,                  // 15sp
    lineHeight: t.type.label.lineHeight,          // 24sp
    letterSpacing: t.type.label.letterSpacing,    // 0 (Thai no tracking)
    color: t.color.text.botanical,                // jade-800 #2F5042 (dark: jade-200)
  },

  // Doctor Report row — secondary action row (below amber CTA)
  doctorReportRow: {
    backgroundColor: t.color.surface.base,        // ivory-100 #FBF6F1 (stale comment fixed — was mislabeled #FFFFFF)
    borderRadius: t.radius.md,                    // 12dp
    borderWidth: 1,
    borderColor: t.color.surface.divider,         // #E8DDD5
    minHeight: t.button.primary.height,           // 52dp — reuse CTA height for consistency
    paddingHorizontal: t.spacing[4],              // 16dp
    paddingVertical: t.spacing[3],                // 12dp
    justifyContent: 'center',
  },
  doctorReportLabel: {
    fontFamily: t.type.label.fontFamily,          // Sarabun-SemiBold
    fontSize: t.type.label.size,                  // 15sp
    lineHeight: t.type.label.lineHeight,          // 24sp
    color: t.color.accent.interactive,            // amber-700 #9A5F0A — sole interactive accent
  },
});
}
