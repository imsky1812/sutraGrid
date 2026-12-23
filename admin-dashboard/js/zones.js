// Zones: named areas an operator draws. Crossing one is recorded, and a zone
// can carry a message for the driver and a speed limit the database enforces.

import { supabase } from './backend.js';
import { el } from './dom.js';
import { frame, lineFeature, onMapClick, pin, removeOverlay, setOverlay } from './map.js';
import { edgesCross, insertAt } from './outline.js';
import { changed, log, state } from './store.js';
import { token } from './theme.js';

// Suggested limits are a starting point for the form; the operator sets the
// real figure.
export const ZONE_KINDS = {
  SCHOOL: { label: 'School', limit: 25, message: 'School zone: slow down, children crossing.' },
  HOSPITAL: { label: 'Hospital', limit: 30, message: 'Hospital zone: slow down and do not use the horn.' },
  RESTRICTED: { label: 'Restricted', limit: null, message: 'Restricted area: authorised vehicles only.' },
  DEPOT: { label: 'Depot', limit: null, message: '' },
  CUSTOM: { label: 'Other', limit: null, message: '' },
};

const ring = (polygon) => [...polygon, polygon[0]].map(([lat, lng]) => [lng, lat]);

function draw() {
  const data = {
    type: 'FeatureCollection',
    features: state.zones.filter((z) => z.active).map((z) => ({
      type: 'Feature',
      properties: { name: z.speed_limit_kmh ? `${z.name}, ${z.speed_limit_kmh} km/h` : z.name },
      geometry: { type: 'Polygon', coordinates: [ring(z.polygon)] },
    })),
  };
  setOverlay('zones', data, () => [
    { type: 'fill', paint: { 'fill-color': token('--violet-fill'), 'fill-opacity': 0.14 } },
    { type: 'line', paint: { 'line-color': token('--violet-fill'), 'line-width': 2, 'line-dasharray': [3, 1.5] } },
    {
      type: 'symbol',
      minzoom: 13,
      layout: { 'text-field': ['get', 'name'], 'text-font': ['Noto Sans Regular'], 'text-size': 13, 'text-max-width': 9 },
      paint: { 'text-color': token('--violet'), 'text-halo-color': token('--panel'), 'text-halo-width': 1.5 },
    },
  ]);
}

export async function loadZones() {
  const { data, error } = await supabase
    .from('zones')
    .select('id, name, kind, polygon, alert_message, active, speed_limit_kmh')
    .order('created_at', { ascending: false });
  if (error) return log({ tone: 'warn', title: 'Could not load zones', detail: error.message });
  state.zones = data ?? [];
  draw();
  return changed('zones');
}

export const frameZone = (zone) =>
  zone.polygon?.length && frame(zone.polygon.map(([lat, lng]) => ({ lat, lng })), { maxZoom: 16 });

const check = ({ error }) => {
  if (error) throw new Error(error.message);
};

/** Create (no id) or change a zone, then read the list again. */
export async function saveZone(fields, id = null) {
  check(id
    ? await supabase.from('zones').update(fields).eq('id', id)
    : await supabase.from('zones').insert(fields));
  await loadZones();
}

export async function deleteZone(zone) {
  check(await supabase.from('zones').delete().eq('id', zone.id));
  log({ tone: 'zone', title: 'Zone deleted', detail: zone.name });
  await loadZones();
}

/** How far an arrow key moves a corner, in metres. */
const NUDGE_M = 5;
const NUDGE = { ArrowUp: [1, 0], ArrowDown: [-1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] };

/**
 * An outline being drawn, or a saved one being changed: click the map to add a
 * corner, drag one to move it, press Delete to remove it. The corners live here,
 * outside the form, so what is drawn and what is saved can never disagree.
 *
 * @param {(is: { count: number, crossed: boolean, chosen: boolean, changes: number }) => void} onChange
 * @param {[number, number][]} saved  The corners of the zone being changed, if any.
 */
export function drawOutline(onChange, saved = []) {
  let points = saved.map(([lat, lng]) => ({ lat, lng }));
  let handles = [];
  let chosen = null; // the index of the corner last clicked
  const past = []; // the corners before each change

  const paint = () => {
    const crossed = edgesCross(points);
    const closed = points.length > 2 ? [...points, points[0]] : points;
    const line = { ...lineFeature(closed), properties: { crossed } };
    setOverlay('draft', { type: 'FeatureCollection', features: points.length > 1 ? [line] : [] }, () => [{
      type: 'line',
      paint: { 'line-color': ['case', ['get', 'crossed'], token('--amber-fill'), token('--violet-fill')], 'line-width': 3 },
    }]);
    onChange({ count: points.length, crossed, chosen: chosen !== null, changes: past.length });
  };

  /** A handle for each corner. Rebuilt when corners come or go, never mid-drag. */
  const placeHandles = () => {
    handles.forEach((marker) => marker.remove());
    handles = points.map((point, i) => {
      const node = el('button', {
        class: 'corner', 'aria-label': `Corner ${i + 1} of ${points.length}`, 'aria-pressed': String(chosen === i),
        onclick: (e) => {
          e.stopPropagation(); // the map would add another corner here
          choose(i);
        },
        onkeydown: (e) => press(e, i),
      });
      const marker = pin(node, point);
      if (!marker) return null;
      marker.setDraggable(true);
      marker.on('dragstart', remember);
      marker.on('drag', () => {
        const { lat, lng } = marker.getLngLat();
        points[i] = { lat, lng };
        paint();
      });
      return marker;
    }).filter(Boolean);
  };
  const redraw = () => {
    placeHandles();
    paint();
  };

  const remember = () => past.push([...points]);
  const focus = (i) => handles[i]?.getElement().focus({ preventScroll: true });
  function choose(i) {
    chosen = i;
    redraw();
    focus(i);
  }
  function removeAt(i) {
    remember();
    points = points.filter((_, other) => other !== i);
    chosen = null;
    redraw();
    focus(Math.min(i, points.length - 1));
  }
  function press(e, i) {
    const by = NUDGE[e.key];
    if (!by && e.key !== 'Delete' && e.key !== 'Backspace') return;
    e.preventDefault();
    e.stopPropagation(); // the arrow keys also move the map
    if (!by) return void removeAt(i);
    remember();
    const { lat, lng } = points[i];
    points[i] = { lat: lat + (by[0] * NUDGE_M) / 111_320, lng: lng + (by[1] * NUDGE_M) / (111_320 * Math.cos((lat * Math.PI) / 180)) };
    handles[i].setLngLat(points[i]);
    paint();
  }

  const stopClicks = onMapClick((point) => {
    remember();
    // Drawing goes round in order; a finished outline is added to where clicked.
    points = points.toSpliced(saved.length ? insertAt(points, point) : points.length, 0, point);
    chosen = null;
    redraw();
  });
  redraw();

  return {
    polygon: () => points.map((p) => [p.lat, p.lng]),
    changed: () => past.length > 0,
    undo() {
      points = past.pop() ?? points;
      chosen = null;
      redraw();
    },
    removeChosen: () => chosen !== null && removeAt(chosen),
    stop() {
      stopClicks();
      handles.forEach((marker) => marker.remove());
      removeOverlay('draft');
    },
  };
}
