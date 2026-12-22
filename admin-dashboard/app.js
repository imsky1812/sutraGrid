// SUTRA control console.
//
// One interface for both roles. What differs is scope, not layout: row-level
// security decides whether the fleet list holds every vehicle or only your own,
// and the same account signs in here and in the mobile app.
//
// Operators additionally get the alert composer. That is the single
// role-conditional piece of UI in this file.
//
// Rendering rule: telemetry and alert text are untrusted input. Nothing from a
// payload is ever concatenated into HTML or an inline attribute.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.112.3';
import maplibregl from 'https://esm.sh/maplibre-gl@5.6.1';
import { formatDuration, positionAt } from './replay-math.js';
import { deliveryStatus, formatSeen, labelsToHide } from './console-math.js';

const CONFIG = window.SUTRA_CONFIG || {};
const MAP_STYLE = 'https://tiles.openfreemap.org/styles/dark';
const STALE_AFTER_MS = 30_000;
const MAX_LOG_ITEMS = 150;
/** Safety net: how often the live positions are re-read regardless of Realtime. */
const RECONCILE_MS = 15_000;
const REJOIN_BASE_MS = 2_000;
const REJOIN_MAX_MS = 30_000;
const HISTORY_DAYS = 7;

// ?demo runs this same console on a made-up fleet held in the page (demo.js).
// The real client is never created then, so no session or data can be reached.
const DEMO = new URLSearchParams(window.location.search).has('demo');
const supabase = DEMO
  ? (await import('./demo.js')).startDemo()
  : createClient(CONFIG.SUPABASE_URL, CONFIG.SUPABASE_ANON_KEY);

const TYPE_GLYPH = { NORMAL: '\u{1F697}', AMBULANCE: '\u{1F691}', POLICE: '\u{1F693}', FIRE: '\u{1F692}' };

const state = {
  isOperator: false,
  speedLimit: 80,
  fleet: new Map(), // vehicle_id -> { position, vehicle, marker }
  violations: 0,
  filter: 'all',
  sort: 'plate',
  query: '',
  selectedId: null,
  map: null,
  historyLayerIds: [],
  hasFramedFleet: false,
  // Set after the first full read, so vehicles already offline at load are
  // not announced as coming online.
  liveReady: false,
  // The detail card is built once per vehicle and then updated in place.
  detailFor: null,
  detail: null,
  // Alerts and who has received them: id -> { alert, receipts: Map(vehicle -> at) }.
  sent: new Map(),
  // Alerts sent from this console, whose receipts are worth a log line.
  mine: new Set(),
};

const $ = (id) => document.getElementById(id);

function el(tag, props = {}, children = []) {
  const node = document.createElement(tag);
  if (props.className) node.className = props.className;
  if (props.text !== undefined) node.textContent = String(props.text);
  if (props.type) node.type = props.type;
  if (props.placeholder) node.placeholder = props.placeholder;
  if (props.href) node.href = props.href;
  if (props.title) node.title = props.title;
  if (props.style) Object.assign(node.style, props.style);
  for (const child of children) if (child) node.appendChild(child);
  return node;
}

const clear = (node) => {
  while (node.firstChild) node.removeChild(node.firstChild);
};

const num = (v, f = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : f);
const plate = (entry) => entry.vehicle?.vehicle_number ?? '—';
const glyph = (entry) => TYPE_GLYPH[entry.vehicle?.vehicle_type] ?? TYPE_GLYPH.NORMAL;
const isStale = (entry) => Date.now() - new Date(entry.position.updated_at).getTime() > STALE_AFTER_MS;
const liveCount = () => [...state.fleet.values()].filter((e) => !isStale(e)).length;
/** Replay and zone drawing own the bottom of the map; the card stays out of their way. */
const mapBusy = () => !!(state.replay || state.draft || state.replayLoading);

// ---------------------------------------------------------------------------
// Auth
// ---------------------------------------------------------------------------

function gateError(message) {
  const node = $('gate-error');
  node.textContent = message;
  node.hidden = false;
}

/** RLS makes this row visible only to the caller, so an empty result means
 *  "not an operator" rather than "no operators exist". */
async function checkOperator() {
  const { data, error } = await supabase.from('operators').select('user_id').limit(1);
  return !error && (data ?? []).length > 0;
}

let consoleStarted = false;

async function enterConsole() {
  // A stored session starts the console on load, and signing in starts it
  // again. The second run reused the already-subscribed Realtime channel, which
  // rejects handlers added after subscribe().
  if (consoleStarted) {
    $('gate').hidden = true;
    $('console').hidden = false;
    return;
  }
  consoleStarted = true;

  state.isOperator = await checkOperator();
  state.uid = (await supabase.auth.getUser()).data.user?.id ?? null;

  const { data: limitRow } = await supabase
    .from('settings').select('value').eq('key', 'speed_limit_kmh').maybeSingle();
  if (limitRow) state.speedLimit = Number(limitRow.value) || 80;

  $('gate').hidden = true;
  $('console').hidden = false;
  $('events-label').textContent = state.isOperator ? 'Fleet events' : 'My events';
  $('open-vehicles').hidden = !state.isOperator;
  $('open-zones').hidden = !state.isOperator;
  $('demo-note').hidden = !DEMO;
  await startConsole();
}

$('gate-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  $('gate-error').hidden = true;
  const button = $('gate-submit');
  button.disabled = true;
  button.textContent = 'Signing in…';

  const credentials = readCredentials();
  if (!credentials) {
    button.disabled = false;
    button.textContent = 'Sign in';
    return;
  }

  try {
    const { error } = await supabase.auth.signInWithPassword(credentials);
    if (error) gateError(error.message);
    else await enterConsole();
  } catch (e) {
    // Anything thrown past this point used to hang the button on "Signing in".
    consoleStarted = false;
    console.error('[sutra] sign-in failed', e);
    gateError(`Signed in, but the console failed to start: ${e?.message ?? e}`);
    $('gate').hidden = false;
    $('console').hidden = true;
  } finally {
    button.disabled = false;
    button.textContent = 'Sign in';
  }
});

/** Both paths need the same check, so it lives in one place. */
function readCredentials() {
  const email = $('email').value.trim();
  const password = $('password').value;

  // Supabase reads signUp with empty fields as an anonymous sign-in, and
  // reports "Anonymous sign-ins are disabled" - which says nothing about the
  // actual problem, that the form is blank.
  if (!email) {
    gateError('Enter your email address.');
    return null;
  }
  if (password.length < 6) {
    gateError('Enter a password of at least 6 characters.');
    return null;
  }
  return { email, password };
}

$('gate-signup').addEventListener('click', async () => {
  $('gate-error').hidden = true;
  const credentials = readCredentials();
  if (!credentials) return;

  const button = $('gate-signup');
  button.disabled = true;
  button.textContent = 'Creating…';

  // Without this Supabase sends the link to its default site URL,
  // localhost:3000, which is a dead page for everyone who is not a developer.
  const { data, error } = await supabase.auth.signUp({
    ...credentials,
    options: { emailRedirectTo: `${window.location.origin}/confirmed.html` },
  });

  button.disabled = false;
  button.textContent = 'Create an account';

  if (error) {
    // Supabase deliberately blurs whether an address is already registered.
    return gateError(
      /already|registered/i.test(error.message)
        ? 'That address already has an account. Use Sign in instead.'
        : error.message,
    );
  }

  // With email confirmation on, signUp returns a user but no session.
  if (!data.session) {
    return gateError('Account created. Confirm the link we emailed you, then sign in.');
  }
  await enterConsole();
});

$('gate-reset').addEventListener('click', async () => {
  $('gate-error').hidden = true;
  const email = $('email').value.trim();
  if (!email) return gateError('Enter your email address first, then press this.');

  const button = $('gate-reset');
  button.disabled = true;
  button.textContent = 'Sending…';

  // The link returns here, where the recovery session is picked up below.
  const { error } = await supabase.auth.resetPasswordForEmail(email, {
    redirectTo: window.location.origin + window.location.pathname,
  });

  button.disabled = false;
  button.textContent = 'Forgot your password?';

  // Whether the address exists is not disclosed, so the message is the same
  // either way.
  gateError(error ? error.message : 'If that address has an account, a reset link is on its way.');
});

/**
 * Supabase returns from a reset link with a recovery session already active, so
 * the only thing left is to collect a new password.
 */
supabase.auth.onAuthStateChange(async (event, session) => {
  // Realtime authorizes each row against the token it holds. Without this it
  // keeps the one from sign-in, which expires after an hour - and then the
  // socket stays open while postgres_changes quietly stop arriving.
  if ((event === 'TOKEN_REFRESHED' || event === 'SIGNED_IN') && session?.access_token) {
    try {
      await supabase.realtime.setAuth(session.access_token);
    } catch (e) {
      console.warn('[sutra] could not refresh realtime auth', e);
    }
  }

  if (event !== 'PASSWORD_RECOVERY') return;

  const next = window.prompt('Enter a new password (at least 6 characters)');
  if (!next || next.length < 6) {
    gateError('Password not changed. It must be at least 6 characters.');
    return;
  }

  const { error } = await supabase.auth.updateUser({ password: next });
  if (error) return gateError(error.message);

  gateError('Password updated. Signing you in…');
  await enterConsole();
});

$('sign-out').addEventListener('click', async () => {
  // Leaving the demo must not touch a real session kept in this browser.
  if (DEMO) return window.location.assign(window.location.pathname);
  await supabase.auth.signOut();
  location.reload();
});

// ---------------------------------------------------------------------------
// Map
// ---------------------------------------------------------------------------

function initMap() {
  if (!maplibregl?.Map) {
    throw new Error('Map library failed to load. Check the network tab for esm.sh.');
  }
  state.map = new maplibregl.Map({
    container: 'map',
    style: MAP_STYLE,
    center: [77.5946, 12.9716],
    zoom: 11,
  });
  state.map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'bottom-right');
  // Labels that cleared each other at one zoom collide at another.
  state.map.on('move', scheduleLabelLayout);
}

function markerElement(entry) {
  const wrap = el('div', { className: 'marker' });
  wrap.appendChild(el('div', { className: 'marker-avatar', text: glyph(entry) }));
  wrap.appendChild(el('span', { className: 'marker-badge', text: plate(entry) }));
  wrap.addEventListener('click', () => selectVehicle(entry.position.vehicle_id));
  return wrap;
}

/** Which label wins when two would overlap: the selected vehicle, then
 *  emergencies, then speeding, then anything live, and offline ones last. */
function labelPriority(entry) {
  if (state.selectedId === entry.position.vehicle_id) return 100;
  if (isStale(entry)) return 0;
  if (entry.vehicle?.is_emergency_authorized) return 50;
  if (num(entry.position.speed) > state.speedLimit) return 30;
  return 10;
}

let labelFrame = 0;

/** Hide the labels that would sit on top of a more important one. Batched to
 *  one pass per animation frame, however many positions arrive. */
function scheduleLabelLayout() {
  if (labelFrame || !state.map) return;
  labelFrame = requestAnimationFrame(() => {
    labelFrame = 0;
    const labels = [];
    state.fleet.forEach((entry, id) => {
      const badge = entry.marker?.getElement().querySelector('.marker-badge');
      if (!badge) return;
      const r = badge.getBoundingClientRect();
      if (!r.width) return;
      labels.push({ id, priority: labelPriority(entry), left: r.left, top: r.top, right: r.right, bottom: r.bottom });
    });
    const hidden = labelsToHide(labels);
    state.fleet.forEach((entry, id) => {
      entry.marker?.getElement().classList.toggle('label-hidden', hidden.has(id));
    });
  });
}

function refreshMarker(entry) {
  if (!state.map) return;
  const lngLat = [entry.position.lng, entry.position.lat];
  if (!entry.marker) {
    entry.marker = new maplibregl.Marker({ element: markerElement(entry) })
      .setLngLat(lngLat)
      .addTo(state.map);
  } else {
    entry.marker.setLngLat(lngLat);
  }

  const root = entry.marker.getElement();
  root.classList.toggle('emergency', !!entry.vehicle?.is_emergency_authorized);
  root.classList.toggle('selected', state.selectedId === entry.position.vehicle_id);

  const badge = root.querySelector('.marker-badge');
  const speed = num(entry.position.speed);
  const stale = isStale(entry);
  badge.textContent = stale ? `${plate(entry)} · offline` : `${plate(entry)} · ${speed.toFixed(0)} km/h`;
  badge.classList.toggle('over', !stale && speed > state.speedLimit);
  root.classList.toggle('stale', stale);

  const avatar = root.querySelector('.marker-avatar');
  if (avatar.textContent !== glyph(entry)) avatar.textContent = glyph(entry);
  scheduleLabelLayout();
}

function selectVehicle(vehicleId) {
  state.selectedId = vehicleId;
  const entry = state.fleet.get(vehicleId);
  if (entry && state.map) {
    // Offset upwards so the vehicle sits above the detail card, not under it.
    state.map.easeTo({ center: [entry.position.lng, entry.position.lat], zoom: 15, duration: 600, offset: [0, -140] });
  }
  state.fleet.forEach(refreshMarker);
  renderFleet();
  renderDetail();
}

$('fit-all').addEventListener('click', () => {
  const entries = [...state.fleet.values()];
  if (entries.length === 0 || !state.map) return;
  const first = [entries[0].position.lng, entries[0].position.lat];
  const bounds = entries.reduce(
    (b, e) => b.extend([e.position.lng, e.position.lat]),
    new maplibregl.LngLatBounds(first, first),
  );
  state.map.fitBounds(bounds, { padding: 120, maxZoom: 15, duration: 700 });
});

/** Draw a vehicle's recent track. Reuses one source id so switching vehicles
 *  replaces the trail rather than stacking layers. */
function drawTrack(points) {
  if (!state.map) return;
  const SRC = 'track';
  const coords = points.map((p) => [p.lng, p.lat]);

  if (state.map.getLayer('track-line')) state.map.removeLayer('track-line');
  if (state.map.getSource(SRC)) state.map.removeSource(SRC);
  if (coords.length < 2) return;

  state.map.addSource(SRC, {
    type: 'geojson',
    data: { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: coords } },
  });
  state.map.addLayer({
    id: 'track-line',
    type: 'line',
    source: SRC,
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': '#D7F94A', 'line-width': 4, 'line-opacity': 0.9 },
  });
  state.map.fitBounds(
    coords.reduce((b, c) => b.extend(c), new maplibregl.LngLatBounds(coords[0], coords[0])),
    // Extra room at the bottom for the replay bar.
    { padding: { top: 90, bottom: 150, left: 80, right: 80 }, maxZoom: 16, duration: 700 },
  );
}

// ---------------------------------------------------------------------------
// Fleet list
// ---------------------------------------------------------------------------

function visibleFleet() {
  const query = state.query.trim().toLowerCase();
  let rows = [...state.fleet.values()];

  if (state.filter === 'emergency') rows = rows.filter((e) => e.vehicle?.is_emergency_authorized);
  if (state.filter === 'speeding') rows = rows.filter((e) => num(e.position.speed) > state.speedLimit);

  if (query) {
    rows = rows.filter((e) =>
      `${e.vehicle?.vehicle_number ?? ''} ${e.vehicle?.driver_name ?? ''}`.toLowerCase().includes(query),
    );
  }

  rows.sort((a, b) =>
    state.sort === 'speed'
      ? num(b.position.speed) - num(a.position.speed)
      : plate(a).localeCompare(plate(b)),
  );
  return rows;
}

// The list is rebuilt on every position. Rebuilding between press and release
// removes the pressed row and the browser then drops the click, so wait.
let listHeld = false;
$('vehicle-list').addEventListener('pointerdown', () => {
  listHeld = true;
});
['pointerup', 'pointercancel'].forEach((type) =>
  window.addEventListener(type, () => {
    if (!listHeld) return;
    // After the click that follows this event.
    setTimeout(() => {
      listHeld = false;
      renderFleet();
    });
  }),
);

function renderFleet() {
  if (listHeld) return;
  const list = $('vehicle-list');
  clear(list);

  const rows = visibleFleet();
  $('fleet-count').textContent = `${state.fleet.size} vehicle${state.fleet.size === 1 ? '' : 's'}`;

  if (rows.length === 0) {
    list.appendChild(
      el('p', {
        className: 'muted empty',
        text: state.fleet.size === 0
          ? (state.isOperator
              ? 'No vehicles streaming. Start a shift in the mobile app.'
              : 'No vehicles yet. Register one in the mobile app and start a shift.')
          : 'Nothing matches that filter.',
      }),
    );
    return;
  }

  rows.forEach((entry) => {
    const speed = num(entry.position.speed);
    const over = speed > state.speedLimit;
    const stale = isStale(entry);

    const row = el('div', {
      className: 'row' + (state.selectedId === entry.position.vehicle_id ? ' selected' : ''),
    });
    row.addEventListener('click', () => selectVehicle(entry.position.vehicle_id));

    row.appendChild(
      el('div', {
        className: 'avatar' + (entry.vehicle?.is_emergency_authorized ? ' emergency' : ''),
        text: glyph(entry),
      }),
    );

    const meta = el('div', { className: 'row-meta' }, [
      el('span', {
        className: stale ? 'stale' : over ? 'over' : 'live',
        text: stale ? `Offline · ${formatSeen(entry.position.updated_at)}` : `${speed.toFixed(0)} km/h`,
      }),
      el('span', { text: '·' }),
      el('span', { text: entry.vehicle?.driver_name ?? 'Unknown driver' }),
    ]);

    row.appendChild(
      el('div', { className: 'row-body' }, [
        el('div', { className: 'row-title', text: plate(entry) }),
        meta,
      ]),
    );

    list.appendChild(row);
  });
}

$('search').addEventListener('input', (e) => {
  state.query = e.target.value;
  renderFleet();
});

function wireChips(containerId, key, onChange) {
  $(containerId).addEventListener('click', (event) => {
    const button = event.target.closest('.chip');
    if (!button) return;
    state[key] = button.dataset[key === 'filter' ? 'filter' : 'sort'];
    [...$(containerId).children].forEach((c) => c.classList.toggle('active', c === button));
    onChange();
  });
}
wireChips('filter-chips', 'filter', renderFleet);
wireChips('sort-chips', 'sort', renderFleet);

// ---------------------------------------------------------------------------
// Detail card
// ---------------------------------------------------------------------------

const COMPASS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];

/** Set text only when it changed, so an unchanged card is not touched at all. */
function setText(node, text) {
  if (node.textContent !== text) node.textContent = text;
}

function closeDetail() {
  state.selectedId = null;
  state.fleet.forEach(refreshMarker);
  renderFleet();
  renderDetail();
}

/**
 * The card's structure for one vehicle. It used to be torn down and rebuilt
 * on every position and every five seconds, which made it flicker and dropped
 * a hovered or focused button; now only fillDetail runs on updates.
 */
function buildDetail(entry) {
  const card = $('detail');
  clear(card);
  const id = entry.position.vehicle_id;

  const avatar = el('div', { className: 'avatar' });
  const title = el('div', { className: 'detail-title' });
  const sub = el('div', { className: 'detail-sub' });
  const status = el('span', { className: 'status-pill' });
  const close = el('button', { className: 'icon-btn', text: '✕', title: 'Close' });
  close.type = 'button';
  close.addEventListener('click', closeDetail);

  const speed = el('b');
  const speedLabel = el('small');
  const heading = el('b');
  const seen = el('b');

  const coords = el('div', { className: 'detail-coords' });
  const alertBox = el('div', { className: 'detail-alert' });
  const deliveryMsg = el('span', { className: 'delivery-msg' });
  const deliveryState = el('span', { className: 'delivery-state' });
  const delivery = el('div', { className: 'delivery' }, [
    el('small', { className: 'delivery-label', text: 'Last alert' }),
    deliveryMsg,
    deliveryState,
  ]);

  const actions = el('div', { className: 'detail-actions' });
  const trackBtn = el('button', { className: 'btn', text: 'Trips & history' });
  trackBtn.addEventListener('click', () => openInsights(id));
  actions.appendChild(trackBtn);
  // The one role-conditional control in the interface.
  if (state.isOperator) {
    const alertBtn = el('button', { className: 'btn accent', text: 'Send alert' });
    alertBtn.addEventListener('click', () => openComposer(id));
    actions.appendChild(alertBtn);
  }

  card.appendChild(
    el('div', { className: 'detail-head' }, [
      avatar,
      el('div', { className: 'detail-name' }, [title, sub]),
      status,
      close,
    ]),
  );
  card.appendChild(
    el('div', { className: 'stat-row' }, [
      el('div', { className: 'stat' }, [speed, speedLabel]),
      el('div', { className: 'stat' }, [heading, el('small', { text: 'heading' })]),
      el('div', { className: 'stat' }, [seen, el('small', { text: 'last seen' })]),
    ]),
  );
  card.appendChild(coords);
  card.appendChild(alertBox);
  card.appendChild(delivery);
  card.appendChild(actions);

  state.detail = { avatar, title, sub, status, speed, speedLabel, heading, seen, coords, alertBox, delivery, deliveryMsg, deliveryState };
  state.detailFor = id;
  // Restart the entrance animation for a newly chosen vehicle.
  card.classList.remove('enter');
  void card.offsetWidth;
  card.classList.add('enter');
}

/** The most recent alert still in force that was meant for this vehicle. */
function lastAlertFor(vehicleId) {
  const now = Date.now();
  let best = null;
  state.sent.forEach((rec) => {
    const a = rec.alert;
    if (!a || (a.vehicle_id && a.vehicle_id !== vehicleId)) return;
    if (a.expires_at && new Date(a.expires_at).getTime() < now) return;
    if (!best || a.id > best.alert.id) best = rec;
  });
  return best;
}

function fillDetail(entry) {
  const d = state.detail;
  const id = entry.position.vehicle_id;
  const speed = num(entry.position.speed);
  const stale = isStale(entry);

  d.avatar.className = 'avatar' + (entry.vehicle?.is_emergency_authorized ? ' emergency' : '');
  setText(d.avatar, glyph(entry));
  setText(d.title, plate(entry));
  setText(d.sub, `${entry.vehicle?.driver_name ?? 'Unknown'} · ${entry.vehicle?.vehicle_type ?? 'NORMAL'}`);
  setText(d.status, stale ? 'Offline' : 'Live');
  d.status.className = `status-pill ${stale ? 'off' : 'on'}`;

  // An offline vehicle is not doing its last reported speed. Showing that
  // figure as current made a phone that died at 60 km/h look like it was
  // still driving.
  setText(d.speed, stale ? '—' : speed.toFixed(0));
  d.speed.className = !stale && speed > state.speedLimit ? 'over' : '';
  setText(d.speedLabel, stale ? `last ${speed.toFixed(0)} km/h` : 'km/h');

  const h = num(entry.position.heading, -1);
  setText(d.heading, stale || speed < 2 || h < 0 ? '—' : `${COMPASS[Math.round(h / 45) % 8]} ${Math.round(h)}°`);
  setText(d.seen, formatSeen(entry.position.updated_at));
  setText(d.coords, `${entry.position.lat.toFixed(5)}, ${entry.position.lng.toFixed(5)}`);

  const alertText = entry.position.alert_message ?? '';
  setText(d.alertBox, alertText);
  d.alertBox.hidden = !alertText;

  const last = lastAlertFor(id);
  d.delivery.hidden = !last;
  if (last) {
    // Asked about this vehicle, so a broadcast reads the same as a direct one.
    const st = deliveryStatus({ vehicle_id: id }, last.receipts, { targetOffline: stale });
    setText(d.deliveryMsg, `“${last.alert.message}”`);
    setText(d.deliveryState, st.text);
    d.delivery.className = `delivery ${st.tone}`;
  }
}

function renderDetail() {
  const card = $('detail');
  const entry = state.selectedId ? state.fleet.get(state.selectedId) : null;
  if (!entry || mapBusy()) {
    card.hidden = true;
    state.detailFor = null;
    return;
  }
  if (state.detailFor !== state.selectedId) buildDetail(entry);
  card.hidden = false;
  fillDetail(entry);
}

// ---------------------------------------------------------------------------
// Insights drawer: history, violations, APK download
// ---------------------------------------------------------------------------

const drawer = $('drawer');

function closeDrawer() {
  drawer.hidden = true;
  state.drawerRefresh = null;
  clear(drawer);
}

function drawerShell(title) {
  clear(drawer);
  state.drawerRefresh = null;
  drawer.hidden = false;
  drawer.classList.remove('enter');
  void drawer.offsetWidth;
  drawer.classList.add('enter');
  const close = el('button', { className: 'icon-btn', text: '\u2715' });
  close.addEventListener('click', closeDrawer);
  drawer.appendChild(el('div', { className: 'drawer-head' }, [el('h2', { text: title }), close]));
}

function describeViolation(v) {
  const started = new Date(v.occurred_at);
  const when = started.toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' });
  const where = `${Number(v.lat).toFixed(4)}, ${Number(v.lng).toFixed(4)}`;
  const peak = `${Number(v.speed).toFixed(0)} km/h`;

  if (v.kind === 'HARSH_BRAKE') {
    const d = v.detail ?? {};
    return {
      when,
      where,
      peak,
      headline: 'Harsh braking',
      why: d.from_kmh !== undefined
        ? `${d.from_kmh} to ${d.to_kmh} km/h in ${d.seconds}s (${d.decel_mps2} m/s²)`
        : `Braked hard from ${peak}`,
    };
  }

  if (v.kind === 'WRONG_WAY') {
    return {
      when,
      where,
      peak,
      headline: 'Wrong way',
      why: `Against one-way ${v.detail?.road ?? 'road'} at ${peak}`,
    };
  }

  const over = Number(v.speed) - Number(v.speed_limit);
  const ended = v.cleared_at ? new Date(v.cleared_at) : null;
  const seconds = ended ? Math.max(1, Math.round((ended - started) / 1000)) : null;
  return {
    when,
    where,
    peak,
    headline: `Speeding · peak ${peak}`,
    // "Why" in the only sense the data supports: by how much, and for how long.
    why: `${over.toFixed(0)} km/h over the ${Number(v.speed_limit).toFixed(0)} limit` +
      (v.detail?.place ? ` (${v.detail.place})` : '') +
      (seconds ? ` for ${seconds < 60 ? `${seconds}s` : `${Math.round(seconds / 60)} min`}` : ', still open'),
  };
}

async function openInsights(vehicleId) {
  const entry = state.fleet.get(vehicleId);
  const title = entry ? `${plate(entry)} · last ${HISTORY_DAYS} days` : `Last ${HISTORY_DAYS} days`;
  drawerShell(title);
  drawer.appendChild(el('p', { className: 'muted', text: 'Loading…' }));

  const since = new Date(Date.now() - HISTORY_DAYS * 86_400_000).toISOString();

  const [tripRes, violationRes] = await Promise.all([
    supabase.rpc('vehicle_trips', { p_vehicle_id: vehicleId, p_days: HISTORY_DAYS }),
    supabase
      .from('violations')
      .select('kind, speed, speed_limit, lat, lng, occurred_at, cleared_at, detail')
      .eq('vehicle_id', vehicleId)
      .gte('occurred_at', since)
      .order('occurred_at', { ascending: false }),
  ]);

  drawerShell(title);

  if (tripRes.error) {
    drawer.appendChild(el('p', { className: 'error', text: tripRes.error.message }));
    return;
  }

  const trips = tripRes.data ?? [];
  const violations = violationRes.data ?? [];

  // From trips, which are built from moving points only. Summing every
  // recorded point counted a parked phone's GPS wobble as kilometres driven.
  const metres = trips.reduce((m, t) => m + Number(t.distance_m), 0);
  const topSpeed = trips.reduce((m, t) => Math.max(m, Number(t.top_speed) || 0), 0);

  drawer.appendChild(
    el('div', { className: 'summary-row' }, [
      el('div', { className: 'summary' }, [
        el('b', { text: (metres / 1000).toFixed(1) }),
        el('small', { text: 'km driven' }),
      ]),
      el('div', { className: 'summary' }, [
        el('b', { text: topSpeed.toFixed(0) }),
        el('small', { text: 'top km/h' }),
      ]),
      el('div', { className: 'summary' }, [
        el('b', { text: String(violations.length) }),
        el('small', { text: 'violations' }),
      ]),
    ]),
  );

  drawer.appendChild(el('small', { className: 'muted', text: 'TRIPS · TAP TO REPLAY' }));

  if (trips.length === 0) {
    drawer.appendChild(
      el('p', {
        className: 'muted',
        text: 'No trips in this window. Time spent parked is not counted as driving.',
      }),
    );
  } else {
    trips.forEach((trip) => {
      const started = new Date(trip.started_at);
      const row = el('button', { className: 'trip-row' }, [
        el('span', {
          className: 'when',
          text: started.toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' }),
        }),
        el('span', {
          className: 'trip-stats',
          text: `${(Number(trip.distance_m) / 1000).toFixed(1)} km · ${formatDuration(
            new Date(trip.ended_at) - started,
          )} · top ${Number(trip.top_speed).toFixed(0)} km/h`,
        }),
        trip.violations > 0
          ? el('span', { className: 'tag over', text: `${trip.violations} rule break${trip.violations === 1 ? '' : 's'}` })
          : el('span', { className: 'tag', text: 'clean' }),
      ]);
      row.addEventListener('click', () => startReplay(vehicleId, trip));
      drawer.appendChild(row);
    });
  }

  drawer.appendChild(el('small', { className: 'muted', text: 'RULE BREAKS' }));

  if (violations.length === 0) {
    drawer.appendChild(el('p', { className: 'muted', text: 'No violations. Clean week.' }));
  } else {
    violations.forEach((v) => {
      const d = describeViolation(v);
      drawer.appendChild(
        el('div', { className: 'violation-item' }, [
          el('span', { className: 'when', text: d.when }),
          el('span', { className: 'peak', text: d.headline }),
          el('span', { className: 'why', text: d.why }),
          el('span', { className: 'why', text: `at ${d.where}` }),
        ]),
      );
    });
  }
}


// ---------------------------------------------------------------------------
// Alert composer (operators only)
// ---------------------------------------------------------------------------

async function openComposer(vehicleId) {
  const entry = vehicleId ? state.fleet.get(vehicleId) : null;
  drawerShell('Send alert');

  const target = el('select', { className: 'field-sm' });
  target.appendChild(el('option', { text: 'Whole fleet (broadcast)' })).value = '';
  state.fleet.forEach((e, id) => {
    const option = el('option', {
      text: `${plate(e)} · ${e.vehicle?.driver_name ?? ''}${isStale(e) ? ' · offline' : ''}`,
    });
    option.value = id;
    if (id === vehicleId) option.selected = true;
    target.appendChild(option);
  });

  const category = el('select', { className: 'field-sm' });
  [
    ['CONGESTION', 'Congestion ahead'],
    ['HAZARD', 'Hazard'],
    ['RULE', 'Rule broken'],
    ['MESSAGE', 'Message'],
  ].forEach(([value, label]) => {
    const option = el('option', { text: label });
    option.value = value;
    category.appendChild(option);
  });

  const severity = el('select', { className: 'field-sm' });
  ['INFO', 'WARNING', 'CRITICAL'].forEach((value) => {
    const option = el('option', { text: value });
    option.value = value;
    severity.appendChild(option);
  });

  const message = el('textarea', {
    className: 'field-sm',
    placeholder: entry
      ? `Message to ${plate(entry)}…`
      : 'Message to every vehicle on shift…',
  });
  message.maxLength = 300;

  // Who will actually see it, said before sending rather than discovered after.
  const reach = el('p', { className: 'reach' });
  const updateReach = () => {
    const chosen = target.value ? state.fleet.get(target.value) : null;
    if (chosen) {
      const off = isStale(chosen);
      reach.className = `reach ${off ? 'warn' : 'ok'}`;
      reach.textContent = off
        ? `${plate(chosen)} is offline (last seen ${formatSeen(chosen.position.updated_at)}). It gets this by push if notifications are on, or in the app when it next opens, while the alert is in force (2 hours).`
        : `${plate(chosen)} is live and will see this within seconds.`;
    } else {
      const live = liveCount();
      reach.className = `reach ${live ? 'ok' : 'warn'}`;
      reach.textContent = state.fleet.size
        ? `${live} of ${state.fleet.size} vehicles are live. Offline ones get it by push, or when their app next opens.`
        : 'No vehicles have reported yet. A broadcast reaches each one when its app next opens.';
    }
  };
  target.addEventListener('change', updateReach);
  updateReach();

  const status = el('p', { className: 'muted', text: '' });
  const send = el('button', { className: 'btn accent', text: 'Send alert' });

  // What this console has sent, and whether it has landed. Receipts arrive
  // live, so the list updates while the drawer is open.
  const sentList = el('div', { className: 'sent-list' });
  const renderSent = () => {
    updateReach();
    clear(sentList);
    const recent = [...state.sent.values()]
      .filter((r) => r.alert && r.alert.created_by)
      .sort((a, b) => b.alert.id - a.alert.id)
      .slice(0, 6);
    if (recent.length === 0) {
      sentList.appendChild(el('p', { className: 'muted', text: 'Nothing sent in the last two hours.' }));
      return;
    }
    recent.forEach(({ alert, receipts }) => {
      const to = alert.vehicle_id ? state.fleet.get(alert.vehicle_id) : null;
      const st = deliveryStatus(alert, receipts, {
        liveCount: liveCount(),
        targetOffline: to ? isStale(to) : false,
      });
      sentList.appendChild(
        el('div', { className: `sent-item ${st.tone}` }, [
          el('div', { className: 'sent-top' }, [
            el('strong', { text: alert.vehicle_id ? (to ? plate(to) : 'Vehicle') : 'Whole fleet' }),
            el('time', { text: formatSeen(alert.created_at) }),
          ]),
          el('span', { className: 'sent-msg', text: alert.message }),
          el('span', { className: 'delivery-state', text: st.text }),
        ]),
      );
    });
  };

  send.addEventListener('click', async () => {
    const text = message.value.trim();
    if (!text) {
      status.textContent = 'Write a message first.';
      return;
    }

    send.disabled = true;
    send.textContent = 'Sending…';

    const { data: userData } = await supabase.auth.getUser();
    const { data: created, error } = await supabase
      .from('alerts')
      .insert({
        created_by: userData.user.id,
        vehicle_id: target.value || null,
        category: category.value,
        severity: severity.value,
        message: text,
      })
      .select('id, created_by, vehicle_id, category, severity, message, created_at, expires_at')
      .single();

    send.disabled = false;
    send.textContent = 'Send alert';

    if (error) {
      status.textContent = error.message;
      return;
    }

    message.value = '';
    status.textContent = '';
    // The Realtime insert logs it; this only records that it came from here,
    // so its receipts are worth a log line too.
    trackAlert(created);
    state.mine.add(created.id);
    refreshDelivery();
  });

  drawer.appendChild(el('label', { className: 'label', text: 'Recipient' }));
  drawer.appendChild(target);
  drawer.appendChild(reach);
  drawer.appendChild(
    el('div', { className: 'field-pair' }, [
      el('div', {}, [el('label', { className: 'label', text: 'Category' }), category]),
      el('div', {}, [el('label', { className: 'label', text: 'Severity' }), severity]),
    ]),
  );
  drawer.appendChild(el('label', { className: 'label', text: 'Message' }));
  drawer.appendChild(message);
  drawer.appendChild(send);
  drawer.appendChild(status);
  drawer.appendChild(el('label', { className: 'label', text: 'Sent · delivery' }));
  drawer.appendChild(sentList);
  renderSent();
  state.drawerRefresh = renderSent;
}

// The Insights button opens whatever is useful for the current role and
// selection, so both roles reach it the same way.
$('open-drawer').addEventListener('click', () => {
  if (state.selectedId) return openInsights(state.selectedId);
  const first = [...state.fleet.keys()][0];
  if (first) return openInsights(first);

  drawerShell('Nothing to show yet');
  drawer.appendChild(
    el('p', {
      className: 'muted',
      text: 'Register a vehicle in the mobile app and start a shift. History appears here once positions are recorded.',
    }),
  );
  drawer.appendChild(apkLink());
});

function apkLink() {
  const url = CONFIG.APK_URL;
  if (!url) {
    return el('span', {
      className: 'download disabled',
      text: 'Android app — build link not configured',
    });
  }
  return el('a', { className: 'download', href: url, text: 'Download the Android app' });
}

// ---------------------------------------------------------------------------
// Telemetry
// ---------------------------------------------------------------------------

function pushLog(node) {
  const log = $('log');
  const placeholder = log.querySelector('.empty');
  if (placeholder) clear(log);
  log.insertBefore(node, log.firstChild);
  while (log.childElementCount > MAX_LOG_ITEMS) log.removeChild(log.lastElementChild);
}

function logEvent(kind, title, detail) {
  pushLog(
    el('div', { className: `event ${kind}` }, [
      el('div', {}, [
        el('strong', { text: title }),
        el('br'),
        el('span', { className: 'muted', text: detail }),
      ]),
      el('time', { text: new Date().toLocaleTimeString() }),
    ]),
  );
}

/** Vehicle identity is fetched once and cached; positions arrive far more often
 *  than the row changes, so joining on every frame would be wasteful. */
async function ensureVehicle(entry, vehicleId) {
  if (entry.vehicle) return;
  const { data } = await supabase
    .from('vehicles')
    .select('id, vehicle_number, driver_name, vehicle_type, is_emergency_authorized')
    .eq('id', vehicleId)
    .maybeSingle();
  if (!data) return;
  entry.vehicle = data;
  refreshMarker(entry);
  renderFleet();
  if (state.selectedId === vehicleId) renderDetail();
  if (entry.announce !== undefined) {
    announceLiveness(entry, entry.announce);
    entry.announce = undefined;
  }
}

/**
 * Log a vehicle going quiet or coming back. Only real changes count: on load
 * every vehicle used to be announced as "online", including ones that had not
 * reported for days.
 */
function noteLiveness(entry) {
  const online = !isStale(entry);
  const before = entry.online;
  entry.online = online;
  if (!state.liveReady || before === online) return;
  // First sighting after load: worth saying only if it is live.
  if (before === undefined && !online) return;
  // The plate is not known yet; ensureVehicle says it once it is.
  if (!entry.vehicle) {
    entry.announce = online;
    return;
  }
  announceLiveness(entry, online);
}

function announceLiveness(entry, online) {
  logEvent(
    online ? 'online' : 'idle',
    online ? 'Vehicle online' : 'Vehicle offline',
    `${plate(entry)} · ${entry.vehicle?.driver_name ?? 'Unknown driver'}`,
  );
}

// ---------------------------------------------------------------------------
// Alert delivery
//
// The app writes an alert_receipts row the moment an alert reaches it while
// open. Receipts stream in live (migration 24), so an operator sees an alert
// land instead of hoping it did.
// ---------------------------------------------------------------------------

function trackAlert(alert) {
  let rec = state.sent.get(alert.id);
  if (!rec) {
    rec = { alert, receipts: new Map() };
    state.sent.set(alert.id, rec);
  } else {
    rec.alert = alert;
  }
  return rec;
}

function refreshDelivery() {
  state.drawerRefresh?.();
  if (state.selectedId) renderDetail();
}

function onReceipt(receipt) {
  let rec = state.sent.get(receipt.alert_id);
  if (!rec) {
    // The receipt beat the alert itself here; keep it for when it arrives.
    rec = { alert: null, receipts: new Map() };
    state.sent.set(receipt.alert_id, rec);
  }
  rec.receipts.set(receipt.vehicle_id, receipt.acknowledged_at);
  if (state.mine.has(receipt.alert_id)) {
    const entry = state.fleet.get(receipt.vehicle_id);
    logEvent(
      'delivered',
      'Alert received',
      `${entry ? plate(entry) : 'Vehicle'} — “${rec.alert?.message ?? ''}”`,
    );
  }
  refreshDelivery();
}

/** Alerts from the last two hours with their receipts, so a console opened
 *  after sending still shows what landed. */
async function loadRecentAlerts() {
  const since = new Date(Date.now() - 2 * 3_600_000).toISOString();
  const { data, error } = await supabase
    .from('alerts')
    .select('id, created_by, vehicle_id, category, severity, message, created_at, expires_at')
    .gte('created_at', since)
    .order('created_at', { ascending: false })
    .limit(50);
  if (error || !data?.length) return;
  data.forEach(trackAlert);
  const { data: receipts } = await supabase
    .from('alert_receipts')
    .select('alert_id, vehicle_id, acknowledged_at')
    .in('alert_id', data.map((a) => a.id));
  (receipts ?? []).forEach((r) => state.sent.get(r.alert_id)?.receipts.set(r.vehicle_id, r.acknowledged_at));
  refreshDelivery();
}

function applyPosition(position) {
  if (!position || typeof position.vehicle_id !== 'string') return;
  if (!Number.isFinite(position.lat) || !Number.isFinite(position.lng)) return;

  const entry = state.fleet.get(position.vehicle_id) ?? { vehicle: null, marker: null };
  entry.position = position;
  state.fleet.set(position.vehicle_id, entry);
  noteLiveness(entry);

  const isFirst = state.fleet.size === 1 && !state.hasFramedFleet;
  ensureVehicle(entry, position.vehicle_id);
  refreshMarker(entry);

  if (isFirst && state.map) {
    state.hasFramedFleet = true;
    state.map.easeTo({ center: [position.lng, position.lat], zoom: 14, duration: 900 });
  }

  if (state.selectedId === position.vehicle_id) {
    state.map?.easeTo({ center: [position.lng, position.lat], duration: 400, offset: [0, -140] });
    renderDetail();
  }

  renderFleet();
}

function setConnection(text, live) {
  $('conn-state').textContent = text;
  $('live-dot').classList.toggle('on', !!live);
}

async function loadViolationCount() {
  const since = new Date(Date.now() - HISTORY_DAYS * 86_400_000).toISOString();
  const { count } = await supabase
    .from('violations')
    .select('id', { count: 'exact', head: true })
    .gte('occurred_at', since);
  state.violations = count ?? 0;
  $('violation-count').textContent = `${state.violations} rule breaks`;
}

// ---------------------------------------------------------------------------
// Green corridors
//
// The route and the drivers warned are real. The signal states are SIMULATED:
// SUTRA does not control traffic lights, and the panel says so permanently so
// nobody watching a demo is misled.
// ---------------------------------------------------------------------------

const CORRIDOR_COLOR = '#22C55E';
const SIGNAL_COLOR = { WAITING: '#FF6B5A', PREEMPT: '#F5B63B', GREEN: '#22C55E', PASSED: '#6B6F65' };
const SIGNAL_LABEL = { WAITING: 'red', PREEMPT: 'clearing', GREEN: 'green', PASSED: 'passed' };
// PostgREST caps a response at 1,000 rows; a long route has more points.
const PAGE = 1000;

state.channelState = 'idle';
state.rejoinAttempt = 0;
state.rejoinTimer = null;
state.lastReconcileAt = 0;
state.corridors = new Map(); // corridor id -> { corridor, route, signals, markers, warned }

async function fetchRoutePoints(corridorId) {
  const points = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase
      .from('corridor_route_points')
      .select('lat, lng')
      .eq('corridor_id', corridorId)
      .order('seq')
      .range(from, from + PAGE - 1);
    if (error) throw error;
    points.push(...(data ?? []));
    if (!data || data.length < PAGE) return points;
  }
}

function paintSignal(item, signal) {
  item.signals.set(signal.id, signal);
  if (!state.map) return;
  let marker = item.markers.get(signal.id);
  if (!marker) {
    marker = new maplibregl.Marker({ element: el('div', { className: 'signal-marker' }) })
      .setLngLat([signal.lng, signal.lat])
      .addTo(state.map);
    item.markers.set(signal.id, marker);
  }
  const dot = marker.getElement();
  dot.style.background = SIGNAL_COLOR[signal.state] ?? SIGNAL_COLOR.WAITING;
  dot.title = `Junction ${signal.seq}: ${SIGNAL_LABEL[signal.state]} (simulated)`;
}

function drawCorridorRoute(item) {
  if (!state.map || item.route.length < 2) return;
  const src = `corridor-${item.corridor.id}`;
  const data = {
    type: 'Feature',
    properties: {},
    geometry: { type: 'LineString', coordinates: item.route.map((p) => [p.lng, p.lat]) },
  };
  const draw = () => {
    if (state.map.getSource(src)) return state.map.getSource(src).setData(data);
    state.map.addSource(src, { type: 'geojson', data });
    state.map.addLayer({
      id: `${src}-glow`,
      type: 'line',
      source: src,
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': CORRIDOR_COLOR, 'line-width': 14, 'line-opacity': 0.22 },
    });
    state.map.addLayer({
      id: `${src}-line`,
      type: 'line',
      source: src,
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': CORRIDOR_COLOR, 'line-width': 5 },
    });
  };
  // A corridor can arrive before the map style has finished loading.
  if (state.map.isStyleLoaded()) draw();
  else state.map.once('load', draw);
}

function removeCorridor(corridorId) {
  const item = state.corridors.get(corridorId);
  if (!item) return;
  item.markers.forEach((m) => m.remove());
  const src = `corridor-${corridorId}`;
  if (state.map) {
    for (const layer of [`${src}-line`, `${src}-glow`]) {
      if (state.map.getLayer(layer)) state.map.removeLayer(layer);
    }
    if (state.map.getSource(src)) state.map.removeSource(src);
  }
  state.corridors.delete(corridorId);
  renderCorridors();
}

async function loadCorridor(corridor) {
  if (state.corridors.has(corridor.id)) return;
  const item = {
    corridor,
    route: [],
    signals: new Map(),
    markers: new Map(),
    warned: new Set(),
    // What SUTRA asked (or, in simulation, would have asked) the city.
    commands: [],
  };
  state.corridors.set(corridor.id, item);

  try {
    const [route, signals, warnings, commands] = await Promise.all([
      fetchRoutePoints(corridor.id),
      supabase.from('corridor_signals').select('*').eq('corridor_id', corridor.id).order('seq'),
      supabase.from('corridor_warnings').select('vehicle_id').eq('corridor_id', corridor.id),
      supabase
        .from('signal_commands')
        .select('id, command, osm_id, eta_s, status, response')
        .eq('corridor_id', corridor.id)
        .order('id'),
    ]);
    // Ended while this was loading.
    if (!state.corridors.has(corridor.id)) return;
    item.route = route;
    (signals.data ?? []).forEach((s) => paintSignal(item, s));
    (warnings.data ?? []).forEach((w) => item.warned.add(w.vehicle_id));
    item.commands = commands.data ?? [];
    drawCorridorRoute(item);
  } catch (e) {
    logEvent('violation', 'Could not load corridor', e?.message ?? String(e));
  }
  renderCorridors();
}

async function loadCorridors() {
  const { data, error } = await supabase
    .from('corridors')
    .select('*')
    .eq('status', 'ACTIVE')
    .gt('expires_at', new Date().toISOString());
  if (error) return logEvent('violation', 'Could not load corridors', error.message);
  await Promise.all((data ?? []).map(loadCorridor));
}

function focusCorridor(item) {
  if (!state.map || item.route.length < 2) return;
  const first = [item.route[0].lng, item.route[0].lat];
  const bounds = item.route.reduce(
    (b, p) => b.extend([p.lng, p.lat]),
    new maplibregl.LngLatBounds(first, first),
  );
  state.map.fitBounds(bounds, { padding: 120, maxZoom: 16, duration: 700 });
}

function corridorName(item) {
  const entry = state.fleet.get(item.corridor.vehicle_id);
  return `\u{1F691} ${entry ? plate(entry) : 'Emergency vehicle'} → ${item.corridor.destination_name ?? 'destination'}`;
}

function renderCorridors() {
  const panel = $('corridors');
  clear(panel);
  panel.hidden = state.corridors.size === 0;
  if (panel.hidden) return;

  panel.appendChild(
    el('div', { className: 'corridor-head' }, [
      el('strong', { text: `Green corridors · ${state.corridors.size}` }),
      el('span', { className: 'sim-badge', text: 'SIMULATED: no live signal control' }),
    ]),
  );

  state.corridors.forEach((item) => {
    const signals = [...item.signals.values()].sort((a, b) => a.seq - b.seq);
    const cleared = signals.filter((s) => s.state === 'PASSED').length;
    const next = signals.find((s) => s.state !== 'PASSED');
    const warned = item.warned.size;

    const row = el('button', { className: 'corridor-row' }, [
      el('span', { className: 'corridor-title', text: corridorName(item) }),
      el('span', {
        className: 'muted',
        text: [
          signals.length ? `${cleared}/${signals.length} junctions cleared` : 'no mapped junctions',
          next ? `next ${SIGNAL_LABEL[next.state]}` : null,
          `${warned} driver${warned === 1 ? '' : 's'} warned`,
        ]
          .filter(Boolean)
          .join(' · '),
      }),
    ]);
    // The request side of the signal-adapter contract: what this corridor
    // asks a city's controller. SIMULATED means recorded, not sent.
    const last = item.commands[item.commands.length - 1];
    if (last) {
      row.appendChild(
        el('span', {
          className: 'corridor-command',
          text:
            `City asked: ${COMMAND_LABEL[last.command] ?? last.command} junction ${last.osm_id}` +
            (last.eta_s != null ? ` (${last.eta_s}s away)` : '') +
            ` · ${last.status}` +
            (last.response?.reason ? ` · ${last.response.reason}` : '') +
            ` · ${item.commands.length} request${item.commands.length === 1 ? '' : 's'}`,
        }),
      );
    }

    row.type = 'button';
    row.addEventListener('click', () => focusCorridor(item));
    panel.appendChild(row);
  });
}

const COMMAND_LABEL = { PREEMPT: 'pre-empt', HOLD_GREEN: 'hold green', RELEASE: 'release' };

function onSignalCommand(payload) {
  const item = state.corridors.get(payload.new.corridor_id);
  if (!item) return;
  const i = item.commands.findIndex((c) => c.id === payload.new.id);
  if (i >= 0) item.commands[i] = payload.new;
  else item.commands.push(payload.new);
  renderCorridors();
}

function onCorridorChange(payload) {
  const corridor = payload.new;
  if (!corridor?.id) return;
  if (corridor.status === 'ACTIVE') {
    if (payload.eventType === 'INSERT') {
      logEvent('alert', 'Green corridor opened', corridorName({ corridor }));
    }
    loadCorridor(corridor);
  } else if (state.corridors.has(corridor.id)) {
    logEvent('alert', 'Green corridor closed', corridorName(state.corridors.get(corridor.id)));
    removeCorridor(corridor.id);
  }
}

function onSignalChange(payload) {
  const item = state.corridors.get(payload.new.corridor_id);
  if (!item) return;
  paintSignal(item, payload.new);
  renderCorridors();
}

function onWarning(payload) {
  const item = state.corridors.get(payload.new.corridor_id);
  if (!item) return;
  item.warned.add(payload.new.vehicle_id);
  renderCorridors();
}

// Corridors lapse at expires_at without any update event, so sweep them.
setInterval(() => {
  const now = Date.now();
  state.corridors.forEach((item, id) => {
    if (new Date(item.corridor.expires_at).getTime() <= now) removeCorridor(id);
  });
}, 30_000);

// ---------------------------------------------------------------------------
// Vehicles: emergency authorization
//
// The flag that lets a vehicle open a green corridor. A driver cannot set it on
// their own vehicle - a database trigger refuses - so it is granted here, by a
// named operator, and every change is recorded in emergency_grants.
//
// This lists the vehicles table rather than the live fleet, so a vehicle that
// has never started a shift can still be authorized.
// ---------------------------------------------------------------------------

const VEHICLE_TYPES = ['NORMAL', 'AMBULANCE', 'POLICE', 'FIRE'];

/** Keep a granted flag visible on the map and in the list straight away. */
function applyAuthorizationLocally(vehicleId, patch) {
  const entry = state.fleet.get(vehicleId);
  if (!entry?.vehicle) return;
  Object.assign(entry.vehicle, patch);
  refreshMarker(entry);
  renderFleet();
  if (state.selectedId === vehicleId) renderDetail();
}

function vehicleAdminRow(vehicle, lastGrant, onChanged) {
  const row = el('div', { className: 'admin-row' });

  const authorized = !!vehicle.is_emergency_authorized;
  const head = el('div', { className: 'admin-head' }, [
    el('strong', { text: vehicle.vehicle_number }),
    el('span', {
      className: authorized ? 'tag granted' : 'tag',
      text: authorized ? 'Emergency authorized' : vehicle.vehicle_type,
    }),
  ]);
  row.appendChild(head);

  row.appendChild(
    el('small', {
      className: 'muted',
      text: lastGrant
        ? `${vehicle.driver_name} · last changed ${new Date(lastGrant.at).toLocaleString([], {
            day: 'numeric',
            month: 'short',
            hour: '2-digit',
            minute: '2-digit',
          })}`
        : vehicle.driver_name,
    }),
  );

  const type = el('select', { className: 'field-sm' });
  VEHICLE_TYPES.forEach((value) => {
    const option = el('option', { text: value });
    option.value = value;
    if (value === vehicle.vehicle_type) option.selected = true;
    type.appendChild(option);
  });

  const action = el('button', {
    className: authorized ? 'btn' : 'btn accent',
    text: authorized ? 'Revoke' : 'Authorize',
  });
  const status = el('small', { className: 'error', text: '' });
  status.hidden = true;

  action.addEventListener('click', async () => {
    action.disabled = true;
    status.hidden = true;
    const wanted = !authorized;
    try {
      const { error } = await supabase.rpc('set_emergency_authorization', {
        p_vehicle_id: vehicle.id,
        p_authorized: wanted,
        p_vehicle_type: type.value,
      });
      if (error) throw error;

      logEvent(
        'alert',
        wanted ? 'Emergency authorization granted' : 'Emergency authorization revoked',
        `${vehicle.vehicle_number} · ${type.value}`,
      );
      applyAuthorizationLocally(vehicle.id, {
        is_emergency_authorized: wanted,
        vehicle_type: type.value,
      });
      onChanged();
    } catch (e) {
      status.textContent = e?.message ?? String(e);
      status.hidden = false;
      action.disabled = false;
    }
  });

  row.appendChild(el('div', { className: 'admin-actions' }, [type, action]));
  row.appendChild(status);
  return row;
}

async function openVehicleAdmin() {
  drawerShell('Vehicles');
  drawer.appendChild(el('p', { className: 'muted', text: 'Loading…' }));

  const [vehicleRes, grantRes] = await Promise.all([
    supabase
      .from('vehicles')
      .select('id, vehicle_number, driver_name, vehicle_type, is_emergency_authorized')
      .order('vehicle_number'),
    supabase
      .from('emergency_grants')
      .select('vehicle_id, authorized, at')
      .order('at', { ascending: false })
      .limit(200),
  ]);

  drawerShell('Vehicles');

  if (vehicleRes.error) {
    drawer.appendChild(el('p', { className: 'error', text: vehicleRes.error.message }));
    return;
  }

  const vehicles = vehicleRes.data ?? [];
  // Newest first, so the first row seen for a vehicle is its latest change.
  const latest = new Map();
  (grantRes.data ?? []).forEach((g) => {
    if (!latest.has(g.vehicle_id)) latest.set(g.vehicle_id, g);
  });

  drawer.appendChild(
    el('p', {
      className: 'muted',
      text: 'Emergency authorization lets a vehicle open a green corridor. Drivers cannot grant it; every change here is recorded against your account.',
    }),
  );

  if (vehicles.length === 0) {
    drawer.appendChild(
      el('p', { className: 'muted', text: 'No vehicles registered yet.' }),
    );
    return;
  }

  const list = el('div', { className: 'admin-list' });
  vehicles.forEach((v) => list.appendChild(vehicleAdminRow(v, latest.get(v.id), openVehicleAdmin)));
  drawer.appendChild(list);
}

$('open-vehicles').addEventListener('click', openVehicleAdmin);

// ---------------------------------------------------------------------------
// Trips and replay
//
// A trip is a run of moving points with no gap longer than five minutes; the
// database works that out (vehicle_trips) so a parked phone's GPS wobble is
// never counted as distance. Replay then plays one trip back on the map with
// its violations pinned where they happened.
// ---------------------------------------------------------------------------

/** One request's worth. PostgREST caps responses at 1000 rows by default. */
const HISTORY_PAGE = 1000;
/** About five and a half hours at one point a second. Enough for any shift. */
const MAX_REPLAY_POINTS = 20_000;
const REPLAY_RATES = [1, 10, 60];

state.replay = null;

function formatClock(date) {
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

/** Every point of one trip, oldest first, fetched a page at a time. */
async function fetchTripPoints(vehicleId, from, to) {
  const points = [];
  for (let offset = 0; offset < MAX_REPLAY_POINTS; offset += HISTORY_PAGE) {
    const { data, error } = await supabase
      .from('position_history')
      .select('lat, lng, speed, heading, recorded_at')
      .eq('vehicle_id', vehicleId)
      .gte('recorded_at', from)
      .lte('recorded_at', to)
      .order('recorded_at', { ascending: true })
      .range(offset, offset + HISTORY_PAGE - 1);
    if (error) throw new Error(error.message);
    points.push(...(data ?? []));
    if (!data || data.length < HISTORY_PAGE) break;
  }
  return points.map((p) => ({ ...p, t: new Date(p.recorded_at).getTime() }));
}

function stopReplay() {
  const r = state.replay;
  const wasLoading = state.replayLoading;
  // A trip still loading is abandoned: its result is ignored when it lands.
  state.replayToken = (state.replayToken ?? 0) + 1;
  state.replayLoading = false;
  if (!r && !wasLoading && !$('replay').classList.contains('replaying')) return;
  if (r) {
    cancelAnimationFrame(r.frame);
    r.marker?.remove();
    r.pins.forEach((pin) => pin.remove());
    drawTrack([]);
  }
  state.replay = null;
  const bar = $('replay');
  bar.hidden = true;
  bar.classList.remove('replaying');
  clear(bar);
  renderDetail();
}

/** A one-line message in the replay bar that can always be dismissed. */
function replayMessage(bar, text, className = 'muted') {
  clear(bar);
  bar.appendChild(el('span', { className: `${className} replay-note`, text }));
  const close = el('button', { className: 'icon-btn', text: '✕', title: 'Close replay' });
  close.addEventListener('click', stopReplay);
  bar.appendChild(close);
}

function renderReplayFrame() {
  const r = state.replay;
  if (!r) return;
  const here = positionAt(r.points, r.t);
  r.marker.setLngLat([here.lng, here.lat]);
  r.clock.textContent = formatClock(new Date(r.t));
  r.speed.textContent = `${Math.round(here.speed)} km/h`;
  r.speed.classList.toggle('over', here.speed > state.speedLimit);
  r.slider.value = String(Math.round(r.t - r.points[0].t));
}

function tick(now) {
  const r = state.replay;
  if (!r || !r.playing) return;
  const elapsed = r.lastFrame ? now - r.lastFrame : 0;
  r.lastFrame = now;
  r.t = Math.min(r.t + elapsed * r.rate, r.points[r.points.length - 1].t);
  renderReplayFrame();

  if (r.t >= r.points[r.points.length - 1].t) {
    r.playing = false;
    r.play.textContent = '▶';
    return;
  }
  r.frame = requestAnimationFrame(tick);
}

function setPlaying(playing) {
  const r = state.replay;
  if (!r) return;
  // Pressing play at the end starts again rather than doing nothing.
  if (playing && r.t >= r.points[r.points.length - 1].t) r.t = r.points[0].t;
  r.playing = playing;
  r.lastFrame = 0;
  r.play.textContent = playing ? '❚❚' : '▶';
  cancelAnimationFrame(r.frame);
  if (playing) r.frame = requestAnimationFrame(tick);
}

async function startReplay(vehicleId, trip) {
  if (state.draft) stopDrawing();
  stopReplay();
  closeDrawer();
  const token = state.replayToken;
  state.replayLoading = true;
  renderDetail();
  const bar = $('replay');
  bar.hidden = false;
  bar.classList.add('replaying');
  replayMessage(bar, 'Loading trip…');

  let points;
  let violations;
  try {
    [points, violations] = await Promise.all([
      fetchTripPoints(vehicleId, trip.started_at, trip.ended_at),
      supabase
        .from('violations')
        .select('kind, speed, speed_limit, lat, lng, occurred_at, cleared_at, detail')
        .eq('vehicle_id', vehicleId)
        .gte('occurred_at', trip.started_at)
        .lte('occurred_at', trip.ended_at)
        .then(({ data, error }) => {
          if (error) throw new Error(error.message);
          return data ?? [];
        }),
    ]);
  } catch (e) {
    if (token !== state.replayToken) return;
    replayMessage(bar, e.message, 'error');
    return;
  }
  // Closed, or another trip chosen, while this one was loading.
  if (token !== state.replayToken) return;

  if (points.length < 2) {
    replayMessage(bar, 'Not enough recorded points to replay.');
    return;
  }
  state.replayLoading = false;

  drawTrack(points);

  // Where each rule was broken, so the replay can be read at a glance.
  const pins = violations.map((v) => {
    const pin = el('div', { className: 'violation-pin', title: describeViolation(v).why });
    return new maplibregl.Marker({ element: pin }).setLngLat([v.lng, v.lat]).addTo(state.map);
  });

  const dot = el('div', { className: 'replay-dot' });
  const marker = new maplibregl.Marker({ element: dot })
    .setLngLat([points[0].lng, points[0].lat])
    .addTo(state.map);

  clear(bar);
  const play = el('button', { className: 'icon-btn', text: '▶', title: 'Play or pause' });
  const slider = el('input', { className: 'replay-slider' });
  slider.type = 'range';
  slider.min = '0';
  slider.max = String(points[points.length - 1].t - points[0].t);
  slider.value = '0';
  const clock = el('span', { className: 'replay-clock' });
  const speed = el('span', { className: 'replay-speed' });
  const rate = el('select', { className: 'field-sm replay-rate', title: 'Playback speed' });
  REPLAY_RATES.forEach((n) => {
    const option = el('option', { text: `${n}×` });
    option.value = String(n);
    rate.appendChild(option);
  });
  rate.value = '10';
  const close = el('button', { className: 'icon-btn', text: '✕', title: 'Close replay' });

  state.replay = {
    points,
    pins,
    marker,
    t: points[0].t,
    rate: 10,
    playing: false,
    frame: 0,
    lastFrame: 0,
    play,
    slider,
    clock,
    speed,
  };

  play.addEventListener('click', () => setPlaying(!state.replay.playing));
  slider.addEventListener('input', () => {
    state.replay.t = points[0].t + Number(slider.value);
    renderReplayFrame();
  });
  rate.addEventListener('change', () => {
    state.replay.rate = Number(rate.value);
  });
  close.addEventListener('click', stopReplay);

  bar.appendChild(play);
  bar.appendChild(slider);
  bar.appendChild(el('div', { className: 'replay-readout' }, [clock, speed]));
  bar.appendChild(rate);
  bar.appendChild(close);
  bar.appendChild(
    el('small', {
      className: 'muted replay-caption',
      text: `${new Date(trip.started_at).toLocaleString([], {
        weekday: 'short',
        day: 'numeric',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit',
      })} · ${(trip.distance_m / 1000).toFixed(1)} km · ${violations.length} violation${violations.length === 1 ? '' : 's'}`,
    }),
  );

  renderReplayFrame();
  renderDetail();
  setPlaying(true);
}

// ---------------------------------------------------------------------------
// Speeding heatmap
//
// Where rules are broken across the fleet, weighted by how far over the limit.
// Row-level security scopes it: an operator sees the fleet, a driver their own.
// ---------------------------------------------------------------------------

const HEATMAP_DAYS = 30;

async function toggleHeatmap() {
  const button = $('toggle-heatmap');
  const map = state.map;
  if (!map) return;

  if (map.getLayer('violation-heat')) {
    map.removeLayer('violation-heat');
    map.removeSource('violation-heat');
    button.classList.remove('accent');
    return;
  }

  button.disabled = true;
  const since = new Date(Date.now() - HEATMAP_DAYS * 86_400_000).toISOString();
  const { data, error } = await supabase
    .from('violations')
    .select('lat, lng, speed, speed_limit, kind')
    .gte('occurred_at', since)
    .limit(5000);
  button.disabled = false;

  if (error) {
    logEvent('violation', 'Could not load the speeding map', error.message);
    return;
  }

  map.addSource('violation-heat', {
    type: 'geojson',
    data: {
      type: 'FeatureCollection',
      features: (data ?? []).map((v) => ({
        type: 'Feature',
        properties: {
          // How far over, so one 140 km/h run outweighs ten at 82.
          weight: Math.min(Math.max((Number(v.speed) - Number(v.speed_limit)) / 40, 0.15), 1),
        },
        geometry: { type: 'Point', coordinates: [v.lng, v.lat] },
      })),
    },
  });
  map.addLayer({
    id: 'violation-heat',
    type: 'heatmap',
    source: 'violation-heat',
    paint: {
      'heatmap-weight': ['get', 'weight'],
      'heatmap-radius': ['interpolate', ['linear'], ['zoom'], 9, 12, 15, 30],
      'heatmap-intensity': ['interpolate', ['linear'], ['zoom'], 9, 0.8, 15, 2],
      'heatmap-color': [
        'interpolate',
        ['linear'],
        ['heatmap-density'],
        0, 'rgba(0,0,0,0)',
        0.2, 'rgba(245,182,59,0.45)',
        0.6, 'rgba(255,107,90,0.75)',
        1, 'rgba(255,60,40,0.95)',
      ],
      'heatmap-opacity': 0.85,
    },
  });
  button.classList.add('accent');
  logEvent(
    'info',
    'Speeding map on',
    `${data?.length ?? 0} rule break${data?.length === 1 ? '' : 's'} in the last ${HEATMAP_DAYS} days`,
  );
}

$('toggle-heatmap').addEventListener('click', toggleHeatmap);

// ---------------------------------------------------------------------------
// Events
//
// Everything the database notices about a vehicle - zone crossings, rule
// breaks, collision warnings, corridors - lands in one events table, and the
// log reads from it. Row-level security scopes it like everything else.
// ---------------------------------------------------------------------------

const EVENT_LABEL = {
  ZONE_ENTER: 'Entered zone',
  ZONE_EXIT: 'Left zone',
  OVERSPEED: 'Speeding',
  HARSH_BRAKE: 'Harsh braking',
  WRONG_WAY: 'Wrong way',
  CONFLICT: 'Collision warning',
  CORRIDOR_START: 'Green corridor opened',
  CORRIDOR_END: 'Green corridor ended',
};

/** The log's colour: red for anything a driver did wrong or was warned about. */
const EVENT_TONE = {
  OVERSPEED: 'violation',
  HARSH_BRAKE: 'violation',
  WRONG_WAY: 'violation',
  CONFLICT: 'violation',
};

function describeEvent(e) {
  const d = e.detail ?? {};
  switch (e.kind) {
    case 'ZONE_ENTER':
      return d.zone ?? 'Zone';
    case 'ZONE_EXIT':
      return `${d.zone ?? 'Zone'}${d.minutes_inside !== undefined ? ` after ${d.minutes_inside} min` : ''}`;
    case 'OVERSPEED':
      return d.place
        ? `${d.speed} km/h where the limit is ${d.limit} (${d.place})`
        : `${d.speed} km/h in a ${d.limit} km/h zone`;
    case 'HARSH_BRAKE':
      return d.from_kmh !== undefined ? `${d.from_kmh} to ${d.to_kmh} km/h in ${d.seconds}s` : 'Braked hard';
    case 'WRONG_WAY':
      return `Against one-way ${d.road ?? 'road'}`;
    case 'CONFLICT':
      return `Crossing paths at ${d.speed ?? '?'} km/h`;
    case 'CORRIDOR_START':
      return `To ${d.destination ?? 'destination'}`;
    case 'CORRIDOR_END':
      return `${d.destination ?? 'Destination'}${d.minutes !== undefined ? ` · ${d.minutes} min` : ''}`;
    default:
      return '';
  }
}

function logFleetEvent(e) {
  const entry = state.fleet.get(e.vehicle_id);
  const who = entry ? plate(entry) : 'Vehicle';
  pushLog(
    el('div', { className: `event ${EVENT_TONE[e.kind] ?? 'alert'}` }, [
      el('div', {}, [
        el('strong', { text: `${EVENT_LABEL[e.kind] ?? e.kind} · ${who}` }),
        el('br'),
        el('span', { className: 'muted', text: describeEvent(e) }),
      ]),
      el('time', { text: new Date(e.occurred_at).toLocaleTimeString() }),
    ]),
  );
}

/** The last few events, so a console opened mid-shift has context. */
async function loadRecentEvents() {
  const { data, error } = await supabase
    .from('events')
    .select('vehicle_id, kind, occurred_at, detail')
    .order('occurred_at', { ascending: false })
    .limit(25);
  if (error) return;
  // Oldest first, since the log puts each new entry on top.
  (data ?? []).reverse().forEach(logFleetEvent);
}

// ---------------------------------------------------------------------------
// Zones
//
// Named areas an operator draws on the map. Crossing one is an event, and a
// zone can carry a message the driver is sent on entering - which, like every
// alert, also arrives by push when their app is closed.
// ---------------------------------------------------------------------------

// Suggested limits are only a starting point for the form; the operator sets
// the real figure, which is what the database enforces.
const ZONE_KINDS = {
  SCHOOL: { label: 'School', color: '#F5B63B', limit: 25, message: 'School zone: slow down, children crossing.' },
  HOSPITAL: { label: 'Hospital', color: '#22C55E', limit: 30, message: 'Hospital zone: slow down and do not use the horn.' },
  RESTRICTED: { label: 'Restricted', color: '#FF6B5A', limit: null, message: 'Restricted area: authorised vehicles only.' },
  DEPOT: { label: 'Depot', color: '#7BA7FF', limit: null, message: '' },
  CUSTOM: { label: 'Other', color: '#D7F94A', limit: null, message: '' },
};

state.zones = [];
state.draft = null;

function zoneFeatures(zones) {
  return {
    type: 'FeatureCollection',
    features: zones
      .filter((z) => z.active)
      .map((z) => ({
        type: 'Feature',
        properties: { name: z.name, color: ZONE_KINDS[z.kind]?.color ?? '#D7F94A' },
        geometry: {
          type: 'Polygon',
          coordinates: [[...z.polygon, z.polygon[0]].map(([lat, lng]) => [lng, lat])],
        },
      })),
  };
}

function drawZones() {
  const map = state.map;
  if (!map) return;
  const paint = () => {
    const data = zoneFeatures(state.zones);
    if (map.getSource('zones')) {
      map.getSource('zones').setData(data);
      return;
    }
    map.addSource('zones', { type: 'geojson', data });
    map.addLayer({
      id: 'zones-fill',
      type: 'fill',
      source: 'zones',
      paint: { 'fill-color': ['get', 'color'], 'fill-opacity': 0.12 },
    });
    map.addLayer({
      id: 'zones-line',
      type: 'line',
      source: 'zones',
      paint: { 'line-color': ['get', 'color'], 'line-width': 2, 'line-dasharray': [2, 1] },
    });
  };
  if (map.isStyleLoaded()) paint();
  else map.once('load', paint);
}

async function loadZones() {
  const { data, error } = await supabase
    .from('zones')
    .select('id, name, kind, polygon, alert_message, active, speed_limit_kmh')
    .order('created_at', { ascending: false });
  if (error) {
    logEvent('violation', 'Could not load zones', error.message);
    return;
  }
  state.zones = data ?? [];
  drawZones();
}

function paintDraft() {
  const map = state.map;
  const points = state.draft?.points ?? [];
  const data = {
    type: 'FeatureCollection',
    features: [
      ...points.map(([lat, lng]) => ({
        type: 'Feature',
        properties: {},
        geometry: { type: 'Point', coordinates: [lng, lat] },
      })),
      ...(points.length > 1
        ? [{
            type: 'Feature',
            properties: {},
            geometry: {
              type: 'LineString',
              coordinates: [...points, ...(points.length > 2 ? [points[0]] : [])].map(([lat, lng]) => [lng, lat]),
            },
          }]
        : []),
    ],
  };
  if (map.getSource('zone-draft')) {
    map.getSource('zone-draft').setData(data);
    return;
  }
  map.addSource('zone-draft', { type: 'geojson', data });
  map.addLayer({
    id: 'zone-draft-line',
    type: 'line',
    source: 'zone-draft',
    paint: { 'line-color': '#D7F94A', 'line-width': 2 },
  });
  map.addLayer({
    id: 'zone-draft-points',
    type: 'circle',
    source: 'zone-draft',
    filter: ['==', '$type', 'Point'],
    paint: { 'circle-radius': 5, 'circle-color': '#D7F94A', 'circle-stroke-color': '#0D0F0B', 'circle-stroke-width': 2 },
  });
}

function onDraftClick(e) {
  if (!state.draft) return;
  state.draft.points.push([e.lngLat.lat, e.lngLat.lng]);
  paintDraft();
  renderDraftBar();
}

function stopDrawing() {
  const map = state.map;
  state.draft = null;
  map.off('click', onDraftClick);
  map.getCanvas().style.cursor = '';
  ['zone-draft-points', 'zone-draft-line'].forEach((id) => map.getLayer(id) && map.removeLayer(id));
  if (map.getSource('zone-draft')) map.removeSource('zone-draft');
  const bar = $('replay');
  bar.hidden = true;
  clear(bar);
  renderDetail();
}

/** The bar along the bottom of the map while a zone is being drawn. */
function renderDraftBar() {
  const bar = $('replay');
  bar.hidden = false;
  clear(bar);
  const n = state.draft.points.length;
  bar.appendChild(
    el('span', {
      className: 'replay-caption',
      text: n < 3
        ? `Click the map to place each corner of the zone (${n} of at least 3).`
        : `${n} corners. Keep clicking to add more, or finish.`,
    }),
  );
  const undo = el('button', { className: 'btn', text: 'Undo' });
  undo.disabled = n === 0;
  undo.addEventListener('click', () => {
    state.draft.points.pop();
    paintDraft();
    renderDraftBar();
  });
  const finish = el('button', { className: 'btn accent', text: 'Finish' });
  finish.disabled = n < 3;
  finish.addEventListener('click', () => describeDraft(state.draft.points.slice()));
  const cancel = el('button', { className: 'btn', text: 'Cancel' });
  cancel.addEventListener('click', stopDrawing);
  bar.appendChild(undo);
  bar.appendChild(finish);
  bar.appendChild(cancel);
}

function startDrawing() {
  stopReplay();
  closeDrawer();
  state.draft = { points: [] };
  state.map.getCanvas().style.cursor = 'crosshair';
  state.map.on('click', onDraftClick);
  renderDraftBar();
  renderDetail();
}

/**
 * Name the zone, say what kind it is, and what a driver should be told.
 * With `zone`, edits that zone's details instead; its outline stays as drawn.
 */
function describeDraft(points, zone = null) {
  drawerShell(zone ? 'Edit zone' : 'New zone');
  const startKind = zone?.kind ?? 'SCHOOL';

  const name = el('input', { className: 'field' });
  name.placeholder = 'e.g. St Mary’s School';
  name.maxLength = 80;
  name.value = zone?.name ?? '';

  const kind = el('select', { className: 'field' });
  Object.entries(ZONE_KINDS).forEach(([value, k]) => {
    const option = el('option', { text: k.label });
    option.value = value;
    kind.appendChild(option);
  });
  kind.value = startKind;

  const message = el('textarea', { className: 'field' });
  message.rows = 3;
  message.maxLength = 200;
  message.value = zone ? zone.alert_message ?? '' : ZONE_KINDS[startKind].message;

  const limit = el('input', { className: 'field' });
  limit.type = 'number';
  limit.min = '5';
  limit.max = '200';
  limit.placeholder = 'No special limit';
  limit.value = zone ? String(zone.speed_limit_kmh ?? '') : String(ZONE_KINDS[startKind].limit ?? '');

  // Changing the kind fills in its suggestions, but never over something the
  // operator wrote themselves.
  let previousKind = startKind;
  kind.addEventListener('change', () => {
    const was = ZONE_KINDS[previousKind];
    const next = ZONE_KINDS[kind.value];
    if (!message.value.trim() || message.value === was.message) message.value = next.message;
    if (!limit.value.trim() || limit.value === String(was.limit ?? '')) limit.value = next.limit ?? '';
    previousKind = kind.value;
  });

  const status = el('small', { className: 'error' });
  status.hidden = true;
  const save = el('button', { className: 'btn accent', text: zone ? 'Save changes' : 'Save zone' });

  save.addEventListener('click', async () => {
    if (!name.value.trim()) {
      status.textContent = 'Give the zone a name.';
      status.hidden = false;
      return;
    }
    const limitKmh = limit.value.trim() ? Number(limit.value) : null;
    if (limitKmh !== null && !(limitKmh >= 5 && limitKmh <= 200)) {
      status.textContent = 'A speed limit must be between 5 and 200 km/h, or left empty.';
      status.hidden = false;
      return;
    }
    save.disabled = true;
    const fields = {
      name: name.value.trim(),
      kind: kind.value,
      alert_message: message.value.trim() || null,
      speed_limit_kmh: limitKmh,
    };
    const { error } = zone
      ? await supabase.from('zones').update(fields).eq('id', zone.id)
      : await supabase.from('zones').insert({ ...fields, polygon: points });
    if (error) {
      status.textContent = error.message;
      status.hidden = false;
      save.disabled = false;
      return;
    }
    if (!zone) stopDrawing();
    logEvent('info', zone ? 'Zone updated' : 'Zone saved', fields.name);
    await loadZones();
    openZones();
  });

  drawer.appendChild(el('label', { className: 'label', text: 'Name' }));
  drawer.appendChild(name);
  drawer.appendChild(el('label', { className: 'label', text: 'Kind' }));
  drawer.appendChild(kind);
  drawer.appendChild(el('label', { className: 'label', text: 'Speed limit inside, km/h (optional)' }));
  drawer.appendChild(limit);
  drawer.appendChild(el('label', { className: 'label', text: 'Told to a driver on entering (optional)' }));
  drawer.appendChild(message);
  drawer.appendChild(
    el('p', {
      className: 'muted',
      text: 'Leave it empty to record entries and exits without telling the driver anything.',
    }),
  );
  drawer.appendChild(status);
  if (zone) {
    const back = el('button', { className: 'btn', text: 'Back to zones' });
    back.addEventListener('click', openZones);
    drawer.appendChild(el('div', { className: 'admin-actions' }, [back, save]));
  } else {
    drawer.appendChild(save);
  }
}

/** Fly to a zone, leaving room for the drawer beside it on a wide screen. */
function focusZone(z) {
  if (!state.map || !z.polygon?.length) return;
  const [lat0, lng0] = z.polygon[0];
  const bounds = z.polygon.reduce(
    (b, [lat, lng]) => b.extend([lng, lat]),
    new maplibregl.LngLatBounds([lng0, lat0], [lng0, lat0]),
  );
  const wide = window.innerWidth > 900;
  state.map.fitBounds(bounds, {
    padding: { top: 90, bottom: 90, left: 70, right: wide && !drawer.hidden ? 430 : 70 },
    maxZoom: 17,
    duration: 800,
  });
}

function openZones() {
  drawerShell('Zones');
  drawer.appendChild(
    el('p', {
      className: 'muted',
      text: 'Entering or leaving a zone is recorded. A zone with a message tells the driver on the way in, by push if their app is closed.',
    }),
  );

  const draw = el('button', { className: 'btn accent', text: 'Draw a new zone' });
  draw.addEventListener('click', startDrawing);
  drawer.appendChild(draw);

  if (state.zones.length === 0) {
    drawer.appendChild(el('p', { className: 'muted', text: 'No zones yet.' }));
    return;
  }

  const list = el('div', { className: 'admin-list' });
  state.zones.forEach((z) => {
    const row = el('div', { className: 'admin-row zone-row', title: 'Show on the map' });
    // Anywhere on the row but its buttons flies to the zone.
    row.addEventListener('click', (event) => {
      if (event.target.closest('button')) return;
      focusZone(z);
    });
    row.appendChild(
      el('div', { className: 'admin-head' }, [
        el('strong', { text: z.name }),
        el('span', { className: z.active ? 'tag granted' : 'tag', text: ZONE_KINDS[z.kind]?.label ?? z.kind }),
      ]),
    );
    if (z.speed_limit_kmh) row.appendChild(el('small', { className: 'muted', text: `Limit ${z.speed_limit_kmh} km/h inside` }));
    if (z.alert_message) row.appendChild(el('small', { className: 'muted', text: `“${z.alert_message}”` }));

    const toggle = el('button', { className: 'btn', text: z.active ? 'Switch off' : 'Switch on' });
    toggle.addEventListener('click', async () => {
      toggle.disabled = true;
      const { error } = await supabase.from('zones').update({ active: !z.active }).eq('id', z.id);
      if (error) logEvent('violation', 'Could not change zone', error.message);
      await loadZones();
      openZones();
    });
    const edit = el('button', { className: 'btn', text: 'Edit' });
    edit.addEventListener('click', () => describeDraft(z.polygon, z));

    // Deleting takes a second, deliberate press: one stray click used to
    // remove a zone and its history of entries for good.
    const remove = el('button', { className: 'btn', text: 'Delete' });
    let armed = null;
    remove.addEventListener('click', async () => {
      if (!armed) {
        remove.textContent = 'Press again to delete';
        remove.classList.add('danger');
        armed = setTimeout(() => {
          armed = null;
          remove.textContent = 'Delete';
          remove.classList.remove('danger');
        }, 4000);
        return;
      }
      clearTimeout(armed);
      remove.disabled = true;
      remove.textContent = 'Deleting…';
      const { error } = await supabase.from('zones').delete().eq('id', z.id);
      if (error) logEvent('violation', 'Could not delete zone', error.message);
      else logEvent('info', 'Zone deleted', z.name);
      await loadZones();
      openZones();
    });
    row.appendChild(el('div', { className: 'admin-actions' }, [toggle, edit, remove]));
    list.appendChild(row);
  });
  drawer.appendChild(list);
}

$('open-zones').addEventListener('click', openZones);

async function startConsole() {
  // The map is the most fragile part of the console: MapLibre needs WebGL, and
  // throws if the browser or GPU cannot provide it. Losing the map should not
  // cost the operator the fleet list, events and alerts, so this is contained.
  try {
    initMap();
  } catch (e) {
    console.error('[sutra] map unavailable', e);
    const container = $('map');
    clear(container);
    container.appendChild(
      el('div', { className: 'map-fallback' }, [
        el('strong', { text: 'Map unavailable' }),
        el('span', {
          className: 'muted',
          text: `${e?.message ?? e}. The fleet list and events below still work.`,
        }),
      ]),
    );
  }

  await reconcile();
  if (DEMO) $('fit-all').click(); // open on the whole fleet, not its first vehicle
  loadCorridors();
  loadZones();
  loadRecentEvents();
  loadRecentAlerts();
  subscribeToFleet();

  // Realtime is the fast path, not the only one. A laptop that slept, a tunnel,
  // or an expired token all leave a socket that looks connected and delivers
  // nothing, and the operator cannot tell the difference. Re-reading the live
  // positions on a timer means the map is correct within seconds either way,
  // instead of needing the page reloaded.
  setInterval(() => {
    if (document.visibilityState === 'visible') reconcile();
  }, RECONCILE_MS);

  // Coming back to the tab is the moment an operator most needs it to be right.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    reconcile();
    if (state.channelState !== 'joined') subscribeToFleet();
  });

  // A vehicle that stops streaming leaves its last row behind, so staleness is
  // re-rendered on a timer rather than waiting for an event that never arrives.
  setInterval(() => {
    state.fleet.forEach(noteLiveness);
    renderFleet();
    state.fleet.forEach(refreshMarker);
    // In place: only the figures that changed are touched.
    if (state.selectedId) renderDetail();
    state.drawerRefresh?.();
  }, 5_000);
}

/**
 * Re-read what the console should be showing. Cheap: one row per vehicle.
 *
 * Also run after every successful (re)subscribe, because anything that changed
 * while the socket was down produced no event and would otherwise be missed
 * until that vehicle happened to move again.
 */
async function reconcile() {
  const { data, error } = await supabase.from('vehicle_positions').select('*');
  if (error) {
    setConnection('cannot reach the server', false);
    return;
  }

  const live = new Set();
  (data ?? []).forEach((position) => {
    live.add(position.vehicle_id);
    applyPosition(position);
  });

  // A vehicle whose row was deleted while we were not listening.
  state.fleet.forEach((entry, id) => {
    if (live.has(id)) return;
    entry.marker?.remove();
    state.fleet.delete(id);
    if (state.selectedId === id) state.selectedId = null;
  });

  state.lastReconcileAt = Date.now();
  state.liveReady = true;
  renderFleet();
  renderDetail();
  loadViolationCount();
}

/** Rejoin after a drop, backing off so a server having a bad minute is not hammered. */
function scheduleRejoin() {
  if (state.rejoinTimer) return;
  state.rejoinAttempt = Math.min(state.rejoinAttempt + 1, 6);
  const delay = backoffDelayMs(state.rejoinAttempt);
  setConnection(`reconnecting in ${Math.round(delay / 1000)}s`, false);

  state.rejoinTimer = setTimeout(() => {
    state.rejoinTimer = null;
    subscribeToFleet();
  }, delay);
}

/** 2s, 4s, 8s … 30s, plus jitter so many consoles do not retry in lockstep. */
function backoffDelayMs(attempt, random = Math.random) {
  const base = Math.min(REJOIN_BASE_MS * 2 ** (attempt - 1), REJOIN_MAX_MS);
  return Math.round(base * (0.8 + random() * 0.4));
}

function subscribeToFleet() {
  if (state.rejoinTimer) {
    clearTimeout(state.rejoinTimer);
    state.rejoinTimer = null;
  }
  // One channel at a time; a stale one keeps its own retry loop otherwise.
  supabase.getChannels().forEach((channel) => supabase.removeChannel(channel));
  state.channelState = 'joining';
  setConnection('connecting', false);

  state.channel = supabase
    .channel('sutra-fleet')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'vehicle_positions' }, (payload) => {
      if (payload.eventType === 'DELETE') {
        const id = payload.old?.vehicle_id;
        const entry = state.fleet.get(id);
        entry?.marker?.remove();
        state.fleet.delete(id);
        if (state.selectedId === id) state.selectedId = null;
        renderFleet();
        renderDetail();
        return;
      }
      applyPosition(payload.new);
    })
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'violations' }, (payload) => {
      state.violations += 1;
      $('violation-count').textContent = `${state.violations} rule breaks`;
      // Logged from the events table instead, which records every kind.
    })
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'alerts' }, (payload) => {
      const alert = payload.new;
      trackAlert(alert);
      const entry = alert.vehicle_id ? state.fleet.get(alert.vehicle_id) : null;
      const label = alert.category.charAt(0) + alert.category.slice(1).toLowerCase();
      logEvent(
        'alert',
        `${label} alert${alert.created_by ? '' : ' · automatic'}`,
        `${entry ? plate(entry) : 'Whole fleet'} — ${alert.message}`,
      );
      refreshDelivery();
    })
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'alert_receipts' }, (payload) =>
      onReceipt(payload.new),
    )
    .on('postgres_changes', { event: '*', schema: 'public', table: 'corridors' }, onCorridorChange)
    .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'corridor_signals' }, onSignalChange)
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'corridor_warnings' }, onWarning)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'signal_commands' }, onSignalCommand)
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'events' }, (payload) =>
      logFleetEvent(payload.new),
    )
    .subscribe((status) => {
      if (status === 'SUBSCRIBED') {
        state.channelState = 'joined';
        state.rejoinAttempt = 0;
        setConnection('live', true);
        // Anything that changed while we were away produced no event.
        reconcile();
        return;
      }

      state.channelState = 'dropped';
      // CLOSED and TIMED_OUT are ordinary on a laptop that slept or a phone
      // that changed network. Previously nothing rejoined, so the only cure
      // was reloading the page.
      if (status === 'CHANNEL_ERROR' || status === 'CLOSED' || status === 'TIMED_OUT') {
        scheduleRejoin();
      } else {
        setConnection(status.toLowerCase(), false);
      }
    });
}

// Resume an existing session so a refresh does not force another sign-in.
supabase.auth.getSession().then(({ data }) => {
  if (data.session) {
    enterConsole().catch((e) => {
      consoleStarted = false;
      console.error('[sutra] console failed to start', e);
      $('gate').hidden = false;
      $('console').hidden = true;
      gateError(`Console failed to start: ${e?.message ?? e}`);
    });
  }
});
