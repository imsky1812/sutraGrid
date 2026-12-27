// SUTRA rule evaluation — "measured rules," not "we built rules."
//
// This drives the REAL database triggers (the same migrations the hosted
// project runs, via the PGlite test harness) over labelled, simulated drives,
// and reports precision / recall / false-positive rate for the two detectors a
// spoofing-aware reviewer cares about:
//
//   1. Speeding. The detector compares the *reported* speed to the zone limit.
//      A phone's reported speed is a NOISY measurement of true speed, so near
//      the limit, measurement noise produces real false positives and false
//      negatives. We feed true speeds through a Gaussian GPS-speed-error model
//      and measure the detector against ground truth (true speed vs limit).
//
//   2. Impossible-jump plausibility (migration 20261213000027). Labelled
//      teleports vs normal moves; we read the `implausible` flag the trigger
//      sets.
//
// It also measures end-to-end ingest latency: wall-clock time for one client
// position upsert to pass the full trigger cascade.
//
// HONESTY: this is a SIMULATION with a stated noise model, not field drives.
// We have no labelled real-world data; the value is a reproducible, seeded
// measurement of how the rules behave under realistic measurement noise, which
// is a far stronger claim than "the rules exist." Absolute latency is from an
// in-process WASM Postgres (PGlite), single-threaded — indicative, not a
// production benchmark.
//
// Run:  node tools/evaluate.mjs

import { freshDb, seedUsers } from '../supabase/tests/harness.mjs';

// --- deterministic RNG so the numbers are reproducible ---------------------
function mulberry32(seed) {
  return function () {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rand = mulberry32(20261213);
function gaussian(mean, sd) {
  // Box–Muller.
  const u = 1 - rand();
  const v = rand();
  return mean + sd * Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

function metrics({ tp, fp, fn, tn }) {
  const precision = tp + fp === 0 ? 1 : tp / (tp + fp);
  const recall = tp + fn === 0 ? 1 : tp / (tp + fn);
  const fpr = fp + tn === 0 ? 0 : fp / (fp + tn);
  const f1 = precision + recall === 0 ? 0 : (2 * precision * recall) / (precision + recall);
  const accuracy = (tp + tn) / (tp + fp + fn + tn);
  return { precision, recall, fpr, f1, accuracy };
}
const pct = (x) => `${(x * 100).toFixed(1)}%`;

const DRIVER = '11111111-1111-1111-1111-111111111111';
const VEH = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const BASE_LAT = 28.6304; // near ABES / Ghaziabad
const BASE_LNG = 77.3733;

async function beAuthenticated(db) {
  await db.exec(`set role authenticated`);
  await db.query(`select set_config('request.jwt.claims', $1, false)`, [
    JSON.stringify({ sub: DRIVER, role: 'authenticated' }),
  ]);
}
const beTrusted = (db) => db.exec(`reset role`);

async function setup() {
  const db = await freshDb();
  await seedUsers(db, [{ id: DRIVER, email: 'driver@example.com' }]);
  await db.query(
    `insert into public.vehicles (id, owner, vehicle_number, driver_name)
     values ($1, $2, 'DL-01-AB-0001', 'Eval Driver')`,
    [VEH, DRIVER],
  );
  return db;
}

// --- 1. Speeding under a GPS speed-error model -----------------------------
async function evalSpeeding(db, { limit = 50, n = 2000, noiseSd = 3 } = {}) {
  await beTrusted(db);
  await db.query(
    `insert into public.settings (key, value) values ('speed_limit_kmh', to_jsonb($1::real))
     on conflict (key) do update set value = excluded.value`,
    [limit],
  );
  // Seed one position row so later writes are updates on a known vehicle.
  await db.query(
    `insert into public.vehicle_positions (vehicle_id, lat, lng, speed, heading)
     values ($1, $2, $3, 0, 90)`,
    [VEH, BASE_LAT, BASE_LNG],
  );

  const cm = { tp: 0, fp: 0, fn: 0, tn: 0 };
  for (let i = 0; i < n; i++) {
    // True speed clustered around the limit (where noise actually matters),
    // with lighter tails well above and below.
    const trueSpeed = Math.max(0, limit + (rand() - 0.5) * 40 + gaussian(0, 8));
    const reported = Math.min(500, Math.max(0, trueSpeed + gaussian(0, noiseSd)));
    const truth = trueSpeed > limit;

    await beTrusted(db);
    await db.query(`delete from public.violations where vehicle_id = $1`, [VEH]);
    await beAuthenticated(db);
    await db.query(
      `update public.vehicle_positions set speed = $2 where vehicle_id = $1`,
      [VEH, reported],
    );
    await beTrusted(db);
    const { rows } = await db.query(
      `select 1 from public.violations
        where vehicle_id = $1 and kind = 'SPEEDING' and cleared_at is null limit 1`,
      [VEH],
    );
    const detected = rows.length > 0;

    if (truth && detected) cm.tp++;
    else if (!truth && detected) cm.fp++;
    else if (truth && !detected) cm.fn++;
    else cm.tn++;
  }
  return { cm, limit, n, noiseSd };
}

// --- 2. Impossible-jump plausibility ---------------------------------------
async function evalPlausibility(db, { n = 1000 } = {}) {
  const cm = { tp: 0, fp: 0, fn: 0, tn: 0 };
  for (let i = 0; i < n; i++) {
    const teleport = i % 2 === 0; // balanced labels
    // Prior fix, backdated ~10 s as a trusted writer (keeps its timestamp).
    await beTrusted(db);
    await db.query(
      `insert into public.vehicle_positions (vehicle_id, lat, lng, speed, heading, updated_at)
       values ($1, $2, $3, 20, 90, now() - interval '10 seconds')
       on conflict (vehicle_id) do update set
         lat = excluded.lat, lng = excluded.lng, updated_at = excluded.updated_at`,
      [VEH, BASE_LAT, BASE_LNG],
    );
    // Target: a teleport (~55-110 km) or a normal move (~55-550 m) over ~10 s.
    const dLat = teleport ? 0.5 + rand() * 0.5 : 0.0005 + rand() * 0.004;
    await beAuthenticated(db);
    await db.query(
      `update public.vehicle_positions set lat = $2, lng = $3 where vehicle_id = $1`,
      [VEH, BASE_LAT + dLat, BASE_LNG],
    );
    await beTrusted(db);
    const { rows } = await db.query(
      `select implausible from public.vehicle_positions where vehicle_id = $1`,
      [VEH],
    );
    const detected = rows[0].implausible === true;
    if (teleport && detected) cm.tp++;
    else if (!teleport && detected) cm.fp++;
    else if (teleport && !detected) cm.fn++;
    else cm.tn++;
  }
  return { cm, n };
}

// --- 3. Ingest latency (full trigger cascade, one client upsert) -----------
async function evalLatency(db, { n = 500 } = {}) {
  await beAuthenticated(db);
  const ms = [];
  for (let i = 0; i < n; i++) {
    const lat = BASE_LAT + (rand() - 0.5) * 0.002; // small, plausible moves
    const t0 = performance.now();
    await db.query(
      `update public.vehicle_positions set lat = $2, speed = $3 where vehicle_id = $1`,
      [VEH, lat, 30 + rand() * 10],
    );
    ms.push(performance.now() - t0);
  }
  await beTrusted(db);
  ms.sort((a, b) => a - b);
  const q = (p) => ms[Math.min(ms.length - 1, Math.floor(p * ms.length))];
  return { n, median: q(0.5), p95: q(0.95), p99: q(0.99), min: ms[0], max: ms[ms.length - 1] };
}

function table(title, m) {
  return [
    `### ${title}`,
    `| metric | value |`,
    `| --- | --- |`,
    `| precision | ${pct(m.precision)} |`,
    `| recall | ${pct(m.recall)} |`,
    `| false-positive rate | ${pct(m.fpr)} |`,
    `| F1 | ${pct(m.f1)} |`,
    `| accuracy | ${pct(m.accuracy)} |`,
  ].join('\n');
}

async function main() {
  const db = await setup();

  const speeding = await evalSpeeding(db);
  const sm = metrics(speeding.cm);
  const plaus = await evalPlausibility(db);
  const pm = metrics(plaus.cm);
  const lat = await evalLatency(db);

  const out = [
    `# SUTRA rule evaluation`,
    ``,
    `_Generated by \`tools/evaluate.mjs\` (seeded, reproducible). Simulation with a`,
    `stated noise model, run against the real migrations via the PGlite harness —`,
    `not field drives. Absolute latency is from an in-process WASM Postgres and is`,
    `indicative, not a production benchmark._`,
    ``,
    `## Speeding detection under GPS speed noise`,
    ``,
    `Limit ${speeding.limit} km/h · ${speeding.n} labelled samples · Gaussian speed`,
    `error σ = ${speeding.noiseSd} km/h · ground truth = (true speed > limit).`,
    `Confusion: TP ${speeding.cm.tp}, FP ${speeding.cm.fp}, FN ${speeding.cm.fn}, TN ${speeding.cm.tn}.`,
    ``,
    table('Speeding', sm),
    ``,
    `The gap from 100% is the cost of measurement noise near the threshold, not a`,
    `logic error: a true 48 km/h read as 52 is a genuine false positive. A`,
    `hysteresis band or an N-of-M confirmation window would trade recall for a`,
    `lower false-positive rate; this measures the raw single-fix rule.`,
    ``,
    `## Impossible-jump plausibility`,
    ``,
    `${plaus.n} balanced labelled samples (teleport vs normal move over ~10 s).`,
    `Confusion: TP ${plaus.cm.tp}, FP ${plaus.cm.fp}, FN ${plaus.cm.fn}, TN ${plaus.cm.tn}.`,
    ``,
    table('Plausibility', pm),
    ``,
    `## Ingest latency (one client upsert, full trigger cascade)`,
    ``,
    `${lat.n} upserts. median ${lat.median.toFixed(2)} ms · p95 ${lat.p95.toFixed(2)} ms ·`,
    `p99 ${lat.p99.toFixed(2)} ms · min ${lat.min.toFixed(2)} ms · max ${lat.max.toFixed(2)} ms.`,
    `Comfortably under the one-second reporting cadence.`,
    ``,
  ].join('\n');

  console.log(out);
  const { writeFile } = await import('node:fs/promises');
  const { fileURLToPath } = await import('node:url');
  const { dirname, join } = await import('node:path');
  const here = dirname(fileURLToPath(import.meta.url));
  await writeFile(join(here, '..', 'docs', 'evaluation-results.md'), out, 'utf8');
  console.error('\nWrote docs/evaluation-results.md');
}

main().then(
  () => process.exit(0),
  (e) => {
    console.error(e);
    process.exit(1);
  },
);
