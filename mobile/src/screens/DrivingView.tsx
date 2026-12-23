import React from 'react';
import { Text, useWindowDimensions, View } from 'react-native';
import { useKeepAwake } from 'expo-keep-awake';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { Action } from '../driving/action';
import type { Hazard } from '../driving/hazard';
import type { Notice as Note } from '../shift/useNotice';
import { FONT, lift, radius, space } from '../theme';
import { makeStyles } from '../themeContext';
import { IconButton, Link, Notice, Plate, Txt } from '../ui';
import { CorridorStrip } from './CorridorStrip';
import { MainButton } from './MainButton';
import { WarningCard } from './WarningCard';

export type DrivingViewProps = {
  plate: string;
  /** km/h, or null when it is not known. */
  speed: number | null;
  hazard: Hazard | null;
  corridor: React.ComponentProps<typeof CorridorStrip> | null;
  action: Action;
  busy?: boolean;
  onAction: () => void;
  onPlanner: () => void;
  /** Given only while the driver has moved the map away from themselves. */
  onCentre?: () => void;
  notice: Note | null;
  /** How tall the panel is, so the map can keep the driver above it. */
  onPanelHeight?: (height: number) => void;
};

/**
 * For a glance: one thing at the top, the speed, and one button. The screen
 * stays on for as long as this is open.
 */
export function DrivingView({
  plate,
  speed,
  hazard,
  corridor,
  action,
  busy,
  onAction,
  onPlanner,
  onCentre,
  notice,
  onPanelHeight,
}: DrivingViewProps) {
  useKeepAwake();
  const styles = useStyles();
  const insets = useSafeAreaInsets();
  const { width, fontScale } = useWindowDimensions();
  // Three digits and a plate side by side need this much.
  const narrow = width / Math.min(fontScale, 1.3) < 380;
  const known = speed === null ? null : Math.round(speed);

  return (
    <View style={styles.fill} pointerEvents="box-none">
      <View style={[styles.top, { paddingTop: insets.top + space.md }]} pointerEvents="box-none">
        {hazard ? (
          <WarningCard hazard={hazard} large />
        ) : corridor ? (
          <CorridorStrip {...corridor} />
        ) : (
          <View style={styles.quiet}>
            <Txt tone="muted" maxFontSizeMultiplier={1.4}>
              No warnings right now
            </Txt>
          </View>
        )}
        {notice ? <Notice {...notice} /> : null}
      </View>

      {onCentre ? (
        <IconButton name="follow" label="Centre on me" onPress={onCentre} style={styles.centre} />
      ) : null}

      <View
        style={[styles.panel, { paddingBottom: insets.bottom + space.lg }]}
        onLayout={(event) => onPanelHeight?.(event.nativeEvent.layout.height)}
      >
        <View style={styles.row}>
          <View
            style={[styles.speed, narrow && styles.stacked]}
            accessible
            accessibilityLabel={known === null ? 'Speed not known. No GPS.' : `${known} kilometres per hour`}
          >
            <Text style={styles.number} numberOfLines={1} maxFontSizeMultiplier={1}>
              {known ?? '–'}
            </Text>
            <Txt tone="muted" maxFontSizeMultiplier={1.2} style={narrow ? null : styles.unit}>
              {known === null ? 'No GPS' : 'km/h'}
            </Txt>
          </View>
          <View style={styles.side}>
            <Plate>{plate}</Plate>
            {action === 'planner' ? null : <Link label="Open planner" onPress={onPlanner} style={styles.planner} />}
          </View>
        </View>
        <MainButton action={action} about={hazard?.id} busy={busy} onPress={onAction} />
      </View>
    </View>
  );
}

const useStyles = makeStyles((t) => ({
  fill: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, justifyContent: 'space-between' },
  // Gives way before the panel does, so the button can never be pushed off.
  top: { flexShrink: 1, overflow: 'hidden', paddingHorizontal: space.md, paddingBottom: space.md, gap: space.sm },
  quiet: { ...lift, backgroundColor: t.panel, borderRadius: radius.card, padding: space.lg },
  // Pushed down to rest just above the panel.
  centre: { ...lift, alignSelf: 'flex-end', marginTop: 'auto', marginRight: space.md, marginBottom: space.md },
  panel: {
    ...lift,
    flexShrink: 0,
    backgroundColor: t.panel,
    borderTopLeftRadius: radius.sheet,
    borderTopRightRadius: radius.sheet,
    paddingHorizontal: space.lg,
    paddingTop: space.md,
    gap: space.md,
  },
  row: { flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between', gap: space.md },
  speed: { flexShrink: 0, flexDirection: 'row', alignItems: 'flex-end', gap: space.sm },
  stacked: { flexDirection: 'column', alignItems: 'flex-start', gap: 0 },
  unit: { marginBottom: 10 },
  number: {
    fontFamily: FONT,
    fontWeight: '800',
    fontSize: 92,
    lineHeight: 84,
    letterSpacing: -3,
    includeFontPadding: false,
    fontVariant: ['tabular-nums'],
    color: t.ink,
  },
  planner: { alignSelf: 'flex-end' },
  side: { flexShrink: 1, alignItems: 'flex-end', gap: space.xs },
}));
