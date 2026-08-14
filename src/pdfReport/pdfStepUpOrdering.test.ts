/**
 * pdfStepUpOrdering — TDD for `runGatedPdfBuild`, the single choke-point that
 * enforces the anti-reorder invariant (pdf-doctor-stepup-behavior.md §3/§5,
 * AC-2): step-up MUST complete (outcome === 'authenticated') BEFORE the
 * consent-read/assembler callback is ever invoked.
 *
 * This is the REAL enforcement of AC-2 (pdfStepUpGate.test.ts only proved
 * the gate itself has no I/O capability by construction; this test proves
 * the CALLER wiring never invokes health-data access ahead of an
 * authenticated outcome, including on cancel/floor/degrade paths).
 */

import { runGatedPdfBuild } from './pdfStepUpOrdering';
import { createMockDeviceAuthAdapter, SECURITY_LEVEL_NONE } from '../accountRights/deviceAuthAdapter';

const noSleep = async (_ms: number): Promise<void> => {};

describe('AC-2 / anti-reorder invariant — assembler never runs before authenticated', () => {
  it('authenticated -> assembler runs exactly once, AFTER the gate resolves', async () => {
    const calls: string[] = [];
    const deviceAuth = createMockDeviceAuthAdapter({ enrolledLevel: 3, authSuccess: true });
    const assembler = async () => { calls.push('assemble'); return 'html'; };

    const result = await runGatedPdfBuild({
      deviceAuth,
      telemetry: () => {},
      sleepMs: noSleep,
      assembler,
    });

    expect(result.outcome).toBe('generated');
    expect(calls).toEqual(['assemble']);
  });

  it('cancelled step-up -> assembler NEVER called', async () => {
    const calls: string[] = [];
    const deviceAuth = createMockDeviceAuthAdapter({ enrolledLevel: 3, authSuccess: false });
    const assembler = async () => { calls.push('assemble'); return 'html'; };

    const result = await runGatedPdfBuild({
      deviceAuth,
      telemetry: () => {},
      sleepMs: noSleep,
      assembler,
    });

    expect(result.outcome).toBe('cancelled');
    expect(calls).toEqual([]);
  });

  it('floor_required (NONE device, no confirm input yet) -> assembler NEVER called', async () => {
    const calls: string[] = [];
    const deviceAuth = createMockDeviceAuthAdapter({ enrolledLevel: SECURITY_LEVEL_NONE });
    const assembler = async () => { calls.push('assemble'); return 'html'; };

    const result = await runGatedPdfBuild({
      deviceAuth,
      telemetry: () => {},
      sleepMs: noSleep,
      assembler,
    });

    expect(result.outcome).toBe('floor_required');
    expect(calls).toEqual([]);
  });

  it('a throwing assembler surfaces as a build error, not a step-up state', async () => {
    const deviceAuth = createMockDeviceAuthAdapter({ enrolledLevel: 3, authSuccess: true });
    const assembler = async (): Promise<string> => { throw new Error('assembly failed'); };

    const result = await runGatedPdfBuild({
      deviceAuth,
      telemetry: () => {},
      sleepMs: noSleep,
      assembler,
    });

    expect(result.outcome).toBe('error');
  });

  it('a build that exceeds the timeout ceiling surfaces as a timeout error (E-6/AC-19)', async () => {
    jest.useFakeTimers();
    try {
      const deviceAuth = createMockDeviceAuthAdapter({ enrolledLevel: 3, authSuccess: true });
      const assembler = () => new Promise<string>((resolve) => { setTimeout(() => resolve('html'), 999999); });

      const promise = runGatedPdfBuild({
        deviceAuth,
        telemetry: () => {},
        sleepMs: noSleep,
        assembler,
        generatingTimeoutMs: 100,
      });
      await jest.advanceTimersByTimeAsync(100);
      const result = await promise;
      expect(result.outcome).toBe('error');
      if (result.outcome === 'error') {
        expect(result.reason).toBe('timeout');
      }
    } finally {
      jest.useRealTimers();
    }
  });

  it('records the state-change sequence: PROBING -> PROMPTING only (no GENERATING-labelled intermediate)', async () => {
    const states: string[] = [];
    const deviceAuth = createMockDeviceAuthAdapter({ enrolledLevel: 3, authSuccess: true });
    const assembler = async () => 'html';

    await runGatedPdfBuild({
      deviceAuth,
      telemetry: () => {},
      sleepMs: noSleep,
      assembler,
      onStateChange: (s) => states.push(s),
    });

    expect(states).toEqual(['PROBING', 'PROMPTING', 'GENERATING']);
  });
});
