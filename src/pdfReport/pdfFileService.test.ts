/**
 * pdfFileService — unit tests (TDD, written BEFORE implementation).
 *
 * Compliance: docs/compliance/on-device-pdf-doctor-pdpa.md §4 (C-PDF-1..5),
 * appsec pattern: src/accountRights/accountExportFileService.ts + AppSec
 * delete-account-reauth-ruling.md §5 E2 (race-safe cleanup: NEVER delete in
 * a racing `finally`; delete AFTER share resolves; ALSO delete on
 * reject/catch; declare `uri` OUTSIDE the try so catch can see it).
 */

import {
  generateSharePrint,
  sweepStrayPdfFiles,
  isPdfReportCacheFile,
  PDF_REPORT_FILE_PREFIX,
} from './pdfFileService';
import type { PdfPrintFn, PdfShareFn, PdfDeleteFn, PdfListDirFn } from './pdfFileService';

// ─── C-PDF-3: delete-after-share, race-safe (E2) ──────────────────────────────

describe('C-PDF-3 — delete after share (E2 race-safe cleanup)', () => {
  it('deletes the file AFTER share resolves (resolve path)', async () => {
    const order: string[] = [];
    const printFn: PdfPrintFn = async () => { order.push('print'); return { uri: 'file:///cache/report.pdf' }; };
    const shareFn: PdfShareFn = async () => { order.push('share'); };
    const deleteFn: PdfDeleteFn = async () => { order.push('delete'); };

    const result = await generateSharePrint('<html/>', { printFn, shareFn, deleteFn });

    expect(result.ok).toBe(true);
    expect(order).toEqual(['print', 'share', 'delete']);
  });

  it('deletes the file on reject/catch (share throws) — uri IS visible in catch', async () => {
    const deleteCalls: string[] = [];
    const printFn: PdfPrintFn = async () => ({ uri: 'file:///cache/report.pdf' });
    const shareFn: PdfShareFn = async () => { throw new Error('share failed'); };
    const deleteFn: PdfDeleteFn = async (uri) => { deleteCalls.push(uri); };

    const result = await generateSharePrint('<html/>', { printFn, shareFn, deleteFn });

    expect(result.ok).toBe(false);
    expect(deleteCalls).toEqual(['file:///cache/report.pdf']);
  });

  it('does NOT attempt delete if print itself fails (no uri was ever produced)', async () => {
    const deleteCalls: string[] = [];
    const printFn: PdfPrintFn = async () => { throw new Error('print failed'); };
    const shareFn: PdfShareFn = async () => {};
    const deleteFn: PdfDeleteFn = async (uri) => { deleteCalls.push(uri); };

    const result = await generateSharePrint('<html/>', { printFn, shareFn, deleteFn });

    expect(result.ok).toBe(false);
    expect(deleteCalls).toEqual([]);
  });

  it('a delete failure never surfaces as a share failure (best-effort delete)', async () => {
    const printFn: PdfPrintFn = async () => ({ uri: 'file:///cache/report.pdf' });
    const shareFn: PdfShareFn = async () => {};
    const deleteFn: PdfDeleteFn = async () => { throw new Error('delete failed'); };

    const result = await generateSharePrint('<html/>', { printFn, shareFn, deleteFn });

    expect(result.ok).toBe(true);
  });

  it('Android intent-open resolve semantics: delete fires once share() has resolved, not before', async () => {
    let shareResolved = false;
    let deletedBeforeShareResolved = false;
    const printFn: PdfPrintFn = async () => ({ uri: 'file:///cache/report.pdf' });
    const shareFn: PdfShareFn = async () => {
      await new Promise((r) => setTimeout(r, 5));
      shareResolved = true;
    };
    const deleteFn: PdfDeleteFn = async () => {
      if (!shareResolved) deletedBeforeShareResolved = true;
    };

    await generateSharePrint('<html/>', { printFn, shareFn, deleteFn });
    expect(deletedBeforeShareResolved).toBe(false);
  });
});

// ─── C-PDF-4: cache sweep (safety net, owned by rn-mobile-dev) ────────────────

describe('C-PDF-4 — cache sweep (startup/foreground + logout + stop-tracking)', () => {
  it('sweeps only files matching the PDF report prefix, ignoring unrelated cache files', async () => {
    const listDirFn: PdfListDirFn = async () => [
      `${PDF_REPORT_FILE_PREFIX}abc123.pdf`,
      'some-other-export.json',
      `${PDF_REPORT_FILE_PREFIX}def456.pdf`,
      'unrelated.tmp',
    ];
    const deleted: string[] = [];
    const deleteFn: PdfDeleteFn = async (uri) => { deleted.push(uri); };

    const result = await sweepStrayPdfFiles({ listDirFn, deleteFn, cacheDir: 'file:///cache/' });

    expect(result.sweptCount).toBe(2);
    expect(deleted).toEqual([
      `file:///cache/${PDF_REPORT_FILE_PREFIX}abc123.pdf`,
      `file:///cache/${PDF_REPORT_FILE_PREFIX}def456.pdf`,
    ]);
  });

  it('a listDir failure is swallowed — sweep is best-effort, never throws', async () => {
    const listDirFn: PdfListDirFn = async () => { throw new Error('dir read failed'); };
    const deleteFn: PdfDeleteFn = async () => {};
    await expect(
      sweepStrayPdfFiles({ listDirFn, deleteFn, cacheDir: 'file:///cache/' }),
    ).resolves.toEqual({ sweptCount: 0 });
  });

  it('an individual delete failure does not stop the sweep of remaining files', async () => {
    const listDirFn: PdfListDirFn = async () => [
      `${PDF_REPORT_FILE_PREFIX}a.pdf`,
      `${PDF_REPORT_FILE_PREFIX}b.pdf`,
    ];
    const deleted: string[] = [];
    const deleteFn: PdfDeleteFn = async (uri) => {
      if (uri.endsWith('a.pdf')) throw new Error('locked');
      deleted.push(uri);
    };
    const result = await sweepStrayPdfFiles({ listDirFn, deleteFn, cacheDir: 'file:///cache/' });
    expect(result.sweptCount).toBe(1);
    expect(deleted).toEqual([`file:///cache/${PDF_REPORT_FILE_PREFIX}b.pdf`]);
  });

  it('sweeps zero files when directory is empty', async () => {
    const listDirFn: PdfListDirFn = async () => [];
    const deleteFn: PdfDeleteFn = async () => {};
    const result = await sweepStrayPdfFiles({ listDirFn, deleteFn, cacheDir: 'file:///cache/' });
    expect(result.sweptCount).toBe(0);
  });
});

describe('isPdfReportCacheFile', () => {
  it('matches files with the PDF report prefix', () => {
    expect(isPdfReportCacheFile(`${PDF_REPORT_FILE_PREFIX}xyz.pdf`)).toBe(true);
  });
  it('does not match unrelated files', () => {
    expect(isPdfReportCacheFile('momstarter-export-20260101.json')).toBe(false);
    expect(isPdfReportCacheFile('random.pdf')).toBe(false);
  });
});

// ─── C-PDF-1: filename/URI never carries PII ──────────────────────────────────

describe('C-PDF-1/AR-AC-25 style — filename has no PII', () => {
  it('PDF_REPORT_FILE_PREFIX is a neutral constant with no user-identifying content', () => {
    expect(PDF_REPORT_FILE_PREFIX).not.toMatch(/[@.]/); // no email-like content
  });
});
