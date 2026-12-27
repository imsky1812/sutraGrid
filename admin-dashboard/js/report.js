// The weekly report: one line a vehicle, as a file a spreadsheet opens.

const HEAD = ['Vehicle', 'Driver', 'Trips', 'Distance (km)', 'Driving (hours)', 'Top speed (km/h)',
  'Speeding', 'Harsh braking', 'Wrong way', 'Rule breaks per 100 km'];
const KINDS = ['SPEEDING', 'HARSH_BRAKE', 'WRONG_WAY'];

const tenth = (n) => Math.round(n * 10) / 10;

function line(name, driver, trips, breaks) {
  const km = trips.reduce((sum, t) => sum + Number(t.distance_m), 0) / 1000;
  const hours = trips.reduce((sum, t) => sum + Date.parse(t.ended_at) - Date.parse(t.started_at), 0) / 3_600_000;
  const top = trips.reduce((max, t) => Math.max(max, Number(t.top_speed) || 0), 0);
  return [
    name, driver, trips.length, tenth(km), tenth(hours), Math.round(top),
    ...KINDS.map((kind) => breaks.filter((b) => b.kind === kind).length),
    km ? tenth((breaks.length / km) * 100) : '',
  ];
}

/** @param {Map<string, object[]>} trips  By vehicle id. */
export function weekRows(vehicles, trips, breaks) {
  return [
    HEAD,
    ...vehicles.map((v) => line(v.vehicle_number, v.driver_name, trips.get(v.id) ?? [], breaks.filter((b) => b.vehicle_id === v.id))),
    line('Whole fleet', '', [...trips.values()].flat(), breaks),
  ];
}

function cell(value) {
  if (typeof value === 'number') return String(value);
  // Drivers type their own names, and a spreadsheet runs a cell that starts like
  // a formula. A leading quote makes it text.
  const text = /^[=+\-@\t\r]/.test(value) ? `'${value}` : String(value ?? '');
  return `"${text.replaceAll('"', '""')}"`;
}

/** The mark at the start is how Excel knows the file is UTF-8. */
export const toCsv = (rows) => `\uFEFF${rows.map((row) => `${row.map(cell).join(',')}\r\n`).join('')}`;
