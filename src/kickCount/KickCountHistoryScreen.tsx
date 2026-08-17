/**
 * SC-K4: KickCountHistoryScreen — session history list + daily bar chart.
 *
 * Layout (top → bottom):
 *   1. Date-range picker (from–to with quick presets 7/14/30 วัน)
 *   2. Daily bar chart (react-native-svg, amber bars, ห้องแม่ design)
 *   3. Session list grouped by civil date, filtered to selected range
 *
 * K-5c rules (testable — all rows must look identical):
 *   - All rows: background surface/base (ivory-100), text color roselle-700
 *   - No badge/pill/icon/left-accent per row based on count value
 *   - No sort/group by count size — group by civil date of startedAt only (D10)
 *   - row count=3 and row count=10 produce IDENTICAL rendered appearance
 *
 * D6 / SC-K6b (postpartum):
 *   - read-only banner shown
 *   - no "เริ่มนับ" button
 *
 * Data source: kickCountSyncStore.getActiveSessions() (local-first).
 * "Start Counting" button in empty state has the same consent gate as SC-K0.
 *
 * K-8: NEVER log session data (movementCount, startedAt, etc.) — MOTHER-health data.
 * SD-9: navigation passes only sessionId to KickCountDetail (no health fields).
 */

import React, { useCallback, useEffect, useState } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  FlatList,
  StyleSheet,
  Platform,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import DateTimePicker, {
  type DateTimePickerEvent,
} from '@react-native-community/datetimepicker';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../navigation/types';
import { useT } from '../i18n/LanguageContext';
import { interpolate, formatCivilDate } from '../i18n/messages';
import type { Locale } from '../auth/types';
import { kickCountSyncStore } from './kickCountSyncStore';
import type { KickCountSessionRecord } from './kickCountTypes';
import { isStartAllowedByWeek } from './kickCountLogic';
import type { Lifecycle } from '../pregnancy/types';
import { buildDailyKickTotals } from './kickCountDailyTotals';
import { KickCountDailyChart, buildChartA11yLabel } from './KickCountDailyChart';
import { BackButton } from '../components/BackButton';
import {
  buildDefaultFromDate,
  buildDefaultToDate,
  clampToDate,
  clampFromDate,
  enforceMaxSpan,
  filterSessionsToRange,
  fromDateForPreset,
} from './kickCountHistoryChartHelpers';
import { useTheme, type ThemeTokens } from '../theme/ThemeContext';
type Nav = NativeStackNavigationProp<RootStackParamList, 'KickCountHistory'>;

// ─── Props ────────────────────────────────────────────────────────────────────

interface KickCountHistoryScreenProps {
  gestationalWeek: number;
  lifecycle: Lifecycle;
  generalHealthConsented: boolean;
  onRequestConsent: () => void;
  /** True when the device has no network connection (history reads local-first regardless). */
  isOffline?: boolean;
}

// ─── Civil date helpers ───────────────────────────────────────────────────────

/** Extract "YYYY-MM-DD" civil date from a floating-civil "YYYY-MM-DDTHH:mm". */
function datePart(floatingCivil: string): string {
  return floatingCivil.split('T')[0] ?? floatingCivil;
}

/** Extract "HH:MM" from a floating-civil "YYYY-MM-DDTHH:mm". */
function timePart(floatingCivil: string): string {
  return floatingCivil.split('T')[1] ?? '';
}

/** Format a JS Date as "YYYY-MM-DD" using local date components. */
function toLocalYMD(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${dd}`;
}

/** Parse "YYYY-MM-DD" to a JS Date at local midnight. */
function parseCivilDate(ymd: string): Date {
  const [y, m, d] = ymd.split('-').map(Number) as [number, number, number];
  return new Date(y, m - 1, d);
}

/** Get today as "YYYY-MM-DD" from device local time. */
function todayCivil(): string {
  return toLocalYMD(new Date());
}

// ─── Grouping for session list ────────────────────────────────────────────────

interface DateGroup {
  date: string;
  sessions: KickCountSessionRecord[];
}

/** Group sessions by civil date of startedAt (D10 / FLAG-1). */
function groupByDate(sessions: KickCountSessionRecord[]): DateGroup[] {
  const map = new Map<string, KickCountSessionRecord[]>();
  for (const s of sessions) {
    const d = datePart(s.startedAt);
    const group = map.get(d) ?? [];
    group.push(s);
    map.set(d, group);
  }
  // Sorted by date descending (most recent first)
  const dates = Array.from(map.keys()).sort((a, b) => b.localeCompare(a));
  return dates.map((date) => ({ date, sessions: map.get(date)! }));
}

// ─── Chart width sentinel ─────────────────────────────────────────────────────

const CHART_FALLBACK_WIDTH = 320;

// ─── Component ────────────────────────────────────────────────────────────────

export function KickCountHistoryScreen({
  gestationalWeek,
  lifecycle,
  generalHealthConsented,
  onRequestConsent,
  isOffline = false,
}: KickCountHistoryScreenProps) {
  const { t, locale } = useT();
  const { t: theme } = useTheme();
  const styles = makeStyles(theme);
  const navigation = useNavigation<Nav>();

  const [sessions, setSessions] = useState<KickCountSessionRecord[]>([]);
  type LoadState = 'loading' | 'loaded' | 'error';
  const [loadState, setLoadState] = useState<LoadState>('loading');
  const [chartWidth, setChartWidth] = useState(CHART_FALLBACK_WIDTH);

  // ── Date-range state (last 7 days default) ───────────────────────────────────
  const today = todayCivil();
  const [fromDate, setFromDate] = useState(() => buildDefaultFromDate(today));
  const [toDate, setToDate] = useState(() => buildDefaultToDate(today));

  // iOS: show picker inline by toggling visibility
  // Android: picker is modal — track which field is active
  const [showFromPicker, setShowFromPicker] = useState(false);
  const [showToPicker, setShowToPicker] = useState(false);

  const canStart = isStartAllowedByWeek(gestationalWeek, lifecycle);

  // Retry counter — bumped by the error-state retry button so this effect
  // (deps include retryCount) actually re-runs the store read.
  const [retryCount, setRetryCount] = useState(0);

  useEffect(() => {
    // K-8/Y-9: getActiveSessions() was previously an unguarded read — any
    // store failure would throw during render with no error state to catch
    // it. Guard it so a genuine failure surfaces the error panel instead of
    // crashing the screen.
    try {
      const active = kickCountSyncStore.getActiveSessions();
      setSessions(active);
      setLoadState('loaded');
    } catch {
      setLoadState('error');
    }
  }, [retryCount]);

  const handleRetryLoad = useCallback(() => {
    setLoadState('loading');
    setRetryCount((c) => c + 1);
  }, []);

  const handleStartPress = useCallback(() => {
    if (!generalHealthConsented) {
      onRequestConsent();
      return;
    }
    navigation.navigate('KickCountCounting');
  }, [generalHealthConsented, navigation, onRequestConsent]);

  // SD-9: navigate with sessionId only — no health fields in route params
  const handleRowPress = useCallback((session: KickCountSessionRecord) => {
    navigation.navigate('KickCountDetail', { sessionId: session.id });
  }, [navigation]);

  // ── Preset handlers ─────────────────────────────────────────────────────────

  const applyPreset = useCallback((days: number) => {
    const newTo = clampToDate(today, today);
    const newFrom = fromDateForPreset(newTo, days);
    setFromDate(newFrom);
    setToDate(newTo);
    setShowFromPicker(false);
    setShowToPicker(false);
  }, [today]);

  // ── From picker handlers ─────────────────────────────────────────────────────

  const handleFromPickerChange = useCallback(
    (_event: DateTimePickerEvent, selected?: Date) => {
      if (Platform.OS === 'android') {
        setShowFromPicker(false);
      }
      if (!selected) return;
      const raw = toLocalYMD(selected);
      const clamped = clampFromDate(raw, toDate);
      const spanned = enforceMaxSpan(clamped, toDate);
      setFromDate(spanned);
    },
    [toDate],
  );

  // ── To picker handlers ───────────────────────────────────────────────────────

  const handleToPickerChange = useCallback(
    (_event: DateTimePickerEvent, selected?: Date) => {
      if (Platform.OS === 'android') {
        setShowToPicker(false);
      }
      if (!selected) return;
      const raw = toLocalYMD(selected);
      // toDate must not exceed today
      const clampedTo = clampToDate(raw, today);
      // fromDate must be ≤ toDate
      const clampedFrom = clampFromDate(fromDate, clampedTo);
      // Enforce max span: pull from forward when span > MAX_RANGE_DAYS (to stays)
      const spanned = enforceMaxSpan(clampedFrom, clampedTo);
      setToDate(clampedTo);
      setFromDate(spanned);
    },
    [fromDate, today],
  );

  // ── Derived data (memoised to avoid re-computation on each render) ────────────

  const filteredSessions = filterSessionsToRange(sessions, fromDate, toDate);
  const dailyTotals = buildDailyKickTotals(filteredSessions, fromDate, toDate);
  const maxTotal = dailyTotals.length > 0
    ? Math.max(...dailyTotals.map((d) => d.totalCount))
    : 0;
  const chartA11yLabel = buildChartA11yLabel(
    t('kick.chartA11y'),
    dailyTotals.length,
    maxTotal,
  );
  const groups = groupByDate(filteredSessions);
  const rangeIsEmpty = filteredSessions.length === 0;

  // ── Loading (skeleton — matches Home's bone treatment) ────────────────────────

  if (loadState === 'loading') {
    return (
      <SafeAreaView style={styles.container} edges={['top', 'bottom']} testID="kick-history-loading">
        <View style={styles.navBar}>
          <BackButton testID="kick-history-back-btn" onPress={() => navigation.goBack()} />
          <Text style={styles.navTitle} role="heading" aria-level={1}>
            {t('kick.historyNavTitle')}
          </Text>
        </View>
        <View style={styles.skeletonRangeBone} />
        <View style={styles.skeletonChartBone} />
        <View style={styles.skeletonRowBone} />
        <View style={styles.skeletonRowBone} />
        <View style={styles.skeletonRowBone} />
      </SafeAreaView>
    );
  }

  // ── Error state (guards the previously-unguarded getActiveSessions() read) ────

  if (loadState === 'error') {
    return (
      <SafeAreaView style={styles.container} edges={['top', 'bottom']} testID="kick-history-error">
        <View style={styles.navBar}>
          <BackButton testID="kick-history-back-btn" onPress={() => navigation.goBack()} />
          <Text style={styles.navTitle} role="heading" aria-level={1}>
            {t('kick.historyNavTitle')}
          </Text>
        </View>
        <Text style={styles.errorText}>{t('kick.storeError')}</Text>
        <TouchableOpacity
          onPress={handleRetryLoad}
          style={styles.primaryBtn}
          accessibilityRole="button"
          accessibilityLabel={t('general.retry')}
          testID="kick-history-retry-btn"
        >
          <Text style={styles.primaryBtnText}>{t('general.retry')}</Text>
        </TouchableOpacity>
      </SafeAreaView>
    );
  }

  // ── Empty state (no sessions in store at all) ─────────────────────────────────

  if (sessions.length === 0) {
    return (
      <SafeAreaView style={styles.container} edges={['top', 'bottom']} testID="kick-history-empty">
        <View style={styles.navBar}>
          <BackButton testID="kick-history-back-btn" onPress={() => navigation.goBack()} />
          <Text style={styles.navTitle} role="heading" aria-level={1}>
            {t('kick.historyNavTitle')}
          </Text>
        </View>
        {isOffline && (
          <View style={styles.offlinePill} testID="kick-history-offline-pill">
            <Text style={styles.offlinePillText}>{t('kick.offlinePill')}</Text>
          </View>
        )}
        {lifecycle === 'postpartum' && (
          <View style={styles.postpartumBanner} testID="kick-history-postpartum-banner">
            <Text style={styles.postpartumBannerText}>{t('kick.postpartumBanner')}</Text>
          </View>
        )}
        <Text style={styles.emptyHeadline}>{t('kick.historyEmpty')}</Text>
        <Text style={styles.emptyBody}>{t('kick.historyEmptyBody')}</Text>
        {canStart && (
          <TouchableOpacity
            style={styles.primaryBtn}
            onPress={handleStartPress}
            accessibilityRole="button"
            accessibilityLabel={t('kick.startBtn')}
            testID="kick-history-start-btn"
          >
            <Text style={styles.primaryBtnText}>{t('kick.startBtn')}</Text>
          </TouchableOpacity>
        )}
      </SafeAreaView>
    );
  }

  // ── Main content: chart + range picker at top; filtered session list below ────

  const renderListHeader = () => (
    <>
      {/* Offline pill (list state — history reads local-first regardless) */}
      {isOffline && (
        <View style={styles.offlinePill} testID="kick-history-offline-pill">
          <Text style={styles.offlinePillText}>{t('kick.offlinePill')}</Text>
        </View>
      )}

      {/* SC-K6b postpartum read-only banner */}
      {lifecycle === 'postpartum' && (
        <View style={styles.postpartumBanner} testID="kick-history-postpartum-banner">
          <Text style={styles.postpartumBannerText}>{t('kick.postpartumBanner')}</Text>
        </View>
      )}

      {/* ── Date-range picker ─────────────────────────────────────────────── */}
      <View style={styles.rangeSection} testID="kick-chart-range-section">
        <Text style={styles.rangeSectionLabel}>{t('kick.chartDateRange')}</Text>

        {/* Quick preset chips */}
        <View style={styles.presetRow}>
          {([7, 14, 30] as const).map((days) => {
            const key = `kick.chart${days}d` as
              | 'kick.chart7d'
              | 'kick.chart14d'
              | 'kick.chart30d';
            return (
              <TouchableOpacity
                key={days}
                style={styles.presetChip}
                onPress={() => applyPreset(days)}
                accessibilityRole="button"
                accessibilityLabel={t(key)}
                testID={`kick-chart-preset-${days}`}
              >
                <Text style={styles.presetChipText}>{t(key)}</Text>
              </TouchableOpacity>
            );
          })}
        </View>

        {/* From / To date buttons */}
        <View style={styles.pickerRow}>
          {/* From */}
          <View style={styles.pickerField}>
            <Text style={styles.pickerLabel}>{t('kick.chartFrom')}</Text>
            <TouchableOpacity
              style={styles.pickerBtn}
              onPress={() => {
                setShowToPicker(false);
                setShowFromPicker((v) => !v);
              }}
              accessibilityRole="button"
              accessibilityLabel={`${t('kick.chartFrom')} ${formatCivilDate(fromDate, locale as Locale)}`}
              testID="kick-chart-from-btn"
            >
              <Text style={styles.pickerBtnText}>{formatCivilDate(fromDate, locale as Locale)}</Text>
            </TouchableOpacity>
            {showFromPicker && (
              <DateTimePicker
                value={parseCivilDate(fromDate)}
                mode="date"
                display={Platform.OS === 'ios' ? 'inline' : 'default'}
                maximumDate={parseCivilDate(toDate)}
                onChange={handleFromPickerChange}
                testID="kick-chart-from-picker"
              />
            )}
          </View>

          {/* To */}
          <View style={styles.pickerField}>
            <Text style={styles.pickerLabel}>{t('kick.chartTo')}</Text>
            <TouchableOpacity
              style={styles.pickerBtn}
              onPress={() => {
                setShowFromPicker(false);
                setShowToPicker((v) => !v);
              }}
              accessibilityRole="button"
              accessibilityLabel={`${t('kick.chartTo')} ${formatCivilDate(toDate, locale as Locale)}`}
              testID="kick-chart-to-btn"
            >
              <Text style={styles.pickerBtnText}>{formatCivilDate(toDate, locale as Locale)}</Text>
            </TouchableOpacity>
            {showToPicker && (
              <DateTimePicker
                value={parseCivilDate(toDate)}
                mode="date"
                display={Platform.OS === 'ios' ? 'inline' : 'default'}
                maximumDate={parseCivilDate(today)}
                minimumDate={parseCivilDate(fromDate)}
                onChange={handleToPickerChange}
                testID="kick-chart-to-picker"
              />
            )}
          </View>
        </View>
      </View>

      {/* ── Daily bar chart ───────────────────────────────────────────────── */}
      <View style={styles.chartSection} testID="kick-chart-section">
        <Text style={styles.chartTitle}>{t('kick.chartTitle')}</Text>
        <View
          style={styles.chartContainer}
          onLayout={(e) => setChartWidth(e.nativeEvent.layout.width)}
        >
          <KickCountDailyChart
            data={dailyTotals}
            width={chartWidth}
            height={180}
            accessibilityLabel={chartA11yLabel}
            emptyLabel={t('kick.chartEmpty')}
          />
        </View>
      </View>

      {/* ── Range-empty message ───────────────────────────────────────────── */}
      {rangeIsEmpty && (
        <View style={styles.rangeEmptyState} testID="kick-chart-range-empty">
          <Text style={styles.rangeEmptyText}>{t('kick.chartEmpty')}</Text>
        </View>
      )}

      {/* ── Session list section header (พ.ศ.-aware, matches medication/capture) ── */}
      {!rangeIsEmpty && (
        <Text style={styles.listSectionLabel}>
          {fromDate === toDate
            ? formatCivilDate(fromDate, locale as Locale)
            : `${formatCivilDate(fromDate, locale as Locale)} – ${formatCivilDate(toDate, locale as Locale)}`}
        </Text>
      )}
    </>
  );

  const renderItem = ({ item: group }: { item: DateGroup }) => (
    <View key={group.date}>
      {/* Section header: civil date only (D10) — พ.ศ.-aware display (raw ISO kept in testID) */}
      <Text style={styles.sectionHeader} testID={`kick-section-${group.date}`}>
        {formatCivilDate(group.date, locale as Locale)}
      </Text>
      {group.sessions.map((s) => {
        const durationMin = s.durationSeconds ? Math.round(s.durationSeconds / 60) : 0;
        return (
          <TouchableOpacity
            key={s.id}
            style={styles.sessionRow}
            onPress={() => handleRowPress(s)}
            accessibilityRole="button"
            accessibilityLabel={interpolate(t('kick.historyRowA11y'), {
              time: timePart(s.startedAt),
              n: s.movementCount,
              min: durationMin,
              wk: s.gestationalWeekAtStart ?? '—',
            })}
            testID={`kick-history-row-${s.id}`}
            // K-5c: ALL rows are visually identical — no per-row style variation
          >
            {/*
              K-5c: all columns use the SAME text tokens (roselle-700).
              row with count=3 and row with count=10 have identical appearance.
              No badge, no left-accent, no highlight.
            */}
            <Text style={styles.rowTime}>{timePart(s.startedAt)}</Text>
            <Text style={styles.rowCount}>
              {interpolate(t('kick.rowCount'), { n: s.movementCount })}
            </Text>
            {durationMin > 0 && (
              <Text style={styles.rowDuration}>
                · {interpolate(t('kick.rowDuration'), { min: durationMin })}
              </Text>
            )}
            {s.gestationalWeekAtStart != null && (
              <Text style={styles.rowWeek}>
                {interpolate(t('kick.weekLabel'), { n: s.gestationalWeekAtStart })}
              </Text>
            )}
            <Text style={styles.rowChevron}>›</Text>
          </TouchableOpacity>
        );
      })}
    </View>
  );

  return (
    <SafeAreaView style={styles.container} edges={['top', 'bottom']} testID="kick-history-list">
      <View style={styles.navBar}>
        <BackButton testID="kick-history-back-btn" onPress={() => navigation.goBack()} />
        <Text style={styles.navTitle} role="heading" aria-level={1}>
          {t('kick.historyNavTitle')}
        </Text>
      </View>
      <FlatList
        data={groups}
        keyExtractor={(g) => g.date}
        renderItem={renderItem}
        ListHeaderComponent={renderListHeader}
        style={styles.list}
      />
    </SafeAreaView>
  );
}

// ─── Styles ───────────────────────────────────────────────────────────────────

function makeStyles(t: ThemeTokens) {
  return StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: t.color.surface.base,       // #FBF6F1 ivory-100 (from #FFFFFF)
  },
  navBar: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: t.spacing[4],             // 16dp
    paddingTop: t.spacing[4],                    // 16dp
    paddingBottom: t.spacing[2],                 // 8dp
  },
  navTitle: {
    flex: 1,
    color: t.color.text.heading,
    fontSize: t.type.heading2.size,
    lineHeight: t.type.heading2.lineHeight,
    fontWeight: t.type.heading2.fontWeight,
  },
  // ── Loading skeleton (matches KickCountHomeScreen's bone treatment) ─────────
  skeletonRangeBone: {
    height: 96,
    borderRadius: t.radius.md,                    // 12dp
    backgroundColor: t.skeleton.color,            // #F5EDE6 ivory-200
    marginHorizontal: t.spacing[4],               // 16dp
    marginTop: t.spacing[4],                      // 16dp
    marginBottom: 12,
  },
  skeletonChartBone: {
    height: 180,
    borderRadius: t.radius.sm,                    // 6dp
    backgroundColor: t.skeleton.color,            // #F5EDE6 ivory-200
    marginHorizontal: t.spacing[4],               // 16dp
    marginBottom: 16,
  },
  skeletonRowBone: {
    height: t.list.row.minHeight,                 // 56dp
    borderRadius: t.radius.sm,                    // 6dp
    backgroundColor: t.skeleton.color,            // #F5EDE6 ivory-200
    marginHorizontal: t.spacing[4],               // 16dp
    marginBottom: 8,
  },
  // ── Error state ──────────────────────────────────────────────────────────────
  errorText: {
    fontFamily: t.type.body.fontFamily,           // Sarabun-Regular
    fontSize: t.type.body.size,                   // 15sp
    lineHeight: t.type.body.lineHeight,           // 25
    color: t.color.text.primary,                  // #7A3A52 roselle-700
    textAlign: 'center',
    marginTop: 40,
    marginHorizontal: t.spacing[4],               // 16dp
    marginBottom: 16,
  },
  // ── Offline pill (mirrors KickCountHomeScreen) ──────────────────────────────
  offlinePill: {
    backgroundColor: t.offlinePill.bg,            // #F5EDE6 ivory-200
    borderRadius: t.radius.pill,                  // 999
    paddingHorizontal: 12,
    paddingVertical: 6,
    alignSelf: 'center',
    marginTop: 12,
    marginBottom: 4,
  },
  offlinePillText: {
    fontFamily: t.type.caption.fontFamily,        // Sarabun-Regular
    fontSize: t.type.caption.size,                // 13sp — text.primary (R4)
    color: t.color.text.primary,                  // #7A3A52 roselle-700
  },
  emptyHeadline: {
    fontFamily: t.type.heading2.fontFamily,       // Sarabun-SemiBold
    fontSize: t.type.heading2.size,               // 20sp (from 18sp)
    lineHeight: t.type.heading2.lineHeight,       // 33
    fontWeight: t.type.heading2.fontWeight,       // '600'
    color: t.color.text.heading,                  // #4A2230 roselle-900 (from #1A1A1A)
    textAlign: 'center',
    marginTop: 40,
    marginBottom: 8,
  },
  emptyBody: {
    fontFamily: t.type.body.fontFamily,           // Sarabun-Regular
    fontSize: t.type.body.size,                   // 15sp (from 14sp, body for readability)
    lineHeight: t.type.body.lineHeight,           // 25
    color: t.color.text.primary,                  // #7A3A52 roselle-700 (from #6B6B6B)
    textAlign: 'center',
    marginBottom: 24,
  },
  primaryBtn: {
    backgroundColor: t.button.primary.bg,        // #9A5F0A amber-700 (from #C0485F)
    borderRadius: t.button.primary.radius,        // 12dp
    height: t.button.primary.height,              // 52dp
    alignItems: 'center',
    justifyContent: 'center',
    marginHorizontal: 16,
  },
  primaryBtnText: {
    fontFamily: t.type.label.fontFamily,          // Sarabun-SemiBold
    fontSize: t.type.body.size,                   // 15sp (from 16sp — body size for button text)
    lineHeight: t.type.body.lineHeight,           // 25
    color: t.color.text.onDark,                   // #FFFFFF (from #FFFFFF)
    fontWeight: t.type.label.fontWeight,          // '600'
  },
  postpartumBanner: {
    backgroundColor: t.color.surface.subtle,      // #F5EDE6 ivory-200 (from #F5F5F5)
    borderRadius: t.radius.sm,                    // 6dp (from 8dp)
    padding: 12,
    marginBottom: 12,
    marginHorizontal: 16,
    marginTop: 12,
  },
  postpartumBannerText: {
    fontFamily: t.type.body.fontFamily,           // Sarabun-Regular
    fontSize: t.type.body.size,                   // 15sp (from 13sp — body per spec)
    lineHeight: t.type.body.lineHeight,           // 25
    color: t.color.text.primary,                  // #7A3A52 roselle-700 (from #6B6B6B)
    textAlign: 'center',
  },

  // ── Date-range picker ──────────────────────────────────────────────────────
  rangeSection: {
    paddingHorizontal: t.spacing[4],              // 16dp
    paddingTop: t.spacing[4],                     // 16dp
    paddingBottom: 8,
  },
  rangeSectionLabel: {
    fontFamily: t.type.label.fontFamily,          // Sarabun-SemiBold (section label)
    fontSize: t.type.label.size,                  // 15sp — NO uppercase (Thai rule)
    lineHeight: t.type.label.lineHeight,          // 24
    fontWeight: t.type.label.fontWeight,          // '600'
    color: t.color.text.botanical,                // #2F5042 jade-800 (from #5F4A52)
    marginBottom: 8,
  },
  presetRow: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 10,
  },
  presetChip: {
    borderRadius: t.radius.pill,                  // 999
    borderWidth: 1,
    borderColor: t.color.surface.divider,         // #E8DDD5 (from #E3D8CE)
    paddingHorizontal: 12,
    paddingVertical: 4,
    minHeight: 48,                                // ≥48dp touch target (was 32dp)
    alignItems: 'center',
    justifyContent: 'center',
  },
  presetChipText: {
    fontFamily: t.type.caption.fontFamily,        // Sarabun-Regular
    fontSize: t.type.caption.size,                // 13sp (from 12sp)
    lineHeight: t.type.caption.lineHeight,        // 21
    color: t.color.text.primary,                  // #7A3A52 roselle-700 (from #5F4A52 — not jade-600 at 13sp R4)
  },
  pickerRow: {
    flexDirection: 'row',
    gap: 12,
  },
  pickerField: {
    flex: 1,
  },
  pickerLabel: {
    fontFamily: t.type.caption.fontFamily,        // Sarabun-Regular
    fontSize: t.type.caption.size,                // 13sp (from 11sp)
    lineHeight: t.type.caption.lineHeight,        // 21
    color: t.color.text.primary,                  // #7A3A52 (from #6B6B6B — not jade-600 at 13sp R4)
    marginBottom: 4,
  },
  pickerBtn: {
    backgroundColor: t.input.bg,                 // #F5EDE6 ivory-200 (from #FAFAFA)
    borderWidth: 1,
    borderColor: t.input.border.default,          // #E8DDD5 (from #E3D8CE)
    borderRadius: t.radius.sm,                   // 6dp (from 8dp)
    paddingHorizontal: 10,
    paddingVertical: 8,
    minHeight: 48,                               // ≥48dp touch target (was 44dp)
    justifyContent: 'center',
  },
  pickerBtnText: {
    fontFamily: t.type.caption.fontFamily,        // Sarabun-Regular (tabular monospace for date)
    fontSize: t.type.caption.size,               // 13sp (from 13sp)
    lineHeight: t.type.caption.lineHeight,        // 21
    color: t.color.text.heading,                  // #4A2230 roselle-900 (from #1A1A1A)
  },

  // ── Chart ──────────────────────────────────────────────────────────────────
  chartSection: {
    paddingHorizontal: t.spacing[4],              // 16dp
    paddingBottom: 8,
  },
  chartTitle: {
    fontFamily: t.type.label.fontFamily,          // Sarabun-SemiBold (section label)
    fontSize: t.type.label.size,                  // 15sp — NO uppercase (Thai rule)
    lineHeight: t.type.label.lineHeight,          // 24
    fontWeight: t.type.label.fontWeight,          // '600'
    color: t.color.text.botanical,                // #2F5042 jade-800 (from #5F4A52)
    marginBottom: 8,
  },
  chartContainer: {
    borderRadius: t.radius.sm,                    // 6dp (from 8dp)
    overflow: 'hidden',
  },

  // ── Range empty state (list portion only) ─────────────────────────────────
  rangeEmptyState: {
    paddingHorizontal: t.spacing[4],              // 16dp
    paddingVertical: 12,
    alignItems: 'center',
  },
  rangeEmptyText: {
    fontFamily: t.type.caption.fontFamily,        // Sarabun-Regular
    fontSize: t.type.caption.size,                // 13sp (from 13sp)
    lineHeight: t.type.caption.lineHeight,        // 21
    color: t.color.text.primary,                  // #7A3A52 (from #6B6B6B — not jade-600 at 13sp R4)
    textAlign: 'center',
  },

  // ── Session list ────────────────────────────────────────────────────────────
  list: {
    flex: 1,
  },
  listSectionLabel: {
    fontFamily: t.type.caption.fontFamily,        // Sarabun-Regular
    fontSize: t.type.caption.size,                // 13sp
    lineHeight: t.type.caption.lineHeight,        // 21
    color: t.color.text.primary,                  // #7A3A52 roselle-700 (from #6B6B6B — not jade-600 at 13sp R4)
    fontWeight: '600',
    paddingVertical: 6,
    paddingHorizontal: t.spacing[4],              // 16dp
  },
  sectionHeader: {
    fontFamily: t.type.heading2.fontFamily,       // Sarabun-SemiBold (section date heading)
    fontSize: t.type.heading2.size,               // 20sp — per spec "type.heading2 text.heading 20sp"
    lineHeight: t.type.heading2.lineHeight,       // 33
    fontWeight: t.type.heading2.fontWeight,       // '600'
    color: t.color.text.heading,                  // #4A2230 roselle-900
    paddingVertical: 8,
    paddingHorizontal: t.spacing[4],              // 16dp
  },
  // K-5c: session row — IDENTICAL styling regardless of movementCount
  sessionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: t.color.surface.base,        // #FBF6F1 ivory-100 (from #FFFFFF — K-5c same for ALL rows)
    borderRadius: t.radius.sm,                    // 6dp (from 8dp)
    paddingVertical: 14,
    paddingHorizontal: t.spacing[4],              // 16dp
    minHeight: t.list.row.minHeight,              // 56dp
    marginBottom: 1,
    borderBottomWidth: 1,
    borderBottomColor: t.color.surface.divider,   // #E8DDD5 (from #F0F0F0)
    // NO left border accent (K-5c: ห้ามใช้ status/attention accent bar)
  },
  rowTime: {
    fontFamily: t.type.body.fontFamily,           // Sarabun-Regular (tabular for time display)
    fontSize: t.type.body.size,                   // 15sp (from 15sp)
    lineHeight: t.type.body.lineHeight,           // 25
    color: t.color.text.primary,                  // #7A3A52 roselle-700 (K-5c SAME for all rows)
    marginRight: 8,
    minWidth: 48,
  },
  rowCount: {
    fontFamily: t.type.body.fontFamily,           // Sarabun-Regular
    fontSize: t.type.body.size,                   // 15sp
    lineHeight: t.type.body.lineHeight,           // 25
    fontWeight: '600',
    color: t.color.text.primary,                  // #7A3A52 roselle-700 (K-5c SAME regardless of count value)
    marginRight: 4,
  },
  rowDuration: {
    fontFamily: t.type.body.fontFamily,           // Sarabun-Regular
    fontSize: t.type.body.size,                   // 15sp (from 14sp — body for legibility)
    lineHeight: t.type.body.lineHeight,           // 25
    color: t.color.text.primary,                  // #7A3A52 roselle-700 (K-5c SAME for all rows)
    flex: 1,
  },
  rowWeek: {
    fontFamily: t.type.caption.fontFamily,        // Sarabun-Regular
    fontSize: t.type.caption.size,                // 13sp (from 12sp)
    lineHeight: t.type.caption.lineHeight,        // 21
    color: t.color.text.primary,                  // #7A3A52 roselle-700 (from #9B9B9B — not jade-600 at 13sp R4; K-5c SAME)
    marginRight: 8,
  },
  rowChevron: {
    fontFamily: t.type.body.fontFamily,           // Sarabun-Regular
    fontSize: t.type.body.size,                   // 15sp (from 16sp)
    color: t.color.text.primary,                  // #7A3A52 roselle-700 (from #9B9B9B)
  },
});
}
