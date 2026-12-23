// The left rail: what needs attention, then the whole fleet.

import { formatSeen } from '../../console-math.js';
import { arrivals, buildAttention } from '../attention.js';
import { APK_URL } from '../backend.js';
import { SIMULATED } from '../corridors.js';
import { corridorProgress, describeEvent, SIGNAL_LABEL } from '../describe.js';
import { $, button, clear, el, keyed, plateEl, setText } from '../dom.js';
import { countFilters, driverOf, groupFleet, isSpeeding, limitNow, num, overLimit, plateOf } from '../fleet.js';
import { markHandled, undoHandled } from '../handled.js';
import { icon, vehicleIcon } from '../icons.js';
import { notify } from '../notify.js';
import { vehicleHref } from '../router.js';
import { entries, entryOf, on, plateFor, state } from '../store.js';

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

// Rebuilding a list between press and release makes the browser drop the
// click. Rows are reused now, but sorting can still move one mid-press.
let held = false;
function holdWhilePressed(node, redraw) {
  node.addEventListener('pointerdown', () => (held = true));
  ['pointerup', 'pointercancel'].forEach((type) =>
    window.addEventListener(type, () => {
      if (!held) return;
      setTimeout(() => {
        held = false;
        redraw();
      });
    }));
}

// ---------------------------------------------------------------------------
// Needs attention
// ---------------------------------------------------------------------------

/** The junctions of a corridor in order. State is shown by shape and fill, so
 *  it never looks like a real traffic light and does not depend on colour. */
export function junctionTrack() {
  const node = el('div', { class: 'track', role: 'img' });
  return {
    node,
    update(signals) {
      const { ordered, total, cleared, next } = corridorProgress(signals);
      node.hidden = total === 0;
      keyed(node, ordered, {
        key: (s) => s.id,
        create: () => el('span', { class: 'junction' }),
        update: (dot, s) => (dot.dataset.state = s.state),
      });
      const text = total
        ? `${cleared} of ${plural(total, 'junction')} passed${next && next.state !== 'WAITING' ? `, next is ${SIGNAL_LABEL[next.state]}` : ''}`
        : 'No mapped junctions on this route';
      node.setAttribute('aria-label', text);
      return text;
    },
  };
}

function attentionCard(item) {
  const refs = {
    plate: plateEl(''),
    headline: el('strong', { class: 'att-headline' }),
    detail: el('p', { class: 'att-detail' }),
  };
  const head = el('div', { class: 'att-head' }, [refs.plate, refs.headline]);
  const children = [head, refs.detail];
  if (item.kind === 'corridor') {
    refs.track = junctionTrack();
    children.splice(1, 0, refs.track.node);
    children.push(el('p', { class: 'att-note', text: SIMULATED }));
  }
  const link = el('a', { class: 'att-link', href: vehicleHref(item.vehicleId) }, children);
  link.refs = refs;
  const li = el('li', { class: `att ${item.kind === 'corridor' ? 'corridor' : 'rule'}` }, [link]);
  // A corridor is under way until it ends; there is nothing to put away.
  if (item.kind !== 'corridor' && state.isOperator) {
    li.append(button('Handled', (e) => putAway(e.currentTarget, item.vehicleId, li.at), { kind: 'att-done', symbol: 'check' }));
  }
  return li;
}

let noteTimer = 0;
/** What just happened to a card, with a way back while it is still in mind. */
function note(text, action) {
  clearTimeout(noteTimer);
  const node = $('handled-note');
  node.replaceChildren(el('span', { text }), ...(action ? [action] : []));
  node.hidden = false;
  noteTimer = setTimeout(() => (node.hidden = true), 10_000);
}

async function putAway(pressed, vehicleId, at) {
  const plate = plateFor(vehicleId);
  const undo = button('Undo', async () => {
    try {
      await undoHandled(vehicleId);
      $('handled-note').hidden = true;
    } catch (e) {
      note(`Not undone. ${e.message}`);
    }
  });
  pressed.disabled = true;
  try {
    await markHandled(vehicleId, at);
    note(`${plate} marked handled.`, undo);
    // The card and its button are about to go, and the keyboard's place with them.
    undo.focus({ preventScroll: true });
  } catch (e) {
    pressed.disabled = false;
    note(`Not marked. ${e.message}`);
  }
}

function updateAttention(li, item) {
  const node = li.firstChild;
  const { plate, headline, detail, track } = node.refs;
  li.at = item.at;
  setText(plate, plateFor(item.vehicleId));
  if (state.route.id === item.vehicleId) node.setAttribute('aria-current', 'true');
  else node.removeAttribute('aria-current');
  const latest = item.events[0];

  if (item.kind === 'corridor') {
    const corridor = state.corridors.get(item.corridorId);
    if (!corridor) return;
    const progress = track.update([...corridor.signals.values()]);
    setText(headline, `to ${corridor.corridor.destination_name ?? 'destination'}`);
    setText(detail, `${progress}. ${plural(corridor.warned.size, 'driver')} warned.`);
    return;
  }
  if (item.kind === 'speeding') {
    const entry = entryOf(item.vehicleId);
    const { limit, place } = limitNow(entry.speeding);
    const breaks = item.events.length;
    setText(headline, `${num(entry.position.speed).toFixed(0)} km/h`);
    setText(detail, `${Math.max(1, Math.round(overLimit(entry)))} over the ${limit.toFixed(0)} limit${place ? ` (${place})` : ''}.` +
      (breaks ? ` ${plural(breaks, 'rule break')} in 10 minutes.` : ''));
    return;
  }
  const said = describeEvent(latest);
  const more = item.events.length - 1;
  setText(headline, said.title);
  setText(detail, [said.detail, formatSeen(latest.occurred_at)].filter(Boolean).join(', ') + (more ? `, and ${more} more` : ''));
}

const WORDS = { corridor: 'green corridor open', conflict: 'collision warning', speeding: 'speeding', breaks: 'rule break' };
const heard = new Map(); // vehicle id -> the newest moment already announced
let listening = false;

function renderAttention() {
  const items = buildAttention({
    entries: entries(),
    corridors: [...state.corridors.values()].map((c) => c.corridor),
    events: state.events,
    handled: state.handled,
  });
  setText($('attention-count'), items.length ? String(items.length) : '');
  $('attention-clear').hidden = items.length > 0 || !state.ready;
  keyed($('attention-list'), items, { key: (i) => i.key, create: attentionCard, update: updateAttention });
  document.title = `${items.length ? `(${items.length}) ` : ''}SUTRA Control`;

  // Read out what is new, not every change of speed.
  const fresh = arrivals(items, heard);
  if (fresh.length) {
    const text = fresh.map((i) => `${plateFor(i.vehicleId)}, ${WORDS[i.kind]}`).join('. ');
    $('announce').textContent = text;
    // What was already going on when the console opened is not news.
    if (listening) notify(text, fresh[0].vehicleId);
  }
  listening ||= state.caughtUp;
}

// ---------------------------------------------------------------------------
// The fleet
// ---------------------------------------------------------------------------

function row() {
  const refs = {
    plate: plateEl(''),
    symbol: el('span', { class: 'row-symbol' }),
    driver: el('span', { class: 'row-driver' }),
    status: el('span', { class: 'row-status' }),
  };
  const link = el('a', { class: 'row' }, [refs.plate, refs.driver, refs.symbol, refs.status]);
  link.refs = refs;
  return el('li', {}, [link]);
}

function updateRow(li, entry, quiet) {
  const link = li.firstChild;
  const { plate, symbol, driver, status } = link.refs;
  const { vehicle, position, id } = entry;
  if (!link.hash) link.href = vehicleHref(id);
  setText(plate, plateOf(vehicle));
  setText(driver, driverOf(vehicle));
  const type = vehicle?.is_emergency_authorized ? vehicle.vehicle_type : '';
  if (symbol.dataset.type !== type) {
    symbol.dataset.type = type;
    symbol.replaceChildren(...(type ? [vehicleIcon(vehicle)] : []));
    symbol.title = type ? 'Emergency authorized' : '';
  }
  setText(status, quiet ? formatSeen(position.updated_at) : `${num(position.speed).toFixed(0)} km/h`);
  status.classList.toggle('warn', isSpeeding(entry));
  if (state.route.id === id) link.setAttribute('aria-current', 'true');
  else link.removeAttribute('aria-current');
}

function renderFleet() {
  const all = entries();
  const groups = groupFleet(all, { filter: state.filter, sort: state.sort, query: state.query });
  const counts = countFilters(all);
  [...$('filters').children].forEach((chip) => {
    setText(chip.lastElementChild, String(counts[chip.dataset.filter]));
    chip.setAttribute('aria-pressed', String(state.filter === chip.dataset.filter));
  });

  ['moving', 'stopped', 'quiet'].forEach((name) => {
    const rows = groups[name];
    const box = $(`group-${name}`);
    box.hidden = rows.length === 0;
    setText($(`count-${name}`), String(rows.length));
    keyed($(`list-${name}`), rows, { key: (e) => e.id, create: row, update: (li, e) => updateRow(li, e, name === 'quiet') });
  });
  // A search that only matches offline vehicles should not look empty.
  if ((state.query || state.filter !== 'all') && groups.quiet.length) $('group-quiet').open = true;

  const shown = groups.moving.length + groups.stopped.length + groups.quiet.length;
  const empty = $('fleet-empty');
  empty.hidden = shown > 0;
  if (shown > 0) return;
  if (!state.ready) empty.textContent = 'Loading the fleet…';
  else if (all.length) empty.textContent = 'No vehicle matches. Clear the search or choose All.';
  else emptyFleet(empty);
}

function emptyFleet(node) {
  if (node.dataset.shown === 'none') return;
  node.dataset.shown = 'none';
  clear(node);
  node.append(state.isOperator
    ? 'No vehicle has reported yet. One appears here when its driver starts a shift in the app. '
    : 'You have no vehicles here yet. Register one in the app and start a shift. ');
}

export function startFleetPanel() {
  if (APK_URL) {
    $('fleet').append(el('p', { class: 'app-link small' }, [el('a', { href: APK_URL, text: 'Download the Android app' })]));
  }
  $('search').addEventListener('input', (e) => {
    state.query = e.target.value.trim();
    renderFleet();
  });
  $('sort').addEventListener('change', (e) => {
    state.sort = e.target.value;
    renderFleet();
  });
  $('filters').addEventListener('click', (e) => {
    const chip = e.target.closest('[data-filter]');
    if (!chip) return;
    state.filter = chip.dataset.filter;
    renderFleet();
  });
  document.querySelector('.search').prepend(icon('search'));

  const redraw = () => {
    if (held) return;
    renderAttention();
    renderFleet();
  };
  holdWhilePressed($('rail'), redraw);
  on(['fleet', 'vehicles', 'events', 'corridors', 'route'], redraw);
  redraw();
}
