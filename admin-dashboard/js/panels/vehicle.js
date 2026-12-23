// One vehicle: what it is doing, its week, and what it was told.

import { formatSeen } from '../../console-math.js';
import { formatDuration } from '../../replay-math.js';
import { supabase } from '../backend.js';
import { corridorOf, frameCorridor, SIMULATED } from '../corridors.js';
import { compass, describeCommand, describeViolation } from '../describe.js';
import { button, el, keyed, plateEl, setText } from '../dom.js';
import { driverOf, isSpeeding, isStale, num } from '../fleet.js';
import { icon, vehicleIcon } from '../icons.js';
import { follow, unfollow } from '../map.js';
import { startReplay } from '../replay.js';
import { entryOf, on, plateFor, state, vehicleOf } from '../store.js';
import { weekStrip } from '../week.js';
import { junctionTrack } from './fleet.js';
import { panelHead } from './head.js';
import { alertList, composer } from './message.js';

const DAYS = 7;
const REFRESH_MS = 60_000; // a trip under way keeps growing
const SHORT = 5;
const TYPE = { NORMAL: 'Vehicle', AMBULANCE: 'Ambulance', POLICE: 'Police', FIRE: 'Fire engine' };

const km = (metres) => (Number(metres) / 1000).toFixed(1);
const dayTime = (iso) => new Date(iso).toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' });

// ---------------------------------------------------------------------------
// Status
// ---------------------------------------------------------------------------

function statusBlock(id) {
  const speed = el('strong', { class: 'speed' });
  const unit = el('span', { class: 'speed-unit' });
  const line = el('p');
  const place = el('p', { class: 'muted small' });
  const note = el('p', { class: 'warn' });
  return {
    node: el('div', { class: 'status' }, [el('div', { class: 'speed-row' }, [speed, unit]), el('div', {}, [line, place, note])]),
    update() {
      const entry = entryOf(id);
      if (!entry) {
        setText(speed, '');
        setText(unit, '');
        setText(line, state.ready ? 'This vehicle has not reported a position.' : 'Loading…');
        setText(place, '');
        note.hidden = true;
        return;
      }
      const { position } = entry;
      const now = num(position.speed);
      const stale = isStale(position);
      // A phone that died at 60 km/h is not still doing 60 km/h.
      setText(speed, stale ? 'Offline' : now.toFixed(0));
      setText(unit, stale ? '' : 'km/h');
      speed.classList.toggle('warn', isSpeeding(entry, state.speedLimit));
      const heading = num(position.heading, -1);
      const going = now >= 2 && heading >= 0 ? `Heading ${compass(heading)}` : 'Not moving';
      setText(line, stale
        ? `Last seen ${formatSeen(position.updated_at)}, at ${now.toFixed(0)} km/h`
        : `${going}, updated ${formatSeen(position.updated_at)}`);
      setText(place, `${position.lat.toFixed(5)}, ${position.lng.toFixed(5)}`);
      setText(note, position.alert_message ?? '');
      note.hidden = !position.alert_message;
    },
  };
}

function corridorBlock(id) {
  const track = junctionTrack();
  const progress = el('p');
  const asked = el('p', { class: 'muted small' });
  const title = el('h3');
  const node = el('section', { class: 'block corridor-block' }, [
    title, track.node, progress, asked,
    el('p', { class: 'small', text: SIMULATED }),
    button('Show the route', () => {
      unfollow();
      frameCorridor(corridorOf(id));
    }),
  ]);
  return {
    node,
    update() {
      const item = corridorOf(id);
      node.hidden = !item;
      if (!item) return;
      setText(title, `Green corridor to ${item.corridor.destination_name ?? 'destination'}`);
      const n = item.warned.size;
      setText(progress, `${track.update([...item.signals.values()])}. ${n} driver${n === 1 ? '' : 's'} warned.`);
      const last = describeCommand(item.commands);
      setText(asked, last ?? '');
      asked.hidden = !last;
    },
  };
}

// ---------------------------------------------------------------------------
// The week
// ---------------------------------------------------------------------------

function strip(id, trips, violations) {
  const percent = (f) => `${(f * 100).toFixed(2)}%`;
  const rows = weekStrip(trips, violations, { days: DAYS }).map((day, i) =>
    el('div', { class: 'day' }, [
      el('span', { class: 'day-name', text: i === 0 ? 'Today' : day.date.toLocaleDateString([], { weekday: 'short' }) }),
      el('div', { class: 'day-track' }, [
        ...day.blocks.map(({ from, to, trip }) =>
          // Not a tab stop: the trip list below holds the same trips.
          el('button', {
            class: 'day-trip', tabIndex: -1, 'aria-label': `Replay trip of ${dayTime(trip.started_at)}`,
            title: `${dayTime(trip.started_at)}, ${km(trip.distance_m)} km`,
            style: { left: percent(from), width: percent(to - from) },
            onclick: () => startReplay(id, trip),
          })),
        ...day.marks.map((at) => el('span', { class: 'day-mark', style: { left: percent(at) } })),
      ]),
    ]));
  const hours = el('div', { class: 'day hours', 'aria-hidden': 'true' }, [
    el('span'),
    el('div', { class: 'day-hours' }, ['00', '06', '12', '18', '24'].map((h) => el('span', { text: h }))),
  ]);
  return el('div', { class: 'strip' }, [...rows, hours]);
}

/** A list that starts short, with a button for the rest. */
function shortList(items, draw, noun, open) {
  const list = el('ul', { class: 'plain-list' });
  const more = button(`Show all ${items.length} ${noun}`, () => {
    open[noun] = true;
    fill();
  });
  const fill = () => {
    const all = open[noun] || items.length <= SHORT + 1;
    list.replaceChildren(...(all ? items : items.slice(0, SHORT)).map(draw));
    more.hidden = all;
  };
  fill();
  return [list, more];
}

function historyBlock(id) {
  const node = el('section', { class: 'block' });
  const open = {}; // which lists have been expanded, kept across refreshes
  let shown = '';

  const tripRow = (trip) => {
    const breaks = Number(trip.violations);
    return el('li', {}, [
      el('button', { class: 'trip', 'data-trip': trip.started_at, onclick: () => startReplay(id, trip) }, [
        icon('play'),
        el('span', { class: 'trip-when', text: dayTime(trip.started_at) }),
        el('span', { class: 'trip-what', text: `${km(trip.distance_m)} km, ${formatDuration(Date.parse(trip.ended_at) - Date.parse(trip.started_at))}, top ${Number(trip.top_speed).toFixed(0)} km/h` }),
        breaks > 0 && el('span', { class: 'warn small', text: `${breaks} rule break${breaks === 1 ? '' : 's'}` }),
      ]),
    ]);
  };
  const breakRow = (v) => {
    const d = describeViolation(v);
    return el('li', { class: 'break' }, [
      el('div', { class: 'act-head' }, [el('strong', { class: 'act-title warn', text: d.headline }), el('time', { class: 'muted small', text: d.when })]),
      el('p', { text: d.why }),
      el('p', { class: 'muted small', text: `At ${d.where}` }),
    ]);
  };

  const mark = () => node.querySelectorAll('[data-trip]').forEach((row) =>
    row.setAttribute('aria-pressed', String(state.replaying === row.dataset.trip)));

  async function load() {
    const [trips, broken] = await Promise.all([
      supabase.rpc('vehicle_trips', { p_vehicle_id: id, p_days: DAYS }),
      supabase
        .from('violations')
        .select('kind, speed, speed_limit, lat, lng, occurred_at, cleared_at, detail')
        .eq('vehicle_id', id)
        .gte('occurred_at', new Date(Date.now() - DAYS * 86_400_000).toISOString())
        .order('occurred_at', { ascending: false }),
    ]);
    if (!node.isConnected) return; // another vehicle was chosen
    const error = trips.error ?? broken.error;
    if (error) {
      if (!shown) node.replaceChildren(el('h3', { text: 'Last 7 days' }), el('p', { class: 'warn', text: `Could not load the history. ${error.message}` }));
      return;
    }
    // Redraw only when something changed, to keep focus and scroll position.
    const now = JSON.stringify([trips.data, broken.data]);
    if (now === shown) return;
    shown = now;
    draw(trips.data ?? [], broken.data ?? []);
  }

  function draw(trips, violations) {
    // From trips, which count moving points only. Summing every point counted a
    // parked phone's GPS wobble as distance driven.
    const metres = trips.reduce((sum, t) => sum + Number(t.distance_m), 0);
    const top = trips.reduce((max, t) => Math.max(max, Number(t.top_speed) || 0), 0);
    const focused = node.contains(document.activeElement) ? document.activeElement.dataset.trip : null;
    node.replaceChildren(
      el('h3', { text: 'Last 7 days' }),
      el('p', {
        text: trips.length
          ? `${km(metres)} km in ${trips.length} trip${trips.length === 1 ? '' : 's'}, top speed ${top.toFixed(0)} km/h.`
          : 'No trips. Time spent parked is not counted as driving.',
      }),
      strip(id, trips, violations),
      el('h3', { text: `Trips (${trips.length})`, hidden: !trips.length }),
      ...shortList(trips, tripRow, 'trips', open),
      el('h3', { text: `Rule breaks (${violations.length})` }),
      ...(violations.length ? shortList(violations, breakRow, 'rule breaks', open) : [el('p', { class: 'muted', text: 'None this week.' })]),
    );
    mark();
    if (focused) node.querySelector(`[data-trip="${CSS.escape(focused)}"]`)?.focus({ preventScroll: true });
  }

  node.append(el('h3', { text: 'Last 7 days' }), el('p', { class: 'muted', text: 'Loading…' }));
  return { node, load, mark };
}

// ---------------------------------------------------------------------------

export function mountVehicle(root, { id }) {
  const plate = plateEl('', true);
  const who = el('p', { class: 'who' });
  const status = statusBlock(id);
  const corridor = corridorBlock(id);
  const history = historyBlock(id);
  const alerts = alertList({ vehicleId: id, empty: 'None in the last 2 hours.' });

  const followBtn = button('Follow', () => (state.following ? unfollow() : follow(id)), { symbol: 'follow' });
  const actions = el('div', { class: 'actions' }, [followBtn]);
  const compose = el('div', { class: 'compose', hidden: true });
  let form = null;
  if (state.isOperator) {
    const toggle = button('Send alert', () => {
      compose.hidden = !compose.hidden;
      toggle.setAttribute('aria-expanded', String(!compose.hidden));
      if (compose.hidden) return;
      if (!form) {
        form = composer({ vehicleId: id });
        compose.append(form.form);
      }
      form.update();
      form.focus();
    }, { kind: 'primary', symbol: 'message', 'aria-expanded': 'false' });
    actions.append(toggle);
  }

  root.append(
    panelHead(el('h2', {}, [plate])),
    who, status.node, actions, compose, corridor.node, history.node,
    el('section', { class: 'block' }, [el('h3', { text: 'Alerts' }), alerts.node]),
  );

  let whoShown = null;
  const update = () => {
    const vehicle = vehicleOf(id);
    setText(plate, plateFor(id));
    if (whoShown !== vehicle) {
      whoShown = vehicle;
      who.replaceChildren(...(vehicle ? [
        vehicle.is_emergency_authorized && el('span', { class: 'emergency-tag' }, [vehicleIcon(vehicle), el('span', { text: `${TYPE[vehicle.vehicle_type] ?? 'Vehicle'}, emergency authorized` })]),
        el('span', { text: vehicle.is_emergency_authorized || vehicle.vehicle_type === 'NORMAL' ? driverOf(vehicle) : `${driverOf(vehicle)}, ${(TYPE[vehicle.vehicle_type] ?? 'Vehicle').toLowerCase()}` }),
      ].filter(Boolean) : []));
    }
    status.update();
    corridor.update();
    followBtn.disabled = !entryOf(id);
    followBtn.setAttribute('aria-pressed', String(state.following));
    setText(followBtn.lastChild, state.following ? 'Following' : 'Follow');
    form?.update();
    alerts.render();
  };
  update();
  history.load();

  // A new event for this vehicle may be a rule break the lists should show.
  const newest = () => state.events.find((e) => e.vehicle_id === id)?.id;
  let seen = newest();
  const stops = [
    on(['fleet', 'vehicles', 'corridors', 'following', 'alerts'], update),
    on(['replay'], history.mark),
    on(['events'], () => {
      if (newest() === seen) return;
      seen = newest();
      history.load();
    }),
  ];
  const timer = setInterval(() => document.visibilityState === 'visible' && history.load(), REFRESH_MS);
  return () => {
    stops.forEach((stop) => stop());
    clearInterval(timer);
  };
}
