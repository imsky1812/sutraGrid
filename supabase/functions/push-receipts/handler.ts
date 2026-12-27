// Check Expo for the fate of pushes we have already sent.
//
// The send path (notify) records a ticket id per push. A quarter-hour later
// this asks Expo's getReceipts endpoint what became of each: delivered, or
// dropped by FCM with a reason. It marks each row and forgets any device Expo
// now reports as unregistered.
//
// It needs no input - it finds the pending tickets itself - so it is safe to
// fire from a schedule. Like the other functions it has no Deno globals, so it
// is unit tested under Node; index.ts is the wiring.

export type Deps = {
  supabaseUrl: string;
  /** The service-role key: the receipt functions are closed to everyone else. */
  serviceKey: string;
  /** Expo's getReceipts endpoint. */
  receiptsUrl: string;
  /**
   * The internal secret the scheduler/database sends as the Bearer (NOT the
   * anon key). verify_jwt is off for this function (supabase/config.toml) so the
   * non-JWT secret is not rejected by the platform; the handler checks it and
   * fails closed when it is unset.
   */
  internalSecret?: string;
  fetchImpl: typeof fetch;
};

/** Length-aware constant-time comparison, so a wrong secret leaks no timing. */
export function secretsMatch(a: string, b: string): boolean {
  if (a.length === 0 || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** The Bearer token on the request, or '' if there is none. */
export function bearerOf(req: Request): string {
  return (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '');
}

export const DEFAULT_RECEIPTS_URL = 'https://exp.host/--/api/v2/push/getReceipts';

/** Expo accepts at most this many ticket ids in one getReceipts call. */
export const BATCH = 1000;

type Receipt = { status: 'ok' | 'error'; message?: string; details?: { error?: string } };

async function rpc<T>(deps: Deps, name: string, args: unknown): Promise<T> {
  const response = await deps.fetchImpl(`${deps.supabaseUrl}/rest/v1/rpc/${name}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      apikey: deps.serviceKey,
      Authorization: `Bearer ${deps.serviceKey}`,
    },
    body: JSON.stringify(args),
  });
  if (!response.ok) {
    throw new Error(`${name} failed: ${response.status} ${await response.text().catch(() => '')}`);
  }
  return (await response.json()) as T;
}

function json(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

/**
 * One result per ticket, in the shape apply_push_receipts expects. An "ok"
 * receipt is a delivery; anything else keeps Expo's error code so the console
 * can say why it failed.
 */
export function resultsFrom(data: Record<string, Receipt>): { ticket_id: string; status: string; error: string | null }[] {
  return Object.entries(data).map(([ticket_id, r]) => ({
    ticket_id,
    status: r.status === 'ok' ? 'ok' : 'error',
    error: r.status === 'ok' ? null : (r.details?.error ?? r.message ?? 'unknown'),
  }));
}

export async function handler(req: Request, deps: Deps): Promise<Response> {
  if (!deps.internalSecret) {
    console.error('[push-receipts] refusing: SUTRA_INTERNAL_SECRET is not set.');
    return json({ error: 'Not configured.' }, 503);
  }
  if (!secretsMatch(bearerOf(req), deps.internalSecret)) {
    return json({ error: 'Unauthorized.' }, 401);
  }

  let pending: { ticket_id: string }[];
  try {
    pending = await rpc<{ ticket_id: string }[]>(deps, 'pending_push_tickets', {
      p_older_than_seconds: 900,
      p_limit: BATCH,
    });
  } catch (e) {
    console.error('[push-receipts] could not list pending tickets:', (e as Error).message);
    return json({ error: 'Could not list pending tickets.' }, 502);
  }

  const ids = pending.map((p) => p.ticket_id);
  if (ids.length === 0) {
    return json({ checked: 0, delivered: 0, failed: 0 }, 200);
  }

  let data: Record<string, Receipt>;
  try {
    const response = await deps.fetchImpl(deps.receiptsUrl, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ ids }),
    });
    if (!response.ok) {
      // A transient failure is fine: the rows stay pending and the next run
      // tries again.
      console.error('[push-receipts] Expo answered', response.status);
      return json({ error: `Receipts service answered ${response.status}`, checked: 0 }, 502);
    }
    const payload = (await response.json()) as { data?: Record<string, Receipt>; errors?: unknown };
    data = payload.data ?? {};
  } catch (e) {
    console.error('[push-receipts] receipts request failed:', (e as Error).message);
    return json({ error: 'Receipts request failed.', checked: 0 }, 502);
  }

  const results = resultsFrom(data);
  const delivered = results.filter((r) => r.status === 'ok').length;
  const failed = results.length - delivered;

  try {
    await rpc(deps, 'apply_push_receipts', { p_results: results });
  } catch (e) {
    console.error('[push-receipts] could not apply receipts:', (e as Error).message);
    return json({ error: 'Could not apply receipts.' }, 502);
  }

  return json({ checked: results.length, delivered, failed }, 200);
}
