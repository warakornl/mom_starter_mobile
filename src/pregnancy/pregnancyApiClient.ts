/**
 * Pregnancy-profile API client — pure TypeScript, fully injectable fetch.
 *
 * Implements GET/PUT /v1/pregnancy-profile from api-contract.md §"Endpoints":
 *   GET /pregnancy-profile  → PregnancyProfile or 404 (no profile yet)
 *   PUT /pregnancy-profile  → 201 (created) or 200 (updated) PregnancyProfile
 *
 * Design mirrors authApiClient.ts:
 * - `createPregnancyClient(baseUrl, fetchFn?)` returns a plain object of async
 *   functions — no classes, no global state, injectable for testing.
 * - Every function returns a typed discriminated union (`ok: true | false`).
 * - Error codes surfaced at the top level (no `.problem.code` nesting).
 *
 * Contract obligations (api-contract.md §"Gestational-age"):
 * - `X-Client-Date: YYYY-MM-DD` MUST be sent on every PUT (bakes the civil
 *   date into the stored edd when eddBasis=current_week; UTC fallback risks
 *   ±1-day drift).
 * - `X-Client-Date` is optional on GET (advisory only — the server snapshot
 *   is overridden by the client's own local computation anyway).
 * - `Authorization: Bearer <accessToken>` MUST be sent on both GET and PUT.
 * - PUT on an existing profile MUST send `If-Match: "<version>"` (missing → 428).
 *
 * Security:
 * - NEVER log the accessToken.
 * - The edd field is a civil date (not sensitive in isolation), but follows
 *   the general principle of not logging request bodies.
 */

import type { FetchFn } from '../auth/authApiClient';
import type {
  PregnancyProfileInput,
  BirthEventInput,
  LossEventInput,
  PregnancyProfile,
  GetProfileResult,
  PutProfileResult,
  RecordBirthEventResult,
  RecordLossEventResult,
  ReopenResult,
  PregnancyApiError,
} from './types';

// ─── Internal helpers ─────────────────────────────────────────────────────────

interface Problem {
  code: string;
  message: string;
  details?: string;
}

function makeError(status: number, problem: Problem): PregnancyApiError {
  return {
    ok: false,
    status,
    code: problem.code,
    message: problem.message,
  };
}

async function parseError(res: Response): Promise<Problem> {
  try {
    const body = (await res.json()) as Partial<Problem>;
    return {
      code: body.code ?? 'unknown_error',
      message: body.message ?? res.statusText,
      details: body.details,
    };
  } catch {
    return { code: 'unknown_error', message: res.statusText };
  }
}

// ─── Factory ─────────────────────────────────────────────────────────────────

/**
 * Creates a pregnancy-profile API client bound to a base URL and fetch impl.
 *
 * @param baseUrl - e.g. `"https://api.example.com"` (no trailing slash)
 * @param fetchFn - defaults to global `fetch`; inject a mock in tests
 */
export function createPregnancyClient(baseUrl: string, fetchFn: FetchFn = fetch) {
  return {
    /**
     * GET /v1/pregnancy-profile → PregnancyProfile or 404.
     *
     * 200 — profile exists; returns the full PregnancyProfile including the
     *       derived snapshot (advisory; client recomputes locally from edd).
     * 404 `not_found` — no profile yet → navigate user to ProfileSetup.
     * 401 — access token invalid/expired → re-auth flow.
     * 403 `consent_required` — consent gate (should not happen for GET per
     *     api-contract, included for defensive error handling).
     *
     * `clientDate` (optional, YYYY-MM-DD): the device's local civil date.
     * Sent as `X-Client-Date` header.  Advisory on GET; the client will
     * recompute the derived values locally anyway.
     *
     * NEVER log accessToken.
     */
    async getProfile(
      accessToken: string,
      clientDate?: string,
    ): Promise<GetProfileResult> {
      const headers: Record<string, string> = {
        Authorization: `Bearer ${accessToken}`,
      };
      if (clientDate) {
        headers['X-Client-Date'] = clientDate;
      }

      const res = await fetchFn(`${baseUrl}/v1/pregnancy-profile`, {
        method: 'GET',
        headers,
      });

      if (res.ok) {
        const profile = (await res.json()) as PregnancyProfile;
        return { ok: true, profile };
      }

      const problem = await parseError(res);

      if (res.status === 404) {
        return { ok: false, status: 404, code: 'not_found', message: problem.message };
      }

      return makeError(res.status, problem);
    },

    /**
     * PUT /v1/pregnancy-profile → 201 (created) or 200 (updated).
     *
     * Exactly one of `req.edd` or `req.currentWeek` must be present (XOR).
     *
     * Headers REQUIRED by contract:
     *   Authorization: Bearer <accessToken>
     *   X-Client-Date: <clientDate>  — MANDATORY on every PUT (bakes civil today
     *     into the stored edd when eddBasis=current_week; UTC fallback risks
     *     ±1-day drift — api-contract §"Gestational-age").
     *
     * `ifMatch` (optional):
     *   Pass the `version` from the last-pulled profile as the `If-Match` value.
     *   Required when a profile already exists (missing → 428 Precondition Required).
     *   Omit only on first-time creation (when GET returned 404).
     *
     * Status codes:
     *   201 — first creation
     *   200 — update
     *   403 `consent_required (general_health)` — PDPA gate
     *   409 — optimistic-concurrency mismatch (another device changed it first)
     *   422 — validation error (EDD outside plausibility window, XOR violated)
     *   428 — If-Match header missing on an update
     *
     * NEVER log accessToken.
     */
    async putProfile(
      req: PregnancyProfileInput,
      accessToken: string,
      ifMatch?: string,
      clientDate?: string,
    ): Promise<PutProfileResult> {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${accessToken}`,
      };

      // Client MUST send X-Client-Date on every PUT (api-contract §"Gestational-age").
      if (clientDate) {
        headers['X-Client-Date'] = clientDate;
      }

      // Send If-Match when updating an existing profile (api-contract B2).
      if (ifMatch !== undefined) {
        headers['If-Match'] = `"${ifMatch}"`;
      }

      const res = await fetchFn(`${baseUrl}/v1/pregnancy-profile`, {
        method: 'PUT',
        headers,
        body: JSON.stringify(req),
      });

      if (res.ok) {
        const profile = (await res.json()) as PregnancyProfile;
        const created = res.status === 201;
        return { ok: true, profile, created };
      }

      // G-4: parse 409 body to expose currentProfile for AC-10 conflict reload.
      // The server already returns the current authoritative profile in the 409 body
      // (PregnancyProfileController.java L102-103: e.getCurrentProfile()).
      // This is a mobile-internal addition — no wire-contract change required.
      if (res.status === 409) {
        let body: { code?: string; message?: string; currentProfile?: PregnancyProfile } = {};
        try {
          body = (await res.json()) as typeof body;
        } catch {
          // JSON parse failure is non-fatal — surface as bare 409 with null profile
        }
        return {
          ok: false,
          status: 409,
          code: body.code ?? 'stale_version',
          message: body.message ?? res.statusText,
          currentProfile: body.currentProfile ?? null,
        };
      }

      return makeError(res.status, await parseError(res));
    },

    /**
     * POST /v1/pregnancy-profile/birth-event → lifecycle: pregnant → postpartum.
     *
     * Records the birth event and returns the updated PregnancyProfile with
     * lifecycle === 'postpartum', currentStage === 'postpartum', and postpartum
     * snapshot fields (postpartumDays/Week/Day).  Gestational numeric fields
     * (gestationalWeek/Day/daysRemaining/progress) are null in the response.
     *
     * Headers REQUIRED by contract (api-contract §"Birth-event & postpartum"):
     *   Authorization: Bearer <accessToken>
     *   X-Client-Date: <clientDate>  — MUST send on every call; used to evaluate
     *     the `birthDate ≤ today` bound and to compute the postpartum snapshot.
     *     UTC fallback can false-reject a birth recorded just after local midnight
     *     in TH (UTC+7), so this is a client MUST, not optional.
     *   If-Match: "<version>"       — required (absent → 428 Precondition Required).
     *     Pass the `version` from the last-pulled profile.
     *
     * Idempotency (OQ-12/PP6):
     *   If the profile is already postpartum AND submitted birthDate equals the
     *   stored birthDate → server returns 200 with current record, version not bumped.
     *   A queued offline retry or a second device recording the same birth is safe.
     *
     * Status codes:
     *   200 — success (or idempotent no-op)
     *   404 — no profile exists yet
     *   403 `consent_required (general_health)` — PDPA gate
     *   409 — optimistic-concurrency mismatch (another device changed it first)
     *   422 — validation: birthDate > today OR birthDate < edd − 126 days
     *   428 — If-Match header absent
     *
     * Security: NEVER log accessToken, deliveryType, or birthNote.
     * deliveryType and birthNote are client-encrypted fields (AES-GCM, TODO);
     * do NOT add logging for these values.
     *
     * @param input       BirthEventInput { birthDate, deliveryType?, birthNote? }
     * @param accessToken Bearer JWT — never logged.
     * @param ifMatch     Profile version string (from PregnancyProfile.version).
     * @param clientDate  YYYY-MM-DD device-local civil date (X-Client-Date MUST).
     */
    async recordBirthEvent(
      input: BirthEventInput,
      accessToken: string,
      ifMatch: string,
      clientDate: string,
    ): Promise<RecordBirthEventResult> {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${accessToken}`,
        // X-Client-Date MUST per contract (api-contract §"Birth-event & postpartum"):
        // used to validate birthDate ≤ today and compute postpartum snapshot.
        // UTC fallback risks a false 422 for births just after local midnight in TH.
        'X-Client-Date': clientDate,
        // If-Match required per contract B2 (absent → 428 Precondition Required).
        'If-Match': `"${ifMatch}"`,
      };

      const res = await fetchFn(`${baseUrl}/v1/pregnancy-profile/birth-event`, {
        method: 'POST',
        headers,
        body: JSON.stringify(input),
      });

      if (res.ok) {
        const profile = (await res.json()) as PregnancyProfile;
        return { ok: true, profile };
      }

      return makeError(res.status, await parseError(res));
    },

    /**
     * POST /v1/pregnancy-profile/loss-event → lifecycle: pregnant → ended.
     *
     * LOSS-INV-1: the ONLY pregnant → ended writer. api-contract.md L604 /
     * functional-spec §7.1-§7.3.
     *
     * Headers REQUIRED:
     *   Authorization: Bearer <accessToken>
     *   If-Match: "<version>" — required (absent server-side → 428; stale → 409).
     *   X-Client-Date: <clientDate> — evaluates the lossDate sanity window (§7.2).
     *
     * Body: LossEventInput { lossDate? } — OPTIONAL, omit for a dateless record
     * (LOSS-INV-11 — never mandatory; empty body is a full success).
     *
     * Idempotent (§7.6): already-ended + same lossDate → 200 no-op (no version
     * bump); already-ended + differing lossDate → corrects the date.
     *
     * Status codes: 200 success/no-op · 403 consent_required · 404 not_found ·
     * 409 version_conflict | invalid_lifecycle_state (+ currentProfile body,
     * mirrors G-4 — client adopts on conflict, §10.4) · 412 precondition_failed
     * (unparseable If-Match) · 422 validation_error (loss_date_range|malformed) ·
     * 428 precondition_required.
     *
     * NEVER log accessToken or the resolved lossDate beyond what the UI shows.
     */
    async recordLossEvent(
      input: LossEventInput,
      accessToken: string,
      ifMatch: string,
      clientDate: string,
    ): Promise<RecordLossEventResult> {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${accessToken}`,
        'X-Client-Date': clientDate,
        'If-Match': `"${ifMatch}"`,
      };

      const res = await fetchFn(`${baseUrl}/v1/pregnancy-profile/loss-event`, {
        method: 'POST',
        headers,
        body: JSON.stringify(input),
      });

      if (res.ok) {
        const profile = (await res.json()) as PregnancyProfile;
        return { ok: true, profile };
      }

      // Mirrors G-4 putProfile: 409 carries the current authoritative profile
      // so the caller can adopt-on-conflict / treat-intent-as-satisfied (§10.4).
      if (res.status === 409) {
        let body: { code?: string; message?: string; currentProfile?: PregnancyProfile } = {};
        try {
          body = (await res.json()) as typeof body;
        } catch {
          // non-fatal — surface as bare 409 with null profile
        }
        return {
          ok: false,
          status: 409,
          code: body.code ?? 'version_conflict',
          message: body.message ?? res.statusText,
          currentProfile: body.currentProfile ?? null,
        };
      }

      return makeError(res.status, await parseError(res));
    },

    /**
     * POST /v1/pregnancy-profile/reopen → lifecycle: ended → pregnant.
     *
     * LOSS-INV-1: the ONLY ended → pregnant writer. Always available, NOT a
     * timed undo (AC-4.3). No request body (server ignores any body sent).
     * api-contract.md L605 / functional-spec §7.4.
     *
     * Headers REQUIRED:
     *   Authorization: Bearer <accessToken>
     *   If-Match: "<version>" — required (absent server-side → 428; stale → 409).
     *
     * S4: server clears loss_date to NULL in the same transaction — nothing
     * for the client to send or track for that postcondition.
     *
     * Idempotent (§7.6): already-pregnant → 200 no-op (no version bump, no
     * re-activation sweep).
     *
     * Status codes: 200 success/no-op · 403 consent_required · 404 not_found ·
     * 409 version_conflict | invalid_lifecycle_state (+ currentProfile body,
     * client adopts on conflict, §10.4) · 412 precondition_failed (unparseable
     * If-Match) · 428 precondition_required.
     *
     * NEVER log accessToken.
     */
    async reopenPregnancy(
      accessToken: string,
      ifMatch: string,
    ): Promise<ReopenResult> {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${accessToken}`,
        'If-Match': `"${ifMatch}"`,
      };

      const res = await fetchFn(`${baseUrl}/v1/pregnancy-profile/reopen`, {
        method: 'POST',
        headers,
        body: JSON.stringify({}),
      });

      if (res.ok) {
        const profile = (await res.json()) as PregnancyProfile;
        return { ok: true, profile };
      }

      if (res.status === 409) {
        let body: { code?: string; message?: string; currentProfile?: PregnancyProfile } = {};
        try {
          body = (await res.json()) as typeof body;
        } catch {
          // non-fatal — surface as bare 409 with null profile
        }
        return {
          ok: false,
          status: 409,
          code: body.code ?? 'version_conflict',
          message: body.message ?? res.statusText,
          currentProfile: body.currentProfile ?? null,
        };
      }

      return makeError(res.status, await parseError(res));
    },

    /**
     * POST /v1/pregnancy-profile/stop-tracking → lifecycle: pregnant → ended.
     *
     * stop-pregnancy-tracking-change-spec.md §5.1 (C-5 → api-contract.md
     * "Pregnancy-loss write path"): the NEW canonical neutral verb —
     * `POST /pregnancy-profile/loss-event` (recordLossEvent above) is kept
     * as a DEPRECATED ALIAS routing to the identical backend handler; this
     * is the verb NEW client code should call.
     *
     * NO BODY, NO DATE, NO REASON (§4.2 data minimization) — sends `{}`,
     * same convention as reopenPregnancy. No `X-Client-Date` (there is no
     * date to sanity-check).
     *
     * Headers REQUIRED:
     *   Authorization: Bearer <accessToken>
     *   If-Match: "<version>" — required (absent → 428; stale → 409).
     *   Idempotency-Key: <key> — OPTIONAL param; when provided, sent so a
     *     retried call (e.g. after a network blip) is deduped server-side
     *     (AC-STOP-7/AC-STOP-11).
     *
     * Idempotent (§5.3): already-`ended` → 200 no-op (no version bump, no
     * re-sweep). Same error surface as recordLossEvent minus loss_date
     * validation (there is no body to validate).
     *
     * NEVER log accessToken.
     */
    async stopTracking(
      accessToken: string,
      ifMatch: string,
      idempotencyKey?: string,
    ): Promise<RecordLossEventResult> {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${accessToken}`,
        'If-Match': `"${ifMatch}"`,
      };
      if (idempotencyKey) {
        headers['Idempotency-Key'] = idempotencyKey;
      }

      const res = await fetchFn(`${baseUrl}/v1/pregnancy-profile/stop-tracking`, {
        method: 'POST',
        headers,
        body: JSON.stringify({}),
      });

      if (res.ok) {
        const profile = (await res.json()) as PregnancyProfile;
        return { ok: true, profile };
      }

      if (res.status === 409) {
        let body: { code?: string; message?: string; currentProfile?: PregnancyProfile } = {};
        try {
          body = (await res.json()) as typeof body;
        } catch {
          // non-fatal — surface as bare 409 with null profile
        }
        return {
          ok: false,
          status: 409,
          code: body.code ?? 'version_conflict',
          message: body.message ?? res.statusText,
          currentProfile: body.currentProfile ?? null,
        };
      }

      return makeError(res.status, await parseError(res));
    },
  };
}

/** The type of the object returned by `createPregnancyClient`. */
export type PregnancyClient = ReturnType<typeof createPregnancyClient>;
