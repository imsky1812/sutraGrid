// Being told without looking: a sound when something new needs attention, and a
// desktop notification while another window is in front. Off until asked for.

import { $ } from './dom.js';
import { icon } from './icons.js';
import { go, vehicleHref } from './router.js';

const KEY = 'sutra-notify';
/** A busy minute should not become one long noise. */
const QUIET_MS = 5_000;

let on = false;
let audio = null;
let rangAt = 0;

const canNotify = () => 'Notification' in window && Notification.permission === 'granted';

/** Two rising notes, made here, so there is no file to fetch. */
function chime() {
  [[784, 0], [1047, 0.16]].forEach(([frequency, after]) => {
    const start = audio.currentTime + after;
    const note = new OscillatorNode(audio, { frequency });
    const volume = new GainNode(audio, { gain: 0 });
    volume.gain.setValueAtTime(0, start);
    volume.gain.linearRampToValueAtTime(0.2, start + 0.015);
    volume.gain.exponentialRampToValueAtTime(0.001, start + 0.4);
    note.connect(volume).connect(audio.destination);
    note.start(start);
    note.stop(start + 0.4);
  });
}

/** A browser plays nothing until the page has been clicked or typed in. */
async function wake() {
  if (!on) return;
  audio ??= new AudioContext();
  await audio.resume();
}

function draw() {
  const label = !on ? 'Turn on sound and notifications'
    : canNotify() ? 'Turn off sound and notifications'
      : 'Turn off sound. This browser does not allow notifications';
  const node = $('notify');
  node.replaceChildren(icon(on ? 'bell' : 'belloff'));
  node.title = label;
  node.setAttribute('aria-label', label);
  node.setAttribute('aria-pressed', String(on));
}

async function toggle() {
  on = !on;
  try {
    localStorage.setItem(KEY, on ? 'on' : 'off');
  } catch {
    // The choice lasts until the page closes.
  }
  draw();
  if (!on) return;
  await wake();
  chime(); // so it is known what to listen for, and that it can be heard
  if ('Notification' in window && Notification.permission === 'default') await Notification.requestPermission();
  draw();
}

/** Say that something new needs attention. Does nothing unless switched on. */
export function notify(text, vehicleId) {
  if (!on) return;
  // Asleep, notes would queue up and all sound at once on the next click.
  if (audio?.state === 'running' && Date.now() - rangAt > QUIET_MS) {
    rangAt = Date.now();
    chime();
  }
  if (!canNotify() || document.hasFocus()) return;
  try {
    // One at a time: a newer one takes the place of the last.
    const shown = new Notification('Needs attention', { body: text, tag: 'sutra-attention', renotify: true });
    shown.onclick = () => {
      window.focus();
      go(vehicleHref(vehicleId));
      shown.close();
    };
  } catch {
    // Android allows these only from a service worker. The sound still plays.
  }
}

export function startNotify() {
  try {
    on = localStorage.getItem(KEY) === 'on';
  } catch {
    // Storage can be switched off.
  }
  draw();
  $('notify').addEventListener('click', toggle);
  ['pointerdown', 'keydown'].forEach((type) => document.addEventListener(type, wake, { once: true }));
}
