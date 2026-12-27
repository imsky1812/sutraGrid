// Which entries of the activity list a search keeps.

import { matchesVehicle } from './fleet.js';

export const GROUPS = {
  breaks: ['OVERSPEED', 'HARSH_BRAKE', 'WRONG_WAY', 'CONFLICT'],
  zones: ['ZONE_ENTER', 'ZONE_EXIT'],
  corridors: ['CORRIDOR_START', 'CORRIDOR_END'],
};

export const vehiclesMatching = (query, vehicles) =>
  [...vehicles.values()].filter((v) => matchesVehicle(v, query)).map((v) => v.id);

export function keepsEntry(entry, { query, group }, vehicles) {
  if (group !== 'all' && !GROUPS[group].includes(entry.kind)) return false;
  return !query || (!!entry.vehicleId && matchesVehicle(vehicles.get(entry.vehicleId), query));
}
