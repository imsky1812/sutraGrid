import { View } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { toRelative, type Point } from './geo';
import { MARK_SIZE, VehicleMark } from './screens/VehicleMark';
import { reckon, type TrackedNeighbour } from './surroundings';
import { radius } from './theme';
import { makeStyles, useTheme } from './themeContext';
import { Txt } from './ui';
import { distanceWords } from './words';

/**
 * The driver's own view of the road: them in the middle pointing up, and the
 * SUTRA vehicles around them placed by how far away they are and how many
 * degrees off the nose.
 *
 * Deliberately not a map. A map answers "where am I"; this answers "what is
 * around me", which is the question while driving. It is also drawn from plain
 * views rather than a canvas library, so it needs no native module and stays
 * cheap to re-render twenty times a second.
 */

const RING_FRACTIONS = [0.33, 0.66, 1];

export type RadarProps = {
  here: Point | null;
  /** The driver's own compass heading; the view rotates so this points up. */
  heading: number;
  neighbours: TrackedNeighbour[];
  rangeM: number;
  /** Passed in so the caller owns the animation clock, and tests own time. */
  now: number;
  size: number;
};

export function Radar({ here, heading, neighbours, rangeM, now, size }: RadarProps) {
  const styles = useStyles();
  const { theme } = useTheme();
  const centre = size / 2;
  const usable = centre - 18;

  const placed = here
    ? neighbours
        .map((n) => {
          const { bearingDeg, distanceM } = toRelative(here, heading, reckon(n, now));
          // Something outside the range is still real; it is pinned to the rim
          // rather than dropped, so a driver sees it arrive.
          const r = Math.min(distanceM / rangeM, 1) * usable;
          const theta = (bearingDeg * Math.PI) / 180;
          return {
            n,
            distanceM,
            left: centre + r * Math.sin(theta),
            top: centre - r * Math.cos(theta),
          };
        })
        .sort((a, b) => b.distanceM - a.distanceM)
    : [];

  return (
    <View testID="radar" style={[styles.wrap, { width: size, height: size }]}>
      {RING_FRACTIONS.map((f) => (
        <View
          key={f}
          style={[
            styles.ring,
            {
              width: usable * 2 * f,
              height: usable * 2 * f,
              borderRadius: usable * f,
              left: centre - usable * f,
              top: centre - usable * f,
            },
          ]}
        />
      ))}

      <Txt
        kind="small"
        tone="muted"
        maxFontSizeMultiplier={1.2}
        style={[styles.rangeLabel, { top: centre - usable - 9 }]}
      >
        {Math.round(rangeM)} m
      </Txt>

      {placed.map(({ n, left, top }) => (
        <VehicleMark
          key={n.ref}
          testID={`radar-vehicle-${n.ref}`}
          vehicle={n}
          pointing={n.heading - heading}
          style={{ position: 'absolute', left: left - MARK_SIZE / 2, top: top - MARK_SIZE / 2 }}
        />
      ))}

      <View testID="radar-ego" accessible accessibilityLabel="You" style={[styles.ego, { left: centre - 14, top: centre - 14 }]}>
        <Svg width={28} height={28} viewBox="0 0 24 24">
          <Path d="M12 2l8 20-8-5-8 5z" fill={theme.blueFill} />
        </Svg>
      </View>

      {here && neighbours.length === 0 ? (
        <Txt kind="small" tone="muted" style={[styles.empty, { top: centre + usable * 0.45 }]}>
          No SUTRA vehicles nearby
        </Txt>
      ) : null}
      {here ? null : (
        <Txt kind="small" tone="muted" style={[styles.empty, { top: centre + 20 }]}>
          Waiting for your location
        </Txt>
      )}
    </View>
  );
}

const useStyles = makeStyles((t) => ({
  wrap: {
    alignSelf: 'center',
    backgroundColor: t.sunken,
    borderRadius: radius.card,
    overflow: 'hidden',
  },
  ring: { position: 'absolute', borderWidth: 1, borderColor: t.lineStrong },
  // Breaks the outer ring, so the line does not run through the words.
  rangeLabel: { position: 'absolute', alignSelf: 'center', paddingHorizontal: 6, backgroundColor: t.sunken },
  ego: { position: 'absolute' },
  empty: { position: 'absolute', width: '100%', textAlign: 'center' },
}));

/** A plain-language line for the nearest thing, for the list beside the radar. */
export function describeNeighbour(
  here: Point,
  heading: number,
  neighbour: TrackedNeighbour,
  now: number,
): string {
  const { bearingDeg, distanceM } = toRelative(here, heading, reckon(neighbour, now));
  const side =
    bearingDeg < 30 || bearingDeg > 330
      ? 'ahead'
      : bearingDeg < 150
        ? 'to your right'
        : bearingDeg < 210
          ? 'behind'
          : 'to your left';
  const speed = Math.round(neighbour.speed);
  return `${distanceWords(distanceM)} ${side}${speed > 0 ? ` at ${speed} km/h` : ', stopped'}`;
}
