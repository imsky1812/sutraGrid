import React from 'react';
import { View } from 'react-native';
import type { LatLng, Point } from '../../geo';
import { Icon, vehicleIcon } from '../../icons';
import { describeNeighbour, Radar } from '../../Radar';
import { useNow } from '../../shift/useNow';
import { RADIUS_M, type TrackedNeighbour } from '../../surroundings';
import { space } from '../../theme';
import { useTheme } from '../../themeContext';
import { Choice, Txt } from '../../ui';
import { vehicleWords } from '../../words';

export type AroundMode = 'radar' | 'map';

type Seen = { here: LatLng | null; heading: number; neighbours: TrackedNeighbour[] };

const VIEWS: { key: AroundMode; label: string }[] = [
  { key: 'radar', label: 'Radar' },
  { key: 'map', label: 'Map' },
];

/** The SUTRA vehicles near the driver, on a radar or on the map behind. */
export function AroundMe({
  mode,
  onMode,
  ...seen
}: Seen & { mode: AroundMode; onMode: (mode: AroundMode) => void }) {
  return (
    <View style={{ gap: space.md }}>
      <Choice items={VIEWS} value={mode} onChange={onMode} />
      {mode === 'radar' ? (
        <LiveRadar {...seen} />
      ) : (
        <Txt tone="muted">
          {seen.neighbours.length > 0
            ? 'Shown on the map behind this panel, pointing the way they are facing.'
            : 'Nothing to show on the map yet.'}
        </Txt>
      )}
      <Nearest {...seen} />
      {/* What this can and cannot see belongs on the screen. */}
      <Txt kind="small" tone="muted">
        Only vehicles running SUTRA appear here. Other traffic, pedestrians and lane positions need sensors on the
        vehicle, which a phone does not have. An empty view means nobody nearby is sharing, not that the road is
        clear.
      </Txt>
    </View>
  );
}

/**
 * Positions arrive every one to three seconds; this carries the marks smoothly
 * in between. Its own component, so that nothing else redraws 16 times a second.
 */
function LiveRadar({ here, heading, neighbours }: Seen) {
  const now = useNow(60);
  return (
    <Radar here={point(here)} heading={heading} neighbours={neighbours} rangeM={RADIUS_M} now={now} size={240} />
  );
}

function Nearest({ here, heading, neighbours }: Seen) {
  const { theme } = useTheme();
  const now = useNow();
  const from = point(here);
  if (!from) return null;
  return (
    <View>
      {neighbours.slice(0, 4).map((n) => (
        <View
          key={n.ref}
          style={{ flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: space.sm }}
        >
          <Icon name={vehicleIcon(n.vehicle_type)} color={n.is_emergency ? theme.red : theme.muted} />
          <View style={{ flex: 1 }}>
            <Txt kind="strong">{vehicleWords(n) + (n.warned ? ', giving way' : '')}</Txt>
            <Txt kind="small" tone="muted">
              {describeNeighbour(from, heading, n, now)}
            </Txt>
          </View>
        </View>
      ))}
    </View>
  );
}

const point = (p: LatLng | null): Point | null => (p ? [p.latitude, p.longitude] : null);
