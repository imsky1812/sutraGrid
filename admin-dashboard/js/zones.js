// Zones: named areas an operator draws. Crossing one is recorded, and a zone
// can carry a message for the driver and a speed limit the database enforces.

import { supabase } from './backend.js';
import { frame, onMapClick, removeOverlay, setOverlay } from './map.js';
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

/**
 * Collect corners from clicks on the map. The corners live here, outside the
 * form, so the outline and the count can never disagree.
 */
export function drawOutline(onChange) {
  const points = [];
  const repaint = () => {
    const coords = points.map((p) => [p.lng, p.lat]);
    const features = coords.map((c) => ({ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: c } }));
    if (coords.length > 1) {
      const line = coords.length > 2 ? [...coords, coords[0]] : coords;
      features.push({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: line } });
    }
    setOverlay('draft', { type: 'FeatureCollection', features }, () => [
      { type: 'line', paint: { 'line-color': token('--violet-fill'), 'line-width': 3 } },
      {
        type: 'circle',
        filter: ['==', '$type', 'Point'],
        paint: {
          'circle-radius': 6, 'circle-color': token('--panel'),
          'circle-stroke-color': token('--violet-fill'), 'circle-stroke-width': 3,
        },
      },
    ]);
    onChange(points.length);
  };
  const stopClicks = onMapClick((point) => {
    points.push(point);
    repaint();
  });
  return {
    polygon: () => points.map((p) => [p.lat, p.lng]),
    undo() {
      points.pop();
      repaint();
    },
    stop() {
      stopClicks();
      removeOverlay('draft');
    },
  };
}
