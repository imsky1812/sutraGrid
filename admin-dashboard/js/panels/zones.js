// Zones: the list, and the form for drawing or editing one.

import { button, confirmButton, el, labelled, select, setText } from '../dom.js';
import { go } from '../router.js';
import { log, on, state } from '../store.js';
import { deleteZone, drawOutline, frameZone, saveZone, ZONE_KINDS } from '../zones.js';
import { mapReady } from '../map.js';
import { panelHead } from './head.js';

export function mountZones(root, { id }) {
  if (id === 'new') return mountForm(root, null);
  if (id) {
    const zone = state.zones.find((z) => String(z.id) === id);
    if (zone) return mountForm(root, zone);
  }
  return mountList(root);
}

function zoneRow(zone) {
  const problem = el('p', { class: 'warn small', role: 'alert' });
  const attempt = async (node, action) => {
    node.disabled = true;
    try {
      await action();
    } catch (e) {
      problem.textContent = `Not changed. ${e.message}`;
      node.disabled = false;
    }
  };
  const kind = ZONE_KINDS[zone.kind]?.label ?? zone.kind;
  const limit = zone.speed_limit_kmh ? `, limit ${zone.speed_limit_kmh} km/h` : '';
  return el('li', { class: 'entry' }, [
    el('div', { class: 'act-head' }, [
      el('strong', { text: zone.name }),
      !zone.active && el('span', { class: 'muted small', text: 'Switched off' }),
    ]),
    el('p', { class: 'small', text: `${kind}${limit}` }),
    zone.alert_message && el('p', { class: 'muted small', text: `Drivers are told: ${zone.alert_message}` }),
    el('div', { class: 'actions' }, [
      button('Show', () => frameZone(zone)),
      button('Edit', () => go(`#/zones/${zone.id}`)),
      button(zone.active ? 'Switch off' : 'Switch on', (e) =>
        attempt(e.currentTarget, () => saveZone({ active: !zone.active }, zone.id))),
      confirmButton('Delete', 'Press again to delete', (node) => attempt(node, () => deleteZone(zone))),
    ]),
    problem,
  ]);
}

function mountList(root) {
  const list = el('ul', { class: 'plain-list' });
  const none = el('p', { class: 'muted', text: 'No zones yet. Draw one around a school, a hospital or a depot.' });
  const render = () => {
    none.hidden = state.zones.length > 0;
    list.replaceChildren(...state.zones.map(zoneRow));
  };
  root.append(
    panelHead('Zones'),
    el('p', { class: 'muted', text: 'Entering or leaving a zone is recorded. A zone can also set a speed limit and tell drivers something on the way in.' }),
    button('Draw a zone', () => go('#/zones/new'), { kind: 'primary', disabled: !mapReady() }),
    none, list,
  );
  render();
  return on(['zones'], render);
}

function mountForm(root, zone) {
  const start = zone?.kind ?? 'SCHOOL';
  const name = el('input', { class: 'field', maxLength: 80, placeholder: 'St Mary’s School', value: zone?.name ?? '' });
  const kind = select(Object.entries(ZONE_KINDS).map(([value, k]) => [value, k.label]), start);
  const limit = el('input', {
    class: 'field', type: 'number', min: '5', max: '200', placeholder: 'No special limit',
    value: String((zone ? zone.speed_limit_kmh : ZONE_KINDS[start].limit) ?? ''),
  });
  const message = el('textarea', {
    class: 'field', rows: 3, maxLength: 200, placeholder: 'Nothing, only record it',
    value: zone ? zone.alert_message ?? '' : ZONE_KINDS[start].message,
  });

  // Changing the kind brings its suggestions, never over the operator's words.
  let before = start;
  kind.addEventListener('change', () => {
    const was = ZONE_KINDS[before];
    const next = ZONE_KINDS[kind.value];
    if (!message.value.trim() || message.value === was.message) message.value = next.message;
    if (!limit.value.trim() || limit.value === String(was.limit ?? '')) limit.value = String(next.limit ?? '');
    before = kind.value;
  });

  const problem = el('p', { class: 'warn', role: 'alert' });
  const save = button(zone ? 'Save changes' : 'Save zone', undefined, { kind: 'primary', type: 'submit' });

  // The outline is drawn on the map while the form is open. Without a map, the
  // rest of a saved zone can still be changed.
  const corners = el('p', { role: 'status' });
  const undo = button('Undo', () => outline.undo());
  const removeCorner = button('Remove corner', () => outline.removeChosen());
  if (zone) frameZone(zone);
  const outline = zone && !mapReady() ? null : drawOutline(({ count, crossed, chosen, changes }) => {
    setText(corners, crossed ? 'Two edges cross, which would leave part of the zone out. Move or remove a corner.'
      : count < 3 ? `Click the map to place each corner. ${count} of at least 3 placed.`
        : `${count} corners. Drag one to move it, or click the map to add one.`);
    corners.classList.toggle('warn', crossed);
    undo.disabled = changes === 0;
    removeCorner.disabled = !chosen;
    save.disabled = crossed || count < 3;
  }, zone?.polygon);

  const form = el('form', {
    class: 'form',
    novalidate: '',
    onsubmit: async (e) => {
      e.preventDefault();
      const kmh = limit.value.trim() ? Number(limit.value) : null;
      if (!name.value.trim()) {
        problem.textContent = 'Give the zone a name.';
        return name.focus();
      }
      if (limit.validity.badInput || (kmh !== null && !(kmh >= 5 && kmh <= 200))) {
        problem.textContent = 'A speed limit must be between 5 and 200 km/h, or left empty.';
        return limit.focus();
      }
      save.disabled = true;
      problem.textContent = '';
      const fields = {
        name: name.value.trim(), kind: kind.value,
        alert_message: message.value.trim() || null, speed_limit_kmh: kmh,
        ...(outline?.changed() && { polygon: outline.polygon() }),
      };
      try {
        await saveZone(fields, zone?.id);
        log({ tone: 'zone', title: zone ? 'Zone changed' : 'Zone added', detail: fields.name });
        go('#/zones');
      } catch (err) {
        problem.textContent = `Not saved. ${err.message}`;
        save.disabled = false;
      }
      return undefined;
    },
  }, [
    outline && el('div', { class: 'corners' }, [corners, el('div', { class: 'actions' }, [undo, removeCorner])]),
    labelled('Name', name),
    el('div', { class: 'pair' }, [labelled('Kind', kind), labelled('Speed limit, km/h', limit)]),
    labelled('Tell drivers on the way in', message),
    problem,
    el('div', { class: 'actions' }, [save, button('Cancel', () => go('#/zones'))]),
  ]);
  root.append(panelHead(zone ? 'Edit zone' : 'New zone', { back: '#/zones' }), form);
  return () => outline?.stop();
}
