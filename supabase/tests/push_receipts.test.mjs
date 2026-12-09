// Push delivery receipts: recording tickets, checking them, and who may read.
//
// The rules that matter: tickets are recorded pending and never twice; only
// tickets old enough to have a receipt are offered to the poller; applying a
// receipt marks the push delivered or failed and forgets a device Expo reports
// as unregistered; an operator sees every push's fate, a driver only their own
// device's; and nothing a phone can call writes any of it.

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, seedUsers, asUser, rejects } from './harness.mjs';

const ME = '11111111-1111-1111-1111-111111111111';
const OTHER = '22222222-2222-2222-2222-222222222222';
const OPS = '33333333-3333-3333-3333-333333333333';
const CAR = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const THEIRS = 'cccccccc-cccc-cccc-cccc-cccccccccccc';

const token = (n) => `ExponentPushToken[device${String(n).padStart(12, '0')}]`;

async function setup() {
  const db = await freshDb();
  await seedUsers(db, [
    { id: ME, email: 'me@x.com' },
    { id: OTHER, email: 'other@x.com' },
    { id: OPS, email: 'ops@x.com' },
  ]);
  await db.query(
    `insert into public.vehicles (id, owner, vehicle_number, driver_name) values
       ($1, $2, 'DL 01 AA 0001', 'Me'),
       ($3, $4, 'DL 02 BB 0003', 'Other')`,
    [CAR, ME, THEIRS, OTHER],
  );
  await db.query(`insert into public.operators (user_id) values ($1)`, [OPS]);
  // One device each, and one alert to push.
  await asUser(db, ME, async () => {
    await db.query(`select public.register_push_token($1, $2, 'android')`, [token(1), CAR]);
    await db.exec('commit; begin');
  });
  await asUser(db, OTHER, async () => {
    await db.query(`select public.register_push_token($1, $2, 'android')`, [token(3), THEIRS]);
    await db.exec('commit; begin');
  });
  const alertId = (
    await db.query(
      `insert into public.alerts (created_by, vehicle_id, category, severity, message, expires_at)
       values ($1, $2, 'MESSAGE', 'WARNING', 'Test alert', now() + interval '10 minutes') returning id`,
      [OPS, CAR],
    )
  ).rows[0].id;
  return { db, alertId };
}

const record = (db, rows) =>
  db.query(`select public.record_push_tickets($1::jsonb) as n`, [JSON.stringify(rows)]);
const apply = (db, rows) =>
  db.query(`select public.apply_push_receipts($1::jsonb) as n`, [JSON.stringify(rows)]);
const pending = async (db, olderThan = 900, limit = 1000) =>
  (await db.query(`select ticket_id from public.pending_push_tickets($1, $2) order by ticket_id`, [olderThan, limit])).rows.map((r) => r.ticket_id);
const receipts = async (db) =>
  (await db.query(`select ticket_id, status, error from public.push_receipts order by ticket_id`)).rows;

describe('recording tickets', () => {
  test('records a ticket pending, once', async () => {
    const { db, alertId } = await setup();
    const { rows } = await record(db, [{ ticket_id: 't1', alert_id: Number(alertId), token: token(1) }]);
    assert.equal(rows[0].n, 1);
    assert.deepEqual(await receipts(db), [{ ticket_id: 't1', status: 'pending', error: null }]);

    // A replayed send records the same ticket id again as nothing.
    const again = await record(db, [{ ticket_id: 't1', alert_id: Number(alertId), token: token(1) }]);
    assert.equal(again.rows[0].n, 0);
    assert.equal((await receipts(db)).length, 1);
  });

  test('a ticket for a deleted alert goes with it', async () => {
    const { db, alertId } = await setup();
    await record(db, [{ ticket_id: 't1', alert_id: Number(alertId), token: token(1) }]);
    await db.query(`delete from public.alerts where id = $1`, [alertId]);
    assert.equal((await receipts(db)).length, 0);
  });
});

describe('finding tickets to check', () => {
  // Expo asks senders to wait before the first check, so a just-sent ticket is
  // left alone and only an aged one is offered.
  test('offers only tickets old enough to have a receipt', async () => {
    const { db, alertId } = await setup();
    await record(db, [{ ticket_id: 'fresh', alert_id: Number(alertId), token: token(1) }]);
    await db.query(
      `insert into public.push_receipts (ticket_id, alert_id, token, created_at)
       values ('old', $1, $2, now() - interval '20 minutes')`,
      [alertId, token(1)],
    );
    assert.deepEqual(await pending(db, 900), ['old']);
    // With no wait, both are due.
    assert.deepEqual(await pending(db, 0), ['fresh', 'old']);
  });

  test('a delivered or failed ticket is never offered again', async () => {
    const { db, alertId } = await setup();
    await db.query(
      `insert into public.push_receipts (ticket_id, alert_id, token, status, created_at)
       values ('done', $1, $2, 'delivered', now() - interval '20 minutes')`,
      [alertId, token(1)],
    );
    assert.deepEqual(await pending(db, 0), []);
  });
});

describe('applying receipts', () => {
  test('marks a push delivered', async () => {
    const { db, alertId } = await setup();
    await record(db, [{ ticket_id: 't1', alert_id: Number(alertId), token: token(1) }]);
    const { rows } = await apply(db, [{ ticket_id: 't1', status: 'ok', error: null }]);
    assert.equal(rows[0].n, 1);
    assert.deepEqual(await receipts(db), [{ ticket_id: 't1', status: 'delivered', error: null }]);
  });

  test('marks a push failed and keeps the reason', async () => {
    const { db, alertId } = await setup();
    await record(db, [{ ticket_id: 't1', alert_id: Number(alertId), token: token(1) }]);
    await apply(db, [{ ticket_id: 't1', status: 'error', error: 'MessageRateExceeded' }]);
    assert.deepEqual(await receipts(db), [{ ticket_id: 't1', status: 'failed', error: 'MessageRateExceeded' }]);
  });

  // The same thing the send path does: a dead device stops being pushed to.
  test('a DeviceNotRegistered receipt forgets the device', async () => {
    const { db, alertId } = await setup();
    await record(db, [{ ticket_id: 't1', alert_id: Number(alertId), token: token(1) }]);
    await apply(db, [{ ticket_id: 't1', status: 'error', error: 'DeviceNotRegistered' }]);
    const left = (await db.query(`select token from public.device_tokens order by token`)).rows.map((r) => r.token);
    assert.deepEqual(left, [token(3)]);
  });

  // A token can move to another account between the failed push and the receipt
  // check. An old failure must not drop the new owner's live registration.
  test('a device re-registered after the failure is kept', async () => {
    const { db, alertId } = await setup();
    // A push sent to token(1) half an hour ago, which Expo now reports failed.
    await db.query(
      `insert into public.push_receipts (ticket_id, alert_id, token, created_at)
       values ('old', $1, $2, now() - interval '30 minutes')`,
      [alertId, token(1)],
    );
    // The phone later signs in as OTHER and re-registers the same token.
    await asUser(db, OTHER, async () => {
      await db.query(`select public.register_push_token($1, $2, 'android')`, [token(1), THEIRS]);
      await db.exec('commit; begin');
    });
    await apply(db, [{ ticket_id: 'old', status: 'error', error: 'DeviceNotRegistered' }]);
    const row = (await db.query(`select user_id from public.device_tokens where token = $1`, [token(1)])).rows;
    assert.equal(row.length, 1, 'the re-registered device is kept');
    assert.equal(row[0].user_id, OTHER, 'and belongs to its new owner');
  });

  test('a receipt for an already-settled ticket changes nothing', async () => {
    const { db, alertId } = await setup();
    await record(db, [{ ticket_id: 't1', alert_id: Number(alertId), token: token(1) }]);
    await apply(db, [{ ticket_id: 't1', status: 'ok', error: null }]);
    const { rows } = await apply(db, [{ ticket_id: 't1', status: 'error', error: 'MessageRateExceeded' }]);
    assert.equal(rows[0].n, 0);
    assert.deepEqual(await receipts(db), [{ ticket_id: 't1', status: 'delivered', error: null }]);
  });
});

describe('who may read', () => {
  async function withReceipts() {
    const { db, alertId } = await setup();
    await record(db, [
      { ticket_id: 'mine', alert_id: Number(alertId), token: token(1) },
      { ticket_id: 'theirs', alert_id: Number(alertId), token: token(3) },
    ]);
    return db;
  }

  test('an operator sees every push', async () => {
    const db = await withReceipts();
    await asUser(db, OPS, async () => {
      const seen = (await db.query(`select ticket_id from public.push_receipts order by ticket_id`)).rows.map((r) => r.ticket_id);
      assert.deepEqual(seen, ['mine', 'theirs']);
    });
  });

  test('a driver sees only pushes to their own device', async () => {
    const db = await withReceipts();
    await asUser(db, ME, async () => {
      const seen = (await db.query(`select ticket_id from public.push_receipts`)).rows.map((r) => r.ticket_id);
      assert.deepEqual(seen, ['mine']);
    });
  });

  test('a phone cannot write a receipt row directly', async () => {
    const db = await withReceipts();
    await asUser(db, ME, () =>
      rejects(() =>
        db.query(`insert into public.push_receipts (ticket_id, alert_id, token) values ('x', 1, $1)`, [token(1)]),
      ),
    );
  });
});

test('only the server can record, list or apply receipts', async () => {
  const { db } = await setup();
  const { rows } = await db.query(`
    select
      has_function_privilege('authenticated', 'public.record_push_tickets(jsonb)', 'execute') as record_auth,
      has_function_privilege('anon', 'public.record_push_tickets(jsonb)', 'execute') as record_anon,
      has_function_privilege('service_role', 'public.record_push_tickets(jsonb)', 'execute') as record_service,
      has_function_privilege('authenticated', 'public.pending_push_tickets(integer, integer)', 'execute') as pending_auth,
      has_function_privilege('service_role', 'public.pending_push_tickets(integer, integer)', 'execute') as pending_service,
      has_function_privilege('authenticated', 'public.apply_push_receipts(jsonb)', 'execute') as apply_auth,
      has_function_privilege('service_role', 'public.apply_push_receipts(jsonb)', 'execute') as apply_service,
      has_function_privilege('authenticated', 'public.request_push_receipt_check()', 'execute') as fire_auth
  `);
  assert.deepEqual(rows[0], {
    record_auth: false,
    record_anon: false,
    record_service: true,
    pending_auth: false,
    pending_service: true,
    apply_auth: false,
    apply_service: true,
    fire_auth: false,
  });
});
