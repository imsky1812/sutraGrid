import React, { useState } from 'react';
import { Keyboard, View } from 'react-native';
import { distanceM } from '../../geo';
import type { IconName } from '../../icons';
import type { ServiceKind } from '../../places';
import type { useDestination } from '../../shift/useDestination';
import { space } from '../../theme';
import { Button, Field, Link, Row, Txt } from '../../ui';
import { distanceWords } from '../../words';

const SERVICES: { key: ServiceKind; icon: IconName; label: string }[] = [
  { key: 'hospital', icon: 'hospital', label: 'Nearest hospital' },
  { key: 'fire', icon: 'FIRE', label: 'Nearest fire station' },
  { key: 'police', icon: 'POLICE', label: 'Nearest police' },
];

/** Where to: a search, the nearest of each emergency service, and what else a stop is for. */
export function GoTo({
  going,
  hasPosition,
  typing,
  onHistory,
  onDriving,
}: {
  going: ReturnType<typeof useDestination>;
  hasPosition: boolean;
  typing: boolean;
  onHistory: () => void;
  onDriving: () => void;
}) {
  const [query, setQuery] = useState('');
  const { destination, route, services } = going;
  const metres = route.reduce(
    (sum, p, i) =>
      i === 0
        ? 0
        : sum + distanceM([route[i - 1].latitude, route[i - 1].longitude], [p.latitude, p.longitude]),
    0,
  );

  return (
    <View style={{ gap: space.md }}>
      {typing ? null : destination ? (
        <View>
          <Txt kind="title" numberOfLines={2}>
            Going to {destination.name || 'the chosen point'}
          </Txt>
          {going.routing || metres > 0 ? (
            <Txt tone="muted">{going.routing ? 'Finding a route…' : `${distanceWords(metres)} by road`}</Txt>
          ) : null}
          <Link label="Clear route" onPress={going.clear} />
        </View>
      ) : (
        <Txt kind="title">Where to?</Txt>
      )}

      <View style={{ flexDirection: 'row', gap: space.sm }}>
        <Field
          label="Search a place"
          style={{ flex: 1 }}
          placeholder="Hospital, street or place"
          value={query}
          onChangeText={setQuery}
          returnKeyType="search"
          onSubmitEditing={() => going.search(query)}
        />
        <Button label="Search" busy={going.searching} onPress={() => going.search(query)} />
      </View>

      <View>
        {going.places.map((place) => (
          <Row
            key={`${place.latitude},${place.longitude}`}
            icon="pin"
            label={place.name}
            onPress={() => {
              setQuery('');
              Keyboard.dismiss();
              void going.goTo(place);
            }}
          />
        ))}

        {SERVICES.map(({ key, icon, label }) => {
          const found = services[key];
          return (
            <Row
              key={key}
              icon={icon}
              label={label}
              detail={going.finding === key ? 'Finding…' : found?.name.split(',')[0]}
              end={found ? distanceWords(found.distanceMeters) : undefined}
              selected={going.preset === key}
              disabled={!hasPosition || going.finding !== null}
              onPress={() => going.goToNearest(key)}
            />
          );
        })}
        {typing ? null : (
          <>
            <Row icon="history" label="Trips and history" onPress={onHistory} />
            <Row icon="speed" label="Show driving screen" onPress={onDriving} />
          </>
        )}
      </View>

      <Txt kind="small" tone="muted">
        {hasPosition
          ? 'You can also hold a finger on the map to go there.'
          : 'Waiting for your location to find these.'}
      </Txt>
    </View>
  );
}
