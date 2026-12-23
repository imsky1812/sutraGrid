import React, { useEffect } from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';

// Stands in for the native map and keeps every prop, so a test can read what
// the map was told to draw.
jest.mock('@maplibre/maplibre-react-native', () => {
  const React2 = require('react');
  const { View } = require('react-native');
  const part = (testID: string) => (p: any) =>
    React2.createElement(View, { ...p, style: undefined, id: undefined, testID: p.id ?? testID }, p.children);
  return {
    Map: part('map'),
    Camera: part('camera'),
    UserLocation: part('user-location'),
    GeoJSONSource: part('source'),
    Layer: part('layer'),
    Marker: part('marker'),
  };
});

import { CorridorStrip } from '../src/screens/CorridorStrip';
import { JunctionMark } from '../src/screens/JunctionMark';
import { ShiftMap, type ShiftMapProps } from '../src/screens/ShiftMap';
import { WarningCard } from '../src/screens/WarningCard';
import type { CorridorSignal, SignalState } from '../src/corridor';
import { MAP_STYLE } from '../src/mapStyle';
import { day, night } from '../src/theme';
import { ThemeProvider, useTheme, type ThemeChoice } from '../src/themeContext';

const HERE = { latitude: 12.97, longitude: 77.59 };
const HOSPITAL = { latitude: 12.988, longitude: 77.601, name: 'City General Hospital' };
const AMBULANCE = {
  ref: 'amb',
  lat: 12.972,
  lng: 77.59,
  speed: 36,
  heading: 90,
  vehicle_type: 'AMBULANCE',
  is_emergency: true,
  warned: false,
  seenAt: 0,
};
const signal = (seq: number, state: SignalState): CorridorSignal => ({
  id: seq,
  seq,
  lat: 12.97 + seq / 1000,
  lng: 77.59,
  along_m: seq * 110,
  state,
});

const props = (change: Partial<ShiftMapProps> = {}): ShiftMapProps => ({
  here: HERE,
  look: 'driver',
  onLook: jest.fn(),
  route: [HERE, HOSPITAL],
  corridor: null,
  signals: [],
  destination: HOSPITAL,
  neighbours: [],
  onPick: jest.fn(),
  padding: { top: 60, bottom: 240 },
  ...change,
});

let choose: (choice: ThemeChoice) => void;
function Choose() {
  const theme = useTheme();
  useEffect(() => {
    choose = theme.choose;
  });
  return null;
}

const show = async (change: Partial<ShiftMapProps> = {}) => {
  const ui = (p: ShiftMapProps) => (
    <ThemeProvider>
      <Choose />
      <ShiftMap {...p} />
    </ThemeProvider>
  );
  const first = props(change);
  const view = await render(ui(first));
  await waitFor(() => expect(screen.getByTestId('map')).toBeTruthy());
  return { first, update: (next: Partial<ShiftMapProps>) => view.rerender(ui({ ...first, ...next })) };
};

beforeEach(async () => {
  await AsyncStorage.clear();
  await AsyncStorage.setItem('sutra-theme', 'day');
});

describe('the map', () => {
  it('changes with the theme and keeps what is drawn on it', async () => {
    await show({ corridor: { route: [[12.97, 77.59], [12.988, 77.601]] }, signals: [signal(1, 'WAITING')] });
    const drawn = () => ['corridor', 'signal-1', 'destination'].map((id) => !!screen.getByTestId(id));

    expect(screen.getByTestId('map').props.mapStyle).toBe(MAP_STYLE.day);
    expect(drawn()).toEqual([true, true, true]);
    await act(async () => choose('night'));
    expect(screen.getByTestId('map').props.mapStyle).toBe(MAP_STYLE.night);
    expect(drawn()).toEqual([true, true, true]);
    expect(screen.getByTestId('corridor-line').props.paint['line-color']).toBe(night.greenFill);
  });

  it('keeps the credit OpenStreetMap asks for, clear of the panel below', async () => {
    await show();
    const map = screen.getByTestId('map').props;
    expect(map.attribution).toBe(true);
    expect(map.attributionPosition.bottom).toBeGreaterThan(240);
    // The right-hand corner belongs to the button that centres the map.
    expect(map.attributionPosition.left).toBeDefined();
  });

  it('keeps the driver in the part of the map that can be seen', async () => {
    await show();
    expect(screen.getByTestId('map').props.contentInset).toEqual({ top: 60, bottom: 240 });
  });

  it('draws the route in blue, and the corridor in its place once one is open', async () => {
    const { update } = await show();
    expect(screen.getByTestId('route-line').props.paint['line-color']).toBe(day.blueFill);
    await update({ corridor: { route: [[12.97, 77.59], [12.988, 77.601]] } });
    expect(screen.queryByTestId('route')).toBeNull();
    expect(screen.getByTestId('corridor-line').props.paint['line-color']).toBe(day.greenFill);
    // GeoJSON is longitude first, the reverse of the order used everywhere else.
    expect(screen.getByTestId('corridor').props.data.geometry.coordinates[0]).toEqual([77.59, 12.97]);
  });

  it('marks an emergency vehicle in red and says what it is', async () => {
    await show({ neighbours: [AMBULANCE, { ...AMBULANCE, ref: 'car', vehicle_type: 'NORMAL', is_emergency: false }] });
    const color = (ref: string) =>
      Object.assign({}, ...[screen.getByTestId(`map-vehicle-${ref}`).props.style].flat(2)).backgroundColor;
    expect(color('amb')).toBe(day.redFill);
    expect(color('car')).not.toBe(day.redFill);
    expect(screen.getByLabelText('Ambulance')).toBeTruthy();
    expect(screen.getByLabelText('Vehicle')).toBeTruthy();
  });

  // The library sends nativeEvent.lngLat. The app used to read
  // geometry.coordinates, so on a phone a long press did nothing.
  it('sets the point a finger is held on', async () => {
    const { first } = await show();
    await act(async () =>
      screen.getByTestId('map').props.onLongPress({ nativeEvent: { lngLat: [77.6, 12.98], point: [10, 10] } }),
    );
    expect(first.onPick).toHaveBeenCalledWith({ latitude: 12.98, longitude: 77.6 });
  });
});

describe('where the map looks', () => {
  const camera = () => screen.getByTestId('camera').props;
  const panned = { nativeEvent: { trackUserLocation: null } };

  it('starts over the fallback city, and never marks it as the driver', async () => {
    await show({ here: null, route: [], destination: null });
    expect(camera().initialViewState.center).toEqual([77.5946, 12.9716]);
    expect(screen.queryByTestId('route')).toBeNull();
  });

  it('follows the driver until they move the map', async () => {
    const { first } = await show();
    expect(camera().trackUserLocation).toBe('default');
    await act(async () => camera().onTrackUserLocationChange(panned));
    expect(first.onLook).toHaveBeenCalledWith('free');
  });

  // It used to be centred on the driver again at every fix.
  it('leaves the map where the driver put it', async () => {
    const { update } = await show({ look: 'free' });
    const before = camera();
    await update({ look: 'free', here: { latitude: 12.9702, longitude: 77.5903 } });
    for (const key of ['center', 'bounds', 'zoom', 'trackUserLocation']) {
      expect({ key, value: camera()[key] }).toEqual({ key, value: undefined });
      expect(before[key]).toBeUndefined();
    }
  });

  it('shows the whole way to a new destination', async () => {
    const { first } = await show({ look: 'route' });
    expect(camera().trackUserLocation).toBeUndefined();
    expect(camera().bounds).toEqual([77.59, 12.97, 77.601, 12.988]);
    // The library reports that following stopped. Nobody moved the map.
    await act(async () => camera().onTrackUserLocationChange(panned));
    expect(first.onLook).not.toHaveBeenCalled();
  });

  it('shows the destination alone while there is no route to it', async () => {
    await show({ look: 'route', route: [] });
    expect(camera().center).toEqual([77.601, 12.988]);
  });
});

it('tells the four junction states apart without their colours', async () => {
  const shapes = [];
  for (const state of ['WAITING', 'PREEMPT', 'GREEN', 'PASSED'] as SignalState[]) {
    const view = await render(<JunctionMark state={state} />);
    shapes.push(
      JSON.stringify(view.toJSON(), (key, value) =>
        // Which shapes there are and whether each is filled, not with what.
        key === 'stroke' || key === 'testID' ? undefined : key === 'fill' ? value !== null && !!value : value,
      ),
    );
    await view.unmount();
  }
  expect(new Set(shapes).size).toBe(4);
});

describe('the corridor strip', () => {
  const next = { signal: signal(2, 'PREEMPT'), distanceM: 420 };

  it.each([
    ['the next junction', { next, total: 3 }, 'Next junction 420 m, clearing'],
    ['no junctions left', { next: null, total: 3 }, 'All junctions cleared'],
    ['a route without any', { next: null, total: 0 }, 'Warning drivers ahead of you'],
  ])('shows %s, and always that the signals are simulated', async (_name, change, title) => {
    await render(<CorridorStrip destination="District Hospital" {...change} />);
    expect(screen.getByText(title)).toBeTruthy();
    expect(screen.getByText(/Green corridor to District Hospital/)).toBeTruthy();
    expect(screen.getByText(/Simulated signals/)).toBeTruthy();
  });
});

describe('the warning card', () => {
  const hazard = { id: 7, tone: 'warning', title: 'Collision risk', detail: 'A vehicle is closing from your right.', others: 2 } as const;

  it('is read out as one sentence, at once', async () => {
    await render(<WarningCard hazard={hazard} />);
    const card = screen.getByLabelText('Collision risk. A vehicle is closing from your right. 2 more.');
    expect(card.props.accessibilityLiveRegion).toBe('assertive');
    expect(screen.getByText('2 more')).toBeTruthy();
  });

  it('is red only for an emergency vehicle', async () => {
    const background = (id: number) =>
      Object.assign({}, ...[screen.getByTestId(`warning-${id}`).props.style].flat(2)).backgroundColor;
    await render(
      <>
        <WarningCard hazard={{ ...hazard, id: 1 }} />
        <WarningCard hazard={{ ...hazard, id: 2, tone: 'emergency' }} />
        <WarningCard hazard={{ ...hazard, id: 3, tone: 'plain' }} />
      </>,
    );
    expect([1, 2, 3].map(background)).toEqual([day.amberFill, day.redFill, day.panel]);
  });

  // The planner's list scrolls, so a long message is never cut there.
  it('cuts a long message only on the driving screen', async () => {
    await render(<WarningCard hazard={hazard} />);
    expect(screen.getByText(hazard.detail).props.numberOfLines).toBeUndefined();
    await screen.rerender(<WarningCard hazard={hazard} large />);
    expect(screen.getByText(hazard.detail).props.numberOfLines).toBe(4);
  });

  it('can be dismissed where it is listed', async () => {
    const onDismiss = jest.fn();
    await render(<WarningCard hazard={hazard} onDismiss={onDismiss} />);
    await fireEvent.press(screen.getByLabelText('Dismiss Collision risk'));
    expect(onDismiss).toHaveBeenCalledWith(7);
  });
});
