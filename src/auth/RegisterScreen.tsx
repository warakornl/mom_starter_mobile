/**
 * RegisterScreen — Sign-up screen (S2)
 *
 * ห้องแม่ Phase 2 B1 reskin (mother-room-phase2-rollout.md §4.1 RegisterScreen).
 * All strings from useT() / catalog (src/i18n/messages.ts).
 * Locale is read from LanguageContext — not a prop.
 *
 * Non-enumeration contract (§E/C7 — DO NOT BREAK):
 *   On success (202), the screen ALWAYS navigates to VerifyEmailScreen
 *   with the same "check your inbox" message regardless of whether the email
 *   was new or colliding. There is NEVER any "email already taken" feedback.
 *
 * Reskin changes (all tokens — NO inline hex outside tokens.ts):
 *   - All inputs: T.input.* tokens (ivory-200 bg, roselle placeholder)
 *   - Primary CTA: T.button.primary.* amber-700
 *   - disabled bg: rgba(154,95,10,0.45) (NOT old rose #DDA0A6)
 *   - offlineStrip/serverCard: theme.color.surface.subtle (NOT white/#FBF3EE)
 *   - All fonts: Sarabun (NO IBMPlexSans)
 *   - All colors via theme.color.* tokens (no banned hex)
 */

import React, { useState, useMemo, useRef } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  ActivityIndicator,
} from 'react-native';

import {
  validateEmailField,
  validatePasswordField,
  handleRegister,
  type RegisterOutcome,
} from './registerScreenLogic';
import { createAuthClient } from './authApiClient';
import { useT } from '../i18n/LanguageContext';
import { useTheme, type ThemeTokens } from '../theme/ThemeContext';
import { EyeIcon } from '../icons/EyeIcon';
import { EyeOffIcon } from '../icons/EyeOffIcon';
import { KeyboardAwareFormScreen } from '../keyboard/KeyboardAwareFormScreen';

// ─── Props ────────────────────────────────────────────────────────────────────

export interface RegisterScreenProps {
  /** Base URL for the auth API. */
  apiBaseUrl: string;
  /** Stable per-install device id (client-generated, NOT a hardware id — §D/C5). */
  deviceId?: string;
  /** Called after 202 success — navigate to VerifyEmailScreen. */
  onSuccess: (email: string) => void;
  /** Navigate back to Sign-in screen (S4). */
  onSignIn: () => void;
  /**
   * @deprecated — locale is now read from LanguageContext via useT().
   * This prop is kept for backward compatibility but is ignored.
   */
  locale?: string;
}

// ─── Screen ───────────────────────────────────────────────────────────────────

export function RegisterScreen({
  apiBaseUrl,
  deviceId,
  onSuccess,
  onSignIn,
}: RegisterScreenProps): React.JSX.Element {
  const { t, locale } = useT();
  const { t: theme } = useTheme();
  const styles = makeStyles(theme);

  // eslint-disable-next-line react-hooks/exhaustive-deps
  const authClient = useMemo(() => createAuthClient(apiBaseUrl), [apiBaseUrl]);

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  const [emailError, setEmailError] = useState<string | null>(null);
  const [submitAttempted, setSubmitAttempted] = useState(false);

  const [loading, setLoading] = useState(false);
  const [outcome, setOutcome] = useState<RegisterOutcome | null>(null);

  const canSubmit = validateEmailField(email) === null && validatePasswordField(password);

  // Return-key chaining (keyboard-handling-ui.md §3): email "next" → focus password.
  const passwordInputRef = useRef<TextInput>(null);

  // ─── Handlers ──────────────────────────────────────────────────────────────

  function handleEmailBlur() {
    setEmailError(
      submitAttempted || email.length > 0
        ? validateEmailField(email) !== null ? t('register.emailHint') : null
        : null,
    );
  }

  async function onSubmit() {
    setSubmitAttempted(true);

    const emailErr = validateEmailField(email);
    if (emailErr) {
      setEmailError(t('register.emailHint'));
      return;
    }
    if (!validatePasswordField(password)) return;

    setLoading(true);
    setOutcome(null);

    const result = await handleRegister({
      email,
      password,
      locale: locale,
      deviceId,
      client: authClient,
    });

    setLoading(false);

    if (result.kind === 'success') {
      onSuccess(email);
      return;
    }
    setOutcome(result);
  }

  // ─── Error rendering helpers ────────────────────────────────────────────────

  const showOffline = outcome?.kind === 'network_error';
  const showServerCard =
    outcome?.kind === 'server_error' || outcome?.kind === 'rate_limited';
  const showPasswordError = outcome?.kind === 'validation';

  function serverCardText(): string {
    if (outcome?.kind === 'rate_limited') return t('register.rateLimited');
    if (outcome?.kind === 'server_error') return t('register.serverError');
    return '';
  }

  function passwordErrorText(): string {
    if (outcome?.kind !== 'validation') return '';
    return outcome.code === 'password_too_short'
      ? t('register.passwordTooShort')
      : t('register.passwordBreached');
  }

  // ─── Render ─────────────────────────────────────────────────────────────────

  return (
    <KeyboardAwareFormScreen
      style={styles.flex}
      contentContainerStyle={styles.scroll}
    >
        {showOffline && (
          <View style={styles.offlineStrip} accessibilityLiveRegion="polite">
            <Text style={styles.offlineText}>{t('register.offline')}</Text>
          </View>
        )}

        {showServerCard && (
          <View style={styles.serverCard} accessibilityRole="alert">
            <Text style={styles.serverCardText}>{serverCardText()}</Text>
          </View>
        )}

        <Text style={styles.title}>{t('register.title')}</Text>
        <Text style={styles.subtitle}>{t('register.subtitle')}</Text>

        <Text style={styles.label}>{t('register.emailLabel')}</Text>
        <TextInput
          testID="register-email"
          style={[styles.input, emailError ? styles.inputError : null]}
          value={email}
          onChangeText={(v) => {
            setEmail(v);
            if (emailError) setEmailError(null);
            if (outcome) setOutcome(null);
          }}
          onBlur={handleEmailBlur}
          placeholder={t('register.emailPlaceholder')}
          placeholderTextColor={theme.input.placeholder}       // #7A3A52 (NOT #94818A — BANNED)
          autoCapitalize="none"
          autoComplete="email"
          keyboardType="email-address"
          textContentType="emailAddress"
          accessibilityLabel={t('register.emailLabel')}
          returnKeyType="next"
          onSubmitEditing={() => passwordInputRef.current?.focus()}
          blurOnSubmit={false}
        />
        {emailError && (
          <Text style={styles.fieldError} accessibilityRole="alert">
            {emailError}
          </Text>
        )}

        <Text style={styles.label}>{t('register.passwordLabel')}</Text>
        <View style={styles.passwordRow}>
          <TextInput
            ref={passwordInputRef}
            testID="register-password"
            style={[
              styles.input,
              styles.passwordInput,
              showPasswordError ? styles.inputError : null,
            ]}
            value={password}
            onChangeText={(v) => {
              setPassword(v);
              if (outcome?.kind === 'validation') setOutcome(null);
            }}
            secureTextEntry={!showPassword}
            autoComplete="new-password"
            textContentType="newPassword"
            accessibilityLabel={t('register.passwordLabel')}
            placeholderTextColor={theme.input.placeholder}
            returnKeyType="done"
            onSubmitEditing={() => { /* done = dismiss only, no auto-submit (spec §3) */ }}
          />
          <TouchableOpacity
            style={styles.eyeButton}
            onPress={() => setShowPassword((v) => !v)}
            accessibilityLabel={showPassword ? t('register.hidePassword') : t('register.showPassword')}
            accessibilityRole="button"
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          >
            <View accessibilityElementsHidden={true}>
              {showPassword ? (
                <EyeOffIcon color={theme.color.text.primary} size={20} />
              ) : (
                <EyeIcon color={theme.color.text.primary} size={20} />
              )}
            </View>
          </TouchableOpacity>
        </View>

        {showPasswordError ? (
          <Text style={styles.fieldError} accessibilityRole="alert">
            {passwordErrorText()}
          </Text>
        ) : (
          <Text style={styles.passwordHint}>{t('register.passwordHint')}</Text>
        )}

        <TouchableOpacity
          testID="register-submit"
          style={[styles.primaryButton, (!canSubmit || loading) && styles.primaryButtonDisabled]}
          onPress={onSubmit}
          disabled={!canSubmit || loading}
          accessibilityRole="button"
          accessibilityLabel={t('register.submit')}
          accessibilityState={{ disabled: !canSubmit || loading, busy: loading }}
        >
          {loading ? (
            <ActivityIndicator color={theme.color.text.onDark} size="small" />
          ) : (
            <Text style={styles.primaryButtonText}>{t('register.submit')}</Text>
          )}
        </TouchableOpacity>

        <TouchableOpacity
          style={styles.quietLink}
          onPress={onSignIn}
          accessibilityRole="link"
        >
          <Text style={styles.quietLinkText}>{t('register.signIn')}</Text>
        </TouchableOpacity>

        <Text style={styles.disclaimer}>{t('register.disclaimer')}</Text>
    </KeyboardAwareFormScreen>
  );
}

// ─── Styles — ALL values from T.* tokens; NO inline hex ──────────────────────

function makeStyles(t: ThemeTokens) {
  return StyleSheet.create({
  flex: {
    flex: 1,
    backgroundColor: t.color.surface.base,           // #FBF6F1
  },
  scroll: {
    flexGrow: 1,
    padding: t.spacing[6],                            // 24dp
  },

  title: {
    fontFamily: t.type.heading1.fontFamily,           // Sarabun-SemiBold
    fontSize: t.type.heading1.size,                   // 24sp
    lineHeight: t.type.heading1.lineHeight,           // 39
    color: t.color.text.heading,                      // #4A2230
    marginBottom: t.spacing[1],                       // 4dp
    letterSpacing: 0,
  },
  subtitle: {
    fontFamily: t.type.body.fontFamily,               // Sarabun-Regular
    fontSize: t.type.body.size,                       // 15sp
    lineHeight: t.type.body.lineHeight,               // 25
    color: t.color.text.primary,                      // #7A3A52
    marginBottom: 28,                                  // 28dp (between spacing[6]=24 and spacing[8]=32)
    letterSpacing: 0,
  },

  label: {
    fontFamily: t.type.label.fontFamily,              // Sarabun-SemiBold
    fontSize: t.type.label.size,                      // 15sp
    lineHeight: t.type.label.lineHeight,              // 24
    color: t.color.text.botanical,                    // #2F5042 jade-800 (8.36:1 AAA)
    marginBottom: t.spacing[1],                       // 4dp
    marginTop: t.spacing[4],                          // 16dp
    letterSpacing: 0,
  },

  input: {
    height: t.input.height,                           // 52dp
    borderWidth: 1,
    borderColor: t.input.border.default,              // #E8DDD5
    borderRadius: t.radius.md,                        // 12dp
    backgroundColor: t.input.bg,                      // #F5EDE6 (NOT white)
    paddingHorizontal: t.spacing[4],                  // 16dp
    fontSize: t.type.bodyLarge.size,                  // 17sp
    lineHeight: t.type.bodyLarge.lineHeight,          // 28
    color: t.input.text,                              // #4A2230
    fontFamily: t.type.bodyLarge.fontFamily,          // Sarabun-Regular
    letterSpacing: 0,
  },
  inputError: {
    borderColor: t.input.border.error,                // #B85C78 roselle-500
  },

  passwordRow: { flexDirection: 'row', alignItems: 'center' },
  passwordInput: { flex: 1 },
  eyeButton: {
    position: 'absolute',
    right: 0,
    height: t.input.height,                           // 52dp
    width: t.input.height,                            // 52dp
    justifyContent: 'center',
    alignItems: 'center',
  },

  fieldError: {
    fontFamily: t.type.body.fontFamily,               // Sarabun-Regular
    fontSize: t.type.body.size,                       // 15sp
    lineHeight: t.type.body.lineHeight,               // 25
    color: t.input.errorText,                         // #7A3A52
    marginTop: t.spacing[1],                          // 4dp
    letterSpacing: 0,
  },
  passwordHint: {
    fontFamily: t.type.caption.fontFamily,            // Sarabun-Regular
    fontSize: t.type.caption.size,                    // 13sp
    lineHeight: t.type.caption.lineHeight,            // 21
    color: t.color.text.primary,                      // #7A3A52 (NOT #94818A — BANNED)
    marginTop: t.spacing[1],                          // 4dp
    letterSpacing: 0,
  },

  primaryButton: {
    height: t.button.primary.height,                  // 52dp
    backgroundColor: t.button.primary.bg,             // #9A5F0A
    borderRadius: t.button.primary.radius,            // 12dp
    justifyContent: 'center',
    alignItems: 'center',
    marginTop: t.spacing[6],                          // 24dp
  },
  primaryButtonDisabled: {
    backgroundColor: t.scrim.amber,                   // amber-700 at 45% (token, NOT inline rgba, NOT #DDA0A6)
  },
  primaryButtonText: {
    fontFamily: t.type.label.fontFamily,              // Sarabun-SemiBold
    fontSize: t.type.body.size,                       // 15sp
    lineHeight: t.type.body.lineHeight,               // 25
    color: t.color.text.onDark,                       // #FFFFFF
    letterSpacing: 0,
  },

  quietLink: { marginTop: t.spacing[5], alignItems: 'center' },
  quietLinkText: {
    fontFamily: t.type.body.fontFamily,               // Sarabun-Regular
    fontSize: t.type.body.size,                       // 15sp
    lineHeight: t.type.body.lineHeight,               // 25
    color: t.color.text.primary,                      // #7A3A52
    letterSpacing: 0,
  },

  disclaimer: {
    fontFamily: t.type.micro.fontFamily,              // Sarabun-Regular
    fontSize: t.type.micro.size,                      // 11sp
    lineHeight: t.type.micro.lineHeight,              // 18
    color: t.color.text.primary,                      // #7A3A52 (NOT #94818A)
    textAlign: 'center',
    marginTop: t.spacing[5],                          // 20dp
    marginBottom: t.spacing[2],                       // 8dp
    letterSpacing: 0,
  },

  offlineStrip: {
    backgroundColor: t.color.surface.subtle,          // #F5EDE6 (NOT #FBF3EE)
    borderRadius: t.radius.sm,                        // 6dp
    padding: t.spacing[3],                            // 12dp
    marginBottom: t.spacing[3],                       // 12dp
  },
  offlineText: {
    fontFamily: t.type.body.fontFamily,
    fontSize: t.type.body.size,
    lineHeight: t.type.body.lineHeight,
    color: t.color.text.primary,
    letterSpacing: 0,
  },
  serverCard: {
    backgroundColor: t.color.surface.subtle,          // #F5EDE6 (NOT white)
    borderRadius: t.radius.md,                        // 12dp
    padding: t.spacing[4],                            // 16dp
    marginBottom: t.spacing[4],                       // 16dp
    borderWidth: 1,
    borderColor: t.color.surface.divider,             // #E8DDD5
  },
  serverCardText: {
    fontFamily: t.type.body.fontFamily,
    fontSize: t.type.body.size,
    lineHeight: t.type.body.lineHeight,
    color: t.color.text.primary,
    textAlign: 'center',
    letterSpacing: 0,
  },
});
}
