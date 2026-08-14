/**
 * S3a / SC-C5: ContractionDetailScreen — read-only event detail.
 *
 * 1:1 UI TEMPLATE: KickCountDetailScreen.tsx, adapted per
 * contraction-logging-ui.md §6.7.
 *
 * Rules:
 *   - Displays startedAt/duration/interval/week verbatim (no derived verdict).
 *   - note: displayed verbatim; section hidden if empty.
 *   - Immutable: NO edit affordance (product §3.4) — only delete (tombstone),
 *     shown as a quiet secondary action with a confirm step.
 *   - Disclaimer always-on (INV-C6).
 *
 * Security: never log event fields (duration/interval/note).
 */

import React, { useEffect, useState, useCallback } from 'react';
import { View, Text, StyleSheet, ScrollView, TouchableOpacity, Modal } from 'react-native';
import { useNavigation, useRoute } from '@react-navigation/native';
import type { NativeStackNavigationProp, NativeStackScreenProps } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../navigation/types';
import { useT } from '../i18n/LanguageContext';
import { interpolate } from '../i18n/messages';
import { useTheme, type ThemeTokens } from '../theme/ThemeContext';
import { contractionSyncStore } from './contractionSyncStore';
import type { ContractionEventRecord } from './contractionTypes';
import { computeInterval } from './contractionLogic';
import { ContractionDisclaimer } from './ContractionDisclaimer';

type Nav = NativeStackNavigationProp<RootStackParamList, 'ContractionDetail'>;
type Route = NativeStackScreenProps<RootStackParamList, 'ContractionDetail'>['route'];

export function ContractionDetailScreen(): React.JSX.Element {
  const { t } = useT();
  const { t: theme } = useTheme();
  const styles = makeStyles(theme);
  const navigation = useNavigation<Nav>();
  const route = useRoute<Route>();
  const { eventId } = route.params;

  type LoadState = 'loading' | 'found' | 'not-found';
  const [loadState, setLoadState] = useState<LoadState>('loading');
  const [event, setEvent] = useState<ContractionEventRecord | null>(null);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);

  useEffect(() => {
    const e = contractionSyncStore.getEvent(eventId);
    const isLive = e && !e.deletedAt;
    setEvent(isLive ? e! : null);
    setLoadState(isLive ? 'found' : 'not-found');
  }, [eventId]);

  const handleDeleteConfirmed = useCallback(() => {
    contractionSyncStore.enqueueDelete(eventId);
    setShowDeleteConfirm(false);
    navigation.goBack();
  }, [eventId, navigation]);

  if (loadState === 'loading') {
    return (
      <View style={styles.container} testID="contraction-detail-loading">
        <Text style={styles.loadingText}>{t('home.loading')}</Text>
      </View>
    );
  }

  if (loadState === 'not-found' || !event) {
    return (
      <View style={styles.container} testID="contraction-detail-not-found">
        <Text style={styles.headline}>{t('contraction.detailNotFound')}</Text>
        <Text style={styles.dateTime}>{t('contraction.detailNotFoundBody')}</Text>
      </View>
    );
  }

  // Interval-from-previous: derive from the store's active list (previous by
  // startedAt). Absent entirely if this is the earliest event (M1).
  const active = contractionSyncStore.getActiveEvents(); // reverse-chronological
  const idx = active.findIndex((e) => e.id === event.id);
  const previous = idx >= 0 ? active[idx + 1] : undefined;
  const intervalSeconds = previous ? computeInterval(event.startedAt, previous.startedAt) : null;
  const intervalMinutes = intervalSeconds !== null ? Math.round(intervalSeconds / 60) : null;

  const durationSeconds = event.durationSeconds ?? 0;
  const startTime = event.startedAt.split('T')[1] ?? '';
  const startDate = event.startedAt.split('T')[0] ?? '';

  return (
    <ScrollView style={styles.container} testID="contraction-detail-screen">
      <Text style={styles.headline}>{t('contraction.detailNavTitle')}</Text>
      <Text style={styles.dateTime}>
        {startDate} {startTime}
      </Text>

      <View style={styles.statsBox} testID="contraction-detail-stats">
        <View style={styles.statItem}>
          <Text style={styles.statLabel}>{t('contraction.detailDurationLabel')}</Text>
          <Text style={styles.statValue} testID="contraction-detail-duration">
            {interpolate(t('contraction.rowDuration'), { sec: durationSeconds })}
          </Text>
        </View>
        {/* M1: absent entirely — not "—" — when this is the earliest event */}
        {intervalMinutes !== null && (
          <View style={styles.statItem}>
            <Text style={styles.statLabel}>{t('contraction.detailIntervalLabel')}</Text>
            <Text style={styles.statValue} testID="contraction-detail-interval">
              {interpolate(t('contraction.rowInterval'), { n: intervalMinutes })}
            </Text>
          </View>
        )}
        {event.gestationalWeekAtStart != null && (
          <View style={styles.statItem}>
            <Text style={styles.statLabel}>{t('contraction.detailWeekLabel')}</Text>
            <Text style={styles.statValue} testID="contraction-detail-week">
              {interpolate(t('contraction.detailWeekValue'), { n: event.gestationalWeekAtStart })}
            </Text>
          </View>
        )}
      </View>

      {/* Note — verbatim, never parsed; section hidden if empty (S1: entry_mode never surfaces) */}
      {event.note && event.note.trim().length > 0 && (
        <View style={styles.noteSection} testID="contraction-detail-note">
          <Text style={styles.noteLabel}>{t('contraction.detailNoteLabel')}</Text>
          <View style={styles.noteBox}>
            <Text style={styles.noteText}>{event.note}</Text>
          </View>
        </View>
      )}

      <ContractionDisclaimer />

      {/* Delete — quiet secondary action, confirm step (destructive, non-default-focused) */}
      <TouchableOpacity
        style={styles.deleteBtn}
        onPress={() => setShowDeleteConfirm(true)}
        accessibilityRole="button"
        accessibilityLabel={t('contraction.deleteEntry')}
        testID="contraction-detail-delete-btn"
      >
        <Text style={styles.deleteBtnText}>{t('contraction.deleteEntry')}</Text>
      </TouchableOpacity>

      <Modal
        visible={showDeleteConfirm}
        transparent
        animationType="fade"
        onRequestClose={() => setShowDeleteConfirm(false)}
        testID="contraction-delete-confirm-modal"
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>{t('contraction.deleteConfirmTitle')}</Text>
            <Text style={styles.modalBody}>{t('contraction.deleteConfirmBody')}</Text>
            <TouchableOpacity
              style={styles.modalSecondaryBtn}
              onPress={() => setShowDeleteConfirm(false)}
              accessibilityRole="button"
              accessibilityLabel={t('contraction.deleteConfirmCancel')}
              testID="contraction-delete-confirm-cancel-btn"
            >
              <Text style={styles.modalSecondaryBtnText}>{t('contraction.deleteConfirmCancel')}</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.modalPrimaryBtn}
              onPress={handleDeleteConfirmed}
              accessibilityRole="button"
              accessibilityLabel={t('contraction.deleteConfirmOk')}
              testID="contraction-delete-confirm-ok-btn"
            >
              <Text style={styles.modalPrimaryBtnText}>{t('contraction.deleteConfirmOk')}</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </ScrollView>
  );
}

function makeStyles(t: ThemeTokens) {
  return StyleSheet.create({
    container: {
      flex: 1,
      backgroundColor: t.color.surface.base,
      padding: t.spacing[4],
    },
    loadingText: {
      fontFamily: t.type.body.fontFamily,
      fontSize: t.type.body.size,
      color: t.color.text.primary,
      marginTop: 40,
      textAlign: 'center',
    },
    headline: {
      fontFamily: t.type.heading2.fontFamily,
      fontSize: t.type.heading2.size,
      lineHeight: t.type.heading2.lineHeight,
      fontWeight: t.type.heading2.fontWeight,
      color: t.color.text.heading,
      textAlign: 'center',
      marginBottom: 4,
    },
    dateTime: {
      fontFamily: t.type.caption.fontFamily,
      fontSize: t.type.caption.size,
      lineHeight: t.type.caption.lineHeight,
      color: t.color.text.primary,
      textAlign: 'center',
      marginBottom: 20,
      fontVariant: ['tabular-nums'],
    },
    statsBox: {
      backgroundColor: t.color.surface.subtle,
      borderRadius: t.radius.md,
      padding: t.spacing[4],
      flexDirection: 'row',
      justifyContent: 'space-around',
      marginBottom: 20,
    },
    statItem: { alignItems: 'center' },
    statLabel: {
      fontFamily: t.type.caption.fontFamily,
      fontSize: t.type.caption.size,
      lineHeight: t.type.caption.lineHeight,
      color: t.color.text.primary,
      marginBottom: 4,
    },
    statValue: {
      fontFamily: t.type.bodyLarge.fontFamily,
      fontSize: t.type.bodyLarge.size,
      lineHeight: t.type.bodyLarge.lineHeight,
      fontWeight: '600',
      color: t.color.text.heading,
    },
    noteSection: { marginBottom: 16 },
    noteLabel: {
      fontFamily: t.type.label.fontFamily,
      fontSize: t.type.label.size,
      lineHeight: t.type.label.lineHeight,
      fontWeight: t.type.label.fontWeight,
      color: t.color.text.botanical,
      marginBottom: 8,
    },
    noteBox: {
      backgroundColor: t.color.surface.subtle,
      borderRadius: t.radius.sm,
      padding: 12,
    },
    noteText: {
      fontFamily: t.type.body.fontFamily,
      fontSize: t.type.body.size,
      lineHeight: t.type.body.lineHeight,
      color: t.color.text.primary,
    },
    deleteBtn: {
      alignItems: 'center',
      paddingVertical: 12,
      minHeight: 48,
      justifyContent: 'center',
      marginTop: 16,
      marginBottom: 24,
    },
    deleteBtnText: {
      fontFamily: t.type.body.fontFamily,
      fontSize: t.type.body.size,
      color: t.color.text.primary,
    },
    modalOverlay: {
      flex: 1,
      backgroundColor: t.scrim.color,
      justifyContent: 'center',
      alignItems: 'center',
      padding: 24,
    },
    modalCard: {
      backgroundColor: t.color.surface.subtle,
      borderRadius: t.radius.lg,
      padding: 24,
      width: '100%',
    },
    modalTitle: {
      fontFamily: t.type.heading2.fontFamily,
      fontSize: t.type.heading2.size,
      lineHeight: t.type.heading2.lineHeight,
      color: t.color.text.heading,
      marginBottom: 8,
      textAlign: 'center',
    },
    modalBody: {
      fontFamily: t.type.body.fontFamily,
      fontSize: t.type.body.size,
      lineHeight: t.type.body.lineHeight,
      color: t.color.text.primary,
      textAlign: 'center',
      marginBottom: 20,
    },
    modalSecondaryBtn: {
      borderWidth: 1,
      borderColor: t.button.secondary.border,
      borderRadius: t.button.secondary.radius,
      height: 48,
      alignItems: 'center',
      justifyContent: 'center',
      marginBottom: 12,
    },
    modalSecondaryBtnText: {
      fontFamily: t.type.body.fontFamily,
      fontSize: t.type.body.size,
      color: t.button.secondary.text,
    },
    modalPrimaryBtn: {
      backgroundColor: t.button.primary.bg,
      borderRadius: t.button.primary.radius,
      height: t.button.primary.height,
      alignItems: 'center',
      justifyContent: 'center',
    },
    modalPrimaryBtnText: {
      fontFamily: t.type.label.fontFamily,
      fontSize: t.type.body.size,
      color: t.color.text.onDark,
      fontWeight: t.type.label.fontWeight,
    },
  });
}
