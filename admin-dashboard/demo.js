// The public demo: the real console, run against a made-up fleet.
//
// Opened with ?demo. This stands in for the Supabase client and implements only
// the calls app.js makes, over tables held in this tab's memory. It signs in to
// nothing and sends no request, so a visitor cannot see or change real data;
// anything they do here is gone on reload.
//
// A shared demo account was the alternative, and was rejected: an operator can
// read the whole real fleet, send alerts and grant emergency authorization.
//
// No DOM and no wall clock of its own (see createDemo), so that
// supabase/tests/demo.test.mjs can run it.

import { ROUTES } from './demo-routes.js';

const SPEED_LIMIT = 80;
const OVERSPEED_MARGIN = 1;
const HISTORY_DAYS = 30;
/** Simulated before the visitor arrives, so the log and trails are not empty. */
const WARMUP_S = 900;
const CORRIDOR_LEAD_S = 100;
const DAY = 86_400_000;

// RTO code 00 is never issued, so none of these can be somebody's real plate.
const FLEET = [
  { plate: 'DL 00 EM 0108', driver: 'Aarav Nair', type: 'AMBULANCE', emergency: true, ambulance: true },
  { plate: 'DL 00 PC 0112', driver: 'Meera Joshi', type: 'POLICE', emergency: true, route: 'police', pace: 0.8 },
  { plate: 'DL 00 FS 0101', driver: 'Kabir Rao', type: 'FIRE', emergency: true, route: 'karolbagh', pace: 0.7, parked: true },
  { plate: 'DL 00 CA 2417', driver: 'Ishaan Verma', type: 'NORMAL', route: 'centre', pace: 0.7 },
  { plate: 'DL 00 CA 3950', driver: 'Diya Kapoor', type: 'NORMAL', route: 'centre', pace: 0.6 },
  { plate: 'DL 00 CB 1186', driver: 'Rohan Mehta', type: 'NORMAL', route: 'ring', pace: 0.98 },
  { plate: 'DL 00 CB 7204', driver: 'Ananya Iyer', type: 'NORMAL', route: 'ring', pace: 0.72 },
  { plate: 'DL 00 CC 4632', driver: 'Vihaan Gupta', type: 'NORMAL', route: 'embassy', pace: 0.75 },
  { plate: 'DL 00 CC 5871', driver: 'Sara Khan', type: 'NORMAL', route: 'karolbagh', pace: 0.65 },
  { plate: 'DL 00 CD 9043', driver: 'Arjun Das', type: 'NORMAL', route: 'lodhi', pace: 0.7 },
  { plate: 'DL 00 CD 6618', driver: 'Nisha Pillai', type: 'NORMAL', route: 'lodhi', pace: 0.7, offline: true },
];

// ---------------------------------------------------------------------------
// Geometry and driving
// ---------------------------------------------------------------------------

/** Small seeded generator (mulberry32): the same fleet history on every load. */
function seeded(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const M_PER_LAT = 111_320;
const mPerLng = (lat) => M_PER_LAT * Math.cos((lat * Math.PI) / 180);

function metresBetween(a, b) {
  return Math.hypot((b.lat - a.lat) * M_PER_LAT, (b.lng - a.lng) * mPerLng(a.lat));
}

function bearing(a, b) {
  const deg = (Math.atan2((b.lng - a.lng) * mPerLng(a.lat), (b.lat - a.lat) * M_PER_LAT) * 180) / Math.PI;
  return (deg + 360) % 360;
}

export function inside(polygon, lat, lng) {
  let hit = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const [aLat, aLng] = polygon[i];
    const [bLat, bLng] = polygon[j];
    if (aLat > lat !== bLat > lat && lng < ((bLng - aLng) * (lat - aLat)) / (bLat - aLat) + aLng) hit = !hit;
  }
  return hit;
}

/** A route as segments with a running distance. */
function measure(route) {
  const segs = [];
  let at = 0;
  for (let i = 0; i + 1 < route.length; i++) {
    const a = { lat: route[i][0], lng: route[i][1] };
    const b = { lat: route[i + 1][0], lng: route[i + 1][1] };
    const length = metresBetween(a, b);
    if (length < 0.5) continue;
    segs.push({ a, b, at, length, heading: bearing(a, b), usual: Math.min(route[i][2], 95) });
    at += length;
  }
  return { segs, length: at };
}

/**
 * Drive a route once, one sample a second: the usual speed of each road times
 * the driver's pace, slowing for corners and stopping at some junctions.
 * Everything else - live positions, history, replay, rule breaks - is read off
 * these samples, so they can never disagree.
 */
export function drive(name, { pace = 0.7, seed = 1, stopEvery = 1100 } = {}) {
  const rand = seeded(seed);
  const { segs, length } = measure(ROUTES[name]);

  // Places to be slow by: { at, v (m/s), wait (s), brake (m/s²) }.
  const slow = [{ at: length, v: 0, wait: 0, brake: 1.8 }];
  for (let i = 1; i < segs.length; i++) {
    const turn = Math.abs(((segs[i].heading - segs[i - 1].heading + 540) % 360) - 180);
    if (turn > 45) slow.push({ at: segs[i].at, v: turn > 100 ? 3 : 5.5, wait: 0, brake: 1.8 });
  }
  if (stopEvery) {
    for (let at = stopEvery * (0.4 + rand() * 0.6); at < length - 200; at += stopEvery * (0.6 + rand() * 0.9)) {
      slow.push({ at, v: 0, wait: 8 + Math.floor(rand() * 26), brake: rand() < 0.07 ? 6.5 : 1.8 });
    }
  }
  slow.sort((x, y) => x.at - y.at);

  const samples = [];
  let at = 0;
  let v = 0;
  let seg = 0;
  let next = 0;
  let wait = 0;
  while (at < length - 1 && samples.length < 20_000) {
    while (seg + 1 < segs.length && segs[seg + 1].at <= at) seg++;
    const s = segs[seg];
    const f = Math.min((at - s.at) / s.length, 1);
    samples.push({
      lat: s.a.lat + (s.b.lat - s.a.lat) * f,
      lng: s.a.lng + (s.b.lng - s.a.lng) * f,
      speed: Math.round(v * 36) / 10,
      heading: Math.round(s.heading),
      at,
    });
    if (wait > 0) {
      wait--;
      continue;
    }
    let target = (s.usual * pace * (0.97 + 0.06 * rand())) / 3.6;
    for (let k = next; k < slow.length && slow[k].at - at < 260; k++) {
      const gap = Math.max(slow[k].at - at - 1, 0);
      target = Math.min(target, Math.sqrt(slow[k].v ** 2 + 2 * slow[k].brake * gap));
    }
    v = Math.max(0, v + Math.min(Math.max(target - v, -7), 1.6));
    // Creep the last metre rather than stopping just short of the mark for ever.
    at += Math.max(v, 0.8);
    while (next < slow.length && slow[next].at <= at + 1) {
      if (slow[next].v === 0) {
        wait = slow[next].wait;
        v = 0;
      }
      next++;
    }
  }
  return samples;
}

/** The rule breaks in a run of samples, by sample index. */
export function ruleBreaks(samples) {
  const breaks = [];
  let over = null;
  let lastBrake = -99;
  samples.forEach((s, i) => {
    if (s.speed > SPEED_LIMIT + OVERSPEED_MARGIN) {
      if (!over) breaks.push((over = { kind: 'SPEEDING', from: i, to: i, peak: s.speed }));
      over.peak = Math.max(over.peak, s.speed);
      over.to = i;
    } else if (over && s.speed < SPEED_LIMIT - 4) {
      over = null; // clear of the limit, not just wobbling around it
    }
    const before = samples[i - 2];
    if (before && before.speed - s.speed > 30 && s.speed > 0 && i - lastBrake > 20) {
      lastBrake = i;
      breaks.push({ kind: 'HARSH_BRAKE', from: i, to: i, peak: before.speed, fromKmh: before.speed, toKmh: s.speed });
    }
  });
  return breaks;
}

const still = (sample, seconds) => Array.from({ length: seconds }, () => ({ ...sample, speed: 0 }));

// ---------------------------------------------------------------------------
// The query builder: the slice of PostgREST that app.js uses
// ---------------------------------------------------------------------------

function query(db, table) {
  const filters = [];
  let order = null;
  let slice = null;
  let action = 'select';
  let payload = null;
  let one = false;
  let options = {};

  const run = () => {
    if (action === 'insert') {
      const rows = [].concat(payload).map((row) => db.insert(table, row));
      return { data: one ? { ...rows[0] } : rows.map((r) => ({ ...r })), error: null };
    }
    if (action === 'upsert') {
      // The only table saved this way has one row a vehicle.
      const known = db.rows(table, filters).find((row) => row.vehicle_id === payload.vehicle_id);
      if (known) db.update(table, known, payload);
      else db.insert(table, payload);
      return { data: null, error: null };
    }
    let rows = db.rows(table, filters).filter((row) => filters.every((f) => f.test(row)));
    if (action === 'update') {
      rows.forEach((row) => db.update(table, row, payload));
      return { data: null, error: null };
    }
    if (action === 'delete') {
      db.remove(table, rows);
      return { data: null, error: null };
    }
    const count = rows.length;
    if (options.head) return { data: null, count, error: null };
    if (order) {
      const sign = order.ascending ? 1 : -1;
      rows = [...rows].sort((a, b) => (a[order.by] < b[order.by] ? -sign : a[order.by] > b[order.by] ? sign : 0));
    }
    if (slice) rows = rows.slice(slice[0], slice[1]);
    // Copies: the console keeps and edits what it is given.
    const data = rows.map((row) => ({ ...row }));
    return { data: one ? data[0] ?? null : data, count, error: null };
  };

  const add = (column, op, value, test) => {
    filters.push({ column, op, value, test });
    return builder;
  };
  const builder = {
    select(_columns, opts) {
      options = opts ?? options;
      return builder;
    },
    insert(row) {
      action = 'insert';
      payload = row;
      return builder;
    },
    upsert(row) {
      action = 'upsert';
      payload = row;
      return builder;
    },
    update(patch) {
      action = 'update';
      payload = patch;
      return builder;
    },
    delete() {
      action = 'delete';
      return builder;
    },
    eq: (c, v) => add(c, 'eq', v, (r) => r[c] === v),
    is: (c, v) => add(c, 'is', v, (r) => (r[c] ?? null) === v),
    in: (c, vs) => add(c, 'in', vs, (r) => vs.includes(r[c])),
    // Every compared column is an id, or an ISO timestamp, whose text order is
    // its time order.
    lt: (c, v) => add(c, 'lt', v, (r) => r[c] < v),
    gt: (c, v) => add(c, 'gt', v, (r) => r[c] > v),
    gte: (c, v) => add(c, 'gte', v, (r) => r[c] >= v),
    lte: (c, v) => add(c, 'lte', v, (r) => r[c] <= v),
    order(by, { ascending = true } = {}) {
      order = { by, ascending };
      return builder;
    },
    limit(n) {
      slice = [0, n];
      return builder;
    },
    range(from, to) {
      slice = [from, to + 1];
      return builder;
    },
    single() {
      one = true;
      return builder;
    },
    maybeSingle() {
      one = true;
      return builder;
    },
    then: (resolve, reject) => Promise.resolve().then(run).then(resolve, reject),
  };
  return builder;
}

// ---------------------------------------------------------------------------
// The demo itself
// ---------------------------------------------------------------------------

/**
 * @param {{ now?: number }} options  When the demo starts, in ms.
 * @returns {{ client: object, advance: (seconds: number) => void }}
 *   `client` stands in for the Supabase client; `advance` moves the fleet on.
 */
export function createDemo({ now = Date.now() } = {}) {
  let clock = Math.floor(now / 1000) * 1000 - WARMUP_S * 1000;
  const started = clock;
  const iso = (ms) => new Date(ms).toISOString();
  const userId = 'demo-operator';

  const tables = {
    operators: [{ user_id: userId }],
    settings: [{ key: 'speed_limit_kmh', value: String(SPEED_LIMIT) }],
    vehicles: [],
    vehicle_positions: [],
    violations: [],
    alerts: [],
    alert_receipts: [],
    events: [],
    zones: [],
    corridors: [],
    corridor_route_points: [],
    corridor_signals: [],
    corridor_warnings: [],
    signal_commands: [],
    emergency_grants: [],
    attention_handled: [],
  };

  // --- Storage and live updates -------------------------------------------

  let nextId = 1;
  let channel = null;
  // Events raised inside an insert are delivered after it, as the network would.
  const emit = (table, eventType, row) => {
    if (!channel?.joined) return;
    const target = channel;
    const payload = eventType === 'DELETE' ? { eventType, new: {}, old: { ...row } } : { eventType, new: { ...row }, old: {} };
    queueMicrotask(() => {
      target.handlers
        .filter((h) => h.table === table && (h.event === '*' || h.event === eventType))
        .forEach((h) => h.callback(payload));
    });
  };

  const db = {
    rows(table, filters) {
      if (table === 'position_history') return history(filters);
      return tables[table] ?? [];
    },
    insert(table, given) {
      const row = { id: nextId++, created_at: iso(clock), ...given };
      if (table === 'zones') row.active = given.active ?? true;
      if (table === 'alerts') {
        row.expires_at = given.expires_at ?? iso(clock + 2 * 3_600_000);
        deliver(row);
      }
      tables[table].push(row);
      emit(table, 'INSERT', row);
      return row;
    },
    update(table, row, patch) {
      Object.assign(row, patch);
      emit(table, 'UPDATE', row);
    },
    remove(table, rows) {
      const gone = new Set(rows);
      tables[table] = tables[table].filter((r) => !gone.has(r));
      rows.forEach((row) => emit(table, 'DELETE', row));
    },
  };

  // --- Vehicles ------------------------------------------------------------

  const ambulanceLegs = (() => {
    const out = drive('corridor', { pace: 0.95, seed: 7, stopEvery: 0 });
    const back = drive('back', { pace: 0.6, seed: 8 });
    return { out, samples: [...out, ...still(out[out.length - 1], 90), ...back, ...still(back[back.length - 1], 45)] };
  })();

  const units = FLEET.map((spec, i) => {
    const id = `demo-${String(i + 1).padStart(2, '0')}`;
    let samples = spec.ambulance ? ambulanceLegs.samples : drive(spec.route, { pace: spec.pace, seed: 100 + i });
    if (spec.parked) samples = still(samples[40], 60);
    // Where in its loop each vehicle is when the demo starts. The ambulance is
    // timed to have set off on its emergency run shortly before.
    const offset = spec.ambulance
      ? samples.length * 2 - (WARMUP_S - CORRIDOR_LEAD_S)
      : Math.floor(samples.length * ((i * 0.37) % 1));
    tables.vehicles.push({
      id,
      vehicle_number: spec.plate,
      driver_name: spec.driver,
      vehicle_type: spec.type,
      is_emergency_authorized: !!spec.emergency,
    });
    if (spec.emergency) {
      tables.emergency_grants.push({ vehicle_id: id, authorized: true, at: iso(now - (9 + i) * DAY) });
    }
    return {
      id, spec, samples, offset: offset % samples.length,
      breaks: ruleBreaks(samples), zones: new Set(), zoneSpeeding: new Set(), trips: [],
    };
  });
  const vehicleRow = (id) => tables.vehicles.find((v) => v.id === id);
  const sampleAt = (unit, ms) => {
    const n = unit.samples.length;
    return (((unit.offset + Math.round((ms - started) / 1000)) % n) + n) % n;
  };

  // --- History: earlier trips, and what went wrong on them -----------------

  function violationRow(unit, b, startMs, samples) {
    const s = samples[b.from];
    const at = startMs + b.from * 1000;
    const row = {
      id: nextId++, vehicle_id: unit.id, kind: b.kind, speed: b.peak, speed_limit: b.limit ?? SPEED_LIMIT,
      lat: s.lat, lng: s.lng, occurred_at: iso(at), cleared_at: iso(startMs + (b.to + 1) * 1000),
      detail: b.place ? { place: b.place } : null,
    };
    if (b.kind === 'HARSH_BRAKE') {
      row.detail = {
        from_kmh: Math.round(b.fromKmh), to_kmh: Math.round(b.toKmh), seconds: 2,
        decel_mps2: Math.round(((b.fromKmh - b.toKmh) / 3.6 / 2) * 10) / 10,
      };
    }
    return row;
  }

  units.forEach((unit, i) => {
    if (unit.spec.parked) return;
    const rand = seeded(500 + i);
    const drives = [0, 1, 2].map((k) => {
      const samples = unit.spec.ambulance
        ? drive(k === 1 ? 'back' : 'corridor', { pace: 0.8, seed: 40 + k })
        : drive(unit.spec.route, { pace: unit.spec.pace * (0.92 + k * 0.05), seed: 900 + i * 10 + k });
      return { samples, breaks: ruleBreaks(samples) };
    });
    // The offline vehicle finished for the day a couple of hours ago.
    const quietFrom = unit.spec.offline ? now - 2 * 3_600_000 : started - 25 * 60_000;
    for (let day = HISTORY_DAYS; day >= 0; day--) {
      const morning = new Date(now - day * DAY).setHours(8, 0, 0, 0);
      for (let k = 0; k < 3; k++) {
        const pick = drives[Math.floor(rand() * 3)];
        const start = Math.round((morning + (k * 4 + rand() * 2.5) * 3_600_000) / 1000) * 1000;
        const from = Math.floor(rand() * pick.samples.length * 0.3);
        const to = Math.floor(pick.samples.length * (0.7 + rand() * 0.3)) - 1;
        const skipped = rand() < 0.25;
        const end = start + (to - from) * 1000;
        if (skipped || end > quietFrom) continue;
        const zero = start - from * 1000;
        unit.trips.push({ start, end, zero, samples: pick.samples });
        pick.breaks
          .filter((b) => b.from > from && b.to < to)
          .forEach((b) => tables.violations.push(violationRow(unit, b, zero, pick.samples)));
      }
    }
  });

  /** Earlier trips plus the one being driven now. */
  function tripsOf(unit) {
    if (unit.spec.parked || unit.spec.offline) return unit.trips;
    return [...unit.trips, { start: started, end: clock, live: true }];
  }
  function tripPoints(unit, trip, from = trip.start, to = trip.end) {
    const points = [];
    for (let t = Math.max(from, trip.start); t <= Math.min(to, trip.end); t += 1000) {
      const s = trip.live ? unit.samples[sampleAt(unit, t)] : trip.samples[(t - trip.zero) / 1000];
      points.push({ vehicle_id: unit.id, lat: s.lat, lng: s.lng, speed: s.speed, heading: s.heading, recorded_at: iso(t) });
    }
    return points;
  }
  function history(filters) {
    const value = (column, op) => filters.find((f) => f.column === column && f.op === op)?.value;
    const unit = units.find((u) => u.id === value('vehicle_id', 'eq'));
    if (!unit) return [];
    const from = Date.parse(value('recorded_at', 'gte') ?? iso(now - DAY));
    const to = Date.parse(value('recorded_at', 'lte') ?? iso(clock));
    return tripsOf(unit)
      .filter((t) => t.end >= from && t.start <= to)
      .flatMap((t) => tripPoints(unit, t, from, to));
  }

  const rpcs = {
    vehicle_trips({ p_vehicle_id, p_days }) {
      const unit = units.find((u) => u.id === p_vehicle_id);
      if (!unit) return [];
      return tripsOf(unit)
        .filter((t) => t.start >= clock - p_days * DAY && t.end > t.start)
        .sort((a, b) => b.start - a.start)
        .map((t, i) => {
          const points = tripPoints(unit, t);
          const [from, to] = [iso(t.start), iso(t.end)];
          return {
            trip_no: i + 1, started_at: from, ended_at: to, points: points.length,
            distance_m: points.reduce((m, p, k) => (k ? m + metresBetween(points[k - 1], p) : 0), 0),
            top_speed: points.reduce((m, p) => Math.max(m, p.speed), 0),
            violations: tables.violations.filter(
              (v) => v.vehicle_id === unit.id && v.occurred_at >= from && v.occurred_at <= to,
            ).length,
          };
        });
    },
    set_emergency_authorization({ p_vehicle_id, p_authorized, p_vehicle_type }) {
      const row = vehicleRow(p_vehicle_id);
      if (!row) throw new Error('Vehicle not found');
      Object.assign(row, { is_emergency_authorized: p_authorized, vehicle_type: p_vehicle_type });
      tables.emergency_grants.push({ vehicle_id: p_vehicle_id, authorized: p_authorized, at: iso(clock) });
      // As in the database: losing authorization closes an open corridor.
      if (!p_authorized && corridor?.vehicle_id === p_vehicle_id) endCorridor();
      return null;
    },
  };

  // --- Alerts and receipts --------------------------------------------------

  let pending = []; // receipts on their way: { due, alert, vehicle_id }
  const isLive = (unit) => !unit.spec.offline;

  function deliver(alert) {
    units
      .filter((u) => isLive(u) && (!alert.vehicle_id || alert.vehicle_id === u.id))
      .forEach((u, i) => pending.push({ due: clock + 1000 + (i % 4) * 1000, alert, vehicle_id: u.id }));
  }
  function settleReceipts() {
    const due = pending.filter((p) => p.due <= clock);
    if (!due.length) return;
    pending = pending.filter((p) => p.due > clock);
    due.forEach((p) => db.insert('alert_receipts', { alert_id: p.alert.id, vehicle_id: p.vehicle_id, acknowledged_at: iso(clock) }));
  }
  const autoAlert = (unit, category, severity, message) =>
    db.insert('alerts', { created_by: null, vehicle_id: unit.id, category, severity, message, expires_at: iso(clock + 300_000) });
  const raise = (unit, kind, detail) =>
    db.insert('events', { vehicle_id: unit.id, kind, occurred_at: iso(clock), detail });

  // --- Zones ---------------------------------------------------------------

  const boxAt = (name, part, half) => {
    const route = ROUTES[name];
    const [lat, lng] = route[Math.floor(route.length * part)];
    const dLat = half / M_PER_LAT;
    const dLng = half / mPerLng(lat);
    return [[lat - dLat, lng - dLng], [lat - dLat, lng + dLng], [lat + dLat, lng + dLng], [lat + dLat, lng - dLng]]
      .map((p) => p.map((n) => +n.toFixed(6)));
  };
  [
    { name: 'Sample School', kind: 'SCHOOL', polygon: boxAt('centre', 0.3, 170), speed_limit_kmh: 25, alert_message: 'School zone: slow down, children crossing.' },
    { name: 'Sample Hospital', kind: 'HOSPITAL', polygon: boxAt('corridor', 0.985, 190), speed_limit_kmh: 30, alert_message: 'Hospital zone: slow down and do not use the horn.' },
    { name: 'Sample Depot', kind: 'DEPOT', polygon: boxAt('karolbagh', 0.45, 150), speed_limit_kmh: null, alert_message: null },
  ].forEach((zone, i) => tables.zones.push({ id: nextId++, active: true, created_at: iso(now - (20 + i) * DAY), ...zone }));

  function checkZones(unit, s) {
    const active = new Map(tables.zones.filter((z) => z.active).map((z) => [z.id, z]));
    active.forEach((zone, id) => {
      const now_ = inside(zone.polygon, s.lat, s.lng);
      const was = unit.zones.has(id);
      if (now_ && !was) {
        unit.zones.add(id);
        unit[`entered-${id}`] = clock;
        raise(unit, 'ZONE_ENTER', { zone: zone.name });
        if (zone.alert_message) autoAlert(unit, 'MESSAGE', 'INFO', zone.alert_message);
      } else if (!now_ && was) {
        unit.zones.delete(id);
        unit.zoneSpeeding.delete(id);
        raise(unit, 'ZONE_EXIT', { zone: zone.name, minutes_inside: Math.round((clock - unit[`entered-${id}`]) / 60_000) });
      }
      // One report a visit, and never for a vehicle on an emergency run.
      const limit = zone.speed_limit_kmh;
      if (now_ && limit && s.speed > limit + 5 && !unit.zoneSpeeding.has(id) && corridor?.vehicle_id !== unit.id) {
        unit.zoneSpeeding.add(id);
        reportSpeeding(unit, s, s.speed, limit, zone.name);
      }
    });
    unit.zones.forEach((id) => active.has(id) || unit.zones.delete(id));
  }

  /** The limit where a vehicle is: the strictest zone it is in, or the fleet's. */
  const limitAt = (s) => tables.zones
    .filter((z) => z.active && z.speed_limit_kmh && inside(z.polygon, s.lat, s.lng))
    .map((z) => ({ limit: z.speed_limit_kmh, place: z.name }))
    .reduce((a, b) => (b.limit < a.limit ? b : a), { limit: SPEED_LIMIT, place: null });

  /** As in the database: one break at a time, closed once clear of the limit. */
  function followSpeeding(unit, s) {
    if (!unit.open) return;
    const { speed, speed_limit: strictest, detail } = unit.open;
    const { limit, place } = limitAt(s);
    if (s.speed > limit) {
      db.update('violations', unit.open, {
        speed: Math.max(speed, s.speed),
        speed_limit: Math.min(strictest, limit),
        detail: { ...detail, ...(limit < strictest && { place }), now_limit: limit, now_place: place },
      });
    } else if (s.speed < limit - 5 || limit > (detail?.now_limit ?? strictest)) {
      db.update('violations', unit.open, { cleared_at: iso(clock) });
      unit.open = null;
    }
  }

  function reportSpeeding(unit, s, speed, limit, place) {
    if (unit.open) return;
    unit.open = db.insert('violations', {
      vehicle_id: unit.id, kind: 'SPEEDING', speed, speed_limit: limit, lat: s.lat, lng: s.lng,
      occurred_at: iso(clock), cleared_at: null, detail: place ? { place } : null,
    });
    raise(unit, 'OVERSPEED', { speed: Math.round(speed), limit, ...(place ? { place } : {}) });
    autoAlert(unit, 'RULE', 'WARNING', `Overspeeding: ${Math.round(speed)} km/h in a ${limit} km/h zone. Slow down.`);
  }

  // --- The green corridor --------------------------------------------------

  const ambulance = units.find((u) => u.spec.ambulance);
  const runLength = ambulanceLegs.out[ambulanceLegs.out.length - 1].at;
  let corridor = null;

  function startCorridor() {
    corridor = db.insert('corridors', {
      vehicle_id: ambulance.id, status: 'ACTIVE', destination_name: 'Sample Hospital', started_at: iso(clock), expires_at: iso(clock + 45 * 60_000),
    });
    ROUTES.corridor.forEach(([lat, lng], seq) => tables.corridor_route_points.push({ corridor_id: corridor.id, seq, lat, lng }));
    for (let seq = 1; seq <= 9; seq++) {
      const at = runLength * (seq / 9.6);
      const s = ambulanceLegs.out.find((p) => p.at >= at);
      db.insert('corridor_signals', { corridor_id: corridor.id, seq, lat: s.lat, lng: s.lng, state: 'WAITING', at, osm_id: 9_000_000 + seq });
    }
    raise(ambulance, 'CORRIDOR_START', { destination: 'Sample Hospital' });
  }
  function endCorridor() {
    const minutes = Math.max(1, Math.round((clock - Date.parse(corridor.created_at)) / 60_000));
    db.update('corridors', corridor, { status: 'ENDED', ended_at: iso(clock) });
    raise(ambulance, 'CORRIDOR_END', { destination: 'Sample Hospital', minutes });
    corridor = null;
  }
  function moveCorridor(index, s) {
    const onRun = index < ambulanceLegs.out.length;
    if (!onRun) return corridor && endCorridor();
    // A run starts at its first sample: a revoked corridor stays closed until the next.
    if (!corridor && index === 0 && vehicleRow(ambulance.id).is_emergency_authorized) startCorridor();
    if (!corridor) return undefined;

    tables.corridor_signals
      .filter((sig) => sig.corridor_id === corridor.id && sig.state !== 'PASSED')
      .forEach((sig) => {
        const gap = sig.at - s.at;
        const state = gap < 0 ? 'PASSED' : gap < 350 ? 'GREEN' : gap < 800 ? 'PREEMPT' : 'WAITING';
        if (state === sig.state) return;
        db.update('corridor_signals', sig, { state });
        db.insert('signal_commands', {
          corridor_id: corridor.id, osm_id: sig.osm_id, status: 'SIMULATED', response: null,
          command: { PREEMPT: 'PREEMPT', GREEN: 'HOLD_GREEN', PASSED: 'RELEASE' }[state],
          eta_s: state === 'PASSED' ? null : Math.round(gap / Math.max(s.speed / 3.6, 5)),
        });
      });
    const warned = tables.corridor_warnings.filter((w) => w.corridor_id === corridor.id).map((w) => w.vehicle_id);
    units.forEach((u) => {
      if (u === ambulance || !isLive(u) || u.spec.parked || warned.includes(u.id)) return;
      if (metresBetween(s, u.samples[sampleAt(u, clock)]) > 600) return;
      db.insert('corridor_warnings', { corridor_id: corridor.id, vehicle_id: u.id });
      autoAlert(u, 'HAZARD', 'WARNING', 'Ambulance approaching. Keep left and give way.');
    });
    return undefined;
  }

  // --- The clock -----------------------------------------------------------

  units.forEach((unit) => {
    const last = unit.trips[unit.trips.length - 1];
    const s = unit.spec.offline && last ? last.samples[(last.end - last.zero) / 1000] : unit.samples[unit.offset];
    tables.vehicle_positions.push({
      vehicle_id: unit.id, lat: s.lat, lng: s.lng, speed: s.speed, heading: s.heading, alert_message: null,
      updated_at: iso(unit.spec.offline && last ? last.end : clock),
    });
    // Already where it is: do not announce entering a zone it starts in.
    tables.zones.forEach((z) => {
      if (!inside(z.polygon, s.lat, s.lng)) return;
      unit.zones.add(z.id);
      unit[`entered-${z.id}`] = clock;
    });
  });

  function second(last) {
    clock += 1000;
    units.forEach((unit) => {
      if (!isLive(unit)) return;
      const index = sampleAt(unit, clock);
      const s = unit.samples[index];
      const row = tables.vehicle_positions.find((p) => p.vehicle_id === unit.id);
      Object.assign(row, { lat: s.lat, lng: s.lng, speed: s.speed, heading: s.heading, updated_at: iso(clock) });
      if (last) emit('vehicle_positions', 'UPDATE', row);
      if (unit === ambulance) moveCorridor(index, s);
      if (unit.spec.parked) return;
      followSpeeding(unit, s);
      checkZones(unit, s);
      unit.breaks.filter((b) => b.from === index).forEach((b) => {
        if (unit === ambulance && corridor) return;
        if (b.kind === 'SPEEDING') return reportSpeeding(unit, s, s.speed, SPEED_LIMIT);
        const v = violationRow(unit, b, clock - index * 1000, unit.samples);
        db.insert('violations', v);
        return raise(unit, 'HARSH_BRAKE', { from_kmh: v.detail.from_kmh, to_kmh: v.detail.to_kmh, seconds: 2 });
      });
    });
    settleReceipts();
  }
  function advance(seconds) {
    for (let i = 1; i <= seconds; i++) second(i === seconds);
  }
  advance(WARMUP_S);

  // --- The client ----------------------------------------------------------

  const user = { id: userId };
  const unavailable = async () => ({ data: {}, error: { message: 'Accounts are switched off in the demo.' } });
  const client = {
    from: (table) => query(db, table),
    rpc: async (name, args) => {
      try {
        return { data: rpcs[name](args), error: null };
      } catch (e) {
        return { data: null, error: { message: e.message } };
      }
    },
    auth: {
      getSession: async () => ({ data: { session: { user } } }),
      getUser: async () => ({ data: { user } }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
      signOut: async () => ({ error: null }),
      signInWithPassword: unavailable,
      signUp: unavailable,
      resetPasswordForEmail: unavailable,
      updateUser: unavailable,
    },
    realtime: { setAuth: async () => {} },
    getChannels: () => (channel ? [channel] : []),
    removeChannel: async () => {
      channel = null;
    },
    channel() {
      const made = {
        handlers: [],
        joined: false,
        on(_type, { event, table }, callback) {
          made.handlers.push({ event, table, callback });
          return made;
        },
        subscribe(callback) {
          made.joined = true;
          queueMicrotask(() => callback('SUBSCRIBED'));
          return made;
        },
      };
      channel = made;
      return made;
    },
  };

  return { client, advance, now: () => clock };
}

/** Start the demo against the real clock and return its stand-in client. */
export function startDemo() {
  const demo = createDemo();
  // Timers slow down in a hidden tab, so catch up on however long has passed.
  setInterval(() => {
    const behind = Math.floor((Date.now() - demo.now()) / 1000);
    if (behind > 0) demo.advance(Math.min(behind, 6 * 3600));
  }, 1000);
  return demo.client;
}
