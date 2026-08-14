/**
 * S3 / SC-C4: ContractionHistoryScreen — reverse-chronological event list.
 *
 * 1:1 UI TEMPLATE: KickCountHistoryScreen.tsx, adapted per
 * contraction-logging-ui.md §6.
 *
 * INV-C2 no-valence rule, applied exhaustively (§6.2, the single most
 * safety-critical surface in this module):
 *   - Every row uses IDENTICAL type/color/weight/background/spacing
 *     regardless of duration or interval value.
 *   - No sort/grouping by "urgency" — strictly reverse-chronological.
 *   - count_per_hour: changing 2 -> 6 produces ZERO UI change beyond the digit.
 *   - No progress bar/ring/sparkline/trend chart anywhere in this module.
 *   - Timed vs manual entries are PIXEL-IDENTICAL (entry_mode never surfaces).
 *
 * Security: never log duration/interval/count/note or any event field.
 */

import React, { useCallback, useEffect, useState } from 'react';
import { View, Text, TouchableOpacity, FlatList, StyleSheet } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../navigation/types';
import { useT } from '../i18n/LanguageContext';
import { interpolate } from '../i18n/messages';
import { useTheme, type ThemeTokens } from '../theme/ThemeContext';
import { contractionSyncStore } from './contractionSyncStore';
import type { ContractionEventRecord } from './contractionTypes';
import { computeIntervalsForList, computeCountPerHour, isStartAllowedByWeek } from './contractionLogic';
import type { Lifecycle } from '../pregnancy/types';
import { ContractionDisclaimer } from './ContractionDisclaimer';

type Nav = NativeStackNavigationProp<RootStackParamList, 'ContractionHistory'>;

interface ContractionHistoryScreenProps {
  gestationalWeek: number;
  lifecycle: Lifecycle;
  isOffline?: boolean;
  /** Injected "now" for count-per-hour determinism in tests. */
  getCivilNow?: () => string;
}

function getCivilNowDefault(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${y}-${m}-${day}T${hh}:${mm}`;
}

function datePart(civil: string): string {
  return civil.split('T')[0] ?? civil;
}
function timePart(civil: string): string {
  return civil.split('T')[1] ?? '';
}

interface DateGroup {
  date: string;
  events: ContractionEventRecord[];
  intervals: Array<number | null>;
}

/** Group events (already reverse-chronological) by civil date. Groups stay in order. */
function groupByDate(
  events: ContractionEventRecord[],
  intervals: Array<number | null>,
): DateGroup[] {
  const order: string[] = [];
  const map = new Map<string, { events: ContractionEventRecord[]; intervals: Array<number | null> }>();
  events.forEach((e, i) => {
    const d = datePart(e.startedAt);
    if (!map.has(d)) {
      map.set(d, { events: [], intervals: [] });
      order.push(d);
    }
    const g = map.get(d)!;
    g.events.push(e);
    g.intervals.push(intervals[i]);
  });
  return order.map((date) => {
    const g = map.get(date)!;
    return { date, events: g.events, intervals: g.intervals };
  });
}

export function ContractionHistoryScreen({
  gestationalWeek,
  lifecycle,
  isOffline = false,
  getCivilNow = getCivilNowDefault,
}: ContractionHistoryScreenProps): React.JSX.Element {
  const { t } = useT();
  const { t: theme } = useTheme();
  const styles = makeStyles(theme);
  const navigation = useNavigation<Nav>();

  const [events, setEvents] = useState<ContractionEventRecord[]>([]);
  type LoadState = 'loading' | 'loaded' | 'error';
  const [loadState, setLoadState] = useState<LoadState>('loading');
  const [retryCount, setRetryCount] = useState(0);

  const canStart = isStartAllowedByWeek(gestationalWeek, lifecycle);

  useEffect(() => {
    try {
      const active = contractionSyncStore.getActiveEvents();
      setEvents(active);
      setLoadState('loaded');
    } catch {
      setLoadState('error');
    }
  }, [retryCount]);

  const handleRetry = useCallback(() => {
    setLoadState('loading');
    setRetryCount((c) => c + 1);
  }, []);

  const handleStart = useCallback(() => {
    navigation.navigate('ContractionTimer');
  }, [navigation]);

  const handleManual = useCallback(() => {
    navigation.navigate('ContractionManualEntry');
  }, [navigation]);

  const handleRowPress = useCallback(
    (event: ContractionEventRecord) => {
      navigation.navigate('ContractionDetail', { eventId: event.id });
    },
    [navigation],
  );

  if (loadState === 'loading') {
    return (
      <View style={styles.container} testID="contraction-history-loading">
        <View style={styles.skeletonRowBone} />
        <View style={styles.skeletonRowBone} />
        <View style={styles.skeletonRowBone} />
      </View>
    );
  }

  if (loadState === 'error') {
    return (
      <View style={styles.container} testID="contraction-history-error">
        <Text style={styles.errorText}>{t('contraction.storeError')}</Text>
        <TouchableOpacity
          onPress={handleRetry}
          style={styles.primaryBtn}
          accessibilityRole="button"
          accessibilityLabel={t('general.retry')}
          testID="contraction-history-retry-btn"
        >
          <Text style={styles.primaryBtnText}>{t('general.retry')}</Text>
        </TouchableOpacity>
      </View>
    );
  }

  if (events.length === 0) {
    return (
      <View style={styles.container} testID="contraction-history-empty">
        {isOffline && (
          <View style={styles.offlinePill} testID="contraction-history-offline-pill">
            <Text style={styles.offlinePillText}>{t('contraction.offlinePill')}</Text>
          </View>
        )}
        {lifecycle === 'postpartum' && (
          <View style={styles.postpartumBanner} testID="contraction-history-postpartum-banner">
            <Text style={styles.postpartumBannerText}>{t('contraction.postpartumBanner')}</Text>
          </View>
        )}
        <Text style={styles.emptyHeadline}>{t('contraction.historyEmpty')}</Text>
        <Text style={styles.emptyBody}>{t('contraction.historyEmptyBody')}</Text>
        {canStart && (
          <TouchableOpacity
            style={styles.primaryBtn}
            onPress={handleStart}
            accessibilityRole="button"
            accessibilityLabel={t('contraction.startBtnReady')}
            testID="contraction-history-start-btn"
          >
            <Text style={styles.primaryBtnText}>{t('contraction.startBtnReady')}</Text>
          </TouchableOpacity>
        )}
        <ContractionDisclaimer />
      </View>
    );
  }

  const startedAtsDescending = events.map((e) => e.startedAt);
  const intervals = computeIntervalsForList(startedAtsDescending);
  const countPerHour = computeCountPerHour(startedAtsDescending, getCivilNow());
  const groups = groupByDate(events, intervals);

  const renderListHeader = () => (
    <>
      {isOffline && (
        <View style={styles.offlinePill} testID="contraction-history-offline-pill">
          <Text style={styles.offlinePillText}>{t('contraction.offlinePill')}</Text>
        </View>
      )}
      {lifecycle === 'postpartum' && (
        <View style={styles.postpartumBanner} testID="contraction-history-postpartum-banner">
          <Text style={styles.postpartumBannerText}>{t('contraction.postpartumBanner')}</Text>
        </View>
      )}
      {/*
        M5/INV-C2d: this header is STATIC chrome with one live digit. Changing
        the count from 2->6 must never add/remove/emphasize anything else.
      */}
      <Text
        style={styles.countPerHourText}
        testID="contraction-count-per-hour"
        accessibilityLabel={interpolate(t('contraction.countPerHourA11y'), { n: countPerHour })}
      >
        {interpolate(t('contraction.countPerHour'), { n: countPerHour })}
      </Text>
      {canStart && (
        <TouchableOpacity
          style={styles.fabRow}
          onPress={handleStart}
          accessibilityRole="button"
          accessibilityLabel={t('contraction.startBtnReady')}
          testID="contraction-history-start-fab"
        >
          <Text style={styles.fabRowText}>{t('contraction.startBtnReady')}</Text>
        </TouchableOpacity>
      )}
      {canStart && (
        <TouchableOpacity
          style={styles.manualLink}
          onPress={handleManual}
          accessibilityRole="button"
          accessibilityLabel={t('contraction.manualEntryLink')}
          testID="contraction-history-manual-link"
        >
          <Text style={styles.manualLinkText}>{t('contraction.manualEntryLink')}</Text>
        </TouchableOpacity>
      )}
    </>
  );

  const renderItem = ({ item: group }: { item: DateGroup }) => (
    <View key={group.date}>
      <Text style={styles.sectionHeader} testID={`contraction-section-${group.date}`}>
        {group.date}
      </Text>
      {group.events.map((e, i) => {
        const intervalSeconds = group.intervals[i];
        const intervalMinutes = intervalSeconds !== null ? Math.round(intervalSeconds / 60) : null;
        const durationSeconds = e.durationSeconds ?? 0;
        const a11yLabel =
          intervalMinutes !== null
            ? interpolate(t('contraction.historyRowA11yWithInterval'), {
                time: timePart(e.startedAt),
                sec: durationSeconds,
                n: intervalMinutes,
              })
            : interpolate(t('contraction.historyRowA11yFirst'), {
                time: timePart(e.startedAt),
                sec: durationSeconds,
              });
        return (
          // K-5c/INV-C2c parity: ALL rows use IDENTICAL styling — no per-row
          // variation by duration/interval/entry_mode (S1 pixel-identical).
          <TouchableOpacity
            key={e.id}
            style={styles.row}
            onPress={() => handleRowPress(e)}
            accessibilityRole="button"
            accessibilityLabel={a11yLabel}
            testID={`contraction-history-row-${e.id}`}
          >
            <Text style={styles.rowTime}>{timePart(e.startedAt)}</Text>
            <Text style={styles.rowDuration}>
              {interpolate(t('contraction.rowDuration'), { sec: durationSeconds })}
            </Text>
            {intervalMinutes !== null && (
              <Text style={styles.rowInterval}>
                {interpolate(t('contraction.rowInterval'), { n: intervalMinutes })}
              </Text>
            )}
            <Text style={styles.rowChevron}>›</Text>
          </TouchableOpacity>
        );
      })}
    </View>
  );

  return (
    <View style={styles.container} testID="contraction-history-list">
      <FlatList
        data={groups}
        keyExtractor={(g) => g.date}
        renderItem={renderItem}
        ListHeaderComponent={renderListHeader}
        ListFooterComponent={<ContractionDisclaimer />}
        style={styles.list}
      />
    </View>
  );
}

function makeStyles(t: ThemeTokens) {
  return StyleSheet.create({
    container: {
      flex: 1,
      backgroundColor: t.color.surface.base,
      padding: t.spacing[4],
    },
    list: { flex: 1 },
    skeletonRowBone: {
      height: t.list.row.minHeight,
      borderRadius: t.radius.sm,
      backgroundColor: t.skeleton.color,
      marginBottom: 8,
    },
    errorText: {
      fontFamily: t.type.body.fontFamily,
      fontSize: t.type.body.size,
      color: t.color.text.primary,
      textAlign: 'center',
      marginTop: 40,
      marginBottom: 16,
    },
    offlinePill: {
      backgroundColor: t.offlinePill.bg,
      borderRadius: t.radius.pill,
      paddingHorizontal: 12,
      paddingVertical: 6,
      alignSelf: 'center',
      marginBottom: 8,
    },
    offlinePillText: {
      fontFamily: t.type.caption.fontFamily,
      fontSize: t.type.caption.size,
      color: t.color.text.primary,
    },
    postpartumBanner: {
      backgroundColor: t.color.surface.subtle,
      borderRadius: t.radius.sm,
      padding: 12,
      marginBottom: 12,
    },
    postpartumBannerText: {
      fontFamily: t.type.body.fontFamily,
      fontSize: t.type.body.size,
      color: t.color.text.primary,
      textAlign: 'center',
    },
    emptyHeadline: {
      fontFamily: t.type.heading2.fontFamily,
      fontSize: t.type.heading2.size,
      lineHeight: t.type.heading2.lineHeight,
      fontWeight: t.type.heading2.fontWeight,
      color: t.color.text.heading,
      textAlign: 'center',
      marginTop: 40,
      marginBottom: 8,
    },
    emptyBody: {
      fontFamily: t.type.body.fontFamily,
      fontSize: t.type.body.size,
      lineHeight: t.type.body.lineHeight,
      color: t.color.text.primary,
      textAlign: 'center',
      marginBottom: 24,
    },
    primaryBtn: {
      backgroundColor: t.button.primary.bg,
      borderRadius: t.button.primary.radius,
      height: t.button.primary.height,
      alignItems: 'center',
      justifyContent: 'center',
    },
    primaryBtnText: {
      fontFamily: t.type.label.fontFamily,
      fontSize: t.type.body.size,
      color: t.color.text.onDark,
      fontWeight: t.type.label.fontWeight,
    },
    // M5: static chrome, one live digit — same weight regardless of value.
    countPerHourText: {
      fontFamily: t.type.body.fontFamily,
      fontSize: t.type.body.size,
      lineHeight: t.type.body.lineHeight,
      color: t.color.text.primary,
      marginBottom: 12,
    },
    fabRow: {
      backgroundColor: t.button.primary.bg,
      borderRadius: t.button.primary.radius,
      height: t.button.primary.height,
      alignItems: 'center',
      justifyContent: 'center',
      marginBottom: 8,
    },
    fabRowText: {
      fontFamily: t.type.label.fontFamily,
      fontSize: t.type.body.size,
      color: t.color.text.onDark,
      fontWeight: t.type.label.fontWeight,
    },
    manualLink: {
      alignItems: 'center',
      paddingVertical: 12,
      minHeight: 48,
      justifyContent: 'center',
      marginBottom: 8,
    },
    manualLinkText: {
      fontFamily: t.type.body.fontFamily,
      fontSize: t.type.body.size,
      color: t.color.text.primary,
    },
    sectionHeader: {
      fontFamily: t.type.heading2.fontFamily,
      fontSize: t.type.heading2.size,
      lineHeight: t.type.heading2.lineHeight,
      fontWeight: t.type.heading2.fontWeight,
      color: t.color.text.heading,
      paddingVertical: 8,
    },
    // INV-C2c: every row IDENTICAL — no per-row color/weight/badge/reorder by value.
    row: {
      flexDirection: 'row',
      alignItems: 'center',
      backgroundColor: t.color.surface.base,
      borderRadius: t.radius.sm,
      paddingVertical: 14,
      paddingHorizontal: t.spacing[2],
      minHeight: t.list.row.minHeight,
      borderBottomWidth: 1,
      borderBottomColor: t.color.surface.divider,
    },
    rowTime: {
      fontFamily: t.type.body.fontFamily,
      fontSize: t.type.body.size,
      lineHeight: t.type.body.lineHeight,
      color: t.color.text.primary,
      fontVariant: ['tabular-nums'],
      marginRight: 8,
      minWidth: 48,
    },
    rowDuration: {
      fontFamily: t.type.body.fontFamily,
      fontSize: t.type.body.size,
      lineHeight: t.type.body.lineHeight,
      color: t.color.text.primary,
      marginRight: 8,
    },
    rowInterval: {
      fontFamily: t.type.body.fontFamily,
      fontSize: t.type.body.size,
      lineHeight: t.type.body.lineHeight,
      color: t.color.text.primary,
      flex: 1,
    },
    rowChevron: {
      fontFamily: t.type.body.fontFamily,
      fontSize: t.type.body.size,
      color: t.color.text.primary,
    },
  });
}
