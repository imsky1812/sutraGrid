import React from 'react';
import { View } from 'react-native';
import { type CorridorSignal, SIGNAL_LABEL } from '../corridor';
import { lift, radius, space } from '../theme';
import { makeStyles } from '../themeContext';
import { Txt } from '../ui';
import { distanceWords } from '../words';

/**
 * On screen for as long as a corridor is open. It always says the signals are
 * simulated: SUTRA warns drivers, it does not control traffic lights.
 */
export function CorridorStrip({
  destination,
  next,
  total,
}: {
  destination: string;
  next: { signal: CorridorSignal; distanceM: number } | null;
  /** Junctions on the whole route. */
  total: number;
}) {
  const styles = useStyles();
  const title = next
    ? `Next junction ${distanceWords(next.distanceM)}, ${SIGNAL_LABEL[next.signal.state].toLowerCase()}`
    : total > 0
      ? 'All junctions cleared'
      : 'Warning drivers ahead of you';
  return (
    <View accessible style={styles.strip}>
      <Txt kind="heading" tone="onGreen" numberOfLines={2} maxFontSizeMultiplier={1.4}>
        {title}
      </Txt>
      <Txt kind="small" tone="onGreen" numberOfLines={2} maxFontSizeMultiplier={1.4}>
        Green corridor to {destination}. Simulated signals.
      </Txt>
    </View>
  );
}

const useStyles = makeStyles((t) => ({
  strip: {
    ...lift,
    backgroundColor: t.greenFill,
    borderRadius: radius.card,
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
    gap: 2,
  },
}));
