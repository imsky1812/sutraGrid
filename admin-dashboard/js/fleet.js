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

export const isSpeeding = (entry, speedLimit, now = Date.now()) =>
  !isStale(entry.position, now) && num(entry.position.speed) > speedLimit;

export const plateOf = (vehicle) => vehicle?.vehicle_number ?? 'Unknown plate';
export const driverOf = (vehicle) => vehicle?.driver_name ?? 'Unknown driver';

const squash = (s) => s.toLowerCase().replace(/\s+/g, '');

const FILTERS = {
  all: () => true,
  emergency: (e) => !!e.vehicle?.is_emergency_authorized,
  speeding: (e, { speedLimit, now }) => isSpeeding(e, speedLimit, now),
};

export function countFilters(entries, { speedLimit, now = Date.now() }) {
  const count = (name) => entries.filter((e) => FILTERS[name](e, { speedLimit, now })).length;
  return { all: count('all'), emergency: count('emergency'), speeding: count('speeding') };
}

export function groupFleet(entries, { filter, sort, query, speedLimit, now = Date.now() }) {
  const wanted = squash(query);
  const rows = entries
    .filter((e) => FILTERS[filter](e, { speedLimit, now }))
    .filter((e) => !wanted || squash(`${plateOf(e.vehicle)}|${driverOf(e.vehicle)}`).includes(wanted));

  const byPlate = (a, b) => plateOf(a.vehicle).localeCompare(plateOf(b.vehicle));
  rows.sort(sort === 'speed' ? (a, b) => num(b.position.speed) - num(a.position.speed) || byPlate(a, b) : byPlate);

  const groups = { moving: [], stopped: [], quiet: [] };
  rows.forEach((e) => groups[motionOf(e.position, now)].push(e));
  return groups;
}
