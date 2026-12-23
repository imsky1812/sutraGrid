// Sending an alert, and seeing whether it landed. Operators only: the database
// refuses anyone else.

import { deliveryStatus, formatSeen } from '../../console-math.js';
import { recentAlerts, recipientOf, sendAlert } from '../alerts.js';
import { button, el, keyed, labelled, select, setText } from '../dom.js';
import { driverOf, isStale, plateOf } from '../fleet.js';
import { panelHead } from './head.js';
import { entries, on, state } from '../store.js';

const CATEGORIES = [['CONGESTION', 'Congestion ahead'], ['HAZARD', 'Hazard'], ['RULE', 'Rule broken'], ['MESSAGE', 'Message']];
const SEVERITIES = [['INFO', 'Information'], ['WARNING', 'Warning'], ['CRITICAL', 'Critical']];

const liveCount = () => entries().filter((e) => !isStale(e.position)).length;

/** Who will see it, said before sending rather than discovered after. */
function reach(vehicleId) {
  if (vehicleId) {
    const position = state.positions.get(vehicleId);
    if (position && !isStale(position)) return { ok: true, text: 'Live. The driver sees this within seconds.' };
    const seen = position ? `Offline, last seen ${formatSeen(position.updated_at)}.` : 'Has not reported yet.';
    return { ok: false, text: `${seen} The driver gets this as a push notification if those are on, or when the app next opens within 2 hours.` };
  }
  const total = state.positions.size;
  if (!total) return { ok: false, text: 'No vehicle has reported yet. Each one gets this when its app next opens.' };
  const live = liveCount();
  return { ok: live > 0, text: `${live} of ${total} vehicles are live. The rest get it by push, or when their app next opens.` };
}

/**
 * The form. Built once and never redrawn, so nothing typed is lost; only the
 * line about who will see it changes. Without `vehicleId` it asks who for.
 */
export function composer({ vehicleId = null, onSent } = {}) {
  const to = vehicleId ? null : select([['', 'Whole fleet'],
    ...entries().sort((a, b) => plateOf(a.vehicle).localeCompare(plateOf(b.vehicle)))
      .map((e) => [e.id, `${plateOf(e.vehicle)}, ${driverOf(e.vehicle)}`])]);
  const target = () => vehicleId ?? to.value;

  const category = select(CATEGORIES, 'MESSAGE');
  const severity = select(SEVERITIES);
  const message = el('textarea', { class: 'field', rows: 3, maxLength: 300, placeholder: 'What should the driver know?' });
  const who = el('p', { class: 'small' });
  const status = el('p', { class: 'warn', role: 'alert' });
  const send = button('Send alert', undefined, { kind: 'primary', type: 'submit' });

  const update = () => {
    const { ok, text } = reach(target());
    setText(who, text);
    who.className = `small ${ok ? 'muted' : 'warn'}`;
  };
  to?.addEventListener('change', update);
  update();

  const form = el('form', {
    class: 'form',
    onsubmit: async (e) => {
      e.preventDefault();
      const text = message.value.trim();
      if (!text) {
        status.textContent = 'Write a message first.';
        message.focus();
        return;
      }
      send.disabled = true;
      status.textContent = '';
      try {
        await sendAlert({ vehicleId: target(), category: category.value, severity: severity.value, message: text });
        message.value = '';
        onSent?.();
      } catch (err) {
        status.textContent = `Not sent. ${err.message}`;
      } finally {
        send.disabled = false;
      }
    },
  }, [
    to && labelled('To', to),
    labelled('Message', message),
    el('div', { class: 'pair' }, [labelled('Kind', category), labelled('Severity', severity)]),
    who, status, send,
  ]);
  return { form, update, focus: () => message.focus() };
}

/** Alerts with their delivery. With `vehicleId`, what each meant for that one. */
export function alertList({ vehicleId = null, fromOperators = false, limit = 6, empty }) {
  const list = el('ul', { class: 'plain-list' });
  const none = el('p', { class: 'muted', text: empty });
  const render = () => {
    const rows = recentAlerts({ vehicleId, fromOperators }).slice(0, limit);
    none.hidden = rows.length > 0;
    keyed(list, rows, {
      key: (r) => r.alert.id,
      create: ({ alert }) => {
        const li = el('li', { class: 'sent' }, [
          el('div', { class: 'act-head' }, [el('strong'), el('time', { class: 'muted small' })]),
          el('p', { text: alert.message }),
          el('p', { class: 'small' }),
        ]);
        return li;
      },
      update: (li, { alert, receipts }) => {
        const automatic = alert.created_by ? '' : ', sent automatically';
        setText(li.querySelector('strong'), vehicleId ? (alert.vehicle_id ? 'To this vehicle' : 'To the whole fleet') + automatic : recipientOf(alert));
        setText(li.querySelector('time'), formatSeen(alert.created_at));
        // Asked about one vehicle, a broadcast reads the same as a direct alert.
        const about = vehicleId ? { vehicle_id: vehicleId } : alert;
        const { tone, text } = deliveryStatus(about, receipts, {
          liveCount: liveCount(),
          targetOffline: about.vehicle_id ? isStale(state.positions.get(about.vehicle_id)) : false,
        });
        setText(li.lastChild, text);
        li.lastChild.className = `small ${tone === 'off' ? 'warn' : 'muted'}`;
      },
    });
  };
  render();
  return { node: el('div', {}, [none, list]), render };
}

export function mountMessage(root) {
  const form = composer();
  const sent = alertList({ fromOperators: true, empty: 'Nothing sent in the last 2 hours.' });
  root.append(
    panelHead('Message the fleet'),
    form.form,
    el('section', { class: 'block' }, [el('h3', { text: 'Sent in the last 2 hours' }), sent.node]),
  );
  form.focus();
  return on(['fleet', 'vehicles', 'alerts'], () => {
    form.update();
    sent.render();
  });
}
