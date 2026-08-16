/**
 * LoginScreen — Sign-in screen (S4)
 *
 * ห้องแม่ Phase 2 B1 reskin (mother-room-phase2-rollout.md §4.1 LoginScreen).
 * All strings from useT() / catalog (src/i18n/messages.ts).
 * Locale is read from LanguageContext — not a prop.
 *
 * Reskin changes (all tokens — NO inline hex outside tokens.ts):
 *   - Input bg: T.input.bg ivory-200 (#F5EDE6, NOT white)
 *   - placeholderTextColor: T.input.placeholder roselle-700 (NOT #94818A — BANNED)
 *   - inputError border: T.input.border.error roselle-500 (NOT old #C0762B)
 *   - fieldError/wrongCreds: T.input.errorText roselle-700
 *   - Primary CTA: T.button.primary.* amber-700
 *   - primaryButtonDisabled: rgba(154,95,10,0.45) (NOT old rose #DDA0A6)
 *   - dividerLine: theme.color.surface.divider; dividerText: theme.color.text.primary
 *   - Google button: theme.color.surface.subtle bg (NOT white)
 *   - comingSoonBadge: theme.color.surface.divider bg; theme.color.text.primary text
 *   - successBanner bg: theme.color.surface.wash.jade jade-100; text: theme.color.text.botanical jade-800
 *   - offlineStrip bg: theme.color.surface.subtle
 *   - serverCard bg: theme.color.surface.subtle; border: theme.color.surface.divider
 *   - Fonts: Sarabun throughout (no IBMPlexSans)
 */

import React, { useState, useMemo, useEffect, useRef } from 'react';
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
  handleSignIn,
  type SignInOutcome,
} from './loginScreenLogic';
import { InMemoryTokenStorage, type TokenStorage } from './tokenStorage';
import { createAuthClient } from './authApiClient';
import { useT } from '../i18n/LanguageContext';
import { takePendingLoginSuccessToast } from './loginSuccessToast';
import { useTheme, type ThemeTokens } from '../theme/ThemeContext';
import { EyeIcon } from '../icons/EyeIcon';
import { EyeOffIcon } from '../icons/EyeOffIcon';
import { KeyboardAwareFormScreen } from '../keyboard/KeyboardAwareFormScreen';

// ─── Props ────────────────────────────────────────────────────────────────────

export interface LoginScreenProps {
  /** Base URL for the auth API (e.g. "https://api.example.com"). */
  apiBaseUrl: string;
  /** Stable per-install device id (client-generated, not a hardware id — §D/C5). */
  deviceId?: string;
  /** Called after tokens are stored — navigate to Calendar Home or S3 consent. */
  onSuccess: () => void;
  /** Navigate to Forgot Password screen (S5). */
  onForgotPassword: () => void;
  /** Navigate to Sign-up screen (S2). */
  onCreateAccount: () => void;
  /**
   * Token storage implementation.
   * Defaults to InMemoryTokenStorage; production binding is SecureTokenStorage.
   */
  tokenStorage?: TokenStorage;
  /**
   * @deprecated — locale is now read from LanguageContext via useT().
   * This prop is kept for backward compatibility but is ignored.
   */
  locale?: string;
}

// ─── Screen ───────────────────────────────────────────────────────────────────

export function LoginScreen({
  apiBaseUrl,
  deviceId,
  onSuccess,
  onForgotPassword,
  onCreateAccount,
  tokenStorage,
}: LoginScreenProps): React.JSX.Element {
  const { t } = useT();
  const { t: theme } = useTheme();
  const styles = makeStyles(theme);

  // Form state
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  // Validation state (shown on blur / submit attempt)
  const [emailError, setEmailError] = useState<string | null>(null);
  const [submitAttempted, setSubmitAttempted] = useState(false);

  // Async state
  const [loading, setLoading] = useState(false);
  const [outcome, setOutcome] = useState<SignInOutcome | null>(null);

  // §3.3 success banner — seeded from the cleared-on-read pending store when
  // LoginScreen mounts after a successful password reset.
  const [successBanner, setSuccessBanner] = useState<string | null>(null);
  useEffect(() => {
    const msg = takePendingLoginSuccessToast();
    if (msg) setSuccessBanner(msg);
  }, []);

  // eslint-disable-next-line react-hooks/exhaustive-deps
  const authClient = useMemo(() => createAuthClient(apiBaseUrl), [apiBaseUrl]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const storage = useMemo(() => tokenStorage ?? new InMemoryTokenStorage(), [tokenStorage]);
  const canSubmit = validatePasswordField(password) && validateEmailField(email) === null;

  // Return-key chaining (keyboard-handling-ui.md §3): email "next" → focus
  // password; password is the last field → "done" dismisses only (does not
  // auto-submit — mirrors CaptureScreen's existing "done" convention).
  const passwordInputRef = useRef<TextInput>(null);

  // ─── Handlers ──────────────────────────────────────────────────────────────

  function handleEmailBlur() {
    setEmailError(
      submitAttempted || email.length > 0
        ? validateEmailField(email) !== null ? t('login.emailHint') : null
        : null,
    );
  }

  async function onSubmit() {
    setSubmitAttempted(true);
    const emailErr = validateEmailField(email);
    if (emailErr) {
      setEmailError(t('login.emailHint'));
      return;
    }
    if (!validatePasswordField(password)) return;

    setLoading(true);
    setOutcome(null);

    const result = await handleSignIn({
      email,
      password,
      deviceId,
      client: authClient,
      storage,
    });

    setLoading(false);

    if (result.kind === 'success') {
      onSuccess();
      return;
    }
    setOutcome(result);
  }

  // ─── Error rendering ────────────────────────────────────────────────────────

  const showWrongCreds = outcome?.kind === 'wrong_credentials';
  const showOffline = outcome?.kind === 'network_error';
  const showServerCard =
    outcome?.kind === 'server_error' ||
    outcome?.kind === 'rate_limited' ||
    outcome?.kind === 'logout_teardown_blocked';

  function serverCardText(): string {
    if (outcome?.kind === 'rate_limited') return t('login.rateLimited');
    if (outcome?.kind === 'server_error') return t('login.serverError');
    // BLOCKER-B/F-1: previous account's on-device teardown failed and the
    // automatic retry also failed — calm, same visual treatment as
    // server_error (auth-login-ui.md §7.2 "calm centered card").
    if (outcome?.kind === 'logout_teardown_blocked') return t('login.logoutTeardownBlocked');
    return '';
  }

  // ─── Render ─────────────────────────────────────────────────────────────────

  return (
    <KeyboardAwareFormScreen
      style={styles.flex}
      contentContainerStyle={styles.scroll}
    >
        {/* §3.3 reset-success banner — jade-100 wash (7.18:1 AAA on jade-800 text) */}
        {successBanner !== null && (
          <View
            style={styles.successBanner}
            accessibilityRole="alert"
            accessibilityLiveRegion="polite"
            testID="login-success-banner"
          >
            <Text style={styles.successBannerText}>{successBanner}</Text>
          </View>
        )}

        {showOffline && (
          <View style={styles.offlineStrip} accessibilityLiveRegion="polite">
            <Text style={styles.offlineText}>{t('login.offline')}</Text>
          </View>
        )}

        {showServerCard && (
          <View style={styles.serverCard} accessibilityRole="alert">
            <Text style={styles.serverCardText}>{serverCardText()}</Text>
          </View>
        )}

        <Text style={styles.title}>{t('login.title')}</Text>

        <Text style={styles.label}>{t('login.emailLabel')}</Text>
        <TextInput
          testID="login-email"
          style={[styles.input, emailError ? styles.inputError : null]}
          value={email}
          onChangeText={(v) => {
            setEmail(v);
            if (emailError) setEmailError(null);
          }}
          onBlur={handleEmailBlur}
          placeholder={t('login.emailPlaceholder')}
          placeholderTextColor={theme.input.placeholder}        // #7A3A52 — NOT #94818A
          autoCapitalize="none"
          autoComplete="email"
          keyboardType="email-address"
          textContentType="emailAddress"
          accessibilityLabel={t('login.emailLabel')}
          returnKeyType="next"
          onSubmitEditing={() => passwordInputRef.current?.focus()}
          blurOnSubmit={false}
        />
        {emailError && (
          <Text style={styles.fieldError} accessibilityRole="alert">
            {emailError}
          </Text>
        )}

        <Text style={styles.label}>{t('login.passwordLabel')}</Text>
        <View style={styles.passwordRow}>
          <TextInput
            ref={passwordInputRef}
            testID="login-password"
            style={[styles.input, styles.passwordInput]}
            value={password}
            onChangeText={setPassword}
            secureTextEntry={!showPassword}
            autoComplete="current-password"
            textContentType="password"
            accessibilityLabel={t('login.passwordLabel')}
            placeholderTextColor={theme.input.placeholder}
            returnKeyType="done"
            onSubmitEditing={() => { /* done = dismiss only, no auto-submit (spec §3) */ }}
          />
          <TouchableOpacity
            style={styles.eyeButton}
            onPress={() => setShowPassword((v) => !v)}
            accessibilityLabel={showPassword ? t('login.hidePassword') : t('login.showPassword')}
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

        {/* 🟡 UX standardization: Register shows a short password hint under the
            field; Login had none. Reusing 'register.passwordHint' (generic copy,
            no Login-specific key exists yet) rather than inventing an untyped string. */}
        {!showWrongCreds && (
          <Text style={styles.passwordHint}>{t('register.passwordHint')}</Text>
        )}

        {showWrongCreds && (
          <TouchableOpacity onPress={onForgotPassword} accessibilityRole="link">
            <Text style={styles.wrongCreds} accessibilityRole="alert">
              {t('login.wrongCredentials')}
            </Text>
          </TouchableOpacity>
        )}

        <TouchableOpacity
          testID="login-submit"
          style={[styles.primaryButton, (!canSubmit || loading) && styles.primaryButtonDisabled]}
          onPress={onSubmit}
          disabled={!canSubmit || loading}
          accessibilityRole="button"
          accessibilityLabel={t('login.submit')}
          accessibilityState={{ disabled: !canSubmit || loading, busy: loading }}
        >
          {loading ? (
            <ActivityIndicator color={theme.color.text.onDark} size="small" />
          ) : (
            <Text style={styles.primaryButtonText}>{t('login.submit')}</Text>
          )}
        </TouchableOpacity>

        <View style={styles.dividerRow}>
          <View style={styles.dividerLine} />
          <Text style={styles.dividerText}>{t('general.or')}</Text>
          <View style={styles.dividerLine} />
        </View>

        <TouchableOpacity
          style={[styles.googleButton, styles.googleButtonDisabled]}
          disabled={true}
          accessibilityRole="button"
          accessibilityLabel={`${t('login.googleCta')} (${t('login.comingSoon')})`}
          accessibilityState={{ disabled: true }}
        >
          <View style={styles.googleButtonInner}>
            <Text style={styles.googleButtonText}>
              {`G  ${t('login.googleCta')}`}
            </Text>
            <View style={styles.comingSoonBadge}>
              <Text style={styles.comingSoonBadgeText}>
                {t('login.comingSoon')}
              </Text>
            </View>
          </View>
        </TouchableOpacity>

        <TouchableOpacity
          style={styles.quietLink}
          onPress={onForgotPassword}
          accessibilityRole="link"
        >
          <Text style={styles.quietLinkText}>{t('login.forgotPassword')}</Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={styles.quietLink}
          onPress={onCreateAccount}
          accessibilityRole="link"
        >
          <Text style={styles.quietLinkText}>{t('login.createAccount')}</Text>
        </TouchableOpacity>
    </KeyboardAwareFormScreen>
  );
}

// ─── Styles — ALL values from T.* tokens; NO inline hex ──────────────────────

function makeStyles(t: ThemeTokens) {
  return StyleSheet.create({
  flex: {
    flex: 1,
    backgroundColor: t.color.surface.base,        // #FBF6F1
  },
  scroll: {
    flexGrow: 1,
    padding: t.spacing[6],                         // 24dp
  },

  title: {
    fontFamily: t.type.heading1.fontFamily,        // Sarabun-SemiBold
    fontSize: t.type.heading1.size,                // 24sp
    lineHeight: t.type.heading1.lineHeight,        // 39
    color: t.color.text.heading,                   // #4A2230 roselle-900
    marginBottom: t.spacing[8],                    // 32dp
  },

  label: {
    fontFamily: t.type.label.fontFamily,           // Sarabun-SemiBold
    fontSize: t.type.label.size,                   // 15sp
    lineHeight: t.type.label.lineHeight,           // 24
    color: t.color.text.botanical,                 // #2F5042 jade-800 (8.36:1 AAA)
    marginBottom: t.spacing[1],                    // 4dp (was 6, using 4 to align to 4dp grid)
    marginTop: t.spacing[4],                       // 16dp
    letterSpacing: 0,
  },

  input: {
    height: t.input.height,                        // 52dp
    borderWidth: 1,
    borderColor: t.input.border.default,           // #E8DDD5
    borderRadius: t.radius.md,                     // 12dp
    backgroundColor: t.input.bg,                   // #F5EDE6 ivory-200 (NOT white)
    paddingHorizontal: t.spacing[4],               // 16dp
    fontSize: t.type.bodyLarge.size,               // 17sp
    lineHeight: t.type.bodyLarge.lineHeight,       // 28
    color: t.input.text,                           // #4A2230 roselle-900
    fontFamily: t.type.bodyLarge.fontFamily,       // Sarabun-Regular
    letterSpacing: 0,
  },
  inputError: {
    borderColor: t.input.border.error,             // #B85C78 roselle-500 (NOT old #C0762B)
  },

  passwordRow: { flexDirection: 'row', alignItems: 'center' },
  passwordInput: { flex: 1 },
  eyeButton: {
    position: 'absolute',
    right: 0,
    height: t.input.height,                        // 52dp
    width: t.input.height,                         // 52dp (≥48dp tap target)
    justifyContent: 'center',
    alignItems: 'center',
  },

  fieldError: {
    fontFamily: t.type.body.fontFamily,            // Sarabun-Regular
    fontSize: t.type.body.size,                    // 15sp
    lineHeight: t.type.body.lineHeight,            // 25
    color: t.input.errorText,                      // #7A3A52 roselle-700
    marginTop: t.spacing[1],                       // 4dp
    letterSpacing: 0,
  },

  passwordHint: {
    fontFamily: t.type.caption.fontFamily,         // Sarabun-Regular
    fontSize: t.type.caption.size,                 // 13sp
    lineHeight: t.type.caption.lineHeight,         // 21
    color: t.color.text.primary,                   // #7A3A52 (NOT #94818A — BANNED)
    marginTop: t.spacing[1],                       // 4dp
    letterSpacing: 0,
  },

  wrongCreds: {
    fontFamily: t.type.body.fontFamily,            // Sarabun-Regular
    fontSize: t.type.body.size,                    // 15sp
    lineHeight: t.type.body.lineHeight,            // 25
    color: t.color.text.primary,                   // #7A3A52
    marginTop: t.spacing[2],                       // 8dp
    marginBottom: t.spacing[1],                    // 4dp
    letterSpacing: 0,
  },

  primaryButton: {
    height: t.button.primary.height,               // 52dp
    backgroundColor: t.button.primary.bg,          // #9A5F0A amber-700
    borderRadius: t.button.primary.radius,         // 12dp
    justifyContent: 'center',
    alignItems: 'center',
    marginTop: t.spacing[6],                       // 24dp
  },
  primaryButtonDisabled: {
    // amber-700 at 45% opacity per spec §1.4 (NOT old rose #DDA0A6) — token, not inline rgba
    backgroundColor: t.scrim.amber,
  },
  primaryButtonText: {
    fontFamily: t.type.label.fontFamily,           // Sarabun-SemiBold
    fontSize: t.type.body.size,                    // 15sp
    lineHeight: t.type.body.lineHeight,            // 25
    color: t.color.text.onDark,                    // #FFFFFF
    letterSpacing: 0,
  },

  dividerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginVertical: t.spacing[4],                  // 16dp
  },
  dividerLine: {
    flex: 1,
    height: 1,
    backgroundColor: t.color.surface.divider,      // #E8DDD5
  },
  dividerText: {
    fontFamily: t.type.caption.fontFamily,         // Sarabun-Regular
    fontSize: t.type.caption.size,                 // 13sp
    lineHeight: t.type.caption.lineHeight,         // 21
    color: t.color.text.primary,                   // #7A3A52 (NOT #94818A — BANNED)
    marginHorizontal: t.spacing[3],                // 12dp
    letterSpacing: 0,
  },

  googleButton: {
    height: t.button.primary.height,               // 52dp
    borderWidth: 1,
    borderColor: t.color.surface.divider,          // #E8DDD5
    borderRadius: t.radius.md,                     // 12dp
    backgroundColor: t.color.surface.subtle,       // #F5EDE6 (NOT white)
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: t.spacing[4],               // 16dp
  },
  googleButtonDisabled: {
    opacity: 0.55,
  },
  googleButtonInner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: t.spacing[2],                             // 8dp
  },
  googleButtonText: {
    fontFamily: t.type.body.fontFamily,            // Sarabun-Regular
    fontSize: t.type.body.size,                    // 15sp
    lineHeight: t.type.body.lineHeight,            // 25
    color: t.color.text.primary,                   // #7A3A52 (disabled opacity via parent)
    letterSpacing: 0,
  },
  comingSoonBadge: {
    backgroundColor: t.color.surface.divider,      // #E8DDD5
    borderRadius: t.radius.sm,                     // 6dp
    paddingHorizontal: t.spacing[1],               // 4dp (approx)
    paddingVertical: 2,
  },
  comingSoonBadgeText: {
    fontFamily: t.type.micro.fontFamily,           // Sarabun-Regular
    fontSize: t.type.micro.size,                   // 11sp → type.micro
    lineHeight: t.type.micro.lineHeight,           // 18
    color: t.color.text.primary,                   // #7A3A52
    letterSpacing: 0,
  },

  quietLink: { marginTop: t.spacing[4], alignItems: 'center' },
  quietLinkText: {
    fontFamily: t.type.body.fontFamily,            // Sarabun-Regular
    fontSize: t.type.body.size,                    // 15sp
    lineHeight: t.type.body.lineHeight,            // 25
    color: t.color.text.primary,                   // #7A3A52
    letterSpacing: 0,
  },

  // §3.3 success banner — jade-100 wash (#E4EDE7); jade-800 text (7.18:1 AAA)
  successBanner: {
    backgroundColor: t.color.surface.wash.jade,    // #E4EDE7
    borderRadius: t.radius.sm,                     // 6dp (was 8)
    borderWidth: 1,
    borderColor: t.color.surface.divider,          // #E8DDD5
    padding: t.spacing[3],                         // 12dp
    marginBottom: t.spacing[3],                    // 12dp
  },
  successBannerText: {
    fontFamily: t.type.body.fontFamily,            // Sarabun-Regular
    fontSize: t.type.body.size,                    // 15sp
    lineHeight: t.type.body.lineHeight,            // 25
    color: t.color.text.botanical,                 // #2F5042 jade-800 (7.18:1 on jade-100 AAA)
    letterSpacing: 0,
  },

  offlineStrip: {
    backgroundColor: t.color.surface.subtle,       // #F5EDE6 (NOT #FBF3EE)
    borderRadius: t.radius.sm,                     // 6dp
    padding: t.spacing[3],                         // 12dp
    marginBottom: t.spacing[3],                    // 12dp
    flexDirection: 'row',
    alignItems: 'center',
  },
  offlineText: {
    fontFamily: t.type.body.fontFamily,            // Sarabun-Regular
    fontSize: t.type.body.size,                    // 15sp
    lineHeight: t.type.body.lineHeight,            // 25
    color: t.color.text.primary,                   // #7A3A52
    flex: 1,
    letterSpacing: 0,
  },
  serverCard: {
    backgroundColor: t.color.surface.subtle,       // #F5EDE6 (NOT white)
    borderRadius: t.radius.md,                     // 12dp
    padding: t.spacing[4],                         // 16dp
    marginBottom: t.spacing[4],                    // 16dp
    borderWidth: 1,
    borderColor: t.color.surface.divider,          // #E8DDD5
  },
  serverCardText: {
    fontFamily: t.type.body.fontFamily,            // Sarabun-Regular
    fontSize: t.type.body.size,                    // 15sp
    lineHeight: t.type.body.lineHeight,            // 25
    color: t.color.text.primary,                   // #7A3A52
    textAlign: 'center',
    letterSpacing: 0,
  },
});
}
