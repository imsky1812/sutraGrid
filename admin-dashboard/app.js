// SUTRA control console: the entry point.
//
// One interface for operators and drivers. What differs is scope: row-level
// security decides whether the fleet is every vehicle or only your own, and
// the database refuses operator actions from anyone else. Hiding those links
// here is a courtesy, not the protection.

import { DEMO, supabase } from './js/backend.js';
import { corridorOf, frameCorridor, sweepCorridors } from './js/corridors.js';
import { $, clear, el, setText } from './js/dom.js';
import { startGate } from './js/gate.js';
import { toggleHeatmap } from './js/heatmap.js';
import { icon } from './js/icons.js';
import { loadDirectory, reconcile, startLive } from './js/live.js';
import { follow, frameFleet, initMap, settle, unfollow } from './js/map.js';
import { mountAccess } from './js/panels/access.js';
import { startActivityPanel } from './js/panels/activity.js';
import { startFleetPanel } from './js/panels/fleet.js';
import { mountMessage } from './js/panels/message.js';
import { mountVehicle } from './js/panels/vehicle.js';
import { mountZones } from './js/panels/zones.js';
import { stopReplay } from './js/replay.js';
import { startNotify } from './js/notify.js';
import { go, parseRoute } from './js/router.js';
import { changed, on, state } from './js/store.js';
import { theme, toggleTheme } from './js/theme.js';
import { loadZones } from './js/zones.js';

const PANELS = { vehicle: mountVehicle, zones: mountZones, access: mountAccess, message: mountMessage };
const OPERATOR_ONLY = new Set(['zones', 'access', 'message']);

let leave = null; // cleans up the open panel

function showRoute() {
  const route = parseRoute(window.location.hash);
  if (OPERATOR_ONLY.has(route.name) && !state.isOperator) return go('#/');

  leave?.();
  leave = null;
  stopReplay();
  unfollow();
  state.route = route;

  const panel = $('panel');
  const mount = PANELS[route.name];
  clear(panel);
  panel.hidden = !mount;
  panel.scrollTop = 0;
  if (mount) {
    leave = mount(panel, route) ?? null;
    if (!panel.contains(document.activeElement)) panel.focus({ preventScroll: true });
  }
  document.querySelectorAll('#nav a').forEach((a) => {
    const here = a.dataset.route === (route.name === 'vehicle' ? 'home' : route.name);
    if (here) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  });

  // A vehicle on a corridor is best seen with its whole route.
  const corridor = route.name === 'vehicle' ? corridorOf(route.id) : null;
  if (corridor?.route.length) frameCorridor(corridor);
  else if (route.name === 'vehicle' && state.positions.has(route.id)) follow(route.id);
  else if (!(route.name === 'zones' && route.id && route.id !== 'new')) settle(); // editing frames its zone
  return changed('route');
}

function wireShell() {
  $('sign-out').append(icon('signout'));
  const leaveLabel = DEMO ? 'Leave the demo' : 'Sign out';
  $('sign-out').title = leaveLabel;
  $('sign-out').setAttribute('aria-label', leaveLabel);
  $('sign-out').addEventListener('click', async () => {
    // Leaving the demo must not touch a real session kept in this browser.
    if (DEMO) return window.location.assign(window.location.pathname);
    await supabase.auth.signOut();
    return window.location.assign(window.location.pathname);
  });

  const drawTheme = () => {
    const label = theme() === 'night' ? 'Switch to Day' : 'Switch to Night';
    $('theme').replaceChildren(icon(theme() === 'night' ? 'sun' : 'moon'));
    $('theme').title = label;
    $('theme').setAttribute('aria-label', label);
  };
  drawTheme();
  $('theme').addEventListener('click', toggleTheme);
  on(['theme'], drawTheme);

  const drawConnection = () => {
    setText($('connection'), state.connection.text);
    $('connection').classList.toggle('live', state.connection.live);
  };
  drawConnection();
  on(['connection'], drawConnection);

  startNotify();

  $('fit').prepend(icon('fit'));
  $('fit').addEventListener('click', () => {
    unfollow();
    frameFleet();
  });

  const heat = $('heat');
  heat.prepend(icon('heat'));
  heat.addEventListener('click', async () => {
    heat.disabled = true;
    await toggleHeatmap();
    heat.disabled = false;
  });
  on(['heat'], () => {
    heat.setAttribute('aria-pressed', String(!!state.heat));
    heat.lastChild.textContent = state.heat
      ? state.heat.partial ? `Newest ${state.heat.count.toLocaleString()} rule breaks` : `${state.heat.count.toLocaleString()} rule breaks in ${state.heat.days} days`
      : 'Rule-break map';
  });

  document.querySelectorAll('[data-operator]').forEach((node) => (node.hidden = !state.isOperator));
  $('demo-note').hidden = !DEMO;

  window.addEventListener('hashchange', showRoute);
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    // Out of the smallest thing first, and never out of a half-typed message.
    if (!$('replay').hidden) stopReplay();
    else if (!$('panel').hidden && !e.target.closest('form')) go('#/');
  });
}

/** Row-level security shows this row only to its owner, so an empty answer
 *  means "not an operator", not "there are no operators". */
async function checkOperator() {
  const { data, error } = await supabase.from('operators').select('user_id').limit(1);
  return !error && (data ?? []).length > 0;
}

let started = null;

async function start() {
  const [isOperator, user] = await Promise.all([
    checkOperator(),
    supabase.auth.getUser(),
  ]);
  state.isOperator = isOperator;
  state.uid = user.data.user?.id ?? null;

  $('gate').hidden = true;
  $('console').hidden = false;
  wireShell();
  startFleetPanel();
  startActivityPanel();
  await Promise.all([loadDirectory(), reconcile()]);

  // The map needs WebGL and a library from another server. Losing it must not
  // cost the operator the fleet list, activity and alerts.
  try {
    await initMap();
  } catch (e) {
    console.error('[sutra] map unavailable', e);
    document.querySelector('.map-tools').hidden = true;
    $('map').replaceChildren(el('div', { class: 'map-fallback' }, [
      el('strong', { text: 'The map is not available' }),
      el('p', { class: 'muted', text: `${e?.message ?? e}. The fleet list, activity and alerts still work.` }),
    ]));
  }

  sweepCorridors();
  await loadZones();
  startLive();
  showRoute();
}

/** Signing in and a stored session can both ask for the console: start it once. */
async function enterConsole() {
  started ??= start();
  try {
    await started;
  } catch (e) {
    started = null;
    throw e;
  }
  $('gate').hidden = true;
  $('console').hidden = false;
}

startGate(enterConsole);
