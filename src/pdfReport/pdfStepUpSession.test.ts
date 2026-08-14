/**
 * pdfStepUpSession — unit tests (TDD, written BEFORE implementation).
 *
 * Covers the GENERATING-phase binding timeout (E-6/AC-19) and the
 * background/nav-away invalidation rules for the AUTHENTICATED single-use
 * authorization (S-5/S-6/AC-7/AC-7b/AC-8/AC-18/AC-22).
 *
 * This module is orthogonal to pdfStepUpGate.ts (which only drives
 * PROBING->PROMPTING/LOCKLESS_FLOOR->terminal). pdfStepUpSession.ts owns:
 *   - the GENERATING timeout ceiling (a finite ceiling MUST exist, E-6)
 *   - single-use consumption + invalidation reasons for AUTHENTICATED
 */

import {
  runGeneratingWithTimeout,
  PDF_GENERATING_TIMEOUT_MS,
  createStepUpAuthorization,
  consumeAuthorization,
  invalidateAuthorization,
  isAuthorizationValid,
} from './pdfStepUpSession';

describe('E-6/AC-19 — GENERATING has a binding finite timeout', () => {
  it('resolves normally when the build finishes before the ceiling', async () => {
    const build = () => Promise.resolve('html-content');
    const result = await runGeneratingWithTimeout(build, 1000);
    expect(result).toEqual({ ok: true, value: 'html-content' });
  });

  it('times out when the build exceeds the ceiling (fake timers)', async () => {
    jest.useFakeTimers();
    try {
      const build = () => new Promise<string>((resolve) => {
        setTimeout(() => resolve('too-late'), 5000);
      });
      const promise = runGeneratingWithTimeout(build, 1000);
      await jest.advanceTimersByTimeAsync(1000);
      const result = await promise;
      expect(result).toEqual({ ok: false, reason: 'timeout' });
    } finally {
      jest.useRealTimers();
    }
  });

  it('propagates a build failure (non-timeout) as ok:false reason:error', async () => {
    const build = () => Promise.reject(new Error('expo-print failed'));
    const result = await runGeneratingWithTimeout(build, 1000);
    expect(result).toEqual({ ok: false, reason: 'error' });
  });

  it('the default ceiling constant is a positive finite number (binding: a ceiling MUST exist)', () => {
    expect(PDF_GENERATING_TIMEOUT_MS).toBeGreaterThan(0);
    expect(Number.isFinite(PDF_GENERATING_TIMEOUT_MS)).toBe(true);
  });
});

describe('S-6 — AUTHENTICATED is single-use and background-fragile', () => {
  it('a fresh authorization is valid until consumed', () => {
    const auth = createStepUpAuthorization();
    expect(isAuthorizationValid(auth)).toBe(true);
  });

  it('consumeAuthorization marks it consumed; a second consume is a no-op (F-3)', () => {
    let auth = createStepUpAuthorization();
    const first = consumeAuthorization(auth);
    expect(first.consumed).toBe(true);
    auth = first;
    const second = consumeAuthorization(auth);
    // Second consume returns the SAME already-consumed record — idempotent,
    // never "re-authorizes" (F-3: only the first transition is honored).
    expect(second).toEqual(first);
    expect(isAuthorizationValid(second)).toBe(false);
  });

  it('invalidateAuthorization(background) invalidates a not-yet-consumed authorization', () => {
    const auth = createStepUpAuthorization();
    const invalidated = invalidateAuthorization(auth, 'background');
    expect(isAuthorizationValid(invalidated)).toBe(false);
    expect(invalidated.invalidatedReason).toBe('background');
  });

  it('invalidateAuthorization(nav_away) invalidates', () => {
    const auth = createStepUpAuthorization();
    const invalidated = invalidateAuthorization(auth, 'nav_away');
    expect(isAuthorizationValid(invalidated)).toBe(false);
    expect(invalidated.invalidatedReason).toBe('nav_away');
  });

  it('invalidateAuthorization(timeout) invalidates', () => {
    const auth = createStepUpAuthorization();
    const invalidated = invalidateAuthorization(auth, 'timeout');
    expect(isAuthorizationValid(invalidated)).toBe(false);
    expect(invalidated.invalidatedReason).toBe('timeout');
  });

  it('an already-consumed authorization cannot be invalidated after the fact (already terminal)', () => {
    const auth = createStepUpAuthorization();
    const consumed = consumeAuthorization(auth);
    const attempted = invalidateAuthorization(consumed, 'background');
    // Consumption already happened (S-6 rule 1) — background-after-consume
    // does not retroactively invalidate a build already in flight from the
    // authorization's perspective. The GENERATING timeout (E-6) is the
    // control that governs an in-flight build, not this record.
    expect(attempted.consumed).toBe(true);
    expect(attempted.invalidatedReason).toBeNull();
  });
});
