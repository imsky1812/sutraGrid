// The top of every right-hand panel: what it is, and how to leave it.

import { el, iconButton } from '../dom.js';
import { go } from '../router.js';

export const panelHead = (title, { back = '#/' } = {}) =>
  el('header', { class: 'panel-head' }, [
    typeof title === 'string' ? el('h2', { text: title }) : title,
    iconButton('close', 'Close', () => go(back)),
  ]);
