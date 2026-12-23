// Drawing helpers.
//
// Telemetry and alert text are untrusted. Everything here places strings with
// textContent; nothing is ever parsed as HTML.

import { secondPress } from '../console-math.js';
import { icon } from './icons.js';

export const $ = (id) => document.getElementById(id);

const PROPS = new Set(['type', 'value', 'placeholder', 'href', 'download', 'title', 'disabled', 'hidden', 'min', 'max', 'maxLength', 'rows', 'name', 'autocomplete', 'required', 'tabIndex']);

/** el('button', { class: 'btn', text: 'Send', onclick: fn, 'aria-label': 'x' }, [children]) */
export function el(tag, props = {}, children = []) {
  const node = document.createElement(tag);
  Object.entries(props).forEach(([name, value]) => {
    if (value === undefined || value === null) return;
    if (name === 'class') node.className = value;
    else if (name === 'text') node.textContent = String(value);
    else if (name === 'style') Object.assign(node.style, value);
    else if (name.startsWith('on')) node.addEventListener(name.slice(2), value);
    else if (PROPS.has(name)) node[name] = value;
    else node.setAttribute(name, value);
  });
  // A button inside a form submits it unless told otherwise.
  if (tag === 'button' && !props.type) node.type = 'button';
  children.forEach((child) => child && node.append(child));
  return node;
}

export const clear = (node) => node.replaceChildren();

/** Change text only when it differs, so an unchanged panel is not touched. */
export function setText(node, text) {
  if (node.textContent !== text) node.textContent = text;
}

export const plateEl = (text, big = false) => el('span', { class: big ? 'plate big' : 'plate', text });

export const button = (text, onclick, { kind = '', symbol, ...props } = {}) =>
  el('button', { class: `btn ${kind}`.trim(), onclick, ...props }, [symbol && icon(symbol), el('span', { text })]);

export const iconButton = (symbol, label, onclick) =>
  el('button', { class: 'icon-btn', 'aria-label': label, title: label, onclick }, [icon(symbol)]);

export const labelled = (text, control) => el('label', { class: 'labelled' }, [document.createTextNode(text), control]);

export function select(options, value) {
  const node = el('select', { class: 'field' }, options.map(([v, text]) => el('option', { value: v, text })));
  if (value !== undefined) node.value = value;
  return node;
}

/** Waiting for a second press. `show(armed)` draws whether one is awaited. */
export function confirming(show) {
  const second = secondPress();
  let timer = 0;
  const reset = () => {
    clearTimeout(timer);
    second.reset();
    show(false);
  };
  return {
    reset,
    press() {
      if (second.press()) {
        reset();
        return true;
      }
      clearTimeout(timer);
      timer = setTimeout(reset, 4000);
      show(true);
      return false;
    },
  };
}

/**
 * A button that needs a second press within four seconds. One stray click used
 * to delete a zone, and its history of entries, for good.
 */
export function confirmButton(text, confirmText, action, props = {}) {
  const label = el('span', { text });
  const node = el('button', { class: 'btn', ...props }, [label]);
  const confirm = confirming((armed) => {
    label.textContent = armed ? confirmText : text;
    node.classList.toggle('armed', armed);
  });
  node.addEventListener('click', () => confirm.press() && action(node));
  return node;
}

const keyedNodes = new WeakMap();

/**
 * Keep parent's children matching items, reusing each item's node. A list
 * rebuilt on every position loses the hovered, focused or half-clicked row.
 */
export function keyed(parent, items, { key, create, update }) {
  if (!keyedNodes.has(parent)) keyedNodes.set(parent, new Map());
  const nodes = keyedNodes.get(parent);
  const wanted = new Set(items.map((item) => String(key(item))));
  nodes.forEach((node, k) => {
    if (wanted.has(k)) return;
    node.remove();
    nodes.delete(k);
  });

  const focused = parent.contains(document.activeElement) ? document.activeElement : null;
  let cursor = parent.firstChild;
  items.forEach((item) => {
    const k = String(key(item));
    if (!nodes.has(k)) nodes.set(k, create(item));
    const node = nodes.get(k);
    update?.(node, item);
    if (node === cursor) cursor = cursor.nextSibling;
    else parent.insertBefore(node, cursor);
  });
  // Moving a node in the document drops its focus.
  if (focused?.isConnected && document.activeElement !== focused) focused.focus({ preventScroll: true });
}
