/**
 * vaccineReportAssembler.test.ts — TDD for the on-device vaccine-history
 * PDF summary assembler (sibling of doctorReportAssembler.ts).
 *
 * Covers:
 *   - Non-empty, well-formed HTML (<html>/<body>)
 *   - Title + generated-on timestamp present
 *   - Each vaccination row: vaccineName, date (Thai BE / English CE), brand, dose
 *   - Sorted by administeredOn (chronological, oldest-first for a "history" read)
 *   - Empty optional fields (brand/dose) handled gracefully — no "null"/"undefined"
 *   - Decoded (plaintext) values rendered verbatim — assembler itself does NOT decode
 *     (mirrors doctorReportAssembler: caller decodes base64 before calling in)
 *   - No PII beyond what's in the record; no tokens/secrets
 *   - Deterministic for identical input
 *   - Empty records array → graceful empty-state text, not a crash
 */

import {
  buildVaccineReportHtml,
  type VaccineReportInput,
  type VaccineReportRecord,
} from './vaccineReportAssembler';

const recordA: VaccineReportRecord = {
  id: 'v1',
  vaccineName: 'บาดทะยัก',
  administeredOn: '2026-03-10',
  brand: 'Brand X',
  dose: '0.5 ml',
};

const recordB: VaccineReportRecord = {
  id: 'v2',
  vaccineName: 'ไข้หวัดใหญ่',
  administeredOn: '2026-06-01',
  brand: null,
  dose: null,
};

const recordC: VaccineReportRecord = {
  id: 'v3',
  vaccineName: 'บาดทะยัก เข็มที่ 2',
  administeredOn: '2026-01-05',
  brand: 'Brand Y',
  dose: null,
};

const baseInput: VaccineReportInput = {
  records: [recordA, recordB],
  generatedOn: '2026-07-03',
  locale: 'th',
};

describe('buildVaccineReportHtml', () => {
  it('returns a non-empty HTML string', () => {
    const html = buildVaccineReportHtml(baseInput);
    expect(typeof html).toBe('string');
    expect(html.length).toBeGreaterThan(0);
  });

  it('contains <html> and <body> tags', () => {
    const html = buildVaccineReportHtml(baseInput);
    expect(html).toMatch(/<html/i);
    expect(html).toMatch(/<body/i);
    expect(html).toMatch(/<\/body>/i);
    expect(html).toMatch(/<\/html>/i);
  });

  it('includes a report title (th)', () => {
    const html = buildVaccineReportHtml({ ...baseInput, locale: 'th' });
    expect(html).toMatch(/วัคซีน/i);
  });

  it('includes a report title (en)', () => {
    const html = buildVaccineReportHtml({ ...baseInput, locale: 'en' });
    expect(html).toMatch(/vaccin/i);
  });

  // ── Generated-on timestamp ───────────────────────────────────────────────

  it('includes the generated-on date formatted in Thai BE (th)', () => {
    const html = buildVaccineReportHtml({ ...baseInput, locale: 'th' });
    // 2026-07-03 → BE 2569, กรกฎาคม
    expect(html).toContain('2569');
    expect(html).toContain('กรกฎาคม');
  });

  it('includes the generated-on date formatted in CE (en)', () => {
    const html = buildVaccineReportHtml({ ...baseInput, locale: 'en' });
    expect(html).toContain('July 3, 2026');
  });

  // ── Row content ───────────────────────────────────────────────────────────

  it('includes each vaccine name', () => {
    const html = buildVaccineReportHtml(baseInput);
    expect(html).toContain('บาดทะยัก');
    expect(html).toContain('ไข้หวัดใหญ่');
  });

  it('includes each administeredOn date formatted Thai BE (th)', () => {
    const html = buildVaccineReportHtml({ ...baseInput, locale: 'th' });
    // recordA: 2026-03-10 -> 10 มีนาคม พ.ศ. 2569
    expect(html).toContain('มีนาคม');
    // recordB: 2026-06-01 -> มิถุนายน
    expect(html).toContain('มิถุนายน');
  });

  it('includes each administeredOn date formatted CE (en)', () => {
    const html = buildVaccineReportHtml({ ...baseInput, locale: 'en' });
    expect(html).toContain('March 10, 2026');
    expect(html).toContain('June 1, 2026');
  });

  it('includes brand when present', () => {
    const html = buildVaccineReportHtml(baseInput);
    expect(html).toContain('Brand X');
  });

  it('includes dose when present', () => {
    const html = buildVaccineReportHtml(baseInput);
    expect(html).toContain('0.5 ml');
  });

  it('handles missing brand/dose gracefully — no "null"/"undefined" text', () => {
    const html = buildVaccineReportHtml({ ...baseInput, records: [recordB] });
    expect(html).not.toContain('null');
    expect(html).not.toContain('undefined');
  });

  // ── Sorting ───────────────────────────────────────────────────────────────

  it('sorts rows by administeredOn ascending (chronological)', () => {
    const html = buildVaccineReportHtml({
      ...baseInput,
      records: [recordB, recordA, recordC], // deliberately out of order
    });
    const idxC = html.indexOf('บาดทะยัก เข็มที่ 2'); // 2026-01-05 (earliest)
    const idxA = html.indexOf('มีนาคม');              // recordA date month, 2026-03-10
    const idxB = html.indexOf('ไข้หวัดใหญ่');          // 2026-06-01 (latest)
    expect(idxC).toBeGreaterThan(-1);
    expect(idxA).toBeGreaterThan(-1);
    expect(idxB).toBeGreaterThan(-1);
    expect(idxC).toBeLessThan(idxA);
    expect(idxA).toBeLessThan(idxB);
  });

  // ── Empty records ────────────────────────────────────────────────────────

  it('handles empty records array without crashing — empty-state text', () => {
    const html = buildVaccineReportHtml({ ...baseInput, records: [] });
    expect(typeof html).toBe('string');
    expect(html.length).toBeGreaterThan(0);
    expect(html).toMatch(/<html/i);
    expect(html).toMatch(/ไม่มีข้อมูล|ยังไม่มี/i);
  });

  it('handles empty records array without crashing (en)', () => {
    const html = buildVaccineReportHtml({ ...baseInput, records: [], locale: 'en' });
    expect(html).toMatch(/no.*record|none/i);
  });

  // ── Security invariants ──────────────────────────────────────────────────

  it('does not include any auth tokens or credentials', () => {
    const html = buildVaccineReportHtml(baseInput);
    expect(html).not.toMatch(/accessToken|Bearer |password|secret/i);
  });

  it('is deterministic for the same input', () => {
    const html1 = buildVaccineReportHtml(baseInput);
    const html2 = buildVaccineReportHtml(baseInput);
    expect(html1).toBe(html2);
  });

  it('HTML-escapes vaccine name to avoid markup injection', () => {
    const html = buildVaccineReportHtml({
      ...baseInput,
      records: [{ id: 'x', vaccineName: '<script>alert(1)</script>', administeredOn: '2026-01-01', brand: null, dose: null }],
    });
    expect(html).not.toContain('<script>alert(1)</script>');
    expect(html).toContain('&lt;script&gt;');
  });
});
