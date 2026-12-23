// Where rules are broken, weighted by how far over the limit. Row-level
// security scopes it: an operator sees the fleet, a driver their own.

import { supabase } from './backend.js';
import { removeOverlay, setOverlay } from './map.js';
import { fetchAll } from './pages.js';
import { changed, log, state } from './store.js';
import { theme } from './theme.js';

const DAYS = 30;
/** More than a map can show apart, and few enough to load in a few seconds. */
const MOST = 20_000;

// All amber, since red means an emergency vehicle. Denser is darker by day and
// brighter by night, so it stands out from either map.
const RAMP = {
  day: ['rgba(245,174,27,0.55)', 'rgba(214,122,0,0.8)', 'rgba(120,58,0,0.95)'],
  night: ['rgba(190,110,20,0.55)', 'rgba(255,176,46,0.8)', 'rgba(255,240,190,0.95)'],
};

const layers = () => [{
  type: 'heatmap',
  paint: {
    'heatmap-weight': ['get', 'weight'],
    'heatmap-radius': ['interpolate', ['linear'], ['zoom'], 9, 12, 15, 30],
    'heatmap-intensity': ['interpolate', ['linear'], ['zoom'], 9, 0.8, 15, 2],
    'heatmap-color': ['interpolate', ['linear'], ['heatmap-density'], 0, 'rgba(0,0,0,0)', 0.2, RAMP[theme()][0], 0.6, RAMP[theme()][1], 1, RAMP[theme()][2]],
    'heatmap-opacity': 0.85,
  },
}];

export async function toggleHeatmap() {
  if (state.heat) {
    removeOverlay('heat');
    state.heat = false;
    return changed('heat');
  }
  const since = new Date(Date.now() - DAYS * 86_400_000).toISOString();
  let data;
  try {
    data = await fetchAll(() => supabase
      .from('violations')
      .select('lat, lng, speed, speed_limit, kind')
      .gte('occurred_at', since)
      .order('id', { ascending: false }), MOST);
  } catch (e) {
    return log({ tone: 'warn', title: 'Could not load the rule-break map', detail: e.message });
  }

  setOverlay('heat', {
    type: 'FeatureCollection',
    features: data.map((v) => ({
      type: 'Feature',
      // One run at 140 km/h outweighs ten at 82.
      properties: { weight: Math.min(Math.max((Number(v.speed) - Number(v.speed_limit)) / 40, 0.15), 1) },
      geometry: { type: 'Point', coordinates: [v.lng, v.lat] },
    })),
  }, layers);
  state.heat = { count: data.length, days: DAYS, partial: data.length >= MOST };
  return changed('heat');
}
