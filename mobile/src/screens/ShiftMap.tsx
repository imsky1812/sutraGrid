import React, { memo } from 'react';
import { StyleSheet, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import {
  Camera,
  type CameraStop,
  GeoJSONSource,
  Layer,
  type LngLat,
  Map,
  Marker,
  UserLocation,
} from '@maplibre/maplibre-react-native';
import { type CorridorPlan, type CorridorSignal, SIGNAL_LABEL } from '../corridor';
import type { LatLng } from '../geo';
import { PATHS } from '../icons';
import { MAP_STYLE } from '../mapStyle';
import type { TrackedNeighbour } from '../surroundings';
import type { Destination } from '../telemetry';
import { useTheme } from '../themeContext';
import { JunctionMark } from './JunctionMark';
import { VehicleMark } from './VehicleMark';

/** Only where the map looks before the first GPS fix. Never a routing origin. */
const FALLBACK_CITY: LngLat = [77.5946, 12.9716];

/** driver: stay on them. route: show the whole way. free: where they left it. */
export type Look = 'driver' | 'route' | 'free';

export type ShiftMapProps = {
  here: LatLng | null;
  look: Look;
  onLook: (look: Look) => void;
  route: LatLng[];
  corridor: Pick<CorridorPlan, 'route'> | null;
  signals: CorridorSignal[];
  destination: Destination | null;
  neighbours: TrackedNeighbour[];
  onPick: (point: LatLng) => void;
  /** How much of the map is covered from above and below. */
  padding: { top: number; bottom: number };
};

/** Memoised: the screen around it re-renders every second. */
export const ShiftMap = memo(function ShiftMap({
  here,
  look,
  onLook,
  route,
  corridor,
  signals,
  destination,
  neighbours,
  onPick,
  padding,
}: ShiftMapProps) {
  const { theme } = useTheme();
  // GeoJSON is longitude first, the reverse of the order used everywhere else.
  // A live corridor replaces the plain route: its line is the one the database
  // is warning drivers along.
  const line: LngLat[] = corridor
    ? corridor.route.map(([lat, lng]) => [lng, lat])
    : route.map((p) => [p.longitude, p.latitude]);
  const name = corridor ? 'corridor' : 'route';
  const color = corridor ? theme.greenFill : theme.blueFill;

  return (
    <Map
      style={StyleSheet.absoluteFill}
      mapStyle={MAP_STYLE[theme.name]}
      logo={false}
      attribution
      attributionPosition={{ bottom: padding.bottom + 8, right: 8 }}
      compassPosition={{ top: padding.top + 8, right: 8 }}
      // Not the camera's own padding, which Android ignores while following.
      contentInset={padding}
      onLongPress={({ nativeEvent }) => {
        const [longitude, latitude] = nativeEvent.lngLat;
        onPick({ latitude, longitude });
      }}
    >
      {/* Following is done natively, which keeps the camera on the driver
          without re-centring it on every state change. */}
      <Camera
        initialViewState={{
          center: here ? [here.longitude, here.latitude] : FALLBACK_CITY,
          zoom: 14,
        }}
        trackUserLocation={look === 'driver' ? 'default' : undefined}
        onTrackUserLocationChange={({ nativeEvent }) => {
          // It also fires when this component stops following, so it only
          // means "the driver moved the map" while still following.
          if (look === 'driver' && !nativeEvent.trackUserLocation) onLook('free');
        }}
        {...stopFor(look, line, destination)}
      />

      {line.length > 1 ? (
        <GeoJSONSource
          key={name}
          id={name}
          data={{ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: line } }}
        >
          <Layer
            id={`${name}-glow`}
            type="line"
            layout={{ 'line-cap': 'round', 'line-join': 'round' }}
            paint={{ 'line-color': color, 'line-width': 16, 'line-opacity': 0.28 }}
          />
          <Layer
            id={`${name}-line`}
            type="line"
            layout={{ 'line-cap': 'round', 'line-join': 'round' }}
            paint={{ 'line-color': color, 'line-width': 6 }}
          />
        </GeoJSONSource>
      ) : null}

      <UserLocation animated>
        <Layer
          type="circle"
          id="driver-edge"
          source="mlrn-user-location"
          paint={{ 'circle-radius': 12, 'circle-color': theme.panel }}
        />
        <Layer
          type="circle"
          id="driver-dot"
          source="mlrn-user-location"
          paint={{ 'circle-radius': 8.5, 'circle-color': theme.blueFill }}
        />
      </UserLocation>

      {corridor
        ? signals.map((signal) => (
            <Marker key={signal.id} id={`signal-${signal.id}`} lngLat={[signal.lng, signal.lat]}>
              <View accessible accessibilityLabel={`Junction ${signal.seq}, ${SIGNAL_LABEL[signal.state]}`}>
                <JunctionMark state={signal.state} />
              </View>
            </Marker>
          ))
        : null}

      {neighbours.map((n) => (
        <Marker key={n.ref} id={`near-${n.ref}`} lngLat={[n.lng, n.lat]}>
          <VehicleMark vehicle={n} pointing={n.heading} testID={`map-vehicle-${n.ref}`} />
        </Marker>
      ))}

      {destination ? (
        <Marker id="destination" anchor="bottom" lngLat={[destination.longitude, destination.latitude]}>
          <View accessible accessibilityLabel={`Destination: ${destination.name || 'chosen point'}`}>
            <Svg width={38} height={38} viewBox="0 0 24 24">
              <Path
                d={PATHS.pin}
                fill={theme.blueFill}
                fillRule="evenodd"
                stroke={theme.panel}
                strokeWidth={1.4}
              />
            </Svg>
          </View>
        </Marker>
      ) : null}
    </Map>
  );
});

/** What the camera is told. Nothing at all while the driver has moved the map. */
function stopFor(look: Look, line: LngLat[], destination: Destination | null): CameraStop {
  if (look === 'driver') return { zoom: 15 };
  if (look === 'free') return {};
  if (line.length > 1) {
    const lngs = line.map(([lng]) => lng);
    const lats = line.map(([, lat]) => lat);
    return {
      bounds: [Math.min(...lngs), Math.min(...lats), Math.max(...lngs), Math.max(...lats)],
      padding: { top: 48, right: 48, bottom: 48, left: 48 },
    };
  }
  return destination ? { center: [destination.longitude, destination.latitude], zoom: 14 } : {};
}
