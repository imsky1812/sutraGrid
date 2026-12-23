import React from 'react';
import Svg, { Path } from 'react-native-svg';

/**
 * Icons on a 24-unit grid: outline by default, solid for the vehicle symbols.
 * Where the console has the same icon it is drawn the same way, and a test
 * compares the two.
 */
const OUTLINE = {
  search: 'M11 4a7 7 0 1 0 0 14a7 7 0 0 0 0-14M16.2 16.2L20.5 20.5',
  close: 'M6 6l12 12M18 6L6 18',
  sun: 'M12 8a4 4 0 1 0 0 8a4 4 0 0 0 0-8M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M18.7 5.3l-1.4 1.4M6.7 17.3l-1.4 1.4',
  moon: 'M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5z',
  signout: 'M14 4H5v16h9M10 12h11M17.5 8.5L21 12l-3.5 3.5',
  message: 'M4 10v4h3l8 4.5v-13L7 10zM18.5 9a4 4 0 0 1 0 6',
  follow: 'M12 5a7 7 0 1 0 0 14a7 7 0 0 0 0-14M12 2v5M12 17v5M2 12h5M17 12h5',
  chevron: 'M9 5l7 7-7 7',
  check: 'M5 12.5l4.5 4.5L19 7.5',
  back: 'M15 5l-7 7 7 7',
  warning: 'M12 3.5L22 20.5H2zM12 10v5M12 17.6v.4',
  pin: 'M12 21c4.5-5 7-8.2 7-11.5a7 7 0 0 0-14 0C5 12.8 7.5 16 12 21zM12 7a2.5 2.5 0 1 0 0 5a2.5 2.5 0 0 0 0-5',
  corridor: 'M7 21V9a5 5 0 0 1 10 0v12M12 13v2M12 18v3',
  around: 'M12 4a8 8 0 1 0 0 16a8 8 0 0 0 0-16M12 8.5a3.5 3.5 0 1 0 0 7a3.5 3.5 0 0 0 0-7',
  settings: 'M4 7h9M18 7h2M4 17h2M11 17h9M15.5 4.5a2.5 2.5 0 1 0 0 5a2.5 2.5 0 0 0 0-5M8.5 14.5a2.5 2.5 0 1 0 0 5a2.5 2.5 0 0 0 0-5',
  hospital: 'M4 20V5h16v15zM12 8.5v8M8 12.5h8',
  history: 'M4.5 9a8 8 0 1 1-.4 4.5M4 4.5V9h4.5M12 8v4.5l3 2',
  speed: 'M4.5 18a9 9 0 1 1 15 0M12 14l4-5',
  plus: 'M12 5v14M5 12h14',
};

const SOLID = {
  AMBULANCE: 'M9 3h6v6h6v6h-6v6H9v-6H3V9h6z',
  POLICE: 'M12 2l8.5 3v6.5c0 5-3.4 8.7-8.5 10.5-5.1-1.8-8.5-5.5-8.5-10.5V5z',
  FIRE: 'M12.5 2c.6 4.2 6.5 6.3 6.5 12a7 7 0 0 1-14 0c0-2.9 1.6-4.6 2.7-6.3.5 1.7 1.2 2.5 2.2 2.8C9.8 7 10.8 4 12.5 2z',
  NORMAL: 'M6.5 4h11l2.7 6.5V20h-3.4v-2.3H7.2V20H3.8v-9.5zM7.9 6.2l-1.6 4h11.4l-1.6-4z',
};

export const PATHS = { ...OUTLINE, ...SOLID };
export type IconName = keyof typeof PATHS;

/** Decoration: whatever it stands next to says the same thing in words. */
export function Icon({ name, size = 24, color }: { name: IconName; size?: number; color: string }) {
  const solid = name in SOLID;
  return (
    <Svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      accessible={false}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <Path
        d={PATHS[name]}
        fill={solid ? color : 'none'}
        fillRule="evenodd"
        stroke={solid ? 'none' : color}
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
}

/** The symbol for a vehicle, whatever type the server names. */
export const vehicleIcon = (type: string | undefined): IconName =>
  type && type in SOLID ? (type as IconName) : 'NORMAL';
