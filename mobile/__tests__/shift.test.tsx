import React from 'react';
import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react-native';
import * as Location from 'expo-location';

// The order things start and stop in was learned on real phones. These pin it
// through the screen, so they hold however the code behind it is arranged.

const mockCalls: string[] = [];
let mockSoundReady: () => void = () => {};

jest.mock('@maplibre/maplibre-react-native', () => {
  const { View } = require('react-native');
  const React2 = require('react');
  const part = (p: any) => React2.createElement(View, null, p.children ?? null);
  return { Map: part, Camera: part, UserLocation: part, GeoJSONSource: part, Layer: part, Marker: part };
});

jest.mock('@gorhom/bottom-sheet', () => {
  const React2 = require('react');
  const { View } = require('react-native');
  const Sheet = React2.forwardRef((p: any, ref: any) => {
    React2.useImperativeHandle(ref, () => ({ snapToIndex: jest.fn() }));
    return React2.createElement(View, null, p.children);
  });
  return { __esModule: true, default: Sheet, BottomSheetScrollView: (p: any) => React2.createElement(View, null, p.children) };
});

jest.mock('expo-router', () => ({
  useLocalSearchParams: () => ({ vehicleId: 'veh-1' }),
  useIsFocused: () => true,
  router: { replace: jest.fn(), push: jest.fn(), back: jest.fn() },
}));

jest.mock('../src/vehicles', () => ({
  listMyVehicles: jest.fn().mockResolvedValue([
    {
      id: 'veh-1',
      vehicle_number: 'KA-03-AB-1234',
      driver_name: 'Driver A',
      vehicle_type: 'AMBULANCE',
      is_emergency_authorized: true,
    },
  ]),
}));

jest.mock('../src/telemetry', () => ({
  cadenceFor: () => 1000,
  startTelemetry: jest.fn(async () => void mockCalls.push('startTelemetry')),
  stopTelemetry: jest.fn(async () => void mockCalls.push('stopTelemetry')),
  setDestination: jest.fn(),
  setAlertMessage: jest.fn(),
}));

jest.mock('../src/alertSound', () => ({
  prepareAlertSound: jest.fn(
    () =>
      new Promise<void>((resolve) => {
        mockCalls.push('prepareAlertSound');
        mockSoundReady = resolve;
      }),
  ),
  announceAlert: jest.fn(async (alert: any) => void mockCalls.push(`announce ${alert.id}`)),
}));

// Never answers: a phone with no signal when the shift starts.
jest.mock('../src/push', () => ({
  registerForPush: jest.fn(() => {
    mockCalls.push('registerForPush');
    return new Promise(() => {});
  }),
}));

let mockOnAlert: (alert: any) => void = () => {};
jest.mock('../src/alerts', () => ({
  ...jest.requireActual('../src/alerts'),
  fetchActiveAlerts: jest.fn().mockResolvedValue([]),
  acknowledgeAlert: jest.fn(async (id: number) => void mockCalls.push(`acknowledge ${id}`)),
  subscribeToAlerts: jest.fn((_id: string, onAlert: any) => {
    mockOnAlert = onAlert;
    return () => mockCalls.push('unsubscribe');
  }),
}));

jest.mock('../src/directions', () => ({ fetchRoute: jest.fn().mockResolvedValue([]) }));

jest.mock('../src/places', () => ({
  searchPlaces: jest.fn().mockResolvedValue([]),
  describePoint: jest.fn().mockResolvedValue('Pinned point'),
  findNearestServices: jest
    .fn()
    .mockResolvedValue([{ name: 'City General Hospital', latitude: 12.976, longitude: 77.601, distanceMeters: 640 }]),
}));

jest.mock('../src/corridor', () => ({
  ...jest.requireActual('../src/corridor'),
  planCorridor: jest.fn().mockResolvedValue({
    route: [
      [12.97, 77.59],
      [12.988, 77.59],
    ],
    distanceMeters: 1990,
    durationSeconds: 180,
    signals: [],
    signalsAvailable: true,
  }),
  startCorridor: jest.fn().mockResolvedValue('corridor-1'),
  endCorridor: jest.fn(async (id: string) => void mockCalls.push(`endCorridor ${id}`)),
  fetchSignals: jest.fn().mockResolvedValue([]),
  watchCorridor: jest.fn().mockReturnValue(() => {}),
}));

import Dashboard from '../app/dashboard';
import { fetchActiveAlerts } from '../src/alerts';
import { planCorridor, startCorridor } from '../src/corridor';
import { useCorridor } from '../src/shift/useCorridor';
import { startTelemetry } from '../src/telemetry';

const later = <T,>() => {
  let resolve: (value: T) => void = () => {};
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
};

const ready = async () => {
  await waitFor(() => expect(mockCalls).toContain('prepareAlertSound'));
  await act(async () => mockSoundReady());
};

beforeEach(() => {
  mockCalls.length = 0;
  jest.clearAllMocks();
});

it('waits for the alert sound before sending positions', async () => {
  await render(<Dashboard />);
  await waitFor(() => expect(mockCalls).toContain('prepareAlertSound'));
  expect(mockCalls).not.toContain('startTelemetry');
  await act(async () => mockSoundReady());
  await waitFor(() => expect(mockCalls).toContain('startTelemetry'));
});

it('does not let a slow push registration hold the shift up', async () => {
  await render(<Dashboard />);
  await ready();
  await waitFor(() => expect(mockCalls).toEqual(['prepareAlertSound', 'registerForPush', 'startTelemetry']));
});

it('sounds a new alert and sends its receipt', async () => {
  await render(<Dashboard />);
  await ready();
  await act(async () =>
    mockOnAlert({
      id: 7,
      vehicle_id: 'veh-1',
      category: 'MESSAGE',
      severity: 'INFO',
      message: 'Return to the depot.',
      created_at: new Date().toISOString(),
      expires_at: new Date(Date.now() + 60_000).toISOString(),
    }),
  );
  expect(mockCalls).toEqual(expect.arrayContaining(['announce 7', 'acknowledge 7']));
  expect(screen.getByText('Return to the depot.')).toBeTruthy();
});

it('drops the position watch when the screen closes during the first fix', async () => {
  const remove = jest.fn();
  let firstFix: (loc: any) => void = () => {};
  (Location.getCurrentPositionAsync as jest.Mock).mockReturnValueOnce(new Promise((resolve) => (firstFix = resolve)));
  (Location.watchPositionAsync as jest.Mock).mockResolvedValue({ remove });

  await render(<Dashboard />);
  await ready();
  await screen.unmount();
  await act(async () => firstFix({ coords: { latitude: 1, longitude: 1, speed: 0, heading: 0 } }));

  const started = (Location.watchPositionAsync as jest.Mock).mock.calls.length;
  expect(remove).toHaveBeenCalledTimes(started);
});

it('drops a position watch that only starts after the screen has closed', async () => {
  const remove = jest.fn();
  let watchReady: (sub: any) => void = () => {};
  (Location.watchPositionAsync as jest.Mock).mockReturnValueOnce(new Promise((resolve) => (watchReady = resolve)));

  await render(<Dashboard />);
  await ready();
  await waitFor(() => expect(Location.watchPositionAsync).toHaveBeenCalled());
  await screen.unmount();
  await act(async () => watchReady({ remove }));

  expect(remove).toHaveBeenCalledTimes(1);
});

it('closes everything once when the screen closes with a corridor open', async () => {
  await render(<Dashboard />);
  await ready();
  await waitFor(() => expect(screen.getByText('Nearest hospital')).toBeTruthy());
  await act(async () => fireEvent.press(screen.getByText('Nearest hospital')));
  await act(async () => fireEvent.press(screen.getByLabelText('Green corridor')));
  await waitFor(() => expect(screen.getByText('Start green corridor')).toBeTruthy());
  await act(async () => fireEvent.press(screen.getByText('Start green corridor')));
  await waitFor(() => expect(screen.getByText('End green corridor')).toBeTruthy());

  mockCalls.length = 0;
  await screen.unmount();
  expect([...mockCalls].sort()).toEqual(['endCorridor corridor-1', 'stopTelemetry', 'unsubscribe']);
});

const inForce = (id: number, message: string) => ({
  id,
  vehicle_id: 'veh-1',
  category: 'MESSAGE',
  severity: 'INFO',
  message,
  created_at: new Date().toISOString(),
  expires_at: new Date(Date.now() + 60_000).toISOString(),
});

it('keeps an alert that arrives while the older ones are still being read', async () => {
  const older = later<any>();
  jest.mocked(fetchActiveAlerts).mockReturnValueOnce(older.promise);
  await render(<Dashboard />);
  await ready();
  await act(async () => mockOnAlert(inForce(8, 'Return to the depot.')));
  await act(async () => older.resolve([inForce(3, 'Fuel up tonight.')]));
  expect(screen.getByText('Return to the depot.')).toBeTruthy();
  expect(screen.getByText('Fuel up tonight.')).toBeTruthy();
});

// A shift can end before it has finished starting, for instance during the
// notification prompt. Nothing is left on screen then to stop the position.
describe('a shift that ends while it is starting', () => {
  it('never starts sending', async () => {
    await render(<Dashboard />);
    await waitFor(() => expect(mockCalls).toContain('prepareAlertSound'));
    await screen.unmount();
    await act(async () => mockSoundReady());
    expect(mockCalls).not.toContain('startTelemetry');
    expect(mockCalls).not.toContain('registerForPush');
  });

  it('stops sending as soon as that has started', async () => {
    const started = later<void>();
    jest.mocked(startTelemetry).mockReturnValueOnce(started.promise);
    await render(<Dashboard />);
    await ready();
    await screen.unmount();
    mockCalls.length = 0;
    await act(async () => started.resolve());
    expect(mockCalls).toEqual(['stopTelemetry']);
  });

  it('leaves the next shift alone', async () => {
    const started = later<void>();
    jest.mocked(startTelemetry).mockReturnValueOnce(started.promise);
    await render(<Dashboard />);
    await ready();
    await screen.unmount();
    await render(<Dashboard />);
    await waitFor(() => expect(mockCalls.filter((c) => c === 'prepareAlertSound')).toHaveLength(2));
    await act(async () => mockSoundReady());
    mockCalls.length = 0;
    await act(async () => started.resolve());
    expect(mockCalls).toEqual([]);
  });
});

// Nobody would be left to end it, and drivers would be told to give way to an
// ambulance that is not coming.
describe('leaving while a corridor is opening', () => {
  const HERE = { latitude: 12.97, longitude: 77.59 };
  const opening = async () => {
    const hook = await renderHook(() =>
      useCorridor({ id: 'veh-1' } as any, HERE, { ...HERE, name: 'City General Hospital' }, jest.fn(), jest.fn()),
    );
    await act(async () => void hook.result.current.open());
    return hook;
  };

  it('ends one that opens too late', async () => {
    const late = later<string>();
    jest.mocked(startCorridor).mockReturnValueOnce(late.promise);
    const hook = await opening();
    await hook.unmount();
    await act(async () => late.resolve('corridor-9'));
    expect(mockCalls).toEqual(['endCorridor corridor-9']);
  });

  it('does not open one that was still being planned', async () => {
    const plan = later<any>();
    jest.mocked(planCorridor).mockReturnValueOnce(plan.promise);
    const hook = await opening();
    await hook.unmount();
    await act(async () => plan.resolve({ route: [[12.97, 77.59]], signals: [], signalsAvailable: true }));
    expect(startCorridor).not.toHaveBeenCalled();
  });
});
