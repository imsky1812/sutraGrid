/** Distances and vehicles, said the same way everywhere. */

export function distanceWords(metres: number): string {
  return metres >= 1000 ? `${(metres / 1000).toFixed(1)} km` : `${Math.round(metres)} m`;
}

/** What telemetry.ts does during a shift, in short. Slow or parked is less often. */
export function reportingWords(isEmergencyAuthorized: boolean): string {
  return `Position sent every second${isEmergencyAuthorized ? '' : ' while moving'}`;
}

const VEHICLES: Record<string, string> = {
  AMBULANCE: 'Ambulance',
  POLICE: 'Police vehicle',
  FIRE: 'Fire engine',
};

export function vehicleWords(vehicle: { vehicle_type: string; is_emergency?: boolean }): string {
  return VEHICLES[vehicle.vehicle_type] ?? (vehicle.is_emergency ? 'Emergency vehicle' : 'Vehicle');
}
