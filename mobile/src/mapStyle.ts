import type { Theme } from './theme';

/**
 * Map tiles, one style for each theme: the same two the console uses.
 *
 * OpenFreeMap serves OpenStreetMap-derived vector tiles with no API key, no
 * account and no usage quota, so there is nothing to restrict, rotate or leak.
 * The ODbL licence asks for a credit, which the map draws itself.
 */
export const MAP_STYLE: Record<Theme['name'], string> = {
  day: 'https://tiles.openfreemap.org/styles/positron',
  night: 'https://tiles.openfreemap.org/styles/fiord',
};
