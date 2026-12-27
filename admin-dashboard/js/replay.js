// Playing one trip back on the map, with its rule breaks pinned where they
// happened.

import { formatDuration, positionAt, speedingAt } from '../replay-math.js';
import { supabase } from './backend.js';
import { describeViolation } from './describe.js';
import { $, clear, el, iconButton, select, setText } from './dom.js';
import { icon } from './icons.js';
import { frame, lineFeature, mapReady, pin, removeOverlay, ROUND, setOverlay, unfollow } from './map.js';
import { fetchAll } from './pages.js';
import { changed, plateFor, state } from './store.js';
import { token } from './theme.js';

/** About five and a half hours at one point a second: any single shift. */
const MAX_POINTS = 20_000;
const RATES = [1, 10, 60];

let replay = null;
let run = 0; // raised by every start and stop, so a late result is ignored

const clockText = (t) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });

export function stopReplay() {
  run++;
  const bar = $('replay');
  if (bar.hidden) return;
  if (replay) {
    cancelAnimationFrame(replay.frame);
    replay.marker.remove();
    replay.pins.forEach((p) => p.remove());
    removeOverlay('track');
    replay = null;
  }
  bar.hidden = true;
  clear(bar);
  $('map').classList.remove('replaying');
  state.replaying = false;
  changed('replay');
}

function message(text, className = 'muted') {
  $('replay').replaceChildren(
    el('p', { class: `replay-note ${className}`, text }),
    iconButton('close', 'Close replay', stopReplay),
  );
}

function draw() {
  const { points, violations, t, marker, clock, speed, slider } = replay;
  const here = positionAt(points, t);
  marker.setLngLat([here.lng, here.lat]);
  setText(clock, clockText(t));
  setText(speed, `${Math.round(here.speed)} km/h`);
  speed.classList.toggle('warn', speedingAt(violations, t));
  slider.value = String(Math.round(t - points[0].t));
}

function setPlaying(playing) {
  const r = replay;
  const end = r.points[r.points.length - 1].t;
  // Pressing play at the end starts again rather than doing nothing.
  if (playing && r.t >= end) r.t = r.points[0].t;
  r.playing = playing;
  r.last = 0;
  r.play.replaceChildren(icon(playing ? 'pause' : 'play'));
  r.play.setAttribute('aria-label', playing ? 'Pause' : 'Play');
  cancelAnimationFrame(r.frame);
  const step = (now) => {
    if (replay !== r || !r.playing) return;
    r.t = Math.min(r.t + (r.last ? now - r.last : 0) * r.rate, end);
    r.last = now;
    draw();
    if (r.t >= end) setPlaying(false);
    else r.frame = requestAnimationFrame(step);
  };
  if (playing) r.frame = requestAnimationFrame(step);
}

export async function startReplay(vehicleId, trip) {
  if (!mapReady()) return;
  stopReplay();
  const mine = ++run;
  unfollow();
  state.replaying = trip.started_at;
  changed('replay');
  $('replay').hidden = false;
  message('Loading trip…');

  let points;
  let violations;
  try {
    const within = (query, column) => query.eq('vehicle_id', vehicleId).gte(column, trip.started_at).lte(column, trip.ended_at);
    const [history, broken] = await Promise.all([
      fetchAll(() => within(supabase.from('position_history').select('lat, lng, speed, heading, recorded_at'), 'recorded_at')
        .order('recorded_at', { ascending: true }), MAX_POINTS),
      within(supabase.from('violations').select('kind, speed, speed_limit, lat, lng, occurred_at, cleared_at, detail'), 'occurred_at'),
    ]);
    if (broken.error) throw new Error(broken.error.message);
    points = history.map((p) => ({ ...p, t: Date.parse(p.recorded_at) }));
    violations = broken.data ?? [];
  } catch (e) {
    if (mine === run) message(`Could not load the trip. ${e.message}`, 'warn');
    return;
  }
  if (mine !== run) return; // closed, or another trip chosen
  if (points.length < 2) return void message('Not enough recorded points to replay.');

  $('map').classList.add('replaying');
  setOverlay('track', lineFeature(points), () => [
    { type: 'line', layout: ROUND, paint: { 'line-color': token('--panel'), 'line-width': 8 } },
    { type: 'line', layout: ROUND, paint: { 'line-color': token('--blue-fill'), 'line-width': 4 } },
  ]);
  frame(points, { room: { bottom: 130 } });

  const slider = el('input', {
    type: 'range', class: 'replay-slider', min: '0', max: String(points[points.length - 1].t - points[0].t), value: '0',
    'aria-label': 'Position in trip',
    oninput: () => {
      replay.t = points[0].t + Number(slider.value);
      draw();
    },
  });
  const rate = select(RATES.map((n) => [n, `${n}× speed`]), 10);
  rate.setAttribute('aria-label', 'Playback speed');
  rate.addEventListener('change', () => (replay.rate = Number(rate.value)));
  const play = el('button', { class: 'icon-btn replay-play', onclick: () => setPlaying(!replay.playing) });
  const clock = el('span', { class: 'replay-clock' });
  const speed = el('span', { class: 'replay-speed' });

  replay = {
    points, violations, play, slider, clock, speed,
    pins: violations.map((v) => pin(el('span', { class: 'break-pin', title: `${describeViolation(v).headline}. ${describeViolation(v).why}` }), v)),
    marker: pin(el('span', { class: 'replay-dot' }), points[0]),
    t: points[0].t, rate: 10, playing: false, frame: 0, last: 0,
  };

  const started = new Date(trip.started_at).toLocaleString([], { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  const breaks = violations.length ? `, ${violations.length} rule break${violations.length === 1 ? '' : 's'}` : '';
  $('replay').replaceChildren(
    play,
    el('div', { class: 'replay-main' }, [
      el('p', { class: 'small', text: `${plateFor(vehicleId)}, ${started}: ${(trip.distance_m / 1000).toFixed(1)} km in ${formatDuration(Date.parse(trip.ended_at) - Date.parse(trip.started_at))}${breaks}` }),
      slider,
    ]),
    el('div', { class: 'replay-readout' }, [clock, speed]),
    rate,
    iconButton('close', 'Close replay', stopReplay),
  );
  draw();
  setPlaying(true);
}
