// Day and Night. Follows the system until the operator picks one; index.html
// applies the saved choice before the first paint.

import { changed } from './store.js';

const KEY = 'sutra-theme';
const system = window.matchMedia('(prefers-color-scheme: dark)');

const saved = () => {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return null; // storage can be switched off
  }
};

export const theme = () => (document.documentElement.dataset.theme === 'night' ? 'night' : 'day');

function apply(next) {
  if (next === theme()) return;
  document.documentElement.dataset.theme = next;
  changed('theme');
}

export function toggleTheme() {
  const next = theme() === 'night' ? 'day' : 'night';
  try {
    localStorage.setItem(KEY, next);
  } catch {
    // The choice lasts until the page closes.
  }
  apply(next);
}

system.addEventListener('change', () => saved() || apply(system.matches ? 'night' : 'day'));

/** A colour from css/tokens.css, for the map, which cannot read CSS itself. */
export const token = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
