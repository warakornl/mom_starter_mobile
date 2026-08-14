/**
 * consentScopeGate.test.ts — TDD (written BEFORE implementation) for the
 * on-device 5-scope fail-CLOSED + exclude-at-source consent gate for the
 * Doctor PDF (Task #94, compliance ruling C1/C2, behavior spec §5).
 *
 * Authorities:
 *   docs/compliance/on-device-pdf-doctor-pdpa.md §2 (C1 fail-closed, C2
 *     exclude-at-source, ม.22/ม.26) + §9 (fail-CLOSED rationale).
 *   docs/frontend-spec/pdf-doctor-stepup-behavior.md §5 (ordering: gates
 *     evaluate ONLY inside GENERATING, after step-up).
 *   docs/frontend-spec/pdf-doctor-ui.md §0/§2 (scope->content mapping):
 *     pdf_egress          — master on/off gate (build at all)
 *     general_health       — medication (name/dose/taken-missed), kick-counts,
 *                             self-log numeric values, appointments
 *     sensitive_lab_results — ALL free-text notes (self-log valueText/note,
 *                             medication log notes) across every category
 *     infant_feeding        — feeding data (not yet assembled in this app)
 *     child_health          — baby-consultation data (not yet assembled)
 *
 * Binding rule under test (C1, pseudo-code in compliance ruling §2):
 *   for each scope s: if consent record is absent/unreadable/granted!==true
 *     -> EXCLUDE (do not query/decode/place in HTML). Default is fail-CLOSED
 *   EVERYWHERE — there is no "include by default" path.
 */

import {
  PDF_CONSENT_SCOPES,
  evaluateScopeGate,
  evaluateAllScopeGates,
  type PdfConsentScope,
  type ScopeReader,
} from './consentScopeGate';

describe('PDF_CONSENT_SCOPES — the 5 scopes required by compliance C3', () => {
  it('contains exactly the 5 scopes named in the ruling, no more no less', () => {
    expect([...PDF_CONSENT_SCOPES].sort()).toEqual(
      [
        'pdf_egress',
        'general_health',
        'sensitive_lab_results',
        'infant_feeding',
        'child_health',
      ].sort(),
    );
  });
});

describe('evaluateScopeGate — fail-CLOSED default for a single scope', () => {
  it('granted===true -> INCLUDE', () => {
    const reader: ScopeReader = () => true;
    expect(evaluateScopeGate('general_health', reader)).toBe('include');
  });

  it('granted===false (explicit withdrawal) -> EXCLUDE', () => {
    const reader: ScopeReader = () => false;
    expect(evaluateScopeGate('general_health', reader)).toBe('exclude');
  });

  it('absent (reader returns undefined) -> EXCLUDE (fail-closed)', () => {
    const reader = (() => undefined) as unknown as ScopeReader;
    expect(evaluateScopeGate('sensitive_lab_results', reader)).toBe('exclude');
  });

  it('null -> EXCLUDE (fail-closed)', () => {
    const reader = (() => null) as unknown as ScopeReader;
    expect(evaluateScopeGate('infant_feeding', reader)).toBe('exclude');
  });

  it('unreadable (reader throws) -> EXCLUDE (fail-closed, never crashes)', () => {
    const reader: ScopeReader = () => {
      throw new Error('secure-store decrypt failed');
    };
    expect(() => evaluateScopeGate('child_health', reader)).not.toThrow();
    expect(evaluateScopeGate('child_health', reader)).toBe('exclude');
  });

  it('ambiguous truthy-but-not-boolean-true value -> EXCLUDE (only strict === true passes)', () => {
    const reader = (() => 1) as unknown as ScopeReader;
    expect(evaluateScopeGate('general_health', reader)).toBe('exclude');
    const reader2 = (() => 'true') as unknown as ScopeReader;
    expect(evaluateScopeGate('general_health', reader2)).toBe('exclude');
  });
});

describe('evaluateAllScopeGates — computes the full 5-scope decision map in one call', () => {
  it('returns include/exclude per scope reflecting the injected reader', () => {
    const granted = new Set<PdfConsentScope>(['pdf_egress', 'general_health']);
    const reader: ScopeReader = (scope) => granted.has(scope);
    const result = evaluateAllScopeGates(reader);
    expect(result.pdf_egress).toBe('include');
    expect(result.general_health).toBe('include');
    expect(result.sensitive_lab_results).toBe('exclude');
    expect(result.infant_feeding).toBe('exclude');
    expect(result.child_health).toBe('exclude');
  });

  it('all-absent reader -> every scope excluded (fail-closed default everywhere)', () => {
    const reader = (() => undefined) as unknown as ScopeReader;
    const result = evaluateAllScopeGates(reader);
    for (const scope of PDF_CONSENT_SCOPES) {
      expect(result[scope]).toBe('exclude');
    }
  });

  it('a reader that throws for one scope only excludes that scope, others unaffected', () => {
    const reader: ScopeReader = (scope) => {
      if (scope === 'sensitive_lab_results') throw new Error('corrupt record');
      return true;
    };
    const result = evaluateAllScopeGates(reader);
    expect(result.sensitive_lab_results).toBe('exclude');
    expect(result.general_health).toBe('include');
    expect(result.pdf_egress).toBe('include');
  });

  it('returns includedScopeNames() helper listing only the included scopes, for audit (task #94 item 3)', () => {
    const granted = new Set<PdfConsentScope>(['pdf_egress', 'general_health', 'infant_feeding']);
    const reader: ScopeReader = (scope) => granted.has(scope);
    const result = evaluateAllScopeGates(reader);
    const included = Object.entries(result)
      .filter(([, v]) => v === 'include')
      .map(([k]) => k)
      .sort();
    expect(included).toEqual(['general_health', 'infant_feeding', 'pdf_egress'].sort());
  });
});

describe('C3 parity matrix — granted / absent / withdrawn / unreadable per scope (compliance §5, all 5 scopes)', () => {
  const scopes: PdfConsentScope[] = [...PDF_CONSENT_SCOPES];

  it.each(scopes)('%s: granted=true -> include', (scope) => {
    expect(evaluateScopeGate(scope, () => true)).toBe('include');
  });

  it.each(scopes)('%s: absent (no record) -> exclude', (scope) => {
    const reader = (() => undefined) as unknown as ScopeReader;
    expect(evaluateScopeGate(scope, reader)).toBe('exclude');
  });

  it.each(scopes)('%s: withdrawn (granted=false) -> exclude', (scope) => {
    expect(evaluateScopeGate(scope, () => false)).toBe('exclude');
  });

  it.each(scopes)('%s: unreadable (throws) -> exclude', (scope) => {
    const reader: ScopeReader = () => {
      throw new Error('unreadable');
    };
    expect(evaluateScopeGate(scope, reader)).toBe('exclude');
  });
});
