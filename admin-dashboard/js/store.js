// What the console knows, and who wants to hear when it changes.
//
// Panels read `state` and never call each other. Whoever changes something
// calls changed('topic'), and listeners run once per burst however many
// positions arrived in it.

import { plateOf } from './fleet.js';

export const state = {
  isOperator: false,
  uid: null,
  positions: new Map(), // vehicle id -> latest position row
  vehicles: new Map(), // vehicle id -> plate, driver, type, authorization
  speeding: new Map(), // vehicle id -> the speeding break the database has open
  handled: new Map(), // vehicle id -> the moment up to which it was dealt with
  events: [], // recent rows of the events table, newest first
  log: [], // the activity list, newest first
  violations: null, // rule breaks this week, once counted
  corridors: new Map(), // corridor id -> see corridors.js
  zones: [],
  alerts: new Map(), // alert id -> { alert, receipts: Map(vehicle id -> time) }
  mine: new Set(), // alerts sent from this console
  connection: { text: 'Connecting', live: false },
  filter: 'all',
  sort: 'plate',
  query: '',
  route: { name: 'home' },
  following: false,
  replaying: false,
  heat: false,
  ready: false, // the first full read of the fleet has landed
  caughtUp: false, // and so has everything else there was to read at the start
};

export const vehicleOf = (id) => state.vehicles.get(id) ?? null;
export const plateFor = (id) => plateOf(vehicleOf(id));
export function entryOf(id) {
  const position = state.positions.get(id);
  return position ? { id, position, vehicle: vehicleOf(id), speeding: state.speeding.get(id) ?? null } : null;
}
export const entries = () => [...state.positions.keys()].map(entryOf);

const listeners = new Map(); // topic -> Set(fn)
const pending = new Set();
let timer = 0;

/** Run fn after any of these topics change. Returns a function that stops it. */
export function on(topics, fn) {
  topics.forEach((topic) => {
    if (!listeners.has(topic)) listeners.set(topic, new Set());
    listeners.get(topic).add(fn);
  });
  return () => topics.forEach((topic) => listeners.get(topic).delete(fn));
}

function flush() {
  timer = 0;
  const due = new Set();
  pending.forEach((topic) => listeners.get(topic)?.forEach((fn) => due.add(fn)));
  pending.clear();
  due.forEach((fn) => {
    try {
      fn();
    } catch (e) {
      // One panel failing must not stop the others from updating.
      console.error('[sutra] update failed', e);
    }
  });
}

export function changed(...topics) {
  topics.forEach((topic) => pending.add(topic));
  // A timer, not an animation frame: frames stop while the tab is hidden.
  timer ||= setTimeout(flush, 30);
}

const MAX_LOG = 150;
let logId = 0;

/** Add to the activity list. The plate is looked up when drawn, so an entry
 *  logged before its vehicle has loaded still ends up named. */
export function log({ key = `local-${++logId}`, tone = 'plain', title, detail = '', vehicleId = null, at = Date.now(), ...more }) {
  if (state.log.some((row) => row.key === key)) return;
  state.log.push({ key, tone, title, detail, vehicleId, at: new Date(at).getTime(), ...more });
  state.log.sort((a, b) => b.at - a.at);
  state.log.length = Math.min(state.log.length, MAX_LOG);
  changed('log');
}
