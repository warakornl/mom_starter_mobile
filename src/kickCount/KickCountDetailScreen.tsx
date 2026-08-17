/**
 * SC-K5: KickCountDetailScreen — read-only session detail.
 *
 * Rules:
 *   - Displays count/duration/gest-week verbatim (no parsing/derived value)
 *   - note: displayed verbatim; section hidden if empty (never empty placeholder)
 *   - Safety strip (K-5d) + disclaimer always-on (INV-K6)
 *   - "ส่งออกเป็น PDF หมอ" → POST /reports (requires pdf_egress consent)
 *     Note enters PDF only when includeLab=true (D9/K-7 compliance)
 *   - Immutable: no edit button
 *   - Tombstone delete: if implemented via delete button (soft-delete + tombstone push)
 *
 * Security: never log session fields (K-8 MOTHER-health).
 */

import React, { useEffect, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useNavigation, useRoute } from '@react-navigation/native';
import type { NativeStackNavigationProp, NativeStackScreenProps } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../navigation/types';
import { useT } from '../i18n/LanguageContext';
import { interpolate } from '../i18n/messages';
import { kickCountSyncStore } from './kickCountSyncStore';
import type { KickCountSessionRecord } from './kickCountTypes';
import { SafetyStrip } from './KickCountHomeScreen';
import { useTheme, type ThemeTokens } from '../theme/ThemeContext';
import { BookIcon } from '../icons/BookIcon';
import { BackButton } from '../components/BackButton';

type Nav = NativeStackNavigationProp<RootStackParamList, 'KickCountDetail'>;

type Route = NativeStackScreenProps<RootStackParamList, 'KickCountDetail'>['route'];

export function KickCountDetailScreen() {
  const { t } = useT();
  const { t: theme } = useTheme();
  const styles = makeStyles(theme);
  const route = useRoute<Route>();
  const navigation = useNavigation<Nav>();
  const { sessionId } = route.params;

  // getSession() is a synchronous in-memory read — "loading" is only ever
  // transient (one render tick before the effect runs). Once the effect has
  // run, a null session means the id genuinely does not exist in the store
  // (e.g. stale deep link, tombstoned row) — that must show a distinct
  // not-found state, not an eternal loading spinner (previously: loading
  // forever whenever the id was missing/invalid).
  type LoadState = 'loading' | 'found' | 'not-found';
  const [loadState, setLoadState] = useState<LoadState>('loading');
  const [session, setSession] = useState<KickCountSessionRecord | null>(null);

  useEffect(() => {
    const s = kickCountSyncStore.getSession(sessionId);
    setSession(s ?? null);
    setLoadState(s ? 'found' : 'not-found');
  }, [sessionId]);

  if (loadState === 'loading') {
    return (
      <SafeAreaView style={styles.outerContainer} edges={['top', 'bottom']} testID="kick-detail-loading">
        <View style={styles.navBar}>
          <BackButton testID="kick-detail-back-btn" onPress={() => navigation.goBack()} />
          <Text style={styles.navTitle} role="heading" aria-level={1}>
            {t('kick.detailNavTitle')}
          </Text>
        </View>
        <Text style={styles.loadingText}>{t('home.loading')}</Text>
      </SafeAreaView>
    );
  }

  if (loadState === 'not-found' || !session) {
    // Distinct not-found state (stale deep link / tombstoned row) — never an
    // eternal loading skeleton, and distinct from the generic store-error copy.
    return (
      <SafeAreaView style={styles.outerContainer} edges={['top', 'bottom']} testID="kick-detail-not-found">
        <View style={styles.navBar}>
          <BackButton testID="kick-detail-back-btn" onPress={() => navigation.goBack()} />
          <Text style={styles.navTitle} role="heading" aria-level={1}>
            {t('kick.detailNavTitle')}
          </Text>
        </View>
        <Text style={styles.headline}>{t('kick.detailNotFound')}</Text>
        <Text style={styles.dateTime}>{t('kick.detailNotFoundBody')}</Text>
      </SafeAreaView>
    );
  }

  const durationMin = session.durationSeconds ? Math.round(session.durationSeconds / 60) : 0;
  const startTime = session.startedAt.split('T')[1] ?? '';
  const endTime = session.endedAt ? session.endedAt.split('T')[1] ?? '' : '';
  const startDate = session.startedAt.split('T')[0] ?? '';

  // PDF export (POST /reports + pdf_egress consent) is NOT implemented in
  // this slice — the button is hidden below (design-reviewer: no dead
  // buttons). Re-add a wired handleExportPdf in the same change that wires
  // the endpoint.

  return (
    <SafeAreaView style={styles.outerContainer} edges={['top', 'bottom']}>
      <View style={styles.navBar}>
        <BackButton testID="kick-detail-back-btn" onPress={() => navigation.goBack()} />
        <Text style={styles.navTitle} role="heading" aria-level={1}>
          {t('kick.detailNavTitle')}
        </Text>
      </View>
      <ScrollView style={styles.container} testID="kick-detail-screen">
      {/* Header */}
      <View style={styles.bookIcon} accessibilityElementsHidden>
        <BookIcon color={theme.color.text.heading} size={42} />
      </View>
      <Text style={styles.headline}>{t('kick.summaryHeadline')}</Text>
      <Text style={styles.dateTime}>
        {startDate}  {startTime}{endTime ? ` – ${endTime}` : ''}
      </Text>

      {/* Stats box — verbatim values (INV-K1: no derived verdict string) */}
      <View style={styles.statsBox} testID="kick-detail-stats">
        <View style={styles.statItem}>
          <Text style={styles.statLabel}>{t('kick.detailCountLabel')}</Text>
          <Text style={styles.statValue} testID="kick-detail-count">
            {interpolate(t('kick.summaryCount'), { n: session.movementCount })}
          </Text>
        </View>
        {durationMin > 0 && (
          <View style={styles.statItem}>
            <Text style={styles.statLabel}>{t('kick.detailDurationLabel')}</Text>
            <Text style={styles.statValue} testID="kick-detail-duration">
              {interpolate(t('kick.summaryDuration'), { min: durationMin })}
            </Text>
          </View>
        )}
        {session.gestationalWeekAtStart != null && (
          <View style={styles.statItem}>
            <Text style={styles.statLabel}>{t('kick.detailWeekLabel')}</Text>
            <Text style={styles.statValue} testID="kick-detail-week">
              {interpolate(t('kick.detailWeekValue'), { n: session.gestationalWeekAtStart })}
            </Text>
          </View>
        )}
      </View>

      {/* Note (verbatim — section hidden if empty, D10) */}
      {session.note && session.note.trim().length > 0 && (
        <View style={styles.noteSection} testID="kick-detail-note">
          <Text style={styles.noteLabel}>{t('kick.detailNoteLabel')}</Text>
          <View style={styles.noteBox}>
            {/* verbatim — never parsed, never interpreted (INV-K1) */}
            <Text style={styles.noteText}>{session.note}</Text>
          </View>
        </View>
      )}

      {/* Safety strip (K-5d) + disclaimer — always-on (INV-K6) */}
      <SafetyStrip t={t} />

      {/*
        PDF export — HIDDEN until wired (design-reviewer: no dead buttons).
        handleExportPdf is a no-op TODO (POST /reports + pdf_egress consent
        is not implemented in this slice). Re-enable this button in the same
        change that wires the endpoint — do not un-hide it before then.
      */}
      </ScrollView>
    </SafeAreaView>
  );
}

function makeStyles(t: ThemeTokens) {
  return StyleSheet.create({
  outerContainer: {
    flex: 1,
    backgroundColor: t.color.surface.base,   // #FBF6F1 ivory-100
  },
  navBar: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: t.spacing[4],          // 16dp
    paddingTop: t.spacing[4],                 // 16dp
    paddingBottom: t.spacing[2],              // 8dp
  },
  navTitle: {
    flex: 1,
    color: t.color.text.heading,
    fontSize: t.type.heading2.size,
    lineHeight: t.type.heading2.lineHeight,
    fontWeight: t.type.heading2.fontWeight,
  },
  container: {
    flex: 1,
    backgroundColor: t.color.surface.base,   // #FBF6F1 ivory-100
    padding: t.spacing[4],                    // 16dp
  },
  loadingText: {
    fontFamily: t.type.body.fontFamily,       // Sarabun-Regular
    fontSize: t.type.body.size,               // 15sp
    lineHeight: t.type.body.lineHeight,       // 25
    color: t.color.text.primary,              // #7A3A52 roselle-700 (from #6B6B6B)
    marginTop: 40,
    textAlign: 'center',
  },
  bookIcon: {
    alignItems: 'center',
    marginTop: 16,
    marginBottom: 8,
  },
  headline: {
    fontFamily: t.type.heading2.fontFamily,   // Sarabun-SemiBold
    fontSize: t.type.heading2.size,           // 20sp (from 22sp — closest heading token)
    lineHeight: t.type.heading2.lineHeight,   // 33
    fontWeight: t.type.heading2.fontWeight,   // '600'
    color: t.color.text.heading,              // #4A2230 roselle-900 (from #1A1A1A ink)
    textAlign: 'center',
    marginBottom: 4,
  },
  dateTime: {
    fontFamily: t.type.caption.fontFamily,    // Sarabun-Regular
    fontSize: t.type.caption.size,            // 13sp (from 14sp — caption for metadata)
    lineHeight: t.type.caption.lineHeight,    // 21
    color: t.color.text.primary,              // #7A3A52 roselle-700 (from #6B6B6B)
    textAlign: 'center',
    marginBottom: 20,
  },
  statsBox: {
    backgroundColor: t.color.surface.subtle,  // #F5EDE6 ivory-200 (from #F5F5F5)
    borderRadius: t.radius.md,                // 12dp
    padding: t.spacing[4],                    // 16dp
    flexDirection: 'row',
    justifyContent: 'space-around',
    marginBottom: 20,
  },
  statItem: {
    alignItems: 'center',
  },
  statLabel: {
    fontFamily: t.type.caption.fontFamily,    // Sarabun-Regular
    fontSize: t.type.caption.size,            // 13sp (from 12sp)
    lineHeight: t.type.caption.lineHeight,    // 21
    color: t.color.text.primary,              // #7A3A52 roselle-700 (from #9B9B9B — not jade-600 at 13sp, R4)
    marginBottom: 4,
  },
  statValue: {
    fontFamily: t.type.bodyLarge.fontFamily,  // Sarabun-Regular
    fontSize: t.type.bodyLarge.size,          // 17sp (from 18sp, per spec "type.body.large")
    lineHeight: t.type.bodyLarge.lineHeight,  // 28
    fontWeight: '600',
    color: t.color.text.heading,              // #4A2230 roselle-900 (from #1A1A1A — no conditional coloring INV-K1)
  },
  noteSection: {
    marginBottom: 16,
  },
  noteLabel: {
    fontFamily: t.type.label.fontFamily,      // Sarabun-SemiBold
    fontSize: t.type.label.size,              // 15sp (from 13sp — label token)
    lineHeight: t.type.label.lineHeight,      // 24
    fontWeight: t.type.label.fontWeight,      // '600'
    color: t.color.text.botanical,            // #2F5042 jade-800 (from #6B6B6B — section labels → botanical)
    marginBottom: 8,
  },
  noteBox: {
    backgroundColor: t.color.surface.subtle,  // #F5EDE6 ivory-200 (from #F5F5F5)
    borderRadius: t.radius.sm,                // 6dp (from 8dp)
    padding: 12,
  },
  noteText: {
    fontFamily: t.type.body.fontFamily,       // Sarabun-Regular
    fontSize: t.type.body.size,               // 15sp
    lineHeight: t.type.body.lineHeight,       // 25
    color: t.color.text.primary,              // #7A3A52 roselle-700 (from #1A1A1A)
  },
});
}
