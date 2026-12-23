// The map: vehicles, camera, and the coloured overlays other parts draw on it.

import { labelsToHide } from '../console-math.js';
import { $, el, plateEl, setText } from './dom.js';
import { driverOf, isSpeeding, isStale, motionOf, num, plateOf } from './fleet.js';
import { vehicleIcon } from './icons.js';
import { changed, entries, entryOf, on, state } from './store.js';
import { theme, token } from './theme.js';
import { go, vehicleHref } from './router.js';

const STYLES = {
  day: 'https://tiles.openfreemap.org/styles/positron',
  night: 'https://tiles.openfreemap.org/styles/fiord',
};
const FOLLOW_ZOOM = 15;

let gl = null;
let map = null;
let styleReady = false;

export const mapReady = () => !!map;

// ---------------------------------------------------------------------------
// Overlays
//
// Changing theme replaces the whole map style, custom layers included, so each
// overlay is kept here and painted again whenever a style finishes loading.
// ---------------------------------------------------------------------------

const ORDER = ['zones', 'heat', 'corridor', 'track', 'draft'];
const rank = (id) => ORDER.indexOf(id.split(':')[0]);
const overlays = new Map(); // id -> { data, layers }

function paint(id) {
  if (!styleReady) return; // style.load paints it
  const { data, layers } = overlays.get(id);
  const source = map.getSource(id);
  if (source) return void source.setData(data);
  map.addSource(id, { type: 'geojson', data });
  // Under anything that belongs above it, whichever arrived first.
  const above = [...overlays.keys()].filter((other) => rank(other) > rank(id) && map.getLayer(`${other}/0`));
  const before = above.length ? `${above.sort((a, b) => rank(a) - rank(b))[0]}/0` : undefined;
  layers().forEach((layer, i) => map.addLayer({ ...layer, id: `${id}/${i}`, source: id }, before));
}

/** `layers` is a function, so its colours are read again after a theme change. */
export function setOverlay(id, data, layers) {
  overlays.set(id, { data, layers });
  if (map) paint(id);
}

export function removeOverlay(id) {
  const known = overlays.get(id);
  overlays.delete(id);
  if (!known || !styleReady || !map.getSource(id)) return;
  map.getStyle().layers.filter((l) => l.source === id).forEach((l) => map.removeLayer(l.id));
  map.removeSource(id);
}

export const lineFeature = (points) => ({
  type: 'Feature',
  properties: {},
  geometry: { type: 'LineString', coordinates: points.map((p) => [p.lng, p.lat]) },
});
export const ROUND = { 'line-cap': 'round', 'line-join': 'round' };

/** A DOM marker for something that is not a vehicle. Null without a map. */
export const pin = (element, { lat, lng }) =>
  map && new gl.Marker({ element }).setLngLat([lng, lat]).addTo(map);

// ---------------------------------------------------------------------------
// Camera
// ---------------------------------------------------------------------------

/** The panel lies over the map's right side on a wide screen; css/layout.css has the same width. */
function insets() {
  const panel = $('panel');
  const covers = window.matchMedia('(min-width: 1080px)').matches && !panel.hidden;
  return { top: 0, bottom: 0, left: 0, right: covers ? panel.offsetWidth : 0 };
}

function boundsOf(points) {
  const first = [points[0].lng, points[0].lat];
  return points.reduce((b, p) => b.extend([p.lng, p.lat]), new gl.LngLatBounds(first, first));
}

/** Fit points on screen. `room` is extra space, for a bar along the bottom. */
export function frame(points, { maxZoom = 16, room = {} } = {}) {
  if (!map || !points.length) return;
  map.setPadding(insets());
  const small = map.getContainer().clientHeight < 420;
  const edge = small ? 36 : 80;
  map.fitBounds(boundsOf(points), {
    // On a phone the top also has to clear the map's own buttons.
    padding: { top: small ? 76 : edge, bottom: edge, left: edge, right: edge, ...room }, maxZoom, duration: 700,
  });
}

export const frameFleet = () => frame(entries().map((e) => e.position), { maxZoom: 15 });

export function lookAt(position, { zoom } = {}) {
  map?.easeTo({
    center: [position.lng, position.lat],
    zoom: zoom ?? map.getZoom(),
    padding: insets(),
    duration: 600,
  });
}

/** Keep the same view, clear of the panel that just opened or closed. */
export const settle = () => map?.easeTo({ padding: insets(), duration: 300 });

export function follow(id) {
  const entry = entryOf(id);
  state.following = !!entry;
  if (entry) lookAt(entry.position, { zoom: Math.max(map?.getZoom() ?? 0, FOLLOW_ZOOM) });
  changed('following');
}

export function unfollow() {
  if (!state.following) return;
  state.following = false;
  changed('following');
}

// ---------------------------------------------------------------------------
// Vehicles
// ---------------------------------------------------------------------------

const markers = new Map(); // vehicle id -> { marker, parts }

function makeMarker(entry) {
  const parts = {
    symbol: el('span', { class: 'v-symbol' }),
    pointer: el('span', { class: 'v-pointer' }),
    plate: plateEl(''),
    speed: el('span', { class: 'v-speed' }),
  };
  parts.label = el('span', { class: 'v-label' }, [parts.plate, parts.speed]);
  // Not a tab stop: the fleet list offers the same vehicles in reading order.
  parts.body = el('span', { class: 'v-body' }, [parts.pointer, parts.symbol, parts.label]);
  const root = el('button', { class: 'v-marker', tabIndex: -1, onclick: () => go(vehicleHref(entry.id)) }, [parts.body]);
  const marker = new gl.Marker({ element: root })
    .setLngLat([entry.position.lng, entry.position.lat])
    .addTo(map);
  return { marker, root, parts, type: null };
}

function drawMarker(entry) {
  const { id, position, vehicle } = entry;
  if (!markers.has(id)) markers.set(id, makeMarker(entry));
  const m = markers.get(id);
  m.marker.setLngLat([position.lng, position.lat]);

  const motion = motionOf(position);
  const emergency = !!vehicle?.is_emergency_authorized;
  const speeding = isSpeeding(entry);
  const classes = [
    'v-body', motion, emergency && 'emergency', speeding && 'speeding',
    state.route.id === id && 'selected', m.parts.body.classList.contains('unlabelled') && 'unlabelled',
  ].filter(Boolean).join(' ');
  if (m.parts.body.className !== classes) m.parts.body.className = classes;

  const type = vehicle?.vehicle_type ?? 'NORMAL';
  if (m.type !== type) {
    m.type = type;
    m.parts.symbol.replaceChildren(vehicleIcon(vehicle));
  }
  const heading = num(position.heading, -1);
  m.parts.pointer.hidden = motion !== 'moving' || heading < 0;
  m.parts.pointer.style.transform = `rotate(${heading}deg)`;
  setText(m.parts.plate, plateOf(vehicle));
  // Offline: its last speed is not what it is doing now.
  setText(m.parts.speed, motion === 'quiet' ? 'offline' : `${num(position.speed).toFixed(0)} km/h`);
  m.root.setAttribute('aria-label', `${plateOf(vehicle)}, ${driverOf(vehicle)}`);
}

/** Which label stays when two would overlap. */
function labelPriority(entry) {
  if (state.route.id === entry.id) return 100;
  if (isStale(entry.position)) return 0;
  if (entry.vehicle?.is_emergency_authorized) return 50;
  return isSpeeding(entry) ? 30 : 10;
}

let labelFrame = 0;
/** One pass per animation frame, however many positions arrive. */
function layoutLabels() {
  if (labelFrame || !map) return;
  labelFrame = requestAnimationFrame(() => {
    labelFrame = 0;
    const labels = entries().flatMap((entry) => {
      const label = markers.get(entry.id)?.parts.label;
      if (!label) return [];
      const { left, top, right, bottom, width } = label.getBoundingClientRect();
      return width ? [{ id: entry.id, priority: labelPriority(entry), left, top, right, bottom }] : [];
    });
    const hidden = labelsToHide(labels);
    markers.forEach((m, id) => m.parts.body.classList.toggle('unlabelled', hidden.has(id)));
  });
}

function drawFleet() {
  if (!map) return;
  markers.forEach((m, id) => {
    if (state.positions.has(id)) return;
    m.marker.remove();
    markers.delete(id);
  });
  entries().forEach(drawMarker);
  layoutLabels();

  const followed = state.following && !state.replaying && entryOf(state.route.id);
  // Moving the camera now would cut short a zoom that is still under way.
  if (followed && !isStale(followed.position) && !map.isZooming()) {
    const { lng, lat } = followed.position;
    map.easeTo({ center: [lng, lat], padding: insets(), duration: 400 });
  }
}

/** The night style draws place names dark blue on slate, too dim to read. */
function brightenNames() {
  map.getStyle().layers
    .filter((l) => l.type === 'symbol' && l.layout?.['text-field'] && !l.layout['icon-image'])
    .forEach((l) => {
      map.setPaintProperty(l.id, 'text-color', token('--muted'));
      map.setPaintProperty(l.id, 'text-halo-color', token('--panel'));
      map.setPaintProperty(l.id, 'text-halo-width', 1);
    });
}

/**
 * Clicks on the map itself, for drawing a zone. Returns a function that stops it.
 * Vehicles let clicks through meanwhile: opening one would throw the drawing away.
 */
export function onMapClick(fn) {
  if (!map) return () => {};
  // The second click of a double-click lands on the same spot and says nothing new.
  const handler = (e) => e.originalEvent.detail > 1 || fn({ lat: e.lngLat.lat, lng: e.lngLat.lng });
  map.on('click', handler);
  // Or the second click of a pair would zoom in under the outline.
  map.doubleClickZoom.disable();
  map.getCanvas().style.cursor = 'crosshair';
  map.getContainer().classList.add('drawing');
  return () => {
    map.off('click', handler);
    map.doubleClickZoom.enable();
    map.getCanvas().style.cursor = '';
    map.getContainer().classList.remove('drawing');
  };
}

/**
 * Start the map on the fleet. Throws when it cannot: no WebGL, or the library
 * did not load. The caller carries on without it.
 */
export async function initMap() {
  gl = (await import('https://esm.sh/maplibre-gl@5.6.1')).default;
  if (!gl?.Map) throw new Error('The map library did not load');

  // Vehicles left offline in another city should not decide the first view.
  const all = entries();
  const live = all.filter((e) => !isStale(e.position));
  const start = (live.length ? live : all).map((e) => e.position);
  map = new gl.Map({
    container: 'map',
    style: STYLES[theme()],
    attributionControl: false,
    ...(start.length
      ? { bounds: boundsOf(start), fitBoundsOptions: { padding: 70, maxZoom: 14 } }
      : { center: [78.9, 22.6], zoom: 4 }),
  });
  map.addControl(new gl.NavigationControl({ showCompass: false }), 'top-left');
  // On the left, where the panel never covers it: the map data licence asks
  // for the credit to be visible.
  map.addControl(new gl.AttributionControl({ compact: true }), 'bottom-left');
  map.on('style.load', () => {
    styleReady = true;
    if (theme() === 'night') brightenNames();
    [...overlays.keys()].sort((a, b) => rank(a) - rank(b)).forEach(paint);
  });
  map.on('move', layoutLabels);
  // Panning by hand means the operator wants to look elsewhere.
  map.on('dragstart', unfollow);

  on(['fleet', 'vehicles', 'route'], drawFleet);
  on(['theme'], () => {
    styleReady = false;
    // Without diff:false a similar style is patched in, and style.load never fires.
    map.setStyle(STYLES[theme()], { diff: false });
  });
  drawFleet();
}
