// What needs an operator now, most urgent first: one card per vehicle.

import { isSpeeding, num } from './fleet.js';

const CONFLICT_FOR_MS = 2 * 60_000;
const BREAKS_FOR_MS = 10 * 60_000;
export const RULE_BREAKS = new Set(['OVERSPEED', 'HARSH_BRAKE', 'WRONG_WAY']);

const RANK = { corridor: 0, conflict: 1, speeding: 2, breaks: 3 };

/**
 * @param {{ entries: object[], corridors: object[], events: object[], speedLimit: number, now: number }} given
 * @returns {{ key: string, vehicleId: string, kind: 'corridor'|'conflict'|'speeding'|'breaks',
 *             corridorId?: number, events: object[] }[]}
 */
export function buildAttention({ entries, corridors, events, speedLimit, now = Date.now() }) {
  const age = (e) => now - Date.parse(e.occurred_at);
  const recent = new Map(); // vehicle id -> { conflicts, breaks }, newest first
  [...events]
    .sort((a, b) => Date.parse(b.occurred_at) - Date.parse(a.occurred_at))
    .forEach((e) => {
      const conflict = e.kind === 'CONFLICT' && age(e) <= CONFLICT_FOR_MS;
      const broke = RULE_BREAKS.has(e.kind) && age(e) <= BREAKS_FOR_MS;
      if (!conflict && !broke) return;
      const seen = recent.get(e.vehicle_id) ?? { conflicts: [], breaks: [] };
      seen[conflict ? 'conflicts' : 'breaks'].push(e);
      recent.set(e.vehicle_id, seen);
    });

  const items = new Map();
  const add = (vehicleId, kind, extra = {}) => {
    // Called in order of urgency, so the first reason for a vehicle stands.
    if (items.has(vehicleId)) return;
    const seen = recent.get(vehicleId);
    items.set(vehicleId, {
      key: `${kind}-${vehicleId}`, vehicleId, kind,
      events: [...(seen?.conflicts ?? []), ...(seen?.breaks ?? [])],
      ...extra,
    });
  };

  // A vehicle on its corridor may go over the limit: that is the point of one.
  corridors.forEach((c) => add(c.vehicle_id, 'corridor', { corridorId: c.id }));
  recent.forEach((seen, id) => seen.conflicts.length && add(id, 'conflict'));
  entries
    .filter((e) => isSpeeding(e, speedLimit, now))
    .sort((a, b) => num(b.position.speed) - num(a.position.speed))
    .forEach((e) => add(e.position.vehicle_id, 'speeding'));
  recent.forEach((seen, id) => seen.breaks.length && add(id, 'breaks'));

  return [...items.values()].sort((a, b) => RANK[a.kind] - RANK[b.kind]);
}
