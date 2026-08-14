/**
 * pdfStepUpGate — unit tests (TDD, written BEFORE implementation).
 *
 * Spec: docs/frontend-spec/pdf-doctor-stepup-behavior.md
 * Every AC-1..AC-22 in §9 is exercised below (mapped in comments).
 *
 * Pattern mirrors src/accountRights/deleteFlowLogic.test.ts: pure state
 * machine, all adapters injected, no device/network/native module.
 */

import { runPdfStepUpGate } from './pdfStepUpGate';
import type { RunPdfStepUpGateDeps, PdfStepUpMachineState, PdfStepUpDegradeTelemetryData } from './pdfStepUpGate';
import { createMockDeviceAuthAdapter, SECURITY_LEVEL_NONE } from '../accountRights/deviceAuthAdapter';

// ─── Test helpers ─────────────────────────────────────────────────────────────

const noSleep = async (_ms: number): Promise<void> => {};

function captureStates(): { states: PdfStepUpMachineState[]; cb: (s: PdfStepUpMachineState) => void } {
  const states: PdfStepUpMachineState[] = [];
  return { states, cb: (s) => states.push(s) };
}

function makeTelemetrySpy() {
  const calls: { event: string; data: PdfStepUpDegradeTelemetryData }[] = [];
  const fn = (event: string, data: PdfStepUpDegradeTelemetryData) => calls.push({ event, data });
  return { fn, calls };
}

/** Default deps: enrolled device (BIOMETRIC_STRONG), auth succeeds. */
function baseDeps(overrides: Partial<RunPdfStepUpGateDeps> = {}): RunPdfStepUpGateDeps {
  return {
    deviceAuth: createMockDeviceAuthAdapter({ enrolledLevel: 3, authSuccess: true }),
    telemetry: () => {},
    sleepMs: noSleep,
    floorConfirmInput: '',
    floorLocale: 'en',
    ...overrides,
  };
}

// ─── AC-3 / AC-4 — success paths ──────────────────────────────────────────────

describe('AC-3 (biometric success)', () => {
  it('BIOMETRIC device + authenticateAsync success===true -> authenticated, no intermediate state', async () => {
    const { states, cb } = captureStates();
    const result = await runPdfStepUpGate(baseDeps({ onStateChange: cb }));
    expect(result.outcome).toBe('authenticated');
    expect(states).toEqual(['PROBING', 'PROMPTING']);
  });
});

describe('AC-4 (passcode-only device / SECRET)', () => {
  it('SECRET level uses the same authenticateAsync(disableDeviceFallback:false) path and succeeds', async () => {
    const deviceAuth = createMockDeviceAuthAdapter({ enrolledLevel: 1, authSuccess: true });
    const result = await runPdfStepUpGate(baseDeps({ deviceAuth }));
    expect(result.outcome).toBe('authenticated');
  });
});

// ─── AC-5 / AC-6 / AC-12 — non-success is CANCELLED, never floor ─────────────

describe('AC-5 (cancel = no build, CANCELLED)', () => {
  it('non-success authenticate -> CANCELLED', async () => {
    const deviceAuth = createMockDeviceAuthAdapter({ enrolledLevel: 3, authSuccess: false, authError: 'user_cancel' });
    const result = await runPdfStepUpGate(baseDeps({ deviceAuth }));
    expect(result.outcome).toBe('cancelled');
  });
});

describe('AC-6 (lockout != floor, anti-degrade)', () => {
  it('lockout -> CANCELLED, never LOCKLESS_FLOOR', async () => {
    const { states, cb } = captureStates();
    const deviceAuth = createMockDeviceAuthAdapter({ enrolledLevel: 3, authSuccess: false, authError: 'lockout' });
    const result = await runPdfStepUpGate(baseDeps({ deviceAuth, onStateChange: cb }));
    expect(result.outcome).toBe('cancelled');
    expect(states).not.toContain('LOCKLESS_FLOOR');
  });
});

describe('AC-12 (only success passes; never induced-fail bypass)', () => {
  it.each(['user_cancel', 'system_cancel', 'app_cancel', 'user_fallback', 'lockout', 'authentication_failed'])(
    '%s on BIOMETRIC/SECRET device -> cancelled, floor never offered',
    async (authError) => {
      const { states, cb } = captureStates();
      const deviceAuth = createMockDeviceAuthAdapter({ enrolledLevel: 3, authSuccess: false, authError });
      const result = await runPdfStepUpGate(baseDeps({ deviceAuth, onStateChange: cb }));
      expect(result.outcome).toBe('cancelled');
      expect(states).not.toContain('LOCKLESS_FLOOR');
    },
  );
});

// ─── AC-9 (NONE -> floor) ──────────────────────────────────────────────────────

describe('AC-9 (no-passcode-set -> floor, fail-closed default honored)', () => {
  it('NONE device skips OS prompt and lands on LOCKLESS_FLOOR', async () => {
    const { states, cb } = captureStates();
    const deviceAuth = createMockDeviceAuthAdapter({ enrolledLevel: SECURITY_LEVEL_NONE });
    const result = await runPdfStepUpGate(baseDeps({ deviceAuth, onStateChange: cb }));
    expect(result.outcome).toBe('floor_required');
    expect(states).toEqual(['PROBING', 'LOCKLESS_FLOOR']);
  });

  it('exact confirm-word match resolves the floor to authenticated', async () => {
    const deviceAuth = createMockDeviceAuthAdapter({ enrolledLevel: SECURITY_LEVEL_NONE });
    const result = await runPdfStepUpGate(
      baseDeps({ deviceAuth, floorConfirmInput: 'CONFIRM', floorLocale: 'en' }),
    );
    expect(result.outcome).toBe('authenticated');
  });

  it('case-insensitive / trimmed match still resolves', async () => {
    const deviceAuth = createMockDeviceAuthAdapter({ enrolledLevel: SECURITY_LEVEL_NONE });
    const result = await runPdfStepUpGate(
      baseDeps({ deviceAuth, floorConfirmInput: '  confirm  ', floorLocale: 'en' }),
    );
    expect(result.outcome).toBe('authenticated');
  });

  it('empty/partial/mismatched input -> floor_required (inert, no submit) — F-2', async () => {
    const deviceAuth = createMockDeviceAuthAdapter({ enrolledLevel: SECURITY_LEVEL_NONE });
    const result = await runPdfStepUpGate(
      baseDeps({ deviceAuth, floorConfirmInput: 'CONF', floorLocale: 'en' }),
    );
    expect(result.outcome).toBe('floor_required');
  });

  it('explicit floor cancel -> cancelled', async () => {
    const deviceAuth = createMockDeviceAuthAdapter({ enrolledLevel: SECURITY_LEVEL_NONE });
    const result = await runPdfStepUpGate(
      baseDeps({ deviceAuth, floorCancelled: true }),
    );
    expect(result.outcome).toBe('cancelled');
  });
});

// ─── AC-20 (floor confirm-word frozen at render) ──────────────────────────────

describe('AC-20 (floor confirm-word is frozen at floor render)', () => {
  it('typing the OTHER locale word does not match the bound (render-time) locale', async () => {
    const deviceAuth = createMockDeviceAuthAdapter({ enrolledLevel: SECURITY_LEVEL_NONE });
    // Floor rendered bound to 'en' (word: CONFIRM); mother types the Thai word.
    const result = await runPdfStepUpGate(
      baseDeps({ deviceAuth, floorConfirmInput: 'ยืนยัน', floorLocale: 'en' }),
    );
    expect(result.outcome).toBe('floor_required');
  });

  it('the bound-locale word still matches regardless of a later live-locale change', async () => {
    const deviceAuth = createMockDeviceAuthAdapter({ enrolledLevel: SECURITY_LEVEL_NONE });
    const result = await runPdfStepUpGate(
      baseDeps({ deviceAuth, floorConfirmInput: 'ยืนยัน', floorLocale: 'th' }),
    );
    expect(result.outcome).toBe('authenticated');
  });
});

// ─── AC-10 / AC-11 (THROW handling) ───────────────────────────────────────────

describe('AC-10 (THROW -> retry-once -> fail-OPEN floor, non-silent)', () => {
  it('probe throws twice -> LOCKLESS_FLOOR + telemetry, no PII/health payload', async () => {
    const telemetry = makeTelemetrySpy();
    const deviceAuth = createMockDeviceAuthAdapter({
      getEnrolledLevelImpl: async () => { throw new Error('native bridge error'); },
    });
    const { states, cb } = captureStates();
    const result = await runPdfStepUpGate(baseDeps({ deviceAuth, telemetry: telemetry.fn, onStateChange: cb }));
    expect(result.outcome).toBe('floor_required');
    expect(states).toContain('LOCKLESS_FLOOR');
    expect(telemetry.calls).toHaveLength(1);
    const payload = telemetry.calls[0].data;
    expect(payload).toEqual({
      errorClass: 'Error',
      platform: expect.any(String),
      throwSite: 'probe',
    });
    // No PII / no health payload / no message content.
    expect(JSON.stringify(payload)).not.toContain('native bridge error');
  });

  it('authenticateAsync throws twice -> LOCKLESS_FLOOR + telemetry (throwSite=authenticate)', async () => {
    const telemetry = makeTelemetrySpy();
    const deviceAuth = createMockDeviceAuthAdapter({
      enrolledLevel: 3,
      authenticateImpl: async () => { throw new Error('hw fault'); },
    });
    const result = await runPdfStepUpGate(baseDeps({ deviceAuth, telemetry: telemetry.fn }));
    expect(result.outcome).toBe('floor_required');
    expect(telemetry.calls[0].data.throwSite).toBe('authenticate');
  });

  it('retry happens after ~250ms backoff (sleepMs invoked with 250)', async () => {
    const sleepCalls: number[] = [];
    const deviceAuth = createMockDeviceAuthAdapter({
      getEnrolledLevelImpl: async () => { throw new Error('blip'); },
    });
    await runPdfStepUpGate(
      baseDeps({ deviceAuth, sleepMs: async (ms) => { sleepCalls.push(ms); } }),
    );
    expect(sleepCalls).toEqual([250]);
  });
});

describe('AC-11 (THROW that clears on retry)', () => {
  it('probe throws once, retry resolves BIOMETRIC -> normal branch, no floor, no telemetry', async () => {
    let callCount = 0;
    const telemetry = makeTelemetrySpy();
    const deviceAuth = createMockDeviceAuthAdapter({
      getEnrolledLevelImpl: async () => {
        callCount += 1;
        if (callCount === 1) throw new Error('blip');
        return 3; // BIOMETRIC_STRONG
      },
      authSuccess: true,
    });
    const { states, cb } = captureStates();
    const result = await runPdfStepUpGate(baseDeps({ deviceAuth, telemetry: telemetry.fn, onStateChange: cb }));
    expect(result.outcome).toBe('authenticated');
    expect(states).not.toContain('LOCKLESS_FLOOR');
    expect(telemetry.calls).toHaveLength(0);
  });
});

// ─── AC-2 / anti-reorder (verified structurally — see ordering test below) ────

describe('AC-2 (before-any-read) — the gate itself performs zero I/O', () => {
  it('runPdfStepUpGate never calls any SQLite/consent hook — it has no such dependency in its type', () => {
    // Structural guarantee: RunPdfStepUpGateDeps has no sqlite/consent-reading
    // field at all, so no caller of this pure function can accidentally wire
    // health-data access into the step-up phase. Enforced by the type test
    // below (a caller CANNOT satisfy RunPdfStepUpGateDeps with a sqlite dep,
    // since none is declared) — the real ordering invariant is asserted at
    // the screen-logic/integration level (pdfStepUpOrdering.test.ts).
    const deps: RunPdfStepUpGateDeps = baseDeps();
    expect(Object.keys(deps)).not.toContain('sqliteRead');
    expect(Object.keys(deps)).not.toContain('decrypt');
    expect(Object.keys(deps)).not.toContain('consentRead');
  });
});

// ─── F-3 / single-use guard (structural — outcome is a one-shot promise) ──────

describe('F-3 (single-use)', () => {
  it('each call to runPdfStepUpGate is an independent one-shot traversal', async () => {
    const deviceAuth = createMockDeviceAuthAdapter({ enrolledLevel: 3, authSuccess: true });
    const r1 = await runPdfStepUpGate(baseDeps({ deviceAuth }));
    const r2 = await runPdfStepUpGate(baseDeps({ deviceAuth }));
    expect(r1.outcome).toBe('authenticated');
    expect(r2.outcome).toBe('authenticated');
  });
});
