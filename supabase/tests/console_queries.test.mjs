// The console is plain JavaScript with no build step, so a misspelled column
// would first be noticed by an operator looking at an empty list. The demo does
// not catch it either: its stand-in client accepts any name. So this reads the
// queries out of the console's own source and runs them on the real schema.

import { test, describe, before } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { asUser, freshDb, seedUsers } from './harness.mjs';

const ROOT = new URL('../../', import.meta.url);
const read = (path) => readFileSync(new URL(path, ROOT), 'utf8');
const OPERATOR = '00000000-0000-4000-8000-000000000001';

const sources = [
  'admin-dashboard/app.js',
  ...['admin-dashboard/js/', 'admin-dashboard/js/panels/'].flatMap((dir) =>
    readdirSync(new URL(dir, ROOT)).filter((f) => f.endsWith('.js')).map((f) => dir + f)),
];

const all = (text, pattern) => [...text.matchAll(pattern)].map((m) => m.slice(1));
const keysOf = (body) => all(body, /(?:^|[{,])\s*(\w+)\s*(?=[:,]|$)/g).flat();

/** [{ file, table, columns }], every column a query names, however it uses it. */
function queriesIn(file) {
  const text = read(file);
  const constants = new Map(all(text, /const ([A-Z_]+) = '([^']+)'/g));
  const found = text.split(/(?=\.from\(')/).slice(1).map((part) => {
    const chain = part.split(';')[0];
    const [, table] = chain.match(/^\.from\('(\w+)'/);
    const [, literal, name] = chain.match(/\.select\((?:'([^']+)'|([A-Z_]+))/) ?? [];
    return {
      file,
      table,
      columns: [
        ...(literal ?? constants.get(name) ?? '').split(',').map((c) => c.trim()).filter(Boolean),
        ...all(chain, /\.(?:eq|gte|lte|gt|lt|is|in|order)\('(\w+)'/g).flat(),
        ...all(chain, /\.(?:insert|upsert)\(\{([^}]*)\}/g).flatMap(([body]) => keysOf(body)),
      ],
    };
  });
  // corridors.js asks for each part of a corridor through one helper.
  const parts = all(text, /\brows\('(\w+)', '([^']+)'(?:, '(\w+)')?\)/g).map(([table, columns, order]) => ({
    file, table, columns: [...columns.split(',').map((c) => c.trim()), 'corridor_id', ...(order ? [order] : [])],
  }));
  return [...found, ...parts];
}

describe('what the console asks the database', () => {
  let db;
  before(async () => {
    db = await freshDb();
    await seedUsers(db, [{ id: OPERATOR, email: 'op@test' }]);
    await db.query('insert into public.operators (user_id) values ($1)', [OPERATOR]);
  });

  const queries = sources.flatMap(queriesIn);

  test('the queries were found', () => {
    assert.deepEqual([...new Set(queries.map((q) => q.table))].sort(), [
      'alert_receipts', 'alerts', 'attention_handled', 'corridor_route_points', 'corridor_signals', 'corridor_warnings', 'corridors',
      'emergency_grants', 'events', 'operators', 'position_history', 'signal_commands',
      'vehicle_positions', 'vehicles', 'violations', 'zones',
    ]);
    assert.ok(queries.find((q) => q.table === 'alerts' && q.columns.includes('severity')));
  });

  test('every table and column exists, and an operator may read it', async () => {
    const wrong = [];
    for (const { file, table, columns } of queries) {
      const list = columns.length ? columns.join(', ') : '*';
      await asUser(db, OPERATOR, () => db.query(`select ${list} from public.${table} limit 0`))
        .catch((e) => wrong.push(`${file}, ${table}: ${e.message}`));
    }
    assert.deepEqual(wrong, []);
  });

  // Asking for more is not an error: the answer is just cut short, and the
  // rule-break map showed 1,000 breaks as if they were all of them.
  test('no query asks for more rows than the server gives at once', () => {
    const [[most]] = all(read('supabase/config.toml'), /^max_rows = (\d+)/gm);
    const asked = sources.flatMap((file) => all(read(file), /\.limit\((\d+)\)/g).map(([n]) => [file, Number(n)]));
    assert.ok(asked.length > 0);
    assert.deepEqual(asked.filter(([, n]) => n > Number(most)), []);
  });

  test('a zone is saved with columns that exist', async () => {
    const [[body]] = all(read('admin-dashboard/js/panels/zones.js'), /const fields = \{([\s\S]*?)\n\s*\};/g);
    const columns = all(body, /\b(\w+): /g).flat();
    assert.ok(columns.includes('polygon') && columns.includes('speed_limit_kmh'), String(columns));
    await asUser(db, OPERATOR, () => db.query(`select ${columns.join(', ')} from public.zones limit 0`));
  });

  test('every function takes the arguments it is given', async () => {
    const calls = sources.flatMap((file) => all(read(file), /\.rpc\('(\w+)', \{([\s\S]*?)\}\)/g));
    assert.deepEqual([...new Set(calls.map(([name]) => name))].sort(), ['set_emergency_authorization', 'vehicle_trips']);
    for (const [name, body] of calls) {
      const { rows } = await db.query(
        `select proargnames as names, has_function_privilege('authenticated', oid, 'execute') as allowed
           from pg_proc where proname = $1 and pronamespace = 'public'::regnamespace`, [name]);
      const given = all(body, /\b(p_\w+):/g).flat();
      assert.ok(given.length > 0, name);
      assert.ok(rows.some((r) => r.allowed && given.every((g) => r.names.includes(g))), `${name}(${given})`);
    }
  });

  // Listening to a table that is not published fails silently. The live rule
  // break count did exactly that until migration 13.
  test('every table it listens to is published to Realtime', () => {
    const dir = 'supabase/migrations/';
    const published = new Set(readdirSync(new URL(dir, ROOT)).flatMap((f) =>
      all(read(dir + f), /alter publication supabase_realtime\s+add table ([^;]+);/g)
        .flatMap(([tables]) => all(tables, /public\.(\w+)/g).flat())));
    const heard = all(read('admin-dashboard/js/live.js'), /\blisten\('[^']+', '(\w+)'/g).flat();
    assert.ok(heard.length >= 9, String(heard));
    assert.deepEqual(heard.filter((t) => !published.has(t)), []);
  });
});
