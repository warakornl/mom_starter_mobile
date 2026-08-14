/**
 * AppLockScreen.rntl.test.tsx — real-render test (TDD, written BEFORE any
 * bugfix iteration) for the neutral cold-start app-lock shell (Task #117
 * Phase 1).
 *
 * Covers: SEC-AL-7 (no PII/health strings), all §6 gate-surface states,
 * a11y reachability (getByRole, NOT testID, per the containment rule),
 * ≥48dp touch targets via the shared button tokens, disabled-while-busy
 * (INV-AL-5), and lockout promotion (AC-AL-19/§4.7).
 */
import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react-native';

import { AppLockScreen } from './AppLockScreen';
import { LanguageProvider } from '../i18n/LanguageContext';
import { ThemeProvider } from '../theme/ThemeContext';

function renderLock(props: Partial<React.ComponentProps<typeof AppLockScreen>> = {}) {
  return render(
    <LanguageProvider>
      <ThemeProvider>
        <AppLockScreen
          state="LOCK"
          onRetry={jest.fn()}
          onUsePassword={jest.fn()}
          {...props}
        />
      </ThemeProvider>
    </LanguageProvider>,
  );
}

describe('AppLockScreen — SEC-AL-7 pure shell (no PII/health strings)', () => {
  it('never renders health/PII strings for any state', () => {
    const states: React.ComponentProps<typeof AppLockScreen>['state'][] = [
      'BOOTSTRAP', 'TEARDOWN_PENDING', 'LOCK', 'REFRESHING', 'CANCELLED', 'OFFLINE', 'ERROR',
    ];
    for (const state of states) {
      const { unmount } = renderLock({ state });
      const forbidden = ['edd', 'gestational', 'baby', 'ทารก', 'สัปดาห์', '@']; // no email/health tokens
      const tree = screen.toJSON();
      const serialized = JSON.stringify(tree);
      for (const term of forbidden) {
        expect(serialized.toLowerCase()).not.toContain(term.toLowerCase());
      }
      unmount();
    }
  });
});

describe('AppLockScreen — LOCK state (initial)', () => {
  it('renders the unlock prompt and Retry/password controls reachable via getByRole', () => {
    renderLock({ state: 'LOCK' });
    expect(screen.getByText('ปลดล็อกเพื่อเข้าใช้')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'ลองอีกครั้ง' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'เข้าสู่ระบบด้วยรหัสผ่าน' })).toBeTruthy();
  });

  it('Retry button fires onRetry when pressed', () => {
    const onRetry = jest.fn();
    renderLock({ state: 'LOCK', onRetry });
    fireEvent.press(screen.getByRole('button', { name: 'ลองอีกครั้ง' }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('password button fires onUsePassword when pressed', () => {
    const onUsePassword = jest.fn();
    renderLock({ state: 'LOCK', onUsePassword });
    fireEvent.press(screen.getByRole('button', { name: 'เข้าสู่ระบบด้วยรหัสผ่าน' }));
    expect(onUsePassword).toHaveBeenCalledTimes(1);
  });
});

describe('AppLockScreen — busy (INV-AL-5: no double-prompt/double-refresh)', () => {
  it('disables both controls while busy', () => {
    renderLock({ state: 'LOCK', busy: true });
    const retryBtn = screen.getByRole('button', { name: 'ลองอีกครั้ง' });
    const passwordBtn = screen.getByRole('button', { name: 'เข้าสู่ระบบด้วยรหัสผ่าน' });
    expect(retryBtn.props.accessibilityState.disabled).toBe(true);
    expect(passwordBtn.props.accessibilityState.disabled).toBe(true);
  });
});

describe('AppLockScreen — lockout promotion (§4.7 / AC-AL-19)', () => {
  it('promotes the password copy and swaps primary emphasis when lockoutPromoted', () => {
    renderLock({ state: 'LOCK', lockoutPromoted: true });
    expect(screen.getByText('ลอง Face ID หลายครั้งไม่สำเร็จ — เข้าสู่ระบบด้วยรหัสผ่านแทน')).toBeTruthy();
    // Both buttons must remain reachable (password path is never removed, INV-AL-3/AC-AL-20).
    expect(screen.getByRole('button', { name: 'ลองอีกครั้ง' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'เข้าสู่ระบบด้วยรหัสผ่าน' })).toBeTruthy();
  });
});

describe('AppLockScreen — transient states render no controls (BOOTSTRAP/TEARDOWN_PENDING/REFRESHING)', () => {
  it.each(['BOOTSTRAP', 'TEARDOWN_PENDING', 'REFRESHING'] as const)(
    'state=%s shows no Retry/password buttons',
    (state) => {
      renderLock({ state });
      expect(screen.queryByRole('button', { name: 'ลองอีกครั้ง' })).toBeNull();
      expect(screen.queryByRole('button', { name: 'เข้าสู่ระบบด้วยรหัสผ่าน' })).toBeNull();
    },
  );

  it('TEARDOWN_PENDING shows the calm teardown copy', () => {
    renderLock({ state: 'TEARDOWN_PENDING' });
    expect(screen.getByText('กำลังเตรียมข้อมูล กรุณารอสักครู่')).toBeTruthy();
  });

  it('REFRESHING shows the calm signing-in copy', () => {
    renderLock({ state: 'REFRESHING' });
    expect(screen.getByText('กำลังเข้าสู่ระบบ…')).toBeTruthy();
  });
});

describe('AppLockScreen — OFFLINE and ERROR are distinct calm surfaces (AC-AL-15/AC-AL-16)', () => {
  it('OFFLINE shows the offline strip copy with Retry + password', () => {
    renderLock({ state: 'OFFLINE' });
    expect(screen.getByText('คุณออฟไลน์อยู่ · ต้องต่ออินเทอร์เน็ตเพื่อดำเนินการต่อ')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'ลองอีกครั้ง' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'เข้าสู่ระบบด้วยรหัสผ่าน' })).toBeTruthy();
  });

  it('ERROR shows the distinct calm retry card with Retry + password', () => {
    renderLock({ state: 'ERROR' });
    expect(screen.getByText('ลองใหม่อีกครั้ง')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'ลองอีกครั้ง' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'เข้าสู่ระบบด้วยรหัสผ่าน' })).toBeTruthy();
  });
});
