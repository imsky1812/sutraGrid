// What needs an operator now, most urgent first: one card per vehicle.

import { isSpeeding, overLimit } from './fleet.js';

const CONFLICT_FOR_MS = 2 * 60_000;
const BREAKS_FOR_MS = 10 * 60_000;
export const RULE_BREAKS = new Set(['OVERSPEED', 'HARSH_BRAKE', 'WRONG_WAY']);

const RANK = { corridor: 0, conflict: 1, speeding: 2, breaks: 3 };
const time = (e) => Date.parse(e.occurred_at);

/**
 * `handled` says, per vehicle, up to what moment an operator has dealt with it.
 * Each card's `at` is the newest moment it covers, so handling a card means
 * recording its `at`, and anything newer brings the vehicle back.
 *
 * @param {{ entries: object[], corridors: object[], events: object[], handled?: Map<string, number>, now?: number }} given
 * @returns {{ key: string, vehicleId: string, kind: 'corridor'|'conflict'|'speeding'|'breaks',
 *             at: number, corridorId?: number, events: object[] }[]}
 */
export function buildAttention({ entries, corridors, events, handled = new Map(), now = Date.now() }) {
  const isNew = (e, vehicleId) => !(time(e) <= handled.get(vehicleId));
  const recent = new Map(); // vehicle id -> { conflicts, breaks }, newest first
  [...events]
    .sort((a, b) => time(b) - time(a))
    .filter((e) => isNew(e, e.vehicle_id))
    .forEach((e) => {
      const conflict = e.kind === 'CONFLICT' && now - time(e) <= CONFLICT_FOR_MS;
      const broke = RULE_BREAKS.has(e.kind) && now - time(e) <= BREAKS_FOR_MS;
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
    const covers = [...(seen?.conflicts ?? []), ...(seen?.breaks ?? [])];
    items.set(vehicleId, {
      key: `${kind}-${vehicleId}`, vehicleId, kind, events: covers, at: Math.max(0, ...covers.map(time)), ...extra,
    });
  };

  // A vehicle on its corridor may go over the limit: that is the point of one.
  corridors.forEach((c) => add(c.vehicle_id, 'corridor', { corridorId: c.id, at: Date.parse(c.started_at) }));
  recent.forEach((seen, id) => seen.conflicts.length && add(id, 'conflict'));
  entries
    .filter((e) => isSpeeding(e, now) && isNew(e.speeding, e.id))
    .sort((a, b) => overLimit(b, now) - overLimit(a, now))
    .forEach((e) => {
      add(e.id, 'speeding');
      const item = items.get(e.id);
      if (item.kind !== 'corridor') item.at = Math.max(item.at, time(e.speeding));
    });
  recent.forEach((seen, id) => seen.breaks.length && add(id, 'breaks'));

  return [...items.values()].sort((a, b) => RANK[a.kind] - RANK[b.kind]);
}

/**
 * The cards with something newer than was last announced for their vehicle.
 * `heard` (vehicle id -> moment) is brought up to date for the next call.
 */
export function arrivals(items, heard) {
  const fresh = items.filter((i) => i.at > (heard.get(i.vehicleId) ?? 0));
  items.forEach((i) => heard.set(i.vehicleId, Math.max(heard.get(i.vehicleId) ?? 0, i.at || 0, ...i.events.map(time))));
  return fresh;
}
