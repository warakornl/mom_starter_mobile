/**
 * vaccineReportAssembler — pure on-device vaccine-history PDF-summary HTML
 * builder. Sibling of doctorReportAssembler.ts — same shape/conventions,
 * deliberately NOT merged into it (vaccine history has no date-range,
 * no consent-manifest sections, no sensitive-notes gate — it is a single
 * flat table, so a dedicated small module is clearer than overloading the
 * doctor-report assembler's many optional sections).
 *
 * This module is PURE: takes explicit input, returns HTML — no side effects,
 * no store imports, no native calls, no base64 decoding (the caller —
 * VaccineRecordListScreen / a report screen — decodes vaccineName/brand/dose
 * from base64 BEFORE calling in, mirroring doctorReportAssembler's
 * ReportSelfLog convention: "values here are ALREADY DECODED").
 *
 * On-device only; no health data is sent to a server (PDPA-friendly).
 * Locale-aware: Thai (th) uses BE years + Thai month names; English (en)
 * uses CE dates (identical formatDate() logic to doctorReportAssembler.ts,
 * duplicated intentionally rather than cross-imported — keeps this module
 * a fully independent, reviewable unit, same posture as the sibling file).
 *
 * Security:
 *   - NEVER include auth tokens, passwords, or any credential.
 *   - No sensitive data is logged (this module has no log calls).
 *   - vaccineName/brand/dose are HTML-escaped before interpolation.
 *   - The output HTML is written to a temp file by expo-print and only
 *     shared by explicit user action via expo-sharing (see pdfFileService.ts).
 */

import type { Locale } from '../auth/types';

// ─── Input types ──────────────────────────────────────────────────────────────

/**
 * VaccineReportRecord — a single DECODED vaccine record for the PDF.
 *
 * Values here are ALREADY DECODED from base64 by the caller (mirrors
 * doctorReportAssembler's ReportSelfLog convention). The assembler renders
 * them verbatim (escaped) — no interpretation, no grading.
 *
 * Security: NEVER log vaccineName/brand/dose — MOTHER-health data (SD-2/SD-5).
 */
export interface VaccineReportRecord {
  id: string;
  /** Decoded plaintext vaccine name. */
  vaccineName: string;
  /** Civil "YYYY-MM-DD" — plaintext (not sensitive on its own). */
  administeredOn: string;
  /** Decoded plaintext brand, or null/undefined if not recorded. */
  brand?: string | null;
  /** Decoded plaintext dose, or null/undefined if not recorded. */
  dose?: string | null;
}

export interface VaccineReportInput {
  records: VaccineReportRecord[];
  /** Civil "YYYY-MM-DD" date to stamp the report (generated-on timestamp). */
  generatedOn: string;
  locale: Locale;
}

// ─── Date formatting (duplicated from doctorReportAssembler.ts — see file header) ──

const MONTHS_TH = [
  'มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน',
  'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม',
];

const MONTHS_EN = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

function formatDate(isoDate: string, locale: Locale): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  if (locale === 'th') {
    return `${d} ${MONTHS_TH[m - 1]} พ.ศ. ${y + 543}`;
  }
  return `${MONTHS_EN[m - 1]} ${d}, ${y}`;
}

// ─── HTML escape ──────────────────────────────────────────────────────────────

function esc(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// ─── i18n label maps ──────────────────────────────────────────────────────────

export const VACCINE_LABELS = {
  th: {
    reportTitle: 'รายงานสรุปประวัติการฉีดวัคซีน',
    generatedOn: 'วันที่สร้างรายงาน',
    colName: 'ชื่อวัคซีน',
    colDate: 'วันที่ฉีด',
    colBrand: 'ยี่ห้อ',
    colDose: 'ปริมาณ/โดส',
    noData: 'ยังไม่มีข้อมูลการฉีดวัคซีน',
    disclaimer: 'เป็นบันทึกส่วนตัวเพื่อแสดงต่อแพทย์ · แอปไม่วินิจฉัย/ไม่ให้คำแนะนำทางการแพทย์',
  },
  en: {
    reportTitle: 'Vaccine History Summary Report',
    generatedOn: 'Report generated on',
    colName: 'Vaccine',
    colDate: 'Date administered',
    colBrand: 'Brand',
    colDose: 'Dose',
    noData: 'No vaccination records yet',
    disclaimer: 'This is a personal record for sharing with your doctor. This app does not diagnose or give medical advice.',
  },
} as const;

// ─── Main assembler ───────────────────────────────────────────────────────────

/**
 * buildVaccineReportHtml — assemble the full vaccine-history summary HTML.
 *
 * Pure function — deterministic, no side effects. Caller passes already-
 * decoded records; this module imports nothing from stores.
 *
 * Rows sorted by administeredOn ascending (oldest first) — reads as a
 * chronological vaccination history, matching how a doctor would expect
 * a vaccine record/"เล่มสีชมพู"-style summary to be ordered.
 */
export function buildVaccineReportHtml(input: VaccineReportInput): string {
  const { records, generatedOn, locale } = input;
  const L = VACCINE_LABELS[locale];

  const generatedOnFormatted = formatDate(generatedOn, locale);

  const sorted = [...records].sort((a, b) => a.administeredOn.localeCompare(b.administeredOn));

  const bodySection =
    sorted.length === 0
      ? `<p class="no-data">${esc(L.noData)}</p>`
      : `<table>
        <thead>
          <tr>
            <th>${esc(L.colDate)}</th>
            <th>${esc(L.colName)}</th>
            <th>${esc(L.colBrand)}</th>
            <th>${esc(L.colDose)}</th>
          </tr>
        </thead>
        <tbody>
          ${sorted
            .map((r) => {
              const dateStr = esc(formatDate(r.administeredOn, locale));
              const nameStr = esc(r.vaccineName);
              const brandStr = r.brand ? esc(r.brand) : '—';
              const doseStr = r.dose ? esc(r.dose) : '—';
              return `<tr>
            <td>${dateStr}</td>
            <td>${nameStr}</td>
            <td>${brandStr}</td>
            <td>${doseStr}</td>
          </tr>`;
            })
            .join('\n          ')}
        </tbody>
      </table>`;

  return `<!DOCTYPE html>
<html lang="${locale === 'th' ? 'th' : 'en'}">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${esc(L.reportTitle)}</title>
  <style>
    body {
      font-family: -apple-system, 'Helvetica Neue', Arial, sans-serif;
      font-size: 14px;
      color: #2B2320;
      margin: 24px;
      line-height: 1.5;
    }
    h1 { font-size: 20px; color: #2B2320; margin-bottom: 4px; }
    table { width: 100%; border-collapse: collapse; margin-top: 12px; }
    th, td { text-align: left; padding: 6px 8px; border-bottom: 1px solid #EBE1D9; font-size: 13px; }
    th { background: #F5F0ED; font-weight: 600; }
    .generated-on { color: #6B6259; font-size: 12px; margin-top: 4px; }
    .no-data { color: #6B6259; font-size: 13px; margin-top: 16px; }
    .disclaimer { color: #6B6259; font-size: 11px; border-top: 1px solid #EBE1D9; margin-top: 24px; padding-top: 8px; }
  </style>
</head>
<body>
  <div class="header">
    <h1>${esc(L.reportTitle)}</h1>
    <p class="generated-on">${esc(L.generatedOn)}: ${esc(generatedOnFormatted)}</p>
  </div>

  ${bodySection}

  <p class="disclaimer">${esc(L.disclaimer)}</p>
</body>
</html>`;
}
