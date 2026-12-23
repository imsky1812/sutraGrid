// How events, rule breaks and corridors read. Text only: what comes from a
// payload is returned as a string and placed with textContent by the caller.

const kmh = (v) => `${Number(v).toFixed(0)} km/h`;
const has = (v) => v !== undefined && v !== null;

const lasted = (seconds) => (seconds < 60 ? `${seconds}s` : `${Math.round(seconds / 60)} min`);

export function describeViolation(v) {
  const started = new Date(v.occurred_at);
  const d = v.detail ?? {};
  const base = {
    when: started.toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' }),
    where: `${Number(v.lat).toFixed(4)}, ${Number(v.lng).toFixed(4)}`,
  };

  if (v.kind === 'HARSH_BRAKE') {
    return {
      ...base,
      headline: 'Harsh braking',
      why: has(d.from_kmh)
        ? `${d.from_kmh} to ${d.to_kmh} km/h in ${d.seconds}s (${d.decel_mps2} m/s²)`
        : `Braked hard from ${kmh(v.speed)}`,
    };
  }
  if (v.kind === 'WRONG_WAY') {
    return { ...base, headline: 'Wrong way', why: `Against one-way ${d.road ?? 'road'} at ${kmh(v.speed)}` };
  }

  const over = Number(v.speed) - Number(v.speed_limit);
  const seconds = v.cleared_at ? Math.max(1, Math.round((new Date(v.cleared_at) - started) / 1000)) : null;
  return {
    ...base,
    headline: `Speeding, ${kmh(v.speed)}`,
    why:
      `${over.toFixed(0)} km/h over the ${Number(v.speed_limit).toFixed(0)} limit` +
      (d.place ? ` (${d.place})` : '') +
      (seconds ? ` for ${lasted(seconds)}` : ', still open'),
  };
}

const EVENTS = {
  ZONE_ENTER: ['Entered zone', 'zone', (d) => d.zone ?? ''],
  ZONE_EXIT: ['Left zone', 'zone', (d) => `${d.zone ?? ''}${has(d.minutes_inside) ? ` after ${d.minutes_inside} min` : ''}`],
  OVERSPEED: ['Speeding', 'warn', (d) =>
    has(d.speed) ? `${d.speed} km/h, limit ${d.limit}${d.place ? ` (${d.place})` : ''}` : ''],
  HARSH_BRAKE: ['Harsh braking', 'warn', (d) =>
    has(d.from_kmh) ? `${d.from_kmh} to ${d.to_kmh} km/h in ${d.seconds}s` : ''],
  WRONG_WAY: ['Wrong way', 'warn', (d) => `Against one-way ${d.road ?? 'road'}`],
  CONFLICT: ['Collision warning', 'warn', (d) => `Crossing paths${has(d.speed) ? ` at ${d.speed} km/h` : ''}`],
  CORRIDOR_START: ['Corridor opened', 'corridor', (d) => (d.destination ? `To ${d.destination}` : '')],
  CORRIDOR_END: ['Corridor ended', 'corridor', (d) =>
    [d.destination, has(d.minutes) ? `${d.minutes} min` : null].filter(Boolean).join(', ')],
};

export function describeEvent(e) {
  const known = EVENTS[e.kind];
  if (known) return { title: known[0], detail: known[2](e.detail ?? {}), tone: known[1] };
  // A kind added to the database after this console was deployed.
  const words = String(e.kind ?? 'Event').toLowerCase().replaceAll('_', ' ');
  return { title: words.charAt(0).toUpperCase() + words.slice(1), detail: '', tone: 'plain' };
}

/** A row of the events table as an entry of the activity list. */
export const eventEntry = (e) => ({
  key: `event-${e.id}`, eventId: e.id, kind: e.kind, ...describeEvent(e), vehicleId: e.vehicle_id, at: Date.parse(e.occurred_at),
});

export const SIGNAL_LABEL = { WAITING: 'waiting', PREEMPT: 'clearing', GREEN: 'green', PASSED: 'passed' };
const COMMAND_LABEL = { PREEMPT: 'pre-empt', HOLD_GREEN: 'hold green', RELEASE: 'release' };

export function corridorProgress(signals) {
  const ordered = [...signals].sort((a, b) => a.seq - b.seq);
  return {
    total: ordered.length,
    cleared: ordered.filter((s) => s.state === 'PASSED').length,
    next: ordered.find((s) => s.state !== 'PASSED') ?? null,
    ordered,
  };
}

/** What this corridor last asked a city's controller, or would have asked. */
export function describeCommand(commands) {
  const last = commands[commands.length - 1];
  if (!last) return null;
  const outcome = [String(last.status ?? '').toLowerCase(), last.response?.reason].filter(Boolean).join(', ');
  return `Last request: ${COMMAND_LABEL[last.command] ?? last.command} junction ${last.osm_id}` +
    (has(last.eta_s) ? `, ${last.eta_s}s away` : '') +
    (outcome ? ` (${outcome})` : '');
}

const COMPASS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
export const compass = (degrees) => COMPASS[Math.round((((degrees % 360) + 360) % 360) / 45) % 8];
