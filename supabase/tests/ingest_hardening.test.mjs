// Ingest-hardening tests for migration 20261213000027:
//   * the alert_receipts applies-to check (audit finding E2), and
//   * the vehicle_positions plausibility flag (impossible-jump detection).
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, seedUsers, asUser, rejects } from './harness.mjs';

const DRIVER_A = '11111111-1111-1111-1111-111111111111';
const DRIVER_B = '22222222-2222-2222-2222-222222222222';
const OPERATOR = '99999999-9999-9999-9999-999999999999';
const VEHICLE_A = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const VEHICLE_B = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';

async function setup() {
  const db = await freshDb();
  await seedUsers(db, [
    { id: DRIVER_A, email: 'driver.a@example.com' },
    { id: DRIVER_B, email: 'driver.b@example.com' },
    { id: OPERATOR, email: 'operator@example.com' },
  ]);
  await db.query(
    `insert into public.vehicles (id, owner, vehicle_number, driver_name)
     values ($1, $2, 'KA-03-AB-1234', 'Driver A'), ($3, $4, 'KA-03-CD-5678', 'Driver B')`,
    [VEHICLE_A, DRIVER_A, VEHICLE_B, DRIVER_B],
  );
  return db;
}

// Insert an alert as the owner connection (bypasses RLS); returns its id.
async function makeAlert(db, vehicleId) {
  const { rows } = await db.query(
    `insert into public.alerts (created_by, vehicle_id, message)
     values ($1, $2, 'test') returning id`,
    [OPERATOR, vehicleId],
  );
  return rows[0].id;
}

// --- E2: receipt applies-to check -----------------------------------------

test('a driver can acknowledge an alert addressed to their own vehicle', async () => {
  const db = await setup();
  const alertId = await makeAlert(db, VEHICLE_A);
  await asUser(db, DRIVER_A, async () => {
    await db.query(
      `insert into public.alert_receipts (alert_id, vehicle_id) values ($1, $2)`,
      [alertId, VEHICLE_A],
    );
    const { rows } = await db.query(
      `select count(*)::int as n from public.alert_receipts where alert_id = $1`,
      [alertId],
    );
    assert.equal(rows[0].n, 1);
  });
});

test('a driver can acknowledge a broadcast alert', async () => {
  const db = await setup();
  const alertId = await makeAlert(db, null);
  await asUser(db, DRIVER_A, async () => {
    await db.query(
      `insert into public.alert_receipts (alert_id, vehicle_id) values ($1, $2)`,
      [alertId, VEHICLE_A],
    );
    const { rows } = await db.query(
      `select count(*)::int as n from public.alert_receipts where alert_id = $1`,
      [alertId],
    );
    assert.equal(rows[0].n, 1);
  });
});

test('a driver cannot forge a receipt for an alert not addressed to their vehicle', async () => {
  const db = await setup();
  // Alert addressed to vehicle B. Driver A owns only vehicle A.
  const alertId = await makeAlert(db, VEHICLE_B);
  await asUser(db, DRIVER_A, async () => {
    // Receipt against A (which A owns) for an alert that applies to B: the
    // owner check passes but the applies-to check rejects it.
    await rejects(
      () =>
        db.query(
          `insert into public.alert_receipts (alert_id, vehicle_id) values ($1, $2)`,
          [alertId, VEHICLE_A],
        ),
      { code: '42501' },
    );
  });
});

// --- Plausibility flag ------------------------------------------------------

// Seed a prior fix with a backdated server timestamp, as the trusted connection
// (the server-time stamp leaves trusted writers alone), so the next client
// upsert has a realistic time gap to compute an implied speed against.
async function seedPriorFix(db, vehicleId, { secondsAgo = 10 } = {}) {
  await db.query(
    `insert into public.vehicle_positions (vehicle_id, lat, lng, speed, heading, updated_at)
     values ($1, 12.9716, 77.5946, 20, 90, now() - ($2 || ' seconds')::interval)`,
    [vehicleId, String(secondsAgo)],
  );
}

async function upsert(db, vehicleId, lat, lng) {
  return db.query(
    `insert into public.vehicle_positions (vehicle_id, lat, lng, speed, heading)
     values ($1, $2, $3, 20, 90)
     on conflict (vehicle_id) do update set
       lat = excluded.lat, lng = excluded.lng`,
    [vehicleId, lat, lng],
  );
}

async function implausibleOf(db, vehicleId) {
  const { rows } = await db.query(
    `select implausible from public.vehicle_positions where vehicle_id = $1`,
    [vehicleId],
  );
  return rows[0].implausible;
}

test('a physically impossible jump from a client is flagged', async () => {
  const db = await setup();
  await seedPriorFix(db, VEHICLE_A); // at 12.9716, 10 s ago
  await asUser(db, DRIVER_A, async () => {
    // +1.0 deg latitude is ~110 km; over ~10 s that is ~11 km/s, impossible.
    await upsert(db, VEHICLE_A, 13.9716, 77.5946);
    assert.equal(await implausibleOf(db, VEHICLE_A), true);
  });
});

test('a normal move from a client is not flagged', async () => {
  const db = await setup();
  await seedPriorFix(db, VEHICLE_A);
  await asUser(db, DRIVER_A, async () => {
    // +0.001 deg latitude is ~110 m; over ~10 s that is ~11 m/s, fine.
    await upsert(db, VEHICLE_A, 12.9726, 77.5946);
    assert.equal(await implausibleOf(db, VEHICLE_A), false);
  });
});

test('a first fix is never flagged (nothing to compare against)', async () => {
  const db = await setup();
  await asUser(db, DRIVER_A, async () => {
    await upsert(db, VEHICLE_A, 12.9716, 77.5946);
    assert.equal(await implausibleOf(db, VEHICLE_A), false);
  });
});

test('a trusted writer is not second-guessed by the plausibility check', async () => {
  const db = await setup();
  await seedPriorFix(db, VEHICLE_A);
  // Same impossible jump, but as the trusted connection (current_user = postgres).
  await upsert(db, VEHICLE_A, 13.9716, 77.5946);
  assert.equal(await implausibleOf(db, VEHICLE_A), false);
});
