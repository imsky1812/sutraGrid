// "Handled" is shared: what one operator puts away is put away for all of them,
// so nobody attends to the same thing twice. Drivers have no part in it.

import { test, describe, before } from 'node:test';
import assert from 'node:assert/strict';
import { asUser, freshDb, rejects, seedUsers } from './harness.mjs';

const [OPERATOR, COLLEAGUE, DRIVER] = [1, 2, 3].map((n) => `00000000-0000-4000-8000-00000000000${n}`);

describe('attention_handled', () => {
  let db;
  let vehicle;
  before(async () => {
    db = await freshDb();
    await seedUsers(db, [{ id: OPERATOR, email: 'op@test' }, { id: COLLEAGUE, email: 'op2@test' }, { id: DRIVER, email: 'd@test' }]);
    await db.query('insert into public.operators (user_id) values ($1), ($2)', [OPERATOR, COLLEAGUE]);
    vehicle = (await db.query(
      `insert into public.vehicles (owner, vehicle_number, driver_name) values ($1, 'DL 01 AB 1234', 'D') returning id`, [DRIVER])).rows[0].id;
  });

  // What the console's upsert becomes.
  const mark = (upTo, by = null) => db.query(
    `insert into public.attention_handled (vehicle_id, up_to, handled_by) values ($1, ${upTo}, $2)
     on conflict (vehicle_id) do update set up_to = excluded.up_to
     returning up_to > now() as future, extract(epoch from now() - up_to)::int as age, handled_by`, [vehicle, by]);

  test('an operator marks a vehicle, under their own name whatever they send', () =>
    asUser(db, OPERATOR, async () => {
      const { rows } = await mark(`now() - interval '60 seconds'`, COLLEAGUE);
      assert.deepEqual(rows[0], { future: false, age: 60, handled_by: OPERATOR });
    }));

  test('it never moves back, so a slower console cannot undo a newer one', () =>
    asUser(db, OPERATOR, async () => {
      await mark(`now() - interval '60 seconds'`);
      assert.equal((await mark(`now() - interval '300 seconds'`)).rows[0].age, 60);
      assert.equal((await mark(`now() - interval '10 seconds'`)).rows[0].age, 10);
    }));

  // Otherwise one request could silence a vehicle for good.
  test('it cannot cover what has not happened yet', () =>
    asUser(db, OPERATOR, async () => {
      const { rows } = await mark(`now() + interval '1 year'`);
      assert.deepEqual([rows[0].future, rows[0].age], [false, 0]);
    }));

  test('it can be undone', () =>
    asUser(db, OPERATOR, async () => {
      await mark('now()');
      const gone = await db.query('delete from public.attention_handled where vehicle_id = $1 returning 1', [vehicle]);
      assert.equal(gone.rows.length, 1);
    }));

  test('another operator sees it; the driver of that vehicle does not', async () => {
    // Outside asUser, so it is kept; the last test left an empty sign-in behind.
    await db.query(`select set_config('request.jwt.claims', '{}', false)`);
    await mark('now()');
    const seen = () => db.query('select vehicle_id from public.attention_handled').then((r) => r.rows.length);
    assert.equal(await asUser(db, COLLEAGUE, seen), 1);
    assert.equal(await asUser(db, DRIVER, seen), 0);
    await db.query('delete from public.attention_handled');
  });

  test('a driver cannot put away their own rule breaks', () =>
    asUser(db, DRIVER, () => rejects(() => mark('now()'), { code: '42501' })));

  test('a visitor who is not signed in has no access at all', async () => {
    const { rows } = await db.query(`select has_table_privilege('anon', 'public.attention_handled', 'select, insert, update, delete') as any`);
    assert.equal(rows[0].any, false);
  });
});
