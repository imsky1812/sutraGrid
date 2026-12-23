import React from 'react';
import { View } from 'react-native';
import { SIGNAL_LABEL } from '../../corridor';
import type { useCorridor } from '../../shift/useCorridor';
import type { Destination } from '../../telemetry';
import { space } from '../../theme';
import { makeStyles } from '../../themeContext';
import { Button, Card, Txt } from '../../ui';
import { distanceWords } from '../../words';
import { JunctionMark } from '../JunctionMark';

/** Opening a green corridor, and following it junction by junction. */
export function CorridorSetup({
  authorized,
  corridor,
  destination,
  onChoose,
}: {
  authorized: boolean;
  corridor: ReturnType<typeof useCorridor>;
  destination: Destination | null;
  onChoose: () => void;
}) {
  const styles = useStyles();

  // Offered only when an administrator has authorized this vehicle, rather
  // than shown and then refused.
  if (!authorized) {
    return (
      <Card style={styles.locked}>
        <Txt kind="heading">Not authorized</Txt>
        <Txt tone="muted">
          Green corridors are only for emergency vehicles that an administrator has authorized.
        </Txt>
      </Card>
    );
  }

  if (corridor.id) {
    return (
      <View style={styles.pane}>
        <Button kind="plain" label="End green corridor" busy={corridor.busy} onPress={corridor.end} />
        <Txt kind="heading">Junctions on your route</Txt>
        {corridor.signals.length === 0 ? <Txt tone="muted">No mapped signals on this route.</Txt> : null}
        <View>
          {corridor.signals.map((signal) => {
            const state = SIGNAL_LABEL[signal.state];
            const ahead = signal.along_m - corridor.progress;
            const far = ahead > 0 ? distanceWords(ahead) : null;
            return (
              <View
                key={signal.id}
                style={styles.junction}
                accessible
                accessibilityLabel={[`Junction ${signal.seq}`, state.toLowerCase(), far].filter(Boolean).join(', ')}
              >
                <JunctionMark state={signal.state} />
                {/* Two lines when the text is too large for one. */}
                <View style={styles.words}>
                  <Txt kind="strong" style={styles.name}>
                    Junction {signal.seq}
                  </Txt>
                  <View style={styles.state}>
                    {far ? <Txt tone="muted">{far}</Txt> : null}
                    <Txt kind="strong">{state}</Txt>
                  </View>
                </View>
              </View>
            );
          })}
        </View>
        <Txt kind="small" tone="muted">
          Drivers ahead of you on this route are asked to give way. Signal states are simulated: SUTRA does not
          control traffic lights.
        </Txt>
      </View>
    );
  }

  return (
    <View style={styles.pane}>
      <Txt kind="title">{destination ? `Clear the way to ${destination.name || 'your destination'}` : 'Clear the way'}</Txt>
      <Txt tone="muted">
        {destination
          ? 'Takes the fastest route. Drivers ahead are asked to give way, and the junctions on the way are shown.'
          : 'Choose where you are going first.'}
      </Txt>
      <Button
        kind="corridor"
        icon="corridor"
        label="Start green corridor"
        disabled={!destination}
        busy={corridor.busy}
        onPress={corridor.open}
      />
      {destination ? null : <Button kind="plain" label="Choose a destination" onPress={onChoose} />}
    </View>
  );
}

const useStyles = makeStyles((t) => ({
  pane: { gap: space.md },
  locked: { backgroundColor: t.sunken, gap: space.xs },
  junction: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    minHeight: 48,
    borderBottomWidth: 1,
    borderBottomColor: t.line,
  },
  words: { flex: 1, flexDirection: 'row', flexWrap: 'wrap', columnGap: space.md, paddingVertical: space.sm },
  name: { flexGrow: 1 },
  state: { flexDirection: 'row', gap: space.md },
}));
