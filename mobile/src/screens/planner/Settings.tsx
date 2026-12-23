import React, { useState } from 'react';
import { Keyboard, View } from 'react-native';
import type { Destination } from '../../telemetry';
import { space } from '../../theme';
import { Button, Field, ThemePicker, Txt } from '../../ui';
import { reportingWords } from '../../words';

type Props = {
  authorized: boolean;
  destination: Destination | null;
  busy: boolean;
  typing: boolean;
  onSet: (lat: string, lng: string) => void;
};

/** The colours, and a destination typed as numbers. */
export function Settings({ authorized, typing, ...rest }: Props) {
  const { destination } = rest;
  return (
    <View style={{ gap: space.lg }}>
      {typing ? null : <ThemePicker />}
      {/* Starts again from the numbers of a newly chosen place. */}
      <Coordinates key={destination ? `${destination.latitude},${destination.longitude}` : 'none'} {...rest} />
      {typing ? null : (
        <Txt kind="small" tone="muted">
          {reportingWords(authorized)}
        </Txt>
      )}
    </View>
  );
}

function Coordinates({ destination, busy, onSet }: Pick<Props, 'destination' | 'busy' | 'onSet'>) {
  const [lat, setLat] = useState(destination ? String(destination.latitude) : '');
  const [lng, setLng] = useState(destination ? String(destination.longitude) : '');

  return (
    <View style={{ gap: space.md }}>
      <Txt kind="heading">Go to coordinates</Txt>
      <View style={{ flexDirection: 'row', gap: space.sm }}>
        <Field
          label="Latitude"
          style={{ flex: 1 }}
          placeholder="Latitude"
          keyboardType="numeric"
          value={lat}
          onChangeText={setLat}
        />
        <Field
          label="Longitude"
          style={{ flex: 1 }}
          placeholder="Longitude"
          keyboardType="numeric"
          value={lng}
          onChangeText={setLng}
        />
      </View>
      <Button
        label="Set destination"
        busy={busy}
        onPress={() => {
          Keyboard.dismiss();
          onSet(lat, lng);
        }}
      />
    </View>
  );
}
