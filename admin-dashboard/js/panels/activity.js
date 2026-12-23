// The activity list: everything that happened, newest first. It can be searched,
// taken further back than the console started with, and saved as a weekly report.

import { GROUPS, keepsEntry, vehiclesMatching } from '../activity.js';
import { supabase } from '../backend.js';
import { eventEntry } from '../describe.js';
import { $, el, keyed, plateEl, setText } from '../dom.js';
import { icon } from '../icons.js';
import { fetchAll } from '../pages.js';
import { toCsv, weekRows } from '../report.js';
import { vehicleHref } from '../router.js';
import { on, plateFor, state } from '../store.js';

const PAGE = 50;
/** More ids than this make too long an address; the answer is sifted here instead. */
const MOST_IDS = 100;
const DAYS = 7;

let filter = { query: '', group: 'all' };
let kept = null; // once older entries are asked for: key -> entry, everything shown
let before = null; // the oldest event read so far
let ended = false;

const keeps = (entry) => keepsEntry(entry, filter, state.vehicles);

function when(at) {
  const d = new Date(at);
  const time = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  if (d.toDateString() === new Date().toDateString()) return time;
  return `${d.toLocaleDateString([], { day: 'numeric', month: 'short' })}, ${time}`;
}

function create(item) {
  const plate = item.vehicleId && plateEl('');
  const inner = [
    el('div', { class: 'act-head' }, [
      el('strong', { class: `act-title ${item.tone}`, text: item.title }),
      el('time', { class: 'muted small', text: when(item.at) }),
    ]),
    el('div', { class: 'act-body' }, [plate, item.detail && el('span', { text: item.detail })]),
  ];
  const node = item.vehicleId
    ? el('a', { class: 'act', href: vehicleHref(item.vehicleId) }, inner)
    : el('div', { class: 'act' }, inner);
  const li = el('li', {}, [node]);
  li.plate = plate;
  return li;
}

/** The console's own list drops its oldest entries as new ones come. Those still
 *  belong between it and the older ones, so everything is kept from then on. */
function entriesToShow() {
  const live = state.log.filter(keeps);
  if (!kept) return live;
  live.forEach((entry) => kept.set(entry.key, entry));
  return [...kept.values()].sort((a, b) => b.at - a.at);
}

function render() {
  const items = entriesToShow();
  const searching = !!filter.query || filter.group !== 'all';
  const empty = $('activity-empty');
  empty.hidden = items.length > 0;
  setText(empty, !searching ? 'Nothing has happened yet.' : ended ? 'Nothing matches.' : 'Nothing recent matches. Older entries may.');
  keyed($('activity-list'), items, {
    key: (item) => item.key,
    create,
    // The plate may not have been known when the entry was logged.
    update: (li, item) => li.plate && setText(li.plate, plateFor(item.vehicleId)),
  });
  $('activity-older').hidden = ended;
  $('activity-end').hidden = !ended || !items.length;
  if (state.violations !== null) {
    setText($('week-breaks'), `${state.violations} rule break${state.violations === 1 ? '' : 's'} in ${DAYS} days`);
  }
}

function search(change) {
  filter = { ...filter, ...change };
  kept = null;
  before = null;
  ended = false;
  setText($('activity-problem'), '');
  render();
}

async function showOlder() {
  const asked = filter;
  const node = $('activity-older');
  const ids = filter.query ? vehiclesMatching(filter.query, state.vehicles) : [];
  if (filter.query && !ids.length) {
    ended = true;
    return render();
  }
  before ??= Math.min(...state.log.filter((e) => e.eventId).map((e) => e.eventId));

  let query = supabase.from('events').select('id, vehicle_id, kind, occurred_at, detail').order('id', { ascending: false }).limit(PAGE);
  if (Number.isFinite(before)) query = query.lt('id', before);
  if (filter.group !== 'all') query = query.in('kind', GROUPS[filter.group]);
  if (ids.length && ids.length <= MOST_IDS) query = query.in('vehicle_id', ids);

  node.disabled = true;
  const { data, error } = await query;
  node.disabled = false;
  if (asked !== filter) return undefined; // the search changed meanwhile
  setText($('activity-problem'), error ? `Could not load older entries. ${error.message}` : '');
  if (error) return undefined;

  kept ??= new Map();
  data.map(eventEntry).filter(keeps).forEach((entry) => kept.set(entry.key, entry));
  before = data.at(-1)?.id ?? before;
  ended = data.length < PAGE;
  return render();
}

// ---------------------------------------------------------------------------
// The weekly report
// ---------------------------------------------------------------------------

async function readWeek(say) {
  const vehicles = [...state.vehicles.values()];
  const waiting = [...vehicles];
  const trips = new Map();
  // Totting up a vehicle's trips is real work for the database: four at a time.
  const read = async () => {
    for (let v = waiting.shift(); v; v = waiting.shift()) {
      const { data, error } = await supabase.rpc('vehicle_trips', { p_vehicle_id: v.id, p_days: DAYS });
      if (error) throw new Error(error.message);
      trips.set(v.id, data ?? []);
      say(`Reading ${trips.size} of ${vehicles.length}`);
    }
  };
  const since = new Date(Date.now() - DAYS * 86_400_000).toISOString();
  const [breaks] = await Promise.all([
    fetchAll(() => supabase.from('violations').select('vehicle_id, kind').gte('occurred_at', since).order('id')),
    ...Array.from({ length: 4 }, read),
  ]);
  return weekRows(vehicles, trips, breaks);
}

async function saveReport() {
  const node = $('week-report');
  const label = node.lastElementChild;
  node.disabled = true;
  setText($('activity-problem'), '');
  try {
    const rows = await readWeek((text) => setText(label, text));
    const url = URL.createObjectURL(new Blob([toCsv(rows)], { type: 'text/csv;charset=utf-8' }));
    const today = new Date();
    const date = [today.getFullYear(), today.getMonth() + 1, today.getDate()].map((n) => String(n).padStart(2, '0')).join('-');
    el('a', { href: url, download: `sutra-week-to-${date}.csv` }).click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  } catch (e) {
    // Never a report with a vehicle missing: it would read as one that did not drive.
    setText($('activity-problem'), `No report was made. ${e.message}`);
  }
  setText(label, 'Weekly report');
  node.disabled = false;
}

export function startActivityPanel() {
  const tabs = [$('tab-fleet'), $('tab-activity')];
  const show = (tab) => tabs.forEach((t) => {
    const chosen = t === tab;
    t.setAttribute('aria-selected', String(chosen));
    t.tabIndex = chosen ? 0 : -1;
    $(t.getAttribute('aria-controls')).hidden = !chosen;
  });
  tabs.forEach((tab, i) => {
    tab.addEventListener('click', () => show(tab));
    tab.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      show(tabs[1 - i]);
      tabs[1 - i].focus();
    });
  });
  $('activity-search').addEventListener('input', (e) => search({ query: e.target.value.trim() }));
  $('activity-search').before(icon('search'));
  $('activity-kind').addEventListener('change', (e) => search({ group: e.target.value }));
  $('activity-older').addEventListener('click', showOlder);
  $('week-report').prepend(icon('download'));
  $('week-report').addEventListener('click', saveReport);
  on(['log', 'vehicles', 'violations'], render);
  render();
}
