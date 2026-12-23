// The activity list: everything that happened, newest first.

import { $, el, keyed, plateEl, setText } from '../dom.js';
import { vehicleHref } from '../router.js';
import { on, plateFor, state } from '../store.js';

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

function render() {
  $('activity-empty').hidden = state.log.length > 0;
  keyed($('activity-list'), state.log, {
    key: (item) => item.key,
    create,
    // The plate may not have been known when the entry was logged.
    update: (li, item) => li.plate && setText(li.plate, plateFor(item.vehicleId)),
  });
  if (state.violations !== null) {
    setText($('week-breaks'), `${state.violations} rule break${state.violations === 1 ? '' : 's'} in the last 7 days`);
  }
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
  on(['log', 'vehicles', 'violations'], render);
  render();
}
