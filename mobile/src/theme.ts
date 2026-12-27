/**
 * Colours, type and spacing, shared with the operator console: the values are
 * the ones in admin-dashboard/css/tokens.css, and a test keeps them equal.
 *
 * A colour has one job, the same in both themes:
 *   red    an emergency vehicle
 *   green  a green corridor
 *   amber  a rule break, a warning or an error
 *   blue   selected, or can be pressed
 *   violet a zone
 *
 * A Fill is a solid shape, a Wash sits behind text, and the plain name is for
 * text and icons.
 */
export type Theme = { name: 'day' | 'night' } & Record<
  | 'panel' | 'sunken' | 'hover' | 'line' | 'lineStrong' | 'ink' | 'muted'
  | 'blue' | 'blueFill' | 'onBlue' | 'blueWash'
  | 'red' | 'redFill' | 'onRed' | 'redWash'
  | 'green' | 'greenFill' | 'onGreen' | 'greenWash'
  | 'amber' | 'amberFill' | 'onAmber' | 'amberWash'
  | 'violet' | 'violetFill' | 'violetWash'
  | 'plate' | 'plateInk' | 'plateEdge',
  string
>;

export const day: Theme = {
  name: 'day',
  panel: '#FFFFFF',
  sunken: '#EFF2F6',
  hover: '#E6EBF1',
  line: '#D3DAE3',
  lineStrong: '#8A96A5',
  ink: '#15202D',
  muted: '#4F5C6B',

  blue: '#1257B8',
  blueFill: '#1257B8',
  onBlue: '#FFFFFF',
  blueWash: '#E3EDFB',
  red: '#B81419',
  redFill: '#C8161C',
  onRed: '#FFFFFF',
  redWash: '#FBE7E7',
  green: '#0A6B34',
  greenFill: '#0D8040',
  onGreen: '#FFFFFF',
  greenWash: '#E0F3E7',
  amber: '#875000',
  amberFill: '#F5AE1B',
  onAmber: '#241700',
  amberWash: '#FDF0D3',
  violet: '#6439AE',
  violetFill: '#7A4CC6',
  violetWash: '#EEE8FA',

  plate: '#FFFFFF',
  plateInk: '#10161D',
  plateEdge: '#10161D',
};

export const night: Theme = {
  name: 'night',
  panel: '#1C2736',
  sunken: '#243143',
  hover: '#2C3B50',
  line: '#36465B',
  lineStrong: '#7286A0',
  ink: '#EDF2F8',
  muted: '#A9B7C8',

  blue: '#93C0FF',
  blueFill: '#78B0FF',
  onBlue: '#0B1A2E',
  blueWash: '#26405F',
  red: '#FF9C97',
  redFill: '#F0474A',
  onRed: '#FFFFFF',
  redWash: '#4A2A34',
  green: '#6FDC9C',
  greenFill: '#3FC57A',
  onGreen: '#06210F',
  greenWash: '#1F4638',
  amber: '#FFC95C',
  amberFill: '#FFBE3D',
  onAmber: '#241700',
  amberWash: '#473B26',
  violet: '#C6ABFF',
  violetFill: '#AE8CF7',
  violetWash: '#3A3459',

  // A plate is reflective: it stays light when everything around it goes dark.
  plate: '#F2F4F1',
  plateInk: '#10161D',
  plateEdge: '#F2F4F1',
};

export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 } as const;

export const radius = { control: 10, card: 14, sheet: 22 } as const;

/**
 * Overpass, descended from highway-sign lettering. Embedded by the expo-font
 * plugin in app.config.ts in these three weights, so nothing has to load.
 */
export const FONT = 'Overpass';

const face = (fontSize: number, lineHeight: number, fontWeight: '400' | '600' | '800') =>
  ({ fontFamily: FONT, fontSize, lineHeight, fontWeight, includeFontPadding: false }) as const;

export const text = {
  title: { ...face(28, 34, '800'), letterSpacing: -0.4 },
  heading: { ...face(21, 27, '800'), letterSpacing: -0.2 },
  strong: face(17, 23, '600'),
  body: face(17, 24, '400'),
  small: face(15, 21, '400'),
} as const;

/** Lifts a panel off the map. */
export const lift = {
  shadowColor: '#15202D',
  shadowOpacity: 0.18,
  shadowRadius: 10,
  shadowOffset: { width: 0, height: 3 },
  elevation: 5,
} as const;
