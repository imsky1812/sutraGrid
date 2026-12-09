// PostGIS spatial index (migration 26).
//
// The accelerated path cannot be exercised here: PGlite (Postgres in WASM)
// cannot load PostGIS, so the migration guards itself and does nothing. These
// tests pin exactly that - the guard holds, the migration applies cleanly, no
// geometry column appears, and the planar lookups from migrations 12 and 21 are
// still the ones in force. The ST_DWithin path is verified on a Supabase branch
// database, not here; that boundary is the point of this file.

import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb } from './harness.mjs';

test('the harness has no PostGIS, so the migration is a no-op', async () => {
  const db = await freshDb(); // would throw if migration 26 were not guarded
  const { rows } = await db.query(
    `select exists (select 1 from pg_available_extensions where name = 'postgis') as available`,
  );
  assert.equal(rows[0].available, false);
});

test('no geometry column is added where PostGIS is absent', async () => {
  const db = await freshDb();
  const { rows } = await db.query(`
    select count(*)::int as n
    from information_schema.columns
    where table_schema = 'public'
      and column_name = 'geom'
      and table_name in ('vehicle_positions', 'road_segments')
  `);
  assert.equal(rows[0].n, 0);
});

test('the planar limit lookup is still the one answering', async () => {
  const db = await freshDb();
  // No zones, no imported roads: speed_limit_at falls through to the global
  // default, exactly as the planar version does.
  const { rows } = await db.query(
    `select limit_kmh, source from public.speed_limit_at(28.6, 77.3, 90)`,
  );
  assert.equal(rows[0].source, 'default');
  assert.ok(rows[0].limit_kmh > 0);
});
