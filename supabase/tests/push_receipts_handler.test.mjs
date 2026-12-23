// The function that checks Expo for the fate of pushes already sent.
//
// It takes no input: it finds the pending tickets itself, asks Expo about them,
// and applies what comes back. The rules that matter: nothing pending means no
// call to Expo; an "ok" receipt is a delivery and anything else a failure with
// its reason; a transient Expo failure leaves the rows pending for next time.

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import { handler, resultsFrom, DEFAULT_RECEIPTS_URL } from '../functions/push-receipts/handler.ts';

const RECEIPTS_URL = 'https://push.example.com/getReceipts';
const SECRET = 'test-internal-secret';
const post = (secret = SECRET) =>
  new Request('http://localhost/push-receipts', {
    method: 'POST',
    headers: { Authorization: `Bearer ${secret}` },
    body: '{}',
  });
const ok = (payload) => new Response(JSON.stringify(payload), { status: 200 });

/** Fakes the two RPCs and Expo's getReceipts endpoint, recording every call. */
function fake({ pending = [], receipts = null } = {}) {
  const calls = { pending: [], expo: [], apply: [] };
  const fetchImpl = async (url, init) => {
    const body = init.body ? JSON.parse(init.body) : null;
    if (url.endsWith('/rpc/pending_push_tickets')) {
      calls.pending.push(body);
      return ok(pending.map((ticket_id) => ({ ticket_id })));
    }
    if (url.endsWith('/rpc/apply_push_receipts')) {
      calls.apply.push(body);
      return ok(body.p_results.length);
    }
    calls.expo.push(body);
    if (receipts) return receipts(body);
    return ok({ data: {} });
  };
  return {
    calls,
    deps: {
      supabaseUrl: 'https://db.example.com',
      serviceKey: 'service-key',
      receiptsUrl: RECEIPTS_URL,
      internalSecret: SECRET,
      fetchImpl,
    },
  };
}

test('refuses a request with no or wrong bearer', async () => {
  const { deps, calls } = fake({ pending: ['t1'] });
  assert.equal((await handler(post(''), deps)).status, 401);
  assert.equal((await handler(post('nope'), deps)).status, 401);
  assert.equal(calls.pending.length, 0);
});

test('fails closed when no internal secret is configured', async () => {
  const { deps, calls } = fake({ pending: ['t1'] });
  delete deps.internalSecret;
  assert.equal((await handler(post(), deps)).status, 503);
  assert.equal(calls.pending.length, 0);
});

test('with nothing pending, it never calls Expo', async () => {
  const { deps, calls } = fake({ pending: [] });
  const res = await handler(post(), deps);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { checked: 0, delivered: 0, failed: 0 });
  assert.equal(calls.expo.length, 0);
  assert.equal(calls.apply.length, 0);
});

test('asks Expo about the pending tickets and applies what comes back', async () => {
  const { deps, calls } = fake({
    pending: ['t1', 't2', 't3'],
    receipts: () =>
      ok({
        data: {
          t1: { status: 'ok' },
          t2: { status: 'error', message: 'rate', details: { error: 'MessageRateExceeded' } },
          t3: { status: 'error', details: { error: 'DeviceNotRegistered' } },
        },
      }),
  });
  const res = await handler(post(), deps);
  const body = await res.json();
  assert.equal(res.status, 200);
  assert.deepEqual(calls.expo[0], { ids: ['t1', 't2', 't3'] });
  assert.equal(body.checked, 3);
  assert.equal(body.delivered, 1);
  assert.equal(body.failed, 2);
  assert.deepEqual(calls.apply[0].p_results, [
    { ticket_id: 't1', status: 'ok', error: null },
    { ticket_id: 't2', status: 'error', error: 'MessageRateExceeded' },
    { ticket_id: 't3', status: 'error', error: 'DeviceNotRegistered' },
  ]);
});

// A 5xx or a network blip must not settle anything: the rows stay pending and
// the next scheduled run tries again.
test('a transient Expo failure leaves the tickets pending', async () => {
  const { deps, calls } = fake({
    pending: ['t1'],
    receipts: () => new Response('busy', { status: 503 }),
  });
  const res = await handler(post(), deps);
  assert.equal(res.status, 502);
  assert.equal(calls.apply.length, 0);
});

describe('resultsFrom', () => {
  test('an ok receipt is a delivery with no error', () => {
    assert.deepEqual(resultsFrom({ a: { status: 'ok' } }), [{ ticket_id: 'a', status: 'ok', error: null }]);
  });
  test('an error receipt keeps Expo’s code, or its message, or unknown', () => {
    assert.deepEqual(
      resultsFrom({
        a: { status: 'error', details: { error: 'MessageTooBig' } },
        b: { status: 'error', message: 'something' },
        c: { status: 'error' },
      }),
      [
        { ticket_id: 'a', status: 'error', error: 'MessageTooBig' },
        { ticket_id: 'b', status: 'error', error: 'something' },
        { ticket_id: 'c', status: 'error', error: 'unknown' },
      ],
    );
  });
});

test('the default receipts URL is Expo’s', () => {
  assert.equal(DEFAULT_RECEIPTS_URL, 'https://exp.host/--/api/v2/push/getReceipts');
});
