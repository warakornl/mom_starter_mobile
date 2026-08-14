/**
 * consentScopeGate — pure, fail-CLOSED + exclude-at-source consent gate for
 * the 5 Doctor-PDF content scopes (Task #94, compliance BLOCKER fix).
 *
 * Authorities (do not re-derive — this module implements their pseudo-code):
 *   docs/compliance/on-device-pdf-doctor-pdpa.md §2 —
 *     C1 (fail-CLOSED: absent/unreadable/ambiguous consent => EXCLUDE, never
 *         "include by default")
 *     C2 (exclude-at-SOURCE: excluded scopes must never be queried, decoded,
 *         or placed in HTML — this module only decides include/exclude; the
 *         CALLER (DoctorPdfScreen.assembleReportHtml) is responsible for not
 *         touching a store at all when this returns 'exclude' for its scope)
 *   docs/frontend-spec/pdf-doctor-stepup-behavior.md §5 — these gates
 *     evaluate ONLY inside GENERATING, strictly after step-up resolves
 *     'authenticated' (never before — anti-reorder invariant).
 *   docs/frontend-spec/pdf-doctor-ui.md §0/§2 — scope -> content mapping:
 *     pdf_egress            — master on/off gate (build at all; NOT a content
 *                              scope — caller must ALSO check this before
 *                              generating anything, see consentGate.ts)
 *     general_health         — structured mother-subject values: medication
 *                              (name/dose/taken-missed), kick-counts,
 *                              appointments, self-log NUMERIC values
 *     sensitive_lab_results   — ALL free-text notes, every category
 *                              (self-log valueText/note, medication log note)
 *     infant_feeding          — feeding data (not yet assembled by this app)
 *     child_health            — baby-consultation data (not yet assembled)
 *
 * This module does ZERO I/O of its own — it is handed a `ScopeReader`
 * function (typically `consentStore.isGranted`, or a wrapper around it) and
 * returns a pure include/exclude decision. It NEVER throws: an unreadable
 * scope (reader throws) is caught internally and treated as EXCLUDE, exactly
 * like absent/undefined/null — fail-CLOSED everywhere, no exceptions escape
 * to crash report generation.
 */

// ─── Scopes ───────────────────────────────────────────────────────────────────

/** The 5 scopes named in compliance ruling C3 (client<->server parity). */
export const PDF_CONSENT_SCOPES = [
  'pdf_egress',
  'general_health',
  'sensitive_lab_results',
  'infant_feeding',
  'child_health',
] as const;

export type PdfConsentScope = (typeof PDF_CONSENT_SCOPES)[number];

// ─── Reader seam ────────────────────────────────────────────────────────────────

/**
 * Reads the current granted state for a scope. Typically a thin wrapper
 * around `consentStore.isGranted(scope)`. MAY throw (e.g. secure-store
 * decrypt failure) — evaluateScopeGate treats a throw as "unreadable" and
 * fails closed; callers do not need their own try/catch.
 */
export type ScopeReader = (scope: PdfConsentScope) => boolean | null | undefined;

// ─── Decision type ──────────────────────────────────────────────────────────────

export type ScopeGateDecision = 'include' | 'exclude';

/** Per-scope decision map for all 5 scopes. */
export type ScopeGateResult = Record<PdfConsentScope, ScopeGateDecision>;

// ─── Single-scope evaluation (C1 pseudo-code, verbatim) ────────────────────────

/**
 * evaluateScopeGate — binding fail-CLOSED decision for ONE scope.
 *
 * compliance ruling §2 pseudo-code:
 *   c = consent ล่าสุดของ (user, s)
 *   ถ้า c ไม่มี OR อ่านไม่ได้ OR c.granted !== true: EXCLUDE
 *   มิฉะนั้น (c.granted === true ชัดเจน): include ได้
 *
 * Only a strict `=== true` passes. Anything else — false, null, undefined,
 * a non-boolean truthy value, or a thrown error while reading — excludes.
 */
export function evaluateScopeGate(scope: PdfConsentScope, reader: ScopeReader): ScopeGateDecision {
  let granted: boolean | null | undefined;
  try {
    granted = reader(scope);
  } catch {
    // Unreadable (e.g. secure-store decrypt failure) — fail-CLOSED (C1).
    return 'exclude';
  }
  return granted === true ? 'include' : 'exclude';
}

// ─── All-5-scopes evaluation ────────────────────────────────────────────────────

/**
 * evaluateAllScopeGates — computes the include/exclude decision for all 5
 * scopes in one pass. Each scope is evaluated independently (a throw/absence
 * on one scope never affects another) — see compliance §2 loop pseudo-code.
 */
export function evaluateAllScopeGates(reader: ScopeReader): ScopeGateResult {
  const result = {} as ScopeGateResult;
  for (const scope of PDF_CONSENT_SCOPES) {
    result[scope] = evaluateScopeGate(scope, reader);
  }
  return result;
}

/**
 * includedScopeNames — the scope names that resolved to 'include', in the
 * fixed PDF_CONSENT_SCOPES order. Used by DoctorPdfScreen to populate the
 * REAL `includedScopes` field of the PdfGenerationAudit record (task #94
 * item 3 — replaces the previous hardcoded `[]`).
 */
export function includedScopeNames(result: ScopeGateResult): PdfConsentScope[] {
  return PDF_CONSENT_SCOPES.filter((scope) => result[scope] === 'include');
}
