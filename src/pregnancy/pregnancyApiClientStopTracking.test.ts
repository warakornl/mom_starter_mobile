/**
 * pregnancyApiClientStopTracking.test.ts — TDD for the neutral canonical
 * stop-tracking verb (stop-pregnancy-tracking-change-spec.md §5.1, C-5 →
 * api-contract.md "Pregnancy-loss write path").
 *
 * POST /pregnancy-profile/stop-tracking — NO BODY, NO DATE (§4.2) → 200
 * lifecycle:'ended', loss_date always NULL server-side. Same
 * preconditions/order as the deprecated loss-event alias, minus any
 * date validation (there is no body to validate).
 */

import { createPregnancyClient } from './pregnancyApiClient';
import type { FetchFn } from '../auth/authApiClient';
import type { PregnancyProfile } from './types';

function makeProfile(overrides: Partial<PregnancyProfile> = {}): PregnancyProfile {
  return {
    id: 'uuid-server',
    version: 5,
    edd: '2026-12-01',
    eddBasis: 'due_date',
    lifecycle: 'pregnant',
    gestationalWeek: 20,
    gestationalDay: 0,
    daysRemaining: 148,
    progress: 0.5,
    currentStage: 'T2',
    deliveryWindowActive: false,
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-07-01T00:00:00Z',
    ...overrides,
  };
}

function makeFetch(status: number, body: unknown): { fetch: FetchFn; calls: Array<{ url: string; init: RequestInit }> } {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const fetch: FetchFn = async (url, init) => {
    calls.push({ url: String(url), init: (init ?? {}) as RequestInit });
    return {
      ok: status >= 200 && status < 300,
      status,
      statusText: 'Error',
      json: async () => body,
    } as Response;
  };
  return { fetch, calls };
}

describe('createPregnancyClient.stopTracking', () => {
  it('POSTs to /v1/pregnancy-profile/stop-tracking with Authorization + If-Match headers, NO X-Client-Date', async () => {
    const { fetch, calls } = makeFetch(200, makeProfile({ lifecycle: 'ended' }));
    const client = createPregnancyClient('https://api.test', fetch);

    const result = await client.stopTracking('token-abc', '5');

    expect(result.ok).toBe(true);
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe('https://api.test/v1/pregnancy-profile/stop-tracking');
    expect(calls[0].init.method).toBe('POST');
    const headers = calls[0].init.headers as Record<string, string>;
    expect(headers.Authorization).toBe('Bearer token-abc');
    expect(headers['If-Match']).toBe('"5"');
    // No date collected (§4.2) — no sanity-window header needed for this verb.
    expect(headers['X-Client-Date']).toBeUndefined();
  });

  it('sends an empty {} body — no date, no reason field (§4.2; mirrors reopenPregnancy convention)', async () => {
    const { fetch, calls } = makeFetch(200, makeProfile({ lifecycle: 'ended' }));
    const client = createPregnancyClient('https://api.test', fetch);

    await client.stopTracking('token-abc', '5');

    expect(JSON.parse(calls[0].init.body as string)).toEqual({});
  });

  it('sends Idempotency-Key when provided (AC-STOP-11)', async () => {
    const { fetch, calls } = makeFetch(200, makeProfile({ lifecycle: 'ended' }));
    const client = createPregnancyClient('https://api.test', fetch);

    await client.stopTracking('token-abc', '5', 'idem-key-123');

    const headers = calls[0].init.headers as Record<string, string>;
    expect(headers['Idempotency-Key']).toBe('idem-key-123');
  });

  it('200 success returns { ok: true, profile } with lifecycle ended', async () => {
    const profile = makeProfile({ lifecycle: 'ended' });
    const { fetch } = makeFetch(200, profile);
    const client = createPregnancyClient('https://api.test', fetch);

    const result = await client.stopTracking('token-abc', '5');
    expect(result).toEqual({ ok: true, profile });
  });

  it('409 returns currentProfile for adopt-on-conflict (mirrors recordLossEvent/reopen)', async () => {
    const current = makeProfile({ lifecycle: 'postpartum', version: 6 });
    const { fetch } = makeFetch(409, {
      code: 'invalid_lifecycle_state',
      message: 'postpartum',
      currentProfile: current,
    });
    const client = createPregnancyClient('https://api.test', fetch);

    const result = await client.stopTracking('token-abc', '5');
    expect(result.ok).toBe(false);
    if (!result.ok && 'currentProfile' in result) {
      expect(result.currentProfile).toEqual(current);
      expect(result.code).toBe('invalid_lifecycle_state');
    } else {
      throw new Error('expected 409 result');
    }
  });

  it('403 consent_required is surfaced', async () => {
    const { fetch } = makeFetch(403, { code: 'consent_required', message: 'general_health' });
    const client = createPregnancyClient('https://api.test', fetch);

    const result = await client.stopTracking('token-abc', '5');
    expect(result.ok).toBe(false);
    if (!result.ok && result.status === 403) {
      expect(result.code).toBe('consent_required');
    } else {
      throw new Error('expected 403 result');
    }
  });

  it('428 precondition_required when If-Match missing is surfaced by the server (client always sends it here)', async () => {
    const { fetch } = makeFetch(428, { code: 'precondition_required' });
    const client = createPregnancyClient('https://api.test', fetch);

    const result = await client.stopTracking('token-abc', '5');
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.status).toBe(428);
    }
  });
});
