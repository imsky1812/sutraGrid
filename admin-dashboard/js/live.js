// Keeping the console current: the first read, Realtime, and what happens when
// Realtime stops without saying so.

import { supabase } from './backend.js';
import { loadRecentAlerts, onAlert, onReceipt } from './alerts.js';
import { loadCorridors, onCorridorChange, onSignalChange, onSignalCommand, onWarning } from './corridors.js';
import { eventEntry } from './describe.js';
import { driverOf, isStale } from './fleet.js';
import { loadHandled, onHandled } from './handled.js';
import { changed, log, state, vehicleOf } from './store.js';

/** Safety net: how often positions are read again regardless of Realtime. */
const RECONCILE_MS = 15_000;
const DIRECTORY_MS = 5 * 60_000;
const REJOIN_BASE_MS = 2_000;
const REJOIN_MAX_MS = 30_000;
const WEEK_MS = 7 * 86_400_000;
const EVENTS_KEPT = 200;

function setConnection(text, live) {
  if (state.connection.text === text && state.connection.live === live) return;
  state.connection = { text, live };
  changed('connection');
}

// ---------------------------------------------------------------------------
// Vehicles: plate, driver, type
// ---------------------------------------------------------------------------

let directoryAt = 0;
let directoryLoading = null;

/** Read once and kept: positions arrive far more often than a name changes.
 *  Includes vehicles that have never reported, so events can name them too. */
export function loadDirectory() {
  directoryLoading ??= (async () => {
    try {
      const { data, error } = await supabase
        .from('vehicles')
        .select('id, vehicle_number, driver_name, vehicle_type, is_emergency_authorized')
        .order('vehicle_number');
      directoryAt = Date.now();
      if (error) return error;
      state.vehicles = new Map((data ?? []).map((v) => [v.id, v]));
      changed('vehicles');
      return null;
    } finally {
      directoryLoading = null;
    }
  })();
  return directoryLoading;
}

/** A vehicle registered since the last read. Asked for at most every 5 s. */
function ensureKnown(id) {
  if (!state.vehicles.has(id) && Date.now() - directoryAt > 5_000) loadDirectory();
}

// ---------------------------------------------------------------------------
// Positions
// ---------------------------------------------------------------------------

const online = new Map(); // vehicle id -> whether it was live when last looked at

/** Log a vehicle going quiet or coming back. Only real changes count: one
 *  already offline when the console opened has not just gone offline. */
function noteLiveness(id) {
  const now = !isStale(state.positions.get(id));
  const before = online.get(id);
  online.set(id, now);
  if (!state.ready || before === now || (before === undefined && !now)) return;
  log({ title: now ? 'Online' : 'Offline', detail: vehicleOf(id) ? driverOf(vehicleOf(id)) : '', vehicleId: id });
}

function applyPosition(position) {
  if (typeof position?.vehicle_id !== 'string') return;
  if (!Number.isFinite(position.lat) || !Number.isFinite(position.lng)) return;
  const id = position.vehicle_id;
  // A slow re-read can land after a newer live update.
  const known = state.positions.get(id);
  if (known && Date.parse(position.updated_at) < Date.parse(known.updated_at)) return;
  state.positions.set(id, position);
  noteLiveness(id);
  ensureKnown(id);
  changed('fleet');
}

function forget(id) {
  state.positions.delete(id);
  online.delete(id);
  changed('fleet');
}

/** Read what the console should be showing. One row per vehicle, so cheap. */
export async function reconcile() {
  const [{ data, error }] = await Promise.all([supabase.from('vehicle_positions').select('*'), loadSpeeding()]);
  if (error) return setConnection('Cannot reach the server', false);

  const present = new Set((data ?? []).map((p) => p.vehicle_id));
  (data ?? []).forEach(applyPosition);
  // Rows deleted while nobody was listening.
  [...state.positions.keys()].filter((id) => !present.has(id)).forEach(forget);

  state.ready = true;
  changed('fleet');
  if (Date.now() - directoryAt > DIRECTORY_MS) loadDirectory();
  countViolations();
  return undefined;
}

/** The speeding breaks still open, each with the limit it was broken against. */
async function loadSpeeding() {
  const { data, error } = await supabase
    .from('violations')
    .select('id, vehicle_id, kind, speed_limit, occurred_at, cleared_at, detail')
    .eq('kind', 'SPEEDING')
    .is('cleared_at', null);
  if (error) return; // what is known already still stands
  state.speeding = new Map(data.map((v) => [v.vehicle_id, v]));
  changed('fleet');
}

function onViolation({ eventType, new: v }) {
  if (eventType === 'INSERT') {
    state.violations = (state.violations ?? 0) + 1;
    changed('violations');
  }
  if (v?.kind !== 'SPEEDING') return;
  if (!v.cleared_at) state.speeding.set(v.vehicle_id, v);
  else if (state.speeding.get(v.vehicle_id)?.id === v.id) state.speeding.delete(v.vehicle_id);
  changed('fleet');
}

async function countViolations() {
  const { count, error } = await supabase
    .from('violations')
    .select('id', { count: 'exact', head: true })
    .gte('occurred_at', new Date(Date.now() - WEEK_MS).toISOString());
  if (error || count === state.violations) return;
  state.violations = count ?? 0;
  changed('violations');
}

// ---------------------------------------------------------------------------
// Events: everything the database notices about a vehicle
// ---------------------------------------------------------------------------

function addEvent(e) {
  if (state.events.some((known) => known.id === e.id)) return;
  state.events.push(e);
  state.events.sort((a, b) => Date.parse(b.occurred_at) - Date.parse(a.occurred_at));
  state.events.length = Math.min(state.events.length, EVENTS_KEPT);
  log(eventEntry(e));
  ensureKnown(e.vehicle_id);
  changed('events');
}

/** So a console opened, or reconnected, mid-shift has context. As many as are
 *  kept, so a long time offline leaves no gap in the middle of the list. */
async function loadRecentEvents() {
  const { data } = await supabase
    .from('events')
    .select('id, vehicle_id, kind, occurred_at, detail')
    .order('occurred_at', { ascending: false })
    .limit(EVENTS_KEPT);
  (data ?? []).forEach(addEvent);
}

// ---------------------------------------------------------------------------
// Realtime
// ---------------------------------------------------------------------------

let current = null; // the channel in use
let channels = 0;
let joined = false;
let attempt = 0;
let rejoinTimer = 0;

/** 2s, 4s, 8s up to 30s, with jitter so many consoles do not retry in step. */
function backoff() {
  const base = Math.min(REJOIN_BASE_MS * 2 ** (attempt - 1), REJOIN_MAX_MS);
  return Math.round(base * (0.8 + Math.random() * 0.4));
}

function scheduleRejoin() {
  if (rejoinTimer) return;
  attempt = Math.min(attempt + 1, 6);
  const delay = backoff();
  setConnection(`Reconnecting in ${Math.round(delay / 1000)}s`, false);
  rejoinTimer = setTimeout(subscribe, delay);
}

/** Everything that produced no event while nobody was listening. */
const catchUp = () =>
  Promise.all([reconcile(), loadRecentEvents(), loadRecentAlerts(), loadCorridors(), loadHandled()]);

function subscribe() {
  clearTimeout(rejoinTimer);
  rejoinTimer = 0;
  joined = false;
  setConnection('Connecting', false);

  // One channel at a time: a stale one keeps its own retry loop. Closing takes
  // a round trip, and until then asking for the same name returns the old
  // channel, which refuses new handlers - so each attempt has its own name.
  current = null; // first, as a channel may report closing straight away
  supabase.getChannels().forEach((old) => supabase.removeChannel(old));
  const channel = supabase.channel(`sutra-fleet-${++channels}`);
  current = channel;
  const listen = (event, table, fn) => channel.on('postgres_changes', { event, schema: 'public', table }, fn);
  listen('*', 'vehicle_positions', (p) => (p.eventType === 'DELETE' ? forget(p.old?.vehicle_id) : applyPosition(p.new)));
  listen('*', 'violations', onViolation);
  listen('*', 'attention_handled', onHandled);
  listen('INSERT', 'events', (p) => addEvent(p.new));
  listen('INSERT', 'alerts', (p) => onAlert(p.new));
  listen('INSERT', 'alert_receipts', (p) => onReceipt(p.new));
  listen('*', 'corridors', onCorridorChange);
  listen('UPDATE', 'corridor_signals', onSignalChange);
  listen('INSERT', 'corridor_warnings', onWarning);
  listen('*', 'signal_commands', onSignalCommand);

  channel.subscribe((status) => {
    // One already replaced still reports that it closed.
    if (channel !== current) return;
    if (status === 'SUBSCRIBED') {
      joined = true;
      attempt = 0;
      setConnection('Live', true);
      catchUp();
      return;
    }
    joined = false;
    scheduleRejoin();
  });
}

export function startLive() {
  // Not left to Realtime, which may never connect.
  catchUp().finally(() => {
    state.caughtUp = true;
    changed('fleet');
  });
  subscribe();

  // Realtime is the fast path, not the only one. After a sleep, a tunnel or an
  // expired token the socket can look open and deliver nothing.
  setInterval(() => document.visibilityState === 'visible' && reconcile(), RECONCILE_MS);

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    reconcile();
    if (!joined) subscribe();
  });

  // A vehicle that stops reporting sends nothing to say so.
  setInterval(() => {
    [...state.positions.keys()].forEach(noteLiveness);
    changed('fleet');
  }, 5_000);
}
