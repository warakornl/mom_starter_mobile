/**
 * S4 / SC-C3: ContractionConfirmationScreen — post-save confirmation.
 *
 * 1:1 UI TEMPLATE: KickCountSummaryScreen.tsx, adapted per
 * contraction-logging-ui.md §1 (S4 row) — echoes the mother's numbers
 * verbatim, same disclaimer block, "ดูประวัติ"/"เสร็จ" actions.
 *
 * INV-C2/M5: count=X and count=Y (or duration=short/long) produce IDENTICAL
 * UI — no celebratory copy, no conditional coloring.
 *
 * Security: never log event fields.
 */

import React, { useEffect, useState } from 'react';
import { View, Text, TouchableOpacity, StyleSheet } from 'react-native';
import { useNavigation, useRoute } from '@react-navigation/native';
import type { NativeStackNavigationProp, NativeStackScreenProps } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../navigation/types';
import { useT } from '../i18n/LanguageContext';
import { interpolate } from '../i18n/messages';
import { useTheme, type ThemeTokens } from '../theme/ThemeContext';
import { contractionSyncStore } from './contractionSyncStore';
import type { ContractionEventRecord } from './contractionTypes';
import { ContractionDisclaimer } from './ContractionDisclaimer';

type Nav = NativeStackNavigationProp<RootStackParamList, 'ContractionConfirmation'>;
type Route = NativeStackScreenProps<RootStackParamList, 'ContractionConfirmation'>['route'];

export function ContractionConfirmationScreen(): React.JSX.Element {
  const { t } = useT();
  const { t: theme } = useTheme();
  const styles = makeStyles(theme);
  const navigation = useNavigation<Nav>();
  const route = useRoute<Route>();
  const { eventId } = route.params;

  type LoadState = 'loading' | 'found' | 'not-found';
  const [loadState, setLoadState] = useState<LoadState>('loading');
  const [event, setEvent] = useState<ContractionEventRecord | null>(null);

  useEffect(() => {
    const e = contractionSyncStore.getEvent(eventId);
    setEvent(e ?? null);
    setLoadState(e ? 'found' : 'not-found');
  }, [eventId]);

  const handleViewHistory = () => navigation.navigate('ContractionHistory');
  const handleDone = () => navigation.navigate('ContractionHistory');

  if (loadState === 'loading') {
    return (
      <View style={styles.container} testID="contraction-confirmation-loading">
        <Text style={styles.loadingText}>{t('home.loading')}</Text>
      </View>
    );
  }

  if (loadState === 'not-found' || !event) {
    return (
      <View style={styles.container} testID="contraction-confirmation-not-found">
        <Text style={styles.headline}>{t('contraction.detailNotFound')}</Text>
        <TouchableOpacity
          style={styles.primaryBtn}
          onPress={handleDone}
          accessibilityRole="button"
          accessibilityLabel={t('contraction.confirmationDone')}
          testID="contraction-confirmation-not-found-done-btn"
        >
          <Text style={styles.primaryBtnText}>{t('contraction.confirmationDone')}</Text>
        </TouchableOpacity>
      </View>
    );
  }

  const durationSeconds = event.durationSeconds ?? 0;

  return (
    <View style={styles.container} testID="contraction-confirmation-screen">
      <Text style={styles.headline}>{t('contraction.confirmationHeadline')}</Text>
      <Text style={styles.startedAt}>{event.startedAt.replace('T', '  ')}</Text>

      <View style={styles.statsBox} testID="contraction-confirmation-stats">
        <View style={styles.statColumn}>
          <Text style={styles.statLabel}>{t('contraction.detailDurationLabel')}</Text>
          <Text style={styles.statValue} testID="contraction-confirmation-duration">
            {interpolate(t('contraction.rowDuration'), { sec: durationSeconds })}
          </Text>
        </View>
        {event.gestationalWeekAtStart != null && (
          <View style={styles.statColumn}>
            <Text style={styles.statLabel}>{t('contraction.detailWeekLabel')}</Text>
            <Text style={styles.statValue}>
              {interpolate(t('contraction.detailWeekValue'), { n: event.gestationalWeekAtStart })}
            </Text>
          </View>
        )}
      </View>

      <ContractionDisclaimer />

      <View style={styles.actions}>
        <TouchableOpacity
          style={styles.secondaryBtn}
          onPress={handleViewHistory}
          accessibilityRole="button"
          accessibilityLabel={t('contraction.confirmationViewHistory')}
          testID="contraction-confirmation-view-history-btn"
        >
          <Text style={styles.secondaryBtnText}>{t('contraction.confirmationViewHistory')}</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={styles.primaryBtn}
          onPress={handleDone}
          accessibilityRole="button"
          accessibilityLabel={t('contraction.confirmationDone')}
          testID="contraction-confirmation-done-btn"
        >
          <Text style={styles.primaryBtnText}>{t('contraction.confirmationDone')}</Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}

function makeStyles(t: ThemeTokens) {
  return StyleSheet.create({
    container: {
      flex: 1,
      backgroundColor: t.color.surface.base,
      padding: t.spacing[4],
      alignItems: 'center',
    },
    loadingText: {
      fontFamily: t.type.body.fontFamily,
      fontSize: t.type.body.size,
      color: t.color.text.primary,
      marginTop: 40,
    },
    headline: {
      fontFamily: t.type.heading2.fontFamily,
      fontSize: t.type.heading2.size,
      lineHeight: t.type.heading2.lineHeight,
      fontWeight: t.type.heading2.fontWeight,
      color: t.color.text.heading,
      marginBottom: 4,
      marginTop: 24,
    },
    startedAt: {
      fontFamily: t.type.caption.fontFamily,
      fontSize: t.type.caption.size,
      lineHeight: t.type.caption.lineHeight,
      color: t.color.text.primary,
      marginBottom: 20,
      fontVariant: ['tabular-nums'],
    },
    statsBox: {
      flexDirection: 'row',
      backgroundColor: t.color.surface.subtle,
      borderRadius: t.radius.md,
      padding: t.spacing[4],
      width: '100%',
      justifyContent: 'space-around',
      marginBottom: 16,
    },
    statColumn: { alignItems: 'center' },
    statLabel: {
      fontFamily: t.type.caption.fontFamily,
      fontSize: t.type.caption.size,
      lineHeight: t.type.caption.lineHeight,
      color: t.color.text.primary,
      marginBottom: 4,
    },
    statValue: {
      fontFamily: t.type.heading2.fontFamily,
      fontSize: t.type.heading2.size,
      lineHeight: t.type.heading2.lineHeight,
      fontWeight: t.type.heading2.fontWeight,
      color: t.color.text.heading,
    },
    actions: {
      flexDirection: 'row',
      gap: 12,
      marginTop: 'auto',
      width: '100%',
    },
    primaryBtn: {
      flex: 1,
      backgroundColor: t.button.primary.bg,
      borderRadius: t.button.primary.radius,
      height: t.button.primary.height,
      alignItems: 'center',
      justifyContent: 'center',
    },
    primaryBtnText: {
      fontFamily: t.type.label.fontFamily,
      fontSize: t.type.body.size,
      lineHeight: t.type.body.lineHeight,
      color: t.color.text.onDark,
      fontWeight: t.type.label.fontWeight,
    },
    secondaryBtn: {
      flex: 1,
      borderWidth: 1,
      borderColor: t.button.secondary.border,
      borderRadius: t.button.secondary.radius,
      height: t.button.primary.height,
      alignItems: 'center',
      justifyContent: 'center',
    },
    secondaryBtnText: {
      fontFamily: t.type.body.fontFamily,
      fontSize: t.type.body.size,
      lineHeight: t.type.body.lineHeight,
      color: t.button.secondary.text,
    },
  });
}
