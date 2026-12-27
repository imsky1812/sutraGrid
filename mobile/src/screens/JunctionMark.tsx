import React from 'react';
import Svg, { Circle, Path } from 'react-native-svg';
import type { SignalState } from '../corridor';
import { useTheme } from '../themeContext';

/**
 * One simulated signal: a ring while it waits, half full as it clears, a disc
 * when it is green, a tick once passed. Waiting is drawn in ink rather than
 * red, because red means an emergency vehicle.
 */
export function JunctionMark({ state, size = 22 }: { state: SignalState; size?: number }) {
  const { theme } = useTheme();
  const edge = { WAITING: theme.ink, PREEMPT: theme.greenFill, GREEN: theme.greenFill, PASSED: theme.muted }[state];
  const hollow = state === 'WAITING' || state === 'PREEMPT';
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" accessible={false}>
      <Circle cx={12} cy={12} r={12} fill={theme.panel} />
      <Circle cx={12} cy={12} r={10} fill={edge} />
      {hollow ? <Circle cx={12} cy={12} r={6.5} fill={theme.panel} /> : null}
      {state === 'PREEMPT' ? <Path d="M12 5.5a6.5 6.5 0 0 1 0 13z" fill={edge} /> : null}
      {state === 'PASSED' ? (
        <Path d="M7 12.5l3.5 3.5L17 8.5" fill="none" stroke={theme.panel} strokeWidth={2.5} strokeLinecap="round" />
      ) : null}
    </Svg>
  );
}
