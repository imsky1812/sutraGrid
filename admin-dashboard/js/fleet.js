// How the fleet is read: who is live, who is moving, and which rows a filter
// keeps. No browser and no network, so supabase/tests/console_views.test.mjs
// can test it.

export const STALE_AFTER_MS = 30_000;
/** Below this a phone's GPS wobble looks like movement. */
const MOVING_KMH = 2;

export const num = (v, f = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : f);

/** Offline: no fix for 30 seconds, or no time that can be trusted. */
export function isStale(position, now = Date.now()) {
  const at = Date.parse(position?.updated_at);
  // NaN compares false with everything, so test for it or it reads as live.
  return !Number.isFinite(at) || now - at > STALE_AFTER_MS;
}

export function motionOf(position, now = Date.now()) {
  if (isStale(position, now)) return 'quiet';
  return num(position.speed) >= MOVING_KMH ? 'moving' : 'stopped';
}

/** The limit where a speeding vehicle is now, and whose it is. The rule break
 *  itself keeps the strictest limit it was broken against, for the record. */
export const limitNow = ({ speed_limit: strictest, detail }) =>
  detail?.now_limit != null
    ? { limit: Number(detail.now_limit), place: detail.now_place ?? null }
    : { limit: Number(strictest), place: detail?.place ?? null };

/**
 * How far over the limit a vehicle is now, in km/h; 0 when it is not speeding.
 * Speeding is the database's call: only it knows the limit of the zone or road
 * the vehicle is on. `entry.speeding` is the rule break it has open, if any.
 */
export function overLimit(entry, now = Date.now()) {
  if (!entry.speeding || isStale(entry.position, now)) return 0;
  return Math.max(0, num(entry.position.speed) - limitNow(entry.speeding).limit);
}
export const isSpeeding = (entry, now) => overLimit(entry, now) > 0;

export const plateOf = (vehicle) => vehicle?.vehicle_number ?? 'Unknown plate';
export const driverOf = (vehicle) => vehicle?.driver_name ?? 'Unknown driver';

const squash = (s) => s.toLowerCase().replace(/\s+/g, '');
export const matchesVehicle = (vehicle, query) =>
  squash(`${plateOf(vehicle)}|${driverOf(vehicle)}`).includes(squash(query));

const FILTERS = {
  all: () => true,
  emergency: (e) => !!e.vehicle?.is_emergency_authorized,
  speeding: isSpeeding,
};

export function countFilters(entries, now = Date.now()) {
  const count = (name) => entries.filter((e) => FILTERS[name](e, now)).length;
  return { all: count('all'), emergency: count('emergency'), speeding: count('speeding') };
}

export function groupFleet(entries, { filter, sort, query, now = Date.now() }) {
  const rows = entries
    .filter((e) => FILTERS[filter](e, now))
    .filter((e) => matchesVehicle(e.vehicle, query));

  const byPlate = (a, b) => plateOf(a.vehicle).localeCompare(plateOf(b.vehicle));
  rows.sort(sort === 'speed' ? (a, b) => num(b.position.speed) - num(a.position.speed) || byPlate(a, b) : byPlate);

  const groups = { moving: [], stopped: [], quiet: [] };
  rows.forEach((e) => groups[motionOf(e.position, now)].push(e));
  return groups;
}
