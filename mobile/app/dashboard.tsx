import { useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { Camera, GeoJSONSource, Layer, Map, Marker, UserLocation } from '@maplibre/maplibre-react-native';
import BottomSheet, { BottomSheetScrollView } from '@gorhom/bottom-sheet';
import { StatusBar } from 'expo-status-bar';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { router, useLocalSearchParams } from 'expo-router';
import { Destination, stopTelemetry } from '../src/telemetry';
import { describePoint, ServiceKind } from '../src/places';
import { CATEGORY_GLYPH } from '../src/alerts';
import { CORRIDOR_COLOR, SIGNAL_COLOR, SIGNAL_LABEL } from '../src/corridor';
import { MAP_STYLE_URL, ROUTE_COLOR, ROUTE_WIDTH } from '../src/mapStyle';
import { describeNeighbour, EMERGENCY_COLOR, Radar } from '../src/Radar';
import { RADIUS_M, reckon } from '../src/surroundings';
import { useAround } from '../src/shift/useAround';
import { useCorridor } from '../src/shift/useCorridor';
import { useDestination } from '../src/shift/useDestination';
import { useHere } from '../src/shift/useHere';
import { useKeyboardSheet } from '../src/shift/useKeyboardSheet';
import { useNotice } from '../src/shift/useNotice';
import { useShift } from '../src/shift/useShift';
import { AccentAction, Badge, Card, Chip, Field, Label, NavBar, PillButton } from '../src/legacyUi';
import { color, radius, shadow, space, type } from '../src/legacyTheme';

/** Only where the map looks before the first GPS fix. Never a routing origin. */
const BANGALORE = { latitude: 12.9716, longitude: 77.5946 };

/**
 * The emergency chips. These were three fixed Bengaluru coordinates with
 * invented names, so tapping "police" in Delhi drew a 2,000 km route south.
 * They are now looked up against the driver's own position.
 */
const SERVICES: { key: ServiceKind; glyph: string; label: string }[] = [
  { key: 'hospital', glyph: '🏥', label: 'Nearest hospital' },
  { key: 'fire', glyph: '🚒', label: 'Nearest fire station' },
  { key: 'police', glyph: '🚓', label: 'Nearest police' },
];

const NAV_ITEMS = [
  { key: 'route', glyph: '◎', label: 'Route' },
  { key: 'manual', glyph: '⌖', label: 'Manual coordinates' },
  { key: 'alert', glyph: '✦', label: 'Green corridor' },
  { key: 'around', glyph: '◉', label: 'Around me' },
];

export default function Dashboard() {
  const { vehicleId } = useLocalSearchParams<{ vehicleId: string }>();

  const { notice, say, clear: clearNotice } = useNotice();
  const { vehicle, loading, error: shiftError, alerts, dismiss } = useShift(vehicleId);
  const { here, heading, error: locationError } = useHere();
  const going = useDestination(here, say, clearNotice);
  const { destination, route, services, goTo } = going;
  const corridor = useCorridor(vehicle, here, destination, say, clearNotice);

  const [pane, setPane] = useState('route');
  const [follow, setFollow] = useState(true);
  const [query, setQuery] = useState('');
  const [radarMode, setRadarMode] = useState<'radar' | 'map'>('radar');
  const around = useAround(vehicle, pane === 'around', radarMode === 'radar');
  const { neighbours, frame } = around;

  const sheetRef = useRef<BottomSheet>(null);
  const snapPoints = useMemo(() => ['30%', '82%'], []);
  const { typing, onSheetChange } = useKeyboardSheet(sheetRef);
  // The app draws edge to edge, under the status and navigation bars, so every
  // offset from a screen edge has to include them.
  const insets = useSafeAreaInsets();

  if (loading) {
    return (
      <View style={[styles.screen, styles.centre]}>
        <ActivityIndicator color={color.accent} />
      </View>
    );
  }

  if (!vehicle) {
    return (
      <View style={[styles.screen, styles.centre, { padding: space.xl, gap: space.lg }]}>
        <Text style={styles.error}>{shiftError ?? 'Vehicle not found.'}</Text>
        <PillButton label="Back to vehicles" onPress={() => router.replace('/vehicle-setup')} />
      </View>
    );
  }

  const upcoming = corridor.next;

  return (
    <View style={styles.screen}>
      <StatusBar style="light" />

      <Map
        style={StyleSheet.absoluteFill}
        mapStyle={MAP_STYLE_URL}
        attribution
        logo={false}
        // Long-press anywhere to set that point as the destination.
        onLongPress={(event: any) => {
          const coords = event?.geometry?.coordinates;
          if (!Array.isArray(coords) || coords.length < 2) return;
          const [longitude, latitude] = coords;
          setFollow(false);
          describePoint(latitude, longitude).then((name) =>
            goTo({ latitude, longitude, name }),
          );
        }}
      >
        {/* trackUserLocation is handled natively, which keeps the camera on the
            driver without this component re-centring it on every state change.
            The native side also reports when a pan breaks the tracking. */}
        <Camera
          trackUserLocation={follow ? 'default' : undefined}
          onTrackUserLocationChange={(event: any) => {
            if (!event?.nativeEvent?.trackUserLocation) setFollow(false);
          }}
          zoom={15}
          center={
            follow
              ? undefined
              : here
                ? [here.longitude, here.latitude]
                : [BANGALORE.longitude, BANGALORE.latitude]
          }
        />
        <UserLocation animated />

        {/* The route is the only saturated thing on the map, by design.
            GeoJSON is lon,lat — the reverse of the order used elsewhere here. */}
        {/* A live corridor replaces the plain route: its geometry is the one the
            database is warning drivers along. */}
        {corridor.plan ? (
          <GeoJSONSource
            id="corridor"
            data={{
              type: 'Feature',
              properties: {},
              geometry: {
                type: 'LineString',
                coordinates: corridor.plan.route.map(([lat, lng]) => [lng, lat]),
              },
            }}
          >
            <Layer
              id="corridor-glow"
              type="line"
              layout={{ 'line-cap': 'round', 'line-join': 'round' }}
              paint={{ 'line-color': CORRIDOR_COLOR, 'line-width': ROUTE_WIDTH * 3, 'line-opacity': 0.25 }}
            />
            <Layer
              id="corridor-line"
              type="line"
              layout={{ 'line-cap': 'round', 'line-join': 'round' }}
              paint={{ 'line-color': CORRIDOR_COLOR, 'line-width': ROUTE_WIDTH }}
            />
          </GeoJSONSource>
        ) : null}

        {corridor.id
          ? corridor.signals.map((signal) => (
              <Marker key={signal.id} id={`signal-${signal.id}`} lngLat={[signal.lng, signal.lat]}>
                <View style={[styles.signalDot, { backgroundColor: SIGNAL_COLOR[signal.state] }]} />
              </Marker>
            ))
          : null}

        {!corridor.plan && route.length > 1 && (
          <GeoJSONSource
            id="route"
            data={{
              type: 'Feature',
              properties: {},
              geometry: {
                type: 'LineString',
                coordinates: route.map((p) => [p.longitude, p.latitude]),
              },
            }}
          >
            <Layer
              id="route-line"
              type="line"
              layout={{ 'line-cap': 'round', 'line-join': 'round' }}
              paint={{ 'line-color': ROUTE_COLOR, 'line-width': ROUTE_WIDTH }}
            />
          </GeoJSONSource>
        )}

        {pane === 'around' && radarMode === 'map'
          ? neighbours.map((n) => {
              const [lat, lng] = reckon(n, frame);
              return (
                <Marker key={n.ref} id={`near-${n.ref}`} lngLat={[lng, lat]}>
                  <View
                    testID={`map-vehicle-${n.ref}`}
                    style={[
                      styles.nearDot,
                      n.is_emergency && { backgroundColor: EMERGENCY_COLOR },
                      n.warned && styles.nearWarned,
                      { transform: [{ rotate: `${n.heading}deg` }] },
                    ]}
                  />
                </Marker>
              );
            })
          : null}

        {destination && (
          <Marker id="destination" lngLat={[destination.longitude, destination.latitude]}>
            <View style={styles.destinationPin} />
          </Marker>
        )}
      </Map>

      {/* Alerts from traffic control, and the corridor strip when one is live. */}
      {(alerts.length > 0 || corridor.id) && (
        <View style={[styles.alertStack, { top: insets.top + TOP_BAR_CLEARANCE }]}>
          {corridor.id ? (
            <View style={styles.corridorStrip}>
              <View
                style={[
                  styles.signalLamp,
                  { backgroundColor: upcoming ? SIGNAL_COLOR[upcoming.signal.state] : CORRIDOR_COLOR },
                ]}
              />
              <View style={styles.flex}>
                <Text style={styles.corridorTitle}>Green corridor active</Text>
                <Text style={styles.alertText}>
                  {upcoming
                    ? `Next junction ${formatDistance(upcoming.distanceM)} · ${SIGNAL_LABEL[upcoming.signal.state]}`
                    : corridor.signals.length > 0
                      ? 'All junctions cleared'
                      : 'Warning drivers ahead of you'}
                </Text>
              </View>
              <Text style={styles.simulated}>SIM</Text>
            </View>
          ) : null}
          {alerts.slice(0, 2).map((alert) => (
            <View
              key={alert.id}
              style={[
                styles.alertCard,
                alert.severity === 'CRITICAL' && styles.alertCritical,
              ]}
            >
              <Text style={styles.alertGlyph}>{CATEGORY_GLYPH[alert.category]}</Text>
              <View style={styles.flex}>
                <Text style={styles.alertCategory}>{alert.category}</Text>
                <Text style={styles.alertText}>{alert.message}</Text>
              </View>
              <AccentAction
                glyph="✕"
                label="Dismiss alert"
                onPress={() => dismiss(alert.id)}
              />
            </View>
          ))}
        </View>
      )}

      {/* Floating status bar, echoing the reference's top search pill. */}
      <View style={[styles.topBar, { top: insets.top + space.md }]}>
        <View style={styles.statusPill}>
          <View style={styles.liveDot} />
          <View style={styles.flex}>
            <Text style={styles.statusVehicle} numberOfLines={1}>
              {vehicle.vehicle_number}
            </Text>
            <Text style={styles.statusMeta} numberOfLines={1}>
              {vehicle.is_emergency_authorized
                ? 'Streaming every 1s'
                : 'Streaming every 1–10s, by speed'}
            </Text>
          </View>
        </View>
        {!follow && here ? (
          <AccentAction glyph="◎" label="Recentre on my location" onPress={() => setFollow(true)} />
        ) : null}
        <AccentAction
          glyph="⏻"
          label="Stop streaming and choose another vehicle"
          onPress={async () => {
            await stopTelemetry();
            router.replace('/vehicle-setup');
          }}
        />
      </View>

      <BottomSheet
        ref={sheetRef}
        index={0}
        snapPoints={snapPoints}
        topInset={insets.top}
        onChange={onSheetChange}
        // Matches the window mode Expo sets. The default, adjustPan, would tell
        // the sheet the window pans, which it does not.
        android_keyboardInputMode="adjustResize"
        backgroundStyle={styles.sheetBg}
        handleIndicatorStyle={styles.sheetHandle}
      >
        <BottomSheetScrollView
          contentContainerStyle={[styles.sheet, { paddingBottom: insets.bottom + space.xxl }]}
          keyboardShouldPersistTaps="handled"
        >
          {typing ? null : (
          <View style={styles.sheetHeader}>
            <View style={styles.flex}>
              {vehicle.is_emergency_authorized ? (
                <Badge label="Emergency authorized" live />
              ) : (
                <Badge label={vehicle.vehicle_type} />
              )}
              <Text style={styles.sheetTitle}>
                {destination?.name || 'No destination set'}
              </Text>
              <Text style={type.muted}>
                {route.length > 0
                  ? `Route loaded · ${route.length} points`
                  : 'Pick a destination to draw a corridor.'}
              </Text>
            </View>
          </View>

          )}

          {typing ? null : <NavBar items={NAV_ITEMS} activeKey={pane} onSelect={setPane} />}

          {[shiftError, notice?.text, locationError, around.error].map((text) =>
            text ? (
              <Text key={text} style={styles.error}>
                {text}
              </Text>
            ) : null,
          )}

          {pane === 'route' ? (
            <View style={styles.pane}>
              <Label>Search a place</Label>
              <View style={styles.row}>
                <Field
                  style={styles.flex}
                  placeholder="Hospital, street, landmark…"
                  value={query}
                  onChangeText={setQuery}
                  returnKeyType="search"
                  onSubmitEditing={() => going.search(query)}
                />
                <PillButton
                  label={going.searching ? '…' : 'Find'}
                  busy={going.searching}
                  onPress={() => going.search(query)}
                />
              </View>

              {going.places.map((place) => (
                <Pressable
                  key={`${place.latitude},${place.longitude}`}
                  style={styles.result}
                  onPress={() => {
                    setQuery('');
                    setFollow(false);
                    void goTo(place);
                  }}
                >
                  <Text style={styles.resultName} numberOfLines={2}>
                    {place.name}
                  </Text>
                </Pressable>
              ))}

              <Text style={type.muted}>Or long-press anywhere on the map to set a destination.</Text>

              <Label>Emergency services near you</Label>
              <View style={styles.chipRow}>
                {SERVICES.map((s) => {
                  const found = services[s.key];
                  return (
                    <Chip
                      key={s.key}
                      glyph={s.glyph}
                      label={
                        going.finding === s.key
                          ? 'Finding…'
                          : found
                            ? `${found.name.split(',')[0]} · ${formatDistance(found.distanceMeters)}`
                            : s.label
                      }
                      selected={going.preset === s.key}
                      disabled={!here || going.finding !== null}
                      onPress={() => going.goToNearest(s.key)}
                    />
                  );
                })}
              </View>
              {here ? null : (
                <Text style={type.muted}>Waiting for your location to find these.</Text>
              )}

              {going.routing ? <Text style={type.muted}>Finding a route…</Text> : null}
              {destination ? (
                <PillButton label="Clear route" variant="surface" onPress={going.clear} />
              ) : null}
            </View>
          ) : null}

          {pane === 'manual' ? (
            <Coordinates
              key={destination ? `${destination.latitude},${destination.longitude}` : 'none'}
              destination={destination}
              busy={going.routing}
              onSet={going.goToTyped}
            />
          ) : null}

          {pane === 'alert' ? (
            <View style={styles.pane}>
              {/* Offered only when an administrator has authorized this vehicle,
                  rather than shown and then refused. */}
              {!vehicle.is_emergency_authorized ? (
                <Card style={styles.locked}>
                  <Text style={type.section}>Not authorized</Text>
                  <Text style={type.muted}>
                    Green corridors are limited to emergency vehicles an administrator has
                    authorized.
                  </Text>
                </Card>
              ) : corridor.id ? (
                <>
                  <Label>Junctions on your route</Label>
                  {corridor.signals.length === 0 ? (
                    <Text style={type.muted}>No mapped signals on this route.</Text>
                  ) : (
                    corridor.signals.map((signal) => (
                      <View key={signal.id} style={styles.signalRow}>
                        <View style={[styles.signalDot, { backgroundColor: SIGNAL_COLOR[signal.state] }]} />
                        <Text style={styles.resultName}>Junction {signal.seq}</Text>
                        <Text style={[type.muted, styles.flex]}>
                          {formatDistance(Math.max(0, signal.along_m - corridor.progress))}
                        </Text>
                        <Text style={styles.resultName}>{SIGNAL_LABEL[signal.state]}</Text>
                      </View>
                    ))
                  )}
                  <Text style={type.muted}>
                    Drivers ahead of you on this route are alerted to give way. Signal states
                    are simulated: SUTRA does not control traffic lights.
                  </Text>
                  <PillButton
                    label="End green corridor"
                    variant="danger"
                    busy={corridor.busy}
                    onPress={corridor.end}
                  />
                </>
              ) : (
                <>
                  <Label>Green corridor</Label>
                  <Text style={type.muted}>
                    {destination
                      ? `Fastest route to ${destination.name || 'your destination'}. Drivers ahead are alerted to give way, and the junctions on the way are shown.`
                      : 'Set a destination in Route first.'}
                  </Text>
                  <PillButton
                    label="Start green corridor"
                    glyph="✦"
                    busy={corridor.busy}
                    onPress={destination ? corridor.open : () => setPane('route')}
                  />
                </>
              )}
            </View>
          ) : null}

          {pane === 'around' ? (
            <View style={styles.pane}>
              <View style={styles.row}>
                <Chip
                  glyph="◉"
                  label="Radar"
                  selected={radarMode === 'radar'}
                  onPress={() => setRadarMode('radar')}
                />
                <Chip
                  glyph="⌗"
                  label="Map"
                  selected={radarMode === 'map'}
                  onPress={() => setRadarMode('map')}
                />
              </View>

              {radarMode === 'radar' ? (
                <Radar
                  here={here ? [here.latitude, here.longitude] : null}
                  heading={heading}
                  neighbours={neighbours}
                  rangeM={RADIUS_M}
                  now={frame}
                  size={240}
                />
              ) : (
                <Text style={type.muted}>
                  {neighbours.length > 0
                    ? 'Shown on the map behind this panel, pointing the way they are facing.'
                    : 'Nothing to show on the map yet.'}
                </Text>
              )}

              {here
                ? neighbours
                    .slice(0, 4)
                    .map((n) => (
                      <View key={n.ref} style={styles.result}>
                        <Text style={styles.resultName}>
                          {n.is_emergency ? `${n.vehicle_type} · ` : ''}
                          {describeNeighbour([here.latitude, here.longitude], heading, n, frame)}
                          {n.warned ? ' · giving way' : ''}
                        </Text>
                      </View>
                    ))
                : null}

              {/* The same honesty the corridor's SIM badge carries. A jury will
                  ask what this can and cannot see, and the answer belongs on
                  the screen rather than in a pitch deck. */}
              <Text style={type.muted}>
                Only vehicles running SUTRA appear here. Other traffic, pedestrians and
                lane positions need sensors on the vehicle, which a phone does not have.
                An empty view means nobody nearby is sharing, not that the road is clear.
              </Text>
            </View>
          ) : null}
        </BottomSheetScrollView>
      </BottomSheet>
    </View>
  );
}

/** A destination typed as numbers, starting from the current one. */
function Coordinates({
  destination,
  busy,
  onSet,
}: {
  destination: Destination | null;
  busy: boolean;
  onSet: (lat: string, lng: string, name?: string) => void;
}) {
  const [lat, setLat] = useState(destination ? String(destination.latitude) : '');
  const [lng, setLng] = useState(destination ? String(destination.longitude) : '');

  return (
    <View style={styles.pane}>
      <Label>Coordinates</Label>
      <View style={styles.row}>
        <Field
          style={styles.flex}
          placeholder="Latitude"
          keyboardType="numeric"
          value={lat}
          onChangeText={setLat}
        />
        <Field
          style={styles.flex}
          placeholder="Longitude"
          keyboardType="numeric"
          value={lng}
          onChangeText={setLng}
        />
      </View>
      <PillButton label="Set destination" glyph="✦" busy={busy} onPress={() => onSet(lat, lng)} />
    </View>
  );
}

/** Height of the floating status bar plus a gap, below the status-bar inset. */
const TOP_BAR_CLEARANCE = 76;

function formatDistance(metres: number): string {
  return metres >= 1000 ? `${(metres / 1000).toFixed(1)} km` : `${Math.round(metres)} m`;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: color.canvas },
  nearDot: {
    width: 14,
    height: 14,
    borderRadius: 4,
    backgroundColor: color.muted,
    borderWidth: 1,
    borderColor: color.canvas,
  },
  nearWarned: { borderWidth: 2, borderColor: color.accent },
  centre: { alignItems: 'center', justifyContent: 'center' },
  flex: { flex: 1 },

  topBar: {
    position: 'absolute',
    left: space.lg,
    right: space.lg,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
  },
  statusPill: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    backgroundColor: color.surface,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: color.line,
    paddingHorizontal: space.lg,
    paddingVertical: 10,
    ...shadow.float,
  },
  liveDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: color.accent },

  alertStack: {
    position: 'absolute',
    left: space.lg,
    right: space.lg,
    gap: space.sm,
  },
  alertCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    backgroundColor: color.surface,
    borderRadius: radius.card,
    borderWidth: 1,
    borderColor: color.accent,
    padding: space.md,
    ...shadow.float,
  },
  alertCritical: { borderColor: color.danger },
  corridorStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    backgroundColor: color.surface,
    borderRadius: radius.card,
    borderWidth: 1,
    borderColor: CORRIDOR_COLOR,
    padding: space.md,
    ...shadow.float,
  },
  corridorTitle: { ...type.caption, color: CORRIDOR_COLOR },
  signalLamp: { width: 22, height: 22, borderRadius: 11 },
  // Always on screen while a corridor runs: the signal states are simulated.
  simulated: { color: color.faint, fontSize: 10, fontWeight: '700', letterSpacing: 1 },
  signalDot: {
    width: 14,
    height: 14,
    borderRadius: 7,
    borderWidth: 2,
    borderColor: color.canvas,
  },
  signalRow: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  alertGlyph: { fontSize: 20 },
  alertCategory: { ...type.caption, color: color.accent },
  alertText: { color: color.ink, fontSize: 13, marginTop: 2 },
  destinationPin: {
    width: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: color.accent,
    borderWidth: 3,
    borderColor: color.canvas,
  },
  statusVehicle: { color: color.ink, fontSize: 14, fontWeight: '700', letterSpacing: -0.2 },
  statusMeta: { color: color.muted, fontSize: 11 },

  sheetBg: { backgroundColor: color.surface, borderRadius: radius.sheet },
  sheetHandle: { backgroundColor: color.faint, width: 40 },
  sheet: { padding: space.xl, gap: space.lg },
  sheetHeader: { flexDirection: 'row', gap: space.md },
  sheetTitle: { ...type.title, fontSize: 21, marginTop: space.sm },

  pane: { gap: space.md },
  result: {
    backgroundColor: color.surfaceHigh,
    borderRadius: radius.chip,
    borderWidth: 1,
    borderColor: color.line,
    padding: space.md,
  },
  resultName: { color: color.ink, fontSize: 13 },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  row: { flexDirection: 'row', gap: space.sm },
  locked: { gap: space.sm, backgroundColor: color.surfaceHigh },

  error: { color: color.danger, fontSize: 13 },
});
