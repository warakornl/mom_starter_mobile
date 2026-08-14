/**
 * AppLockScreen — neutral cold-start app-lock shell (Task #117 Phase 1).
 *
 * Spec: docs/frontend-spec/auto-login-biometric-gate-behavior.md §6 (gate
 * surface states) + docs/security/auto-login-biometric-posture.md SEC-AL-7
 * (lock-screen leak — pure shell, zero I/O before authenticated).
 *
 * This component renders ONLY the transient gate states
 * (BOOTSTRAP/TEARDOWN_PENDING/LOCK/REFRESHING/error) driven by
 * coldStartBootstrap.ts. It holds NO health data, NO user PII (no name, no
 * email, no EDD/GA, no baby name) in props or state, and performs NO SQLite
 * read / *_cipher decrypt / consent read / profile fetch — a pure shell
 * (SEC-AL-7). No health data in navigation params (SD-9).
 *
 * ห้องแม่ tokens only — light + dark via useTheme(); NO hardcoded hex/px.
 *
 * a11y containment rule: each Text has accessibilityRole="text"; TouchableOpacity buttons
 * are SIBLINGS of Text (not wrapped by an accessible=true View), so
 * VoiceOver/TalkBack can reach each control individually. Touch targets
 * ≥48dp via t.button.primary.height (52dp).
 */
import React from 'react';
import { View, Text, TouchableOpacity, StyleSheet, ActivityIndicator } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useT } from '../i18n/LanguageContext';
import { useTheme, type ThemeTokens } from '../theme/ThemeContext';
import type { ColdStartState } from './coldStartBootstrap';

/**
 * Visible sub-states the lock screen renders (§6 table). Superset of
 * ColdStartState: adds the two RESTING states coldStartBootstrap.ts returns
 * as terminal outcomes but that this screen must keep showing until the
 * caller re-drives a new traversal (cancelled/offline/error, §4.6).
 */
export type AppLockVisualState =
  | Extract<ColdStartState, 'BOOTSTRAP' | 'TEARDOWN_PENDING' | 'LOCK' | 'REFRESHING'>
  | 'CANCELLED'
  | 'OFFLINE'
  | 'ERROR';

export interface AppLockScreenProps {
  /** Which visual sub-state to render (mirrors §6's gate-state table). */
  state: AppLockVisualState;
  /** True once 3 consecutive app-observed failures occurred (§4.7) — promotes password to primary. */
  lockoutPromoted?: boolean;
  /** Disabled while a prompt/refresh is in flight (INV-AL-5 — no double-prompt/double-refresh). */
  busy?: boolean;
  onRetry: () => void;
  onUsePassword: () => void;
}

/**
 * AppLockScreen — the neutral shell shown for every BOOTSTRAP / TEARDOWN_PENDING /
 * LOCK / REFRESHING / cancelled / offline / error sub-state.
 *
 * BOOTSTRAP renders nothing but the bare surface (native splash typically
 * still covers this — App.tsx's splash gate, §3). TEARDOWN_PENDING and
 * REFRESHING render a spinner with calm copy, no controls. LOCK/CANCELLED/
 * OFFLINE/ERROR render the app lockup + Retry + password affordances.
 */
export function AppLockScreen({
  state,
  lockoutPromoted = false,
  busy = false,
  onRetry,
  onUsePassword,
}: AppLockScreenProps): React.JSX.Element {
  const { t } = useT();
  const { t: theme } = useTheme();
  const styles = makeStyles(theme);

  const showControls = state === 'LOCK' || state === 'CANCELLED' || state === 'OFFLINE' || state === 'ERROR';
  const showSpinner = state === 'BOOTSTRAP' || state === 'TEARDOWN_PENDING' || state === 'REFRESHING';

  const statusText = (() => {
    switch (state) {
      case 'TEARDOWN_PENDING':
        return t('appLock.teardownPending');
      case 'REFRESHING':
        return t('appLock.refreshing');
      case 'OFFLINE':
        return t('appLock.offlineStrip');
      case 'ERROR':
        return t('appLock.errorRetry');
      case 'LOCK':
      case 'CANCELLED':
        return lockoutPromoted ? t('appLock.lockoutPromoted') : t('appLock.unlockPrompt');
      default:
        return null;
    }
  })();

  return (
    <SafeAreaView style={styles.container} testID="app-lock-screen">
      <View style={styles.center}>
        {/* App lockup — no PII, matches WelcomeScreen's typographic mark */}
        <Text accessibilityRole="text" style={styles.appName}>
          ห้องแม่
        </Text>

        {showSpinner && (
          <ActivityIndicator
            size="small"
            color={theme.color.accent.interactive}
            style={styles.spinner}
            testID="app-lock-spinner"
          />
        )}

        {statusText !== null && (
          <Text accessibilityRole="text" style={styles.statusText}>
            {statusText}
          </Text>
        )}
      </View>

      {showControls && (
        <View style={styles.ctaBlock}>
          <TouchableOpacity
            testID="app-lock-retry-btn"
            style={[
              lockoutPromoted ? styles.secondaryButton : styles.primaryButton,
              busy ? styles.buttonDisabled : null,
            ]}
            onPress={onRetry}
            disabled={busy}
            accessibilityRole="button"
            accessibilityLabel={t('appLock.retry')}
            accessibilityState={{ disabled: busy }}
          >
            <Text
              accessibilityRole="text"
              style={lockoutPromoted ? styles.secondaryButtonText : styles.primaryButtonText}
            >
              {t('appLock.retry')}
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            testID="app-lock-password-btn"
            style={[
              lockoutPromoted ? styles.primaryButton : styles.secondaryButton,
              busy ? styles.buttonDisabled : null,
            ]}
            onPress={onUsePassword}
            disabled={busy}
            accessibilityRole="button"
            accessibilityLabel={t('appLock.usePassword')}
            accessibilityState={{ disabled: busy }}
          >
            <Text
              accessibilityRole="text"
              style={lockoutPromoted ? styles.primaryButtonText : styles.secondaryButtonText}
            >
              {t('appLock.usePassword')}
            </Text>
          </TouchableOpacity>
        </View>
      )}
    </SafeAreaView>
  );
}

function makeStyles(t: ThemeTokens) {
  return StyleSheet.create({
    container: {
      flex: 1,
      backgroundColor: t.color.surface.base,
      paddingHorizontal: t.spacing[6],
      justifyContent: 'space-between',
    },
    center: {
      flex: 1,
      alignItems: 'center',
      justifyContent: 'center',
      gap: t.spacing[3],
    },
    appName: {
      fontFamily: t.type.display.fontFamily,
      fontSize: t.type.display.size,
      color: t.color.text.heading,
    },
    spinner: {
      marginTop: t.spacing[2],
    },
    statusText: {
      fontFamily: t.type.body.fontFamily,
      fontSize: t.type.body.size,
      lineHeight: t.type.body.lineHeight,
      color: t.color.text.primary,
      textAlign: 'center',
      paddingHorizontal: t.spacing[4],
    },
    ctaBlock: {
      gap: t.spacing[3],
      paddingBottom: t.spacing[4],
    },
    primaryButton: {
      height: t.button.primary.height,
      backgroundColor: t.button.primary.bg,
      borderRadius: t.button.primary.radius,
      justifyContent: 'center',
      alignItems: 'center',
    },
    primaryButtonText: {
      fontFamily: t.type.label.fontFamily,
      fontSize: t.type.body.size,
      lineHeight: t.type.body.lineHeight,
      color: t.color.text.onDark,
    },
    secondaryButton: {
      height: t.button.primary.height,
      borderWidth: 1,
      borderColor: t.color.surface.divider,
      borderRadius: t.button.primary.radius,
      backgroundColor: t.color.surface.subtle,
      justifyContent: 'center',
      alignItems: 'center',
    },
    secondaryButtonText: {
      fontFamily: t.type.body.fontFamily,
      fontSize: t.type.body.size,
      lineHeight: t.type.body.lineHeight,
      color: t.color.text.primary,
    },
    buttonDisabled: {
      opacity: 0.5,
    },
  });
}
