/**
 * Contraction / ท้องแข็ง — TypeScript types.
 *
 * Source of truth (TASK #133 / #123 Phase 3):
 *   docs/frontend-spec/contraction-logging-behavior.md (state machine §2,
 *     manual entry §3, derivations §4, gating §5, OQ-C8 §6, consent/PDF §7,
 *     INV-C1..C7 §8, AC table §9)
 *   docs/api-spec/api-contract.md — ContractionEventInput, GET /contraction-events,
 *     frozen validation_error sub-code enum
 *   docs/architecture/local-sqlite-schema.md §2.2.4a — contraction_events table
 *
 * 1:1 TEMPLATE: kickCountTypes.ts. TWO DELIBERATE DIVERGENCES from kick-count:
 *   M2 — duration_seconds is a WALL-CLOCK civil delta (started_at -> ended_at),
 *        NOT a monotonic-clock elapsed value (kick-count uses monotonic).
 *   M1 — no analogous `target_count`/`target_window_minutes` — there is no
 *        count-to-N goal for contractions (interval/count are derived-only,
 *        never stored — CC-3).
 *
 * Status model — NO wire `status` field (contract #127 ruling, diverges from
 * kick-count which DOES have `status`): the `in_progress` draft never leaves
 * the device (local-only, never pushed — OQ-C6), so there is nothing to guard
 * on push; `GET /contraction-events` only ever serves finalized events by
 * construction. See §7.4/§9.3 AC-VAL-1 of the behavior spec for the FROZEN
 * validation_error sub-code enum (no `non_terminal_status`).
 *
 * Security: never log duration/interval/count/note or any health field
 * (mirrors kick-count K-8 / this module's CC-6).
 */

// ─── entry_mode — S1 pixel-identical, internal-only provenance ───────────────

/** INTERNAL provenance only — S1: render MUST be pixel-identical regardless of value. */
export type ContractionEntryMode = 'timed' | 'manual';

// ─── ContractionEventRecord — the synced immutable record ────────────────────

/**
 * ContractionEventRecord — a finalized, immutable contraction event.
 *
 * Immutable event union (mirror kick-count D3): each event has a distinct
 * UUIDv4 client-gen id. Re-pushing the same id is a server-side no-op
 * (version not bumped).
 *
 * create sentinel: version = 0 -> server assigns version >= 1 and returns in applied[].
 *
 * FLAG-1 parity: startedAt and endedAt are floating-civil "YYYY-MM-DDTHH:mm"
 *   (no offset, no Z).
 *
 * M2 (BINDING DIVERGENCE FROM KICK-COUNT): durationSeconds is the WALL-CLOCK
 *   civil delta startedAt -> endedAt (timed mode) or the direct manual input
 *   (manual mode) — NEVER a monotonic-clock elapsed value. Stored verbatim;
 *   server never recomputes (DRIFT parity, §2.4 of the behavior spec).
 *
 * gestationalWeekAtStart is stored verbatim; server does not recompute or
 *   cross-check it (DRIFT parity, same as kick-count).
 *
 * note: client-encrypted note_cipher server-side. LOCAL type carries plaintext.
 *   Routes through the EXISTING sensitive_lab_results double-gate PDF reader
 *   (gatedReportAssembly.ts) — never a new gate (§7.2 of the behavior spec).
 */
export interface ContractionEventRecord {
  /** UUIDv4 client-generated (lowercase 8-4-4-4-12). */
  id: string;
  /** Floating-civil event start — "YYYY-MM-DDTHH:mm". Bucket key + M1 interval anchor. */
  startedAt: string;
  /** Floating-civil event end — "YYYY-MM-DDTHH:mm". */
  endedAt?: string | null;
  /**
   * Wall-clock civil delta (M2) in whole seconds, int >= 0 <= 86400 (V-1/V-6).
   * `0` is VALID — no minimum floor. NEVER interpreted/thresholded (INV-C2/CC-3).
   */
  durationSeconds?: number | null;
  /** INTERNAL provenance only (S1) — never rendered/surfaced as a badge/style. */
  entryMode: ContractionEntryMode;
  /**
   * Gestational week at event start — client-derived snapshot (DRIFT parity).
   * Server stores verbatim; no recompute or week-gate validation.
   */
  gestationalWeekAtStart?: number | null;
  /**
   * Optional encrypted note.
   * LOCAL type: plaintext string (or null if no note).
   * Wire push: must be AES-GCM encrypted before transmission (mirrors kick-count K-7).
   */
  note?: string | null;
  // ── <sync> block ─────────────────────────────────────────────────────────
  /** Create sentinel = 0; server assigns >= 1 on first apply. */
  version: number;
  /** Server-assigned UTC ISO instant. */
  createdAt: string;
  /** Server-assigned UTC ISO instant. */
  updatedAt: string;
  /** Tombstone instant (null for live records). */
  deletedAt?: string | null;
}

// ─── ContractionDraft — local-only in-progress draft ─────────────────────────

/**
 * ContractionDraft — the local-only in-progress timer draft.
 *
 * Mirrors kickCountDraftStore posture (§7.3 of the behavior spec, CC-6):
 * stored encrypted via expo-secure-store (NOT AsyncStorage). ONE draft per
 * device at a time (CT-9 — a second "เริ่ม" while a draft exists is BLOCKED,
 * never silently drops the first draft — AC-SM-7).
 *
 * NEVER pushed to the server in this state (CD-5 / OQ-C6).
 *
 * M2 divergence: NO `sessionStartMonotonicMs` field (kick-count has one for
 * its monotonic duration derivation) — duration is re-derived from
 * `startedAt` (wall-clock) on every render, never from a frozen/monotonic
 * counter, so there is nothing monotonic to persist here.
 *
 * On finalize: localDraftId becomes the id of the ContractionEventRecord.
 * On cancel: crypto-shred the draft (clearDraft()) — no row, no egress.
 */
export interface ContractionDraft {
  /** UUIDv4 — becomes id of the completed ContractionEventRecord on finalize. */
  localDraftId: string;
  /** Floating-civil draft start "YYYY-MM-DDTHH:mm" (CT-1). Re-derive elapsed from this. */
  startedAt: string;
  /**
   * Gestational week derived at draft start via canonical algorithm (CT-1).
   * Snapshot — remains fixed even if the profile changes during the timer.
   */
  gestationalWeekAtStart: number | null;
  /** Optional note (plaintext on-device — encrypted before push, mirrors kick-count K-7). */
  note?: string | null;
}

// ─── SyncChangeSet extension for contractionEvents ────────────────────────────

/**
 * ContractionEvents sync change-set bucket.
 *
 * Create-only union (mirror kick-count D2/D3, and confirmed by contract #127 —
 * NO wire `status`, so nothing to terminal-status-guard): only finalized
 * events ever exist locally; in_progress/cancelled must NEVER appear in
 * created[] or updated[].
 *
 * deleted[] carries bare uuids (tombstone-wins, unconditional).
 */
export interface ContractionSyncChanges {
  created: ContractionEventRecord[];
  updated: ContractionEventRecord[];
  deleted: string[];
}
