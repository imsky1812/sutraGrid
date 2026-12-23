import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, useWindowDimensions, View } from 'react-native';
import type BottomSheet from '@gorhom/bottom-sheet';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { router, useIsFocused, useLocalSearchParams } from 'expo-router';
import { mainAction } from '../src/driving/action';
import { byUrgency, nextHazard, toHazard } from '../src/driving/hazard';
import { shownSpeed } from '../src/driving/motion';
import type { LatLng } from '../src/geo';
import { describePoint } from '../src/places';
import { DrivingView } from '../src/screens/DrivingView';
import { AroundMe, type AroundMode } from '../src/screens/planner/AroundMe';
import { CorridorSetup } from '../src/screens/planner/CorridorSetup';
import { GoTo } from '../src/screens/planner/GoTo';
import { Settings } from '../src/screens/planner/Settings';
import { type Look, ShiftMap } from '../src/screens/ShiftMap';
import { REST, SHIFT_CARD, StoppedView, type Tab } from '../src/screens/StoppedView';
import { useAround } from '../src/shift/useAround';
import { useCorridor } from '../src/shift/useCorridor';
import { useDestination } from '../src/shift/useDestination';
import { useHere } from '../src/shift/useHere';
import { useKeyboardSheet } from '../src/shift/useKeyboardSheet';
import { useMode } from '../src/shift/useMode';
import { type Notice as Note, useNotice } from '../src/shift/useNotice';
import { useNow } from '../src/shift/useNow';
import { useShift } from '../src/shift/useShift';
import { stopTelemetry } from '../src/telemetry';
import { space } from '../src/theme';
import { makeStyles, useTheme } from '../src/themeContext';
import { Button, Notice } from '../src/ui';

/** The same empty list every time, so the map is not redrawn for nothing. */
const NOBODY: never[] = [];

/**
 * A shift. It stays mounted from start to end, because leaving it stops the
 * position reporting and ends an open corridor. What it shows depends on
 * whether the vehicle is moving.
 */
export default function Dashboard() {
  const { vehicleId } = useLocalSearchParams<{ vehicleId: string }>();
  const styles = useStyles();
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const now = useNow();

  const { notice, say, clear: clearNotice } = useNotice();
  const { vehicle, loading, error: shiftError, reporting, alerts, dismiss } = useShift(vehicleId);
  const { mode, onSpeed, choose, setBusy } = useMode();
  const driving = mode === 'driving';
  const { here, heading, error: locationError, speed, fixAt } = useHere(mode, onSpeed);
  const going = useDestination(here, say, clearNotice);
  const { destination, goTo } = going;
  const corridor = useCorridor(vehicle, here, destination, say, clearNotice);

  const [tab, setTab] = useState<Tab>('go');
  const [aroundMode, setAroundMode] = useState<AroundMode>('radar');
  const onMap = tab === 'around' && aroundMode === 'map';
  const around = useAround(vehicle, tab === 'around' && (onMap || !driving));

  const sheetRef = useRef<BottomSheet>(null);
  const { typing, onSheetChange } = useKeyboardSheet(sheetRef);
  const busy = typing || going.searching || going.routing || going.finding !== null || corridor.busy;
  useEffect(() => setBusy(busy), [setBusy, busy]);

  const [look, setLook] = useState<Look>('driver');
  const [panelHeight, setPanelHeight] = useState(240);
  const below = driving ? panelHeight : Math.round(height * REST);
  const padding = useMemo(() => ({ top: insets.top + SHIFT_CARD, bottom: below }), [insets.top, below]);

  // A new destination shows the whole way to it. Moving off, or clearing it,
  // puts the map back on the driver.
  const [seen, setSeen] = useState({ destination, driving });
  if (seen.destination !== destination || seen.driving !== driving) {
    setSeen({ destination, driving });
    if (driving || !destination) setLook('driver');
    else if (seen.destination !== destination) setLook('route');
  }

  // Trips and history opens on top of the shift. A driver who moves off with
  // it open needs their warnings, not a list.
  const focused = useIsFocused();
  useEffect(() => {
    if (driving && !focused) router.back();
  }, [driving, focused]);

  const pick = useCallback(
    (point: LatLng) => {
      void describePoint(point.latitude, point.longitude).then((name) => goTo({ ...point, name }));
    },
    [goTo],
  );

  if (loading) {
    return (
      <View style={[styles.screen, styles.middle]}>
        <ActivityIndicator color={theme.blueFill} accessibilityLabel="Loading" />
      </View>
    );
  }

  if (!vehicle) {
    return (
      <View style={[styles.screen, styles.middle]}>
        <Notice text={shiftError ?? 'Vehicle not found.'} tone="warning" />
        <Button label="Back to vehicles" onPress={() => router.replace('/vehicle-setup')} />
      </View>
    );
  }

  const authorized = vehicle.is_emergency_authorized;
  const strip = corridor.id
    ? { destination: corridor.to, next: corridor.next, total: corridor.signals.length }
    : null;
  const notes = [problem(shiftError), notice, problem(locationError), problem(around.error)].filter(
    (note): note is Note => note !== null,
  );
  const onCentre = look === 'driver' || !here ? undefined : () => setLook('driver');

  const map = (
    <ShiftMap
      here={here}
      look={look}
      onLook={setLook}
      route={going.route}
      corridor={corridor.plan}
      signals={corridor.signals}
      destination={destination}
      neighbours={onMap ? around.neighbours : NOBODY}
      onPick={pick}
      padding={padding}
    />
  );

  if (driving) {
    const hazard = nextHazard(alerts, now);
    const action = mainAction({
      hazard,
      authorized,
      corridorOpen: corridor.id !== null,
      hasDestination: destination !== null,
      hasPosition: here !== null,
    });
    const act = {
      dismiss: () => hazard && dismiss(hazard.id),
      endCorridor: corridor.end,
      startCorridor: corridor.open,
      planner: () => choose('stopped'),
    }[action];
    return (
      <View style={styles.screen}>
        {map}
        <DrivingView
          plate={vehicle.vehicle_number}
          speed={shownSpeed(speed, fixAt, now)}
          hazard={hazard}
          corridor={strip}
          action={action}
          busy={corridor.busy}
          onAction={act}
          onPlanner={() => choose('stopped')}
          onCentre={onCentre}
          notice={notes[0] ?? null}
          onPanelHeight={setPanelHeight}
        />
      </View>
    );
  }

  return (
    <View style={styles.screen}>
      {map}
      <StoppedView
        plate={vehicle.vehicle_number}
        reporting={reporting}
        sheetRef={sheetRef}
        typing={typing}
        onSheetChange={onSheetChange}
        tab={tab}
        onTab={setTab}
        warnings={byUrgency(alerts, now).slice(0, 2).map(toHazard)}
        corridor={strip}
        notes={notes}
        onDismiss={dismiss}
        onCentre={onCentre}
        onEndShift={async () => {
          await stopTelemetry();
          router.replace('/vehicle-setup');
        }}
      >
        {tab === 'go' ? (
          <GoTo
            going={going}
            hasPosition={here !== null}
            typing={typing}
            onHistory={() =>
              router.push({
                pathname: '/history',
                params: { vehicleId: vehicle.id, plate: vehicle.vehicle_number },
              })
            }
            onDriving={() => choose('driving')}
          />
        ) : tab === 'corridor' ? (
          <CorridorSetup
            authorized={authorized}
            corridor={corridor}
            destination={destination}
            onChoose={() => setTab('go')}
          />
        ) : tab === 'around' ? (
          <AroundMe
            here={here}
            heading={heading}
            neighbours={around.neighbours}
            mode={aroundMode}
            onMode={setAroundMode}
          />
        ) : (
          <Settings
            authorized={authorized}
            destination={destination}
            busy={going.routing}
            typing={typing}
            onSet={going.goToTyped}
          />
        )}
      </StoppedView>
    </View>
  );
}

const problem = (text: string | null): Note | null => (text ? { text, tone: 'warning' } : null);

const useStyles = makeStyles((t) => ({
  screen: { flex: 1, backgroundColor: t.sunken },
  middle: { justifyContent: 'center', padding: space.xl, gap: space.lg },
}));
