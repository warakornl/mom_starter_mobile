/**
 * pdfFileService — injectable adapter for writing the Doctor-PDF temp file,
 * sharing it via the OS share sheet, race-safe delete-after-share, and a
 * startup/foreground/logout/stop-tracking cache SWEEP safety net.
 *
 * Pattern mirrors src/accountRights/accountExportFileService.ts (createXxx /
 * createProductionXxx dynamic-require split) and is bound directly to
 * AppSec `delete-account-reauth-ruling.md §5 E2` + compliance
 * `on-device-pdf-doctor-pdpa.md §4.1/§4.2` (C-PDF-1..5):
 *
 *  - C-PDF-1: written to `FileSystem.cacheDirectory` only — never Downloads/
 *    MediaLibrary/documentDirectory.
 *  - C-PDF-2: cacheDirectory is excluded from iOS iCloud / Android
 *    auto-backup by default — verified at implement time (E3).
 *  - C-PDF-3 (E2, race-safe): delete is BEST-EFFORT and fires ONLY after the
 *    `shareFn` promise resolves — NEVER inside a `finally` (Android's
 *    expo-sharing promise resolves on intent-open, not on sheet-close;
 *    deleting in `finally` races the receiving app's read). The delete ALSO
 *    fires on reject/catch. `uri` is declared OUTSIDE the try block so the
 *    catch branch can see it (a `const uri` scoped inside try is a
 *    ReferenceError in catch — this is the exact bug class C-PDF-3 forbids).
 *  - C-PDF-4 (safety net, OWNED by rn-mobile-dev): sweepStrayPdfFiles() is
 *    called by the caller at (a) app startup/foreground, (b) logout, (c)
 *    stop-tracking — wiring lives in App.tsx / buildLogoutDeps.ts /
 *    RootNavigator's StopTrackingConfirmScreen onStopped, not in this file.
 *  - C-PDF-5: no console.log of file/bytes anywhere in this module.
 *
 * Filenames carry NO PII (mirrors AR-AC-25) — a neutral prefix + random id.
 */

// ─── Injected dependency types ─────────────────────────────────────────────────

export type PdfPrintFn = (options: { html: string }) => Promise<{ uri: string }>;
export type PdfShareFn = (uri: string, options?: { mimeType?: string }) => Promise<void>;
export type PdfDeleteFn = (uri: string) => Promise<void>;
export type PdfListDirFn = (dirUri: string) => Promise<string[]>;

// ─── Constants ──────────────────────────────────────────────────────────────────

/** Neutral, PII-free filename prefix for Doctor-PDF cache files (C-PDF-1/C-PDF-4). */
export const PDF_REPORT_FILE_PREFIX = 'momstarter-doctor-report-';

/** True iff `filename` (basename only, no directory) is a swept-eligible Doctor-PDF cache file. */
export function isPdfReportCacheFile(filename: string): boolean {
  return filename.startsWith(PDF_REPORT_FILE_PREFIX);
}

function generateFileId(): string {
  const g = globalThis as unknown as { crypto?: { randomUUID?: () => string } };
  if (g.crypto?.randomUUID) return g.crypto.randomUUID();
  return `${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

// ─── generateSharePrint — C-PDF-3 race-safe generate+share+delete ─────────────

export type PdfShareResult =
  | { ok: true; fileUri: string }
  | { ok: false; error: string };

export interface GenerateSharePrintDeps {
  printFn: PdfPrintFn;
  shareFn: PdfShareFn;
  /** Best-effort cleanup — errors here are swallowed (never surfaced to the caller). */
  deleteFn: PdfDeleteFn;
}

/**
 * generateSharePrint — assembles the PDF (expo-print), opens the OS share
 * sheet, and deletes the temp file best-effort AFTER share settles (E2).
 *
 * `uri` is declared OUTSIDE the try/catch (per the C-PDF-3 code comment in
 * the compliance doc) so the catch branch can still see it and delete on
 * reject — this is deliberately NOT `const uri = await printFn(...)` inside
 * the try, which would make `uri` unreachable from catch.
 */
export async function generateSharePrint(
  html: string,
  deps: GenerateSharePrintDeps,
): Promise<PdfShareResult> {
  const { printFn, shareFn, deleteFn } = deps;

  let uri: string | undefined; // declared OUTSIDE try — see doc comment above.
  try {
    const printed = await printFn({ html });
    uri = printed.uri;
    await shareFn(uri, { mimeType: 'application/pdf' });
    // Delete AFTER shareFn resolves — never in a finally (Android intent-open
    // race). Best-effort: a delete failure must not surface as a share failure.
    try {
      await deleteFn(uri);
    } catch {
      // best-effort — a leftover cache file is swept by sweepStrayPdfFiles().
    }
    return { ok: true, fileUri: uri };
  } catch (err) {
    // Delete on reject/catch too (C-PDF-3) — but ONLY if a uri was actually
    // produced (a printFn failure never created a file to delete).
    if (uri) {
      try {
        await deleteFn(uri);
      } catch {
        // best-effort
      }
    }
    const message = err instanceof Error ? err.message : String(err);
    return { ok: false, error: message };
  }
}

// ─── sweepStrayPdfFiles — C-PDF-4 safety net ──────────────────────────────────

export interface SweepDeps {
  listDirFn: PdfListDirFn;
  deleteFn: PdfDeleteFn;
  cacheDir: string;
}

export interface SweepResult {
  sweptCount: number;
}

/**
 * sweepStrayPdfFiles — best-effort removal of any leftover Doctor-PDF temp
 * files in the cache directory. Never throws (a sweep failure must never
 * block app startup/foreground/logout/stop-tracking).
 *
 * Caller wires this at:
 *   (a) app startup/foreground (AppState 'active' transition),
 *   (b) logout (buildCommonLogoutDeps),
 *   (c) stop-tracking (StopTrackingConfirmScreen onStopped / offline-apply).
 */
export async function sweepStrayPdfFiles(deps: SweepDeps): Promise<SweepResult> {
  const { listDirFn, deleteFn, cacheDir } = deps;
  let entries: string[];
  try {
    entries = await listDirFn(cacheDir);
  } catch {
    return { sweptCount: 0 };
  }

  let sweptCount = 0;
  for (const entry of entries) {
    if (!isPdfReportCacheFile(entry)) continue;
    try {
      await deleteFn(`${cacheDir}${entry}`);
      sweptCount += 1;
    } catch {
      // Best-effort — an individual locked/already-gone file must not stop
      // the rest of the sweep.
    }
  }
  return { sweptCount };
}

// ─── Production singleton (dynamic require — Jest-safe) ──────────────────────

export interface ProductionPdfFileService {
  generateSharePrint(html: string): Promise<PdfShareResult>;
  sweepStrayPdfFiles(): Promise<SweepResult>;
}

/**
 * createProductionPdfFileService — wires real expo-print + expo-sharing +
 * expo-file-system via dynamic require() (Jest-safe, mirrors pdfService.ts /
 * accountExportFileService.ts).
 *
 * [verify-current-docs] expo-file-system@~19.0.23 (SDK-54): the new default
 * export dropped the string-constant/`*Async` legacy API; `expo-file-system/
 * legacy` preserves the exact surface used here (readDirectoryAsync,
 * deleteAsync with {idempotent:true}) — same posture as
 * accountExportFileService.ts's own [verify-current-docs] note.
 */
export function createProductionPdfFileService(): ProductionPdfFileService {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const Print = require('expo-print') as {
    printToFileAsync: (opts: { html: string }) => Promise<{ uri: string }>;
  };
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const Sharing = require('expo-sharing') as {
    shareAsync: (uri: string, opts?: { mimeType?: string }) => Promise<void>;
  };
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const FileSystem = require('expo-file-system/legacy') as {
    cacheDirectory: string | null;
    deleteAsync: (uri: string, options?: { idempotent?: boolean }) => Promise<void>;
    readDirectoryAsync: (dirUri: string) => Promise<string[]>;
  };

  const printFn: PdfPrintFn = (opts) => Print.printToFileAsync(opts);
  const shareFn: PdfShareFn = (uri, opts) => Sharing.shareAsync(uri, opts);
  const deleteFn: PdfDeleteFn = (uri) => FileSystem.deleteAsync(uri, { idempotent: true });
  const listDirFn: PdfListDirFn = (dirUri) => FileSystem.readDirectoryAsync(dirUri);

  return {
    generateSharePrint(html: string): Promise<PdfShareResult> {
      return generateSharePrint(html, { printFn, shareFn, deleteFn });
    },
    sweepStrayPdfFiles(): Promise<SweepResult> {
      const cacheDir = FileSystem.cacheDirectory ?? 'file:///cache/';
      return sweepStrayPdfFiles({ listDirFn, deleteFn, cacheDir });
    },
  };
}

// exported for callers that want to derive a filename with the neutral prefix
// (kept here so the prefix constant + id-generation logic live in one place).
export function buildPdfReportFilename(): string {
  return `${PDF_REPORT_FILE_PREFIX}${generateFileId()}.pdf`;
}
