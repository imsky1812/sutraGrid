// Green corridors.
//
// The route and the drivers warned are real. The signal states are SIMULATED:
// SUTRA does not control traffic lights, and every view of a corridor says so.

import { supabase } from './backend.js';
import { SIGNAL_LABEL } from './describe.js';
import { el } from './dom.js';
import { frame, lineFeature, pin, removeOverlay, ROUND, setOverlay } from './map.js';
import { fetchAll } from './pages.js';
import { changed, log, state } from './store.js';
import { token } from './theme.js';

export const SIMULATED = 'Simulated signals. No traffic light is being controlled.';

function placeSignal(item, signal) {
  item.signals.set(signal.id, signal);
  if (!item.pins.has(signal.id)) {
    const marker = pin(el('span', { class: 'junction' }), signal);
    if (!marker) return;
    item.pins.set(signal.id, marker);
  }
  const dot = item.pins.get(signal.id).getElement();
  // The marker's own classes belong to the map library, so only the state is set.
  dot.dataset.state = signal.state;
  dot.title = `Junction ${signal.seq}: ${SIGNAL_LABEL[signal.state] ?? signal.state} (simulated)`;
}

function drawRoute(item) {
  if (item.route.length < 2) return;
  setOverlay(`corridor:${item.corridor.id}`, lineFeature(item.route), () => [
    { type: 'line', layout: ROUND, paint: { 'line-color': token('--green-fill'), 'line-width': 15, 'line-opacity': 0.25 } },
    { type: 'line', layout: ROUND, paint: { 'line-color': token('--green-fill'), 'line-width': 5 } },
  ]);
}

function remove(id) {
  const item = state.corridors.get(id);
  if (!item) return;
  item.pins.forEach((marker) => marker.remove());
  removeOverlay(`corridor:${id}`);
  state.corridors.delete(id);
  changed('corridors');
}

async function load(corridor) {
  if (state.corridors.has(corridor.id)) return;
  const item = {
    corridor,
    route: [],
    signals: new Map(),
    pins: new Map(),
    warned: new Set(),
    commands: [], // what SUTRA asked, or in simulation would have asked, the city
  };
  state.corridors.set(corridor.id, item);
  changed('corridors');

  const rows = (table, columns, order) => {
    const query = supabase.from(table).select(columns).eq('corridor_id', corridor.id);
    return order ? query.order(order) : query;
  };
  try {
    const [route, signals, warnings, commands] = await Promise.all([
      fetchAll(() => rows('corridor_route_points', 'lat, lng', 'seq')),
      rows('corridor_signals', '*', 'seq'),
      rows('corridor_warnings', 'vehicle_id'),
      rows('signal_commands', 'id, command, osm_id, eta_s, status, response', 'id'),
    ]);
    if (state.corridors.get(corridor.id) !== item) return; // ended meanwhile
    item.route = route;
    // Live updates that arrived while loading are newer than what was read.
    (signals.data ?? []).filter((s) => !item.signals.has(s.id)).forEach((s) => placeSignal(item, s));
    (warnings.data ?? []).forEach((w) => item.warned.add(w.vehicle_id));
    const newer = item.commands.filter((c) => !commands.data?.some((d) => d.id === c.id));
    item.commands = [...(commands.data ?? []), ...newer];
    drawRoute(item);
  } catch (e) {
    log({ tone: 'warn', title: 'Could not load the corridor', detail: e?.message ?? String(e), vehicleId: corridor.vehicle_id });
  }
  changed('corridors');
}

export async function loadCorridors() {
  const { data, error } = await supabase
    .from('corridors')
    .select('*')
    .eq('status', 'ACTIVE')
    .gt('expires_at', new Date().toISOString());
  if (error) return log({ tone: 'warn', title: 'Could not load corridors', detail: error.message });
  // One that ended while the connection was down sent no event.
  const active = new Set(data.map((c) => c.id));
  [...state.corridors.keys()].filter((id) => !active.has(id)).forEach(remove);
  return Promise.all(data.map(load));
}

export const corridorOf = (vehicleId) =>
  [...state.corridors.values()].find((item) => item.corridor.vehicle_id === vehicleId) ?? null;

export const frameCorridor = (item) => frame(item.route);

export function onCorridorChange({ new: corridor }) {
  if (!corridor?.id) return;
  // Opening and closing are logged from the events table, like everything else.
  if (corridor.status === 'ACTIVE') load(corridor);
  else remove(corridor.id);
}

export function onSignalChange({ new: signal }) {
  const item = state.corridors.get(signal.corridor_id);
  if (!item) return;
  placeSignal(item, signal);
  changed('corridors');
}

export function onWarning({ new: warning }) {
  const item = state.corridors.get(warning.corridor_id);
  if (!item) return;
  item.warned.add(warning.vehicle_id);
  changed('corridors');
}

export function onSignalCommand({ new: command }) {
  const item = state.corridors.get(command?.corridor_id);
  if (!item) return;
  const i = item.commands.findIndex((c) => c.id === command.id);
  if (i >= 0) item.commands[i] = command;
  else item.commands.push(command);
  changed('corridors');
}

/** A corridor lapses at expires_at without any event, so sweep for those. */
export const sweepCorridors = () =>
  setInterval(() => {
    [...state.corridors.values()]
      .filter((item) => Date.parse(item.corridor.expires_at) <= Date.now())
      .forEach((item) => remove(item.corridor.id));
  }, 30_000);
