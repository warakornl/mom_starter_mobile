/**
 * pdfStepUpOrdering — the single choke-point that enforces the anti-reorder
 * invariant (pdf-doctor-stepup-behavior.md §3/§5, AC-2):
 *
 *   step-up (pdfStepUpGate) MUST resolve to 'authenticated' BEFORE the
 *   caller's `assembler` (which reads SQLite / evaluates consent gates /
 *   decrypts *_cipher / calls buildDoctorReportHtml) is ever invoked.
 *
 * `runGatedPdfBuild` is the ONLY sanctioned way to go from "tap Preview" to
 * "html is ready" — DoctorPdfScreen.tsx's handlePreviewTap wires its
 * existing assembly logic through the `assembler` callback here rather than
 * calling it directly, so the ordering guarantee lives in one tested place
 * instead of being re-derived at every call site.
 *
 * Composes:
 *   1. pdfStepUpGate.runPdfStepUpGate — PROBING -> PROMPTING/LOCKLESS_FLOOR -> terminal
 *   2. pdfStepUpSession.runGeneratingWithTimeout — E-6 finite ceiling around the assembler
 */

import { runPdfStepUpGate, type RunPdfStepUpGateDeps, type PdfStepUpMachineState } from './pdfStepUpGate';
import { runGeneratingWithTimeout, PDF_GENERATING_TIMEOUT_MS } from './pdfStepUpSession';

export type GatedBuildState = PdfStepUpMachineState | 'GENERATING';

export type GatedPdfBuildResult<T> =
  | { outcome: 'generated'; value: T }
  | { outcome: 'cancelled' }
  | { outcome: 'floor_required' }
  | { outcome: 'error'; reason: 'timeout' | 'error' };

export interface RunGatedPdfBuildDeps<T> extends Omit<RunPdfStepUpGateDeps, 'onStateChange'> {
  /**
   * The health-data-reading callback. MUST NOT be called by anything except
   * this function, and only after step-up resolves 'authenticated'. Typical
   * production wiring: reads live stores -> evaluates the 5 consent gates
   * (exclude-at-source) -> decrypts consented *_cipher -> buildDoctorReportHtml.
   */
  assembler: () => Promise<T>;
  /** Finite GENERATING ceiling (E-6). Defaults to PDF_GENERATING_TIMEOUT_MS. */
  generatingTimeoutMs?: number;
  onStateChange?: (state: GatedBuildState) => void;
}

export async function runGatedPdfBuild<T>(deps: RunGatedPdfBuildDeps<T>): Promise<GatedPdfBuildResult<T>> {
  const { assembler, generatingTimeoutMs = PDF_GENERATING_TIMEOUT_MS, onStateChange, ...gateDeps } = deps;

  const stepUpOutcome = await runPdfStepUpGate({
    ...gateDeps,
    onStateChange: onStateChange as ((s: PdfStepUpMachineState) => void) | undefined,
  });

  if (stepUpOutcome.outcome !== 'authenticated') {
    // 'cancelled' | 'floor_required' — NO assembler call under any circumstance.
    return { outcome: stepUpOutcome.outcome };
  }

  // ── Consumed immediately, same tick — no user step between (§3). ──────────
  onStateChange?.('GENERATING');

  const result = await runGeneratingWithTimeout(assembler, generatingTimeoutMs);
  if (!result.ok) {
    return { outcome: 'error', reason: result.reason };
  }
  return { outcome: 'generated', value: result.value };
}
