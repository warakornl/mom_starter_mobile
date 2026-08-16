/**
 * AppLockContainer.test.tsx — TDD (written BEFORE the implementation).
 *
 * AppLockContainer is the React wiring layer: it drives
 * coldStartBootstrap.ts's runColdStartBootstrap() against REAL production
 * deps (injected tokenStorage/deviceAuth/authClient — the deviceAuth/
 * authClient defaults are lazy singletons like DoctorPdfScreen's pattern),
 * renders AppLockScreen for every transient/resting state, and calls the
 * navigation callbacks (onAuthed -> MainTabs, onUnauth -> Welcome/Login) on
 * a terminal outcome — this is the navigator-adjacent proof that the pure
 * state machine is actually WIRED (not a dead shell), mirroring
 * doctorPdfStepUpBackground.rntl.test.tsx's real-render convention.
 *
 * SEC-AL-2/INV-AL-1 (gate-before-data): onAuthed is called ONLY after
 * outcome.kind === 'authed_entry' — asserted below by checking it fires
 * strictly after a successful refresh and never on any other path.
 */
import React from 'react';
import { render, screen, waitFor, act, fireEvent } from '@testing-library/react-native';

import { AppLockContainer } from './AppLockContainer';
import { LanguageProvider } from '../i18n/LanguageContext';
import { ThemeProvider } from '../theme/ThemeContext';
import { InMemoryTokenStorage } from './tokenStorage';
import type { AuthTokens } from './types';
import { clearLogoutBlock } from './performLogout';

const TOKENS: AuthTokens = {
  accessToken: 'at.old',
  refreshToken: 'rt.old',
  accessTokenExpiresIn: 900,
  refreshTokenExpiresIn: 2_592_000,
};
const ROTATED: AuthTokens = {
  accessToken: 'at.new',
  refreshToken: 'rt.new',
  accessTokenExpiresIn: 900,
  refreshTokenExpiresIn: 2_592_000,
};

function renderContainer(props: Partial<React.ComponentProps<typeof AppLockContainer>> = {}) {
  const onAuthed = jest.fn();
  const onUnauth = jest.fn();
  const utils = render(
    <LanguageProvider>
      <ThemeProvider>
        <AppLockContainer
          tokenStorage={new InMemoryTokenStorage()}
          apiBaseUrl="https://example.test"
          onAuthed={onAuthed}
          onUnauth={onUnauth}
          {...props}
        />
      </ThemeProvider>
    </LanguageProvider>,
  );
  return { ...utils, onAuthed, onUnauth };
}

beforeEach(() => {
  clearLogoutBlock();
});

describe('AC-AL-1 (no stored tokens -> onUnauth fires, no biometric adapter constructed)', () => {
  it('calls onUnauth without ever mounting the LOCK screen', async () => {
    const storage = new InMemoryTokenStorage(); // load() -> null
    const { onUnauth, onAuthed } = renderContainer({ tokenStorage: storage });
    await waitFor(() => expect(onUnauth).toHaveBeenCalledTimes(1));
    expect(onAuthed).not.toHaveBeenCalled();
  });
});

describe('AC-AL-2 / AC-AL-9 / AC-AL-13 (has token -> LOCK renders -> onAuthed on refresh 200)', () => {
  it('renders the AppLockScreen LOCK surface then calls onAuthed after a successful refresh', async () => {
    const storage = new InMemoryTokenStorage();
    await storage.save(TOKENS);
    const deviceAuth = { getEnrolledLevel: jest.fn(async () => 3), authenticate: jest.fn(async () => ({ success: true })) };
    const authClient = { refresh: jest.fn(async () => ({ ok: true as const, tokens: ROTATED })) };
    const { onAuthed, onUnauth } = renderContainer({ tokenStorage: storage, deviceAuth, authClient });

    await waitFor(() => expect(onAuthed).toHaveBeenCalledTimes(1));
    expect(onUnauth).not.toHaveBeenCalled();
    expect(await storage.load()).toEqual(ROTATED);
  });
});

describe('AC-AL-8 (NONE -> onUnauth, no health screen render before that)', () => {
  it('calls onUnauth for a lockless device without ever calling authenticate', async () => {
    const storage = new InMemoryTokenStorage();
    await storage.save(TOKENS);
    const authenticateSpy = jest.fn(async () => ({ success: true }));
    const deviceAuth = { getEnrolledLevel: jest.fn(async () => 0), authenticate: authenticateSpy };
    const { onUnauth, onAuthed } = renderContainer({ tokenStorage: storage, deviceAuth });

    await waitFor(() => expect(onUnauth).toHaveBeenCalledTimes(1));
    expect(authenticateSpy).not.toHaveBeenCalled();
    expect(onAuthed).not.toHaveBeenCalled();
  });
});

describe('AC-AL-10 (cancel -> stays mounted showing LOCK, Retry re-drives the gate)', () => {
  it('shows Retry/password controls and re-runs the gate on Retry press', async () => {
    const storage = new InMemoryTokenStorage();
    await storage.save(TOKENS);
    let authCall = 0;
    const deviceAuth = {
      getEnrolledLevel: jest.fn(async () => 3),
      authenticate: jest.fn(async () => {
        authCall += 1;
        return authCall === 1 ? { success: false, error: 'user_cancel' } : { success: true };
      }),
    };
    const authClient = { refresh: jest.fn(async () => ({ ok: true as const, tokens: ROTATED })) };
    const { onAuthed } = renderContainer({ tokenStorage: storage, deviceAuth, authClient });

    const retryBtn = await screen.findByRole('button', { name: 'ลองอีกครั้ง' });
    expect(retryBtn).toBeTruthy();

    await act(async () => {
      fireEvent.press(retryBtn);
    });

    await waitFor(() => expect(onAuthed).toHaveBeenCalledTimes(1));
    expect(authCall).toBe(2);
  });
});

describe('AC-AL-14 (refresh 401 -> full teardown invoked -> onUnauth)', () => {
  it('calls performFullTeardown before onUnauth', async () => {
    const storage = new InMemoryTokenStorage();
    await storage.save(TOKENS);
    const teardownSpy = jest.fn(async () => {});
    const deviceAuth = { getEnrolledLevel: jest.fn(async () => 3), authenticate: jest.fn(async () => ({ success: true })) };
    const authClient = { refresh: jest.fn(async () => ({ ok: false as const, status: 401, code: 'token_reuse_detected', message: 'x' })) };
    const { onUnauth } = renderContainer({ tokenStorage: storage, deviceAuth, authClient, performFullTeardown: teardownSpy });

    await waitFor(() => expect(onUnauth).toHaveBeenCalledTimes(1));
    expect(teardownSpy).toHaveBeenCalledTimes(1);
  });
});

describe('AC-AL-15 (offline-first fix, 2026-08: network error after biometric success -> onAuthed fires, app enters offline — no dead-end lock screen)', () => {
  it('calls onAuthed (not onUnauth, not a stuck offline lock) when refresh throws a network error post-biometric-success', async () => {
    const storage = new InMemoryTokenStorage();
    await storage.save(TOKENS);
    const deviceAuth = { getEnrolledLevel: jest.fn(async () => 3), authenticate: jest.fn(async () => ({ success: true })) };
    const authClient = { refresh: jest.fn(async () => { throw new Error('offline'); }) };
    const { onAuthed, onUnauth } = renderContainer({ tokenStorage: storage, deviceAuth, authClient });

    await waitFor(() => expect(onAuthed).toHaveBeenCalledTimes(1));
    expect(onUnauth).not.toHaveBeenCalled();
    // Tokens are untouched — not rotated (no HTTP response), not cleared.
    expect(await storage.load()).toEqual(TOKENS);
  });

  it('SECURITY regression: a device with NO biometric/passcode enrolled still calls onUnauth, never onAuthed, even though refresh would have thrown a network error', async () => {
    const storage = new InMemoryTokenStorage();
    await storage.save(TOKENS);
    const authenticateSpy = jest.fn(async () => ({ success: true }));
    const deviceAuth = { getEnrolledLevel: jest.fn(async () => 0), authenticate: authenticateSpy };
    const refreshSpy = jest.fn(async () => { throw new Error('should never be called'); });
    const { onUnauth, onAuthed } = renderContainer({ tokenStorage: storage, deviceAuth, authClient: { refresh: refreshSpy } });

    await waitFor(() => expect(onUnauth).toHaveBeenCalledTimes(1));
    expect(authenticateSpy).not.toHaveBeenCalled();
    expect(refreshSpy).not.toHaveBeenCalled();
    expect(onAuthed).not.toHaveBeenCalled();
  });
});

describe('Task #117 robustness (appsec 🟡) — tokenStorage.save() THROWS after refresh 200', () => {
  it('leaves REFRESHING and shows the ERROR surface with Retry enabled (busy=false), never onAuthed, never a stuck spinner', async () => {
    const storage = new InMemoryTokenStorage();
    await storage.save(TOKENS);
    // save() rejects on the rotated-token write (e.g. keychain failure).
    const throwingStorage = {
      load: () => storage.load(),
      save: jest.fn(async () => {
        throw new Error('keychain write failed');
      }),
      clear: () => storage.clear(),
    };
    const deviceAuth = { getEnrolledLevel: jest.fn(async () => 3), authenticate: jest.fn(async () => ({ success: true })) };
    const authClient = { refresh: jest.fn(async () => ({ ok: true as const, tokens: ROTATED })) };
    const { onAuthed, onUnauth } = renderContainer({ tokenStorage: throwingStorage, deviceAuth, authClient });

    // Reaches the calm error surface (same as a non-401 5xx lock_error) —
    // NOT stuck on the REFRESHING spinner text.
    await screen.findByText('ลองใหม่อีกครั้ง');
    expect(onAuthed).not.toHaveBeenCalled();
    expect(onUnauth).not.toHaveBeenCalled();

    // Retry is enabled (busy=false) — the defining symptom of the bug this
    // fix prevents was Retry staying disabled forever.
    const retryBtn = await screen.findByRole('button', { name: 'ลองอีกครั้ง' });
    expect(retryBtn.props.accessibilityState?.disabled).toBe(false);

    const passwordBtn = await screen.findByRole('button', { name: 'เข้าสู่ระบบด้วยรหัสผ่าน' });
    expect(passwordBtn.props.accessibilityState?.disabled).toBe(false);
  });
});

describe('Task #117 robustness (appsec 🟡, defense-in-depth) — an unexpected throw anywhere in runColdStartBootstrap', () => {
  it('routes to the ERROR surface instead of a stuck spinner, never onAuthed', async () => {
    const storage = new InMemoryTokenStorage();
    await storage.save(TOKENS);
    // Simulate a totally unexpected throw from deep inside the traversal
    // (not one of the already-wrapped sites) — proves the container-level
    // backstop, independent of the save-site fix.
    const deviceAuth = {
      getEnrolledLevel: jest.fn(async () => 3),
      authenticate: jest.fn(async () => {
        throw new Error('unexpected native crash');
      }),
    };
    // Force authenticate's own internal retry-once-then-telemetry path to
    // also throw isn't representative; instead exercise the backstop via a
    // dependency this module does NOT already wrap: a throwing telemetry
    // sink invoked on the THROW-degrade path.
    const telemetry = jest.fn(() => {
      throw new Error('telemetry sink crashed');
    });
    const { onAuthed, onUnauth } = renderContainer({ tokenStorage: storage, deviceAuth, telemetry });

    await screen.findByText('ลองใหม่อีกครั้ง');
    expect(onAuthed).not.toHaveBeenCalled();
    expect(onUnauth).not.toHaveBeenCalled();

    const retryBtn = await screen.findByRole('button', { name: 'ลองอีกครั้ง' });
    expect(retryBtn.props.accessibilityState?.disabled).toBe(false);
  });
});

describe('SEC-AL-2/INV-AL-1 gate-before-data — onAuthed never fires before a resolved refresh 200', () => {
  it('does not call onAuthed while the refresh call is still pending', async () => {
    const storage = new InMemoryTokenStorage();
    await storage.save(TOKENS);
    let resolveRefresh: ((v: { ok: true; tokens: AuthTokens }) => void) | null = null;
    const deviceAuth = { getEnrolledLevel: jest.fn(async () => 3), authenticate: jest.fn(async () => ({ success: true })) };
    const authClient = {
      refresh: jest.fn(
        () =>
          new Promise<{ ok: true; tokens: AuthTokens }>((resolve) => {
            resolveRefresh = resolve;
          }),
      ),
    };
    const { onAuthed } = renderContainer({ tokenStorage: storage, deviceAuth, authClient });

    await waitFor(() => expect(authClient.refresh).toHaveBeenCalled());
    expect(onAuthed).not.toHaveBeenCalled();

    await act(async () => {
      resolveRefresh?.({ ok: true, tokens: ROTATED });
    });

    await waitFor(() => expect(onAuthed).toHaveBeenCalledTimes(1));
  });
});
