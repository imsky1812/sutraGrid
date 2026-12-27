import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import * as Location from 'expo-location';

const mockCalls: string[] = [];
const count = (call: string) => mockCalls.filter((c) => c === call).length;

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

jest.mock('@gorhom/bottom-sheet', () => {
  const React2 = require('react');
  const { View } = require('react-native');
  const Sheet = React2.forwardRef((p: any, ref: any) => {
    React2.useImperativeHandle(ref, () => ({ snapToIndex: jest.fn() }));
    return React2.createElement(View, { testID: 'planner', onChange: p.onChange }, p.children);
  });
  return { __esModule: true, default: Sheet, BottomSheetScrollView: (p: any) => React2.createElement(View, null, p.children) };
});

let mockFocused = true;
jest.mock('expo-router', () => ({
  useLocalSearchParams: () => ({ vehicleId: 'veh-1' }),
  useIsFocused: () => mockFocused,
  router: { replace: jest.fn(), push: jest.fn(), back: jest.fn(() => mockCalls.push('back')) },
}));

jest.mock('expo-keep-awake', () => ({
  useKeepAwake: () => {
    const { useEffect } = require('react');
    useEffect(() => {
      mockCalls.push('screen on');
      return () => void mockCalls.push('screen may sleep');
    }, []);
  },
}));

let mockAuthorized = true;
jest.mock('../src/vehicles', () => ({
  listMyVehicles: jest.fn(async () => [
    {
      id: 'veh-1',
      vehicle_number: 'UP 14 GT 1080',
      driver_name: 'Driver A',
      vehicle_type: 'AMBULANCE',
      is_emergency_authorized: mockAuthorized,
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
  prepareAlertSound: jest.fn().mockResolvedValue(undefined),
  announceAlert: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('../src/push', () => ({ registerForPush: jest.fn().mockResolvedValue(undefined) }));

let mockOnAlert: (alert: any) => void = () => {};
jest.mock('../src/alerts', () => ({
  ...jest.requireActual('../src/alerts'),
  fetchActiveAlerts: jest.fn().mockResolvedValue([]),
  acknowledgeAlert: jest.fn().mockResolvedValue(undefined),
  subscribeToAlerts: jest.fn((_id: string, onAlert: any) => {
    mockOnAlert = onAlert;
    return () => {};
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
    route: [[12.97, 77.59], [12.988, 77.59]],
    distanceMeters: 1990,
    durationSeconds: 180,
    signals: [],
    signalsAvailable: true,
  }),
  startCorridor: jest.fn(async () => {
    mockCalls.push('startCorridor');
    return 'corridor-1';
  }),
  endCorridor: jest.fn(async () => void mockCalls.push('endCorridor')),
  fetchSignals: jest.fn().mockResolvedValue([]),
  watchCorridor: jest.fn().mockReturnValue(() => {}),
}));

import Dashboard from '../app/dashboard';
import { planCorridor } from '../src/corridor';
import { describePoint } from '../src/places';
import { fetchRoute } from '../src/directions';
import { DrivingView, type DrivingViewProps } from '../src/screens/DrivingView';
import { MainButton } from '../src/screens/MainButton';
import type { Hazard } from '../src/driving/hazard';

const wait = (ms: number) => act(async () => void jest.advanceTimersByTime(ms));
const press = (name: string | RegExp) => fireEvent.press(screen.getByRole('button', { name }));

beforeEach(() => {
  jest.useFakeTimers({ now: Date.parse('2026-12-23T10:00:00Z') });
  mockCalls.length = 0;
  mockFocused = true;
  mockAuthorized = true;
  jest.clearAllMocks();
});
afterEach(() => jest.useRealTimers());

const HAZARD: Hazard = {
  id: 1,
  tone: 'warning',
  title: 'Collision risk',
  detail: 'A vehicle is closing from your right, about 4 s away. Slow down.',
  others: 0,
};

describe('the large button', () => {
  it('ignores a press just after its meaning changed', async () => {
    const onPress = jest.fn();
    const { rerender } = await render(<MainButton action="planner" onPress={onPress} />);
    await wait(1000);
    await rerender(<MainButton action="dismiss" about={1} onPress={onPress} />);
    await press('Dismiss warning');
    expect(onPress).not.toHaveBeenCalled();
    await wait(601);
    await press('Dismiss warning');
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  // Otherwise a double tap would clear a second warning nobody has read.
  it('counts the next warning as a new meaning', async () => {
    const onPress = jest.fn();
    const { rerender } = await render(<MainButton action="dismiss" about={1} onPress={onPress} />);
    await wait(1000);
    await rerender(<MainButton action="dismiss" about={2} onPress={onPress} />);
    await press('Dismiss warning');
    expect(onPress).not.toHaveBeenCalled();
  });

  it('asks again before it ends a corridor', async () => {
    const onPress = jest.fn();
    await render(<MainButton action="endCorridor" onPress={onPress} />);
    await wait(1000);
    await press('End green corridor');
    await wait(700);
    expect(onPress).not.toHaveBeenCalled();
    await press('Press again to end');
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it('does not take a double tap for the second press', async () => {
    const onPress = jest.fn();
    await render(<MainButton action="endCorridor" onPress={onPress} />);
    await wait(1000);
    await press('End green corridor');
    await wait(150);
    await press('Press again to end');
    expect(onPress).not.toHaveBeenCalled();
  });

  it('forgets the first press after 4 seconds', async () => {
    const onPress = jest.fn();
    await render(<MainButton action="endCorridor" onPress={onPress} />);
    await wait(1000);
    await press('End green corridor');
    await wait(4001);
    expect(screen.getByRole('button', { name: 'End green corridor' })).toBeTruthy();
    expect(onPress).not.toHaveBeenCalled();
  });
});

describe('the driving view', () => {
  const show = (change: Partial<DrivingViewProps> = {}) =>
    render(
      <DrivingView
        plate="UP 14 GT 1080"
        speed={46.4}
        hazard={null}
        corridor={null}
        action="planner"
        onAction={jest.fn()}
        onPlanner={jest.fn()}
        notice={null}
        {...change}
      />,
    );

  it('reads the speed out in words', async () => {
    await show();
    expect(screen.getByLabelText('46 kilometres per hour')).toBeTruthy();
    expect(screen.getByText('46')).toBeTruthy();
  });

  it('shows no number when the speed is not known', async () => {
    await show({ speed: null });
    expect(screen.getByLabelText('Speed not known. No GPS.')).toBeTruthy();
    expect(screen.getByText('–')).toBeTruthy();
    expect(screen.getByText('No GPS')).toBeTruthy();
  });

  // The app only knows about vehicles running SUTRA.
  it('says there are no warnings, not that the road is clear', async () => {
    await show();
    expect(screen.getByText('No warnings right now')).toBeTruthy();
    expect(screen.queryByText(/clear/i)).toBeNull();
  });

  it('gives the top of the screen to one thing: a warning, then the corridor', async () => {
    const corridor = { destination: 'District Hospital', next: null, total: 0 };
    const { rerender } = await show({ corridor, hazard: HAZARD, action: 'dismiss' });
    expect(screen.getByText('Collision risk')).toBeTruthy();
    expect(screen.queryByText(/Simulated signals/)).toBeNull();
    await rerender(
      <DrivingView
        plate="UP 14 GT 1080"
        speed={46}
        hazard={null}
        corridor={corridor}
        action="endCorridor"
        onAction={jest.fn()}
        onPlanner={jest.fn()}
        notice={null}
      />,
    );
    expect(screen.getByText(/Simulated signals/)).toBeTruthy();
  });

  it('offers the planner once, wherever the large button is needed for something else', async () => {
    const { unmount } = await show();
    expect(screen.getAllByText('Open planner')).toHaveLength(1);
    await unmount();
    await show({ action: 'dismiss', hazard: HAZARD });
    expect(screen.getAllByText('Open planner')).toHaveLength(1);
  });

  it('keeps large system text from pushing anything off', async () => {
    await show({ hazard: HAZARD, action: 'dismiss' });
    expect(screen.getByText('46').props.maxFontSizeMultiplier).toBeLessThanOrEqual(1.1);
    expect(screen.getByText(HAZARD.detail).props.numberOfLines).toBe(4);
    expect(screen.getByText('Dismiss warning').props.numberOfLines).toBe(1);
  });

  it('shows what went wrong', async () => {
    await show({ notice: { text: 'Background location is required', tone: 'warning' } });
    expect(screen.getByText('Background location is required')).toBeTruthy();
  });
});

describe('a shift that moves off', () => {
  let onFix: (fix: any) => void;
  let options: any;
  let metres = 0;

  const open = async () => {
    metres = 0;
    (Location.watchPositionAsync as jest.Mock).mockImplementation(async (o: any, cb: any) => {
      options = o;
      onFix = cb;
      return { remove: jest.fn() };
    });
    await render(<Dashboard />);
    await wait(100);
  };
  /** A fix a second, at this speed. */
  const drive = async (kmh: number, seconds: number) => {
    for (let i = 0; i < seconds; i++) {
      await wait(1000);
      metres += kmh / 3.6;
      await act(async () =>
        onFix({
          timestamp: Date.now(),
          coords: { latitude: 12.97 + metres / 110540, longitude: 77.59, speed: kmh / 3.6, heading: 0, accuracy: 8 },
        }),
      );
    }
  };
  const alert = (id: number, category: string, severity: string, message: string, seconds = 600) =>
    act(async () =>
      mockOnAlert({
        id,
        vehicle_id: 'veh-1',
        category,
        severity,
        message,
        created_at: new Date().toISOString(),
        expires_at: new Date(Date.now() + seconds * 1000).toISOString(),
      }),
    );
  const camera = () => screen.getByTestId('camera').props;

  it('opens the driving view, and the planner again after 20 seconds at rest', async () => {
    await open();
    expect(screen.getByTestId('planner')).toBeTruthy();
    await drive(40, 2);
    expect(screen.getByLabelText('40 kilometres per hour')).toBeTruthy();
    expect(screen.queryByTestId('planner')).toBeNull();
    await drive(0, 19);
    expect(screen.queryByTestId('planner')).toBeNull();
    await drive(0, 3);
    expect(screen.getByTestId('planner')).toBeTruthy();
  });

  it('asks for a fix every second while driving, and rests the GPS while stopped', async () => {
    await open();
    expect(options).toMatchObject({ accuracy: Location.Accuracy.High, timeInterval: 4000 });
    await drive(40, 2);
    expect(options).toMatchObject({ accuracy: Location.Accuracy.High, timeInterval: 1000, distanceInterval: 0 });
  });

  // With a minimum distance no fix arrives at rest, and a planner opened by
  // hand would never learn that the vehicle had stopped.
  it('still hears from the GPS while standing', async () => {
    await open();
    expect(options.distanceInterval).toBe(0);
  });

  it('keeps the screen on only while driving', async () => {
    await open();
    expect(count('screen on')).toBe(0);
    await drive(40, 2);
    expect(count('screen on')).toBe(1);
    expect(count('screen may sleep')).toBe(0);
    await drive(0, 22);
    expect(count('screen may sleep')).toBe(1);
  });

  it('stops showing a speed 5 seconds after the last fix', async () => {
    await open();
    await drive(40, 2);
    await wait(4000);
    expect(screen.getByText('40')).toBeTruthy();
    await wait(3000);
    expect(screen.queryByText('40')).toBeNull();
    expect(screen.getByText('No GPS')).toBeTruthy();
  });

  it('carries the shift and an open corridor across the switch', async () => {
    await open();
    await fireEvent.press(screen.getByText('Nearest hospital'));
    await wait(100);
    await fireEvent.press(screen.getByLabelText('Green corridor'));
    await press(/Start green corridor/);
    await wait(100);
    expect(count('startCorridor')).toBe(1);

    await drive(40, 2);
    await drive(0, 22);
    await drive(40, 2);
    expect(count('startTelemetry')).toBe(1);
    expect(count('stopTelemetry')).toBe(0);
    expect(count('endCorridor')).toBe(0);
    expect(screen.getByRole('button', { name: 'End green corridor' })).toBeTruthy();
  });

  it('names the place the corridor goes to, even after another is chosen', async () => {
    await open();
    await fireEvent.press(screen.getByText('Nearest hospital'));
    await wait(100);
    await fireEvent.press(screen.getByLabelText('Green corridor'));
    await press(/Start green corridor/);
    await wait(100);
    await act(async () =>
      screen.getByTestId('map').props.onLongPress({ nativeEvent: { lngLat: [77.6, 12.98], point: [1, 1] } }),
    );
    await wait(100);
    expect(screen.getByLabelText('Destination: Pinned point')).toBeTruthy();
    expect(screen.getByText(/Green corridor to City General Hospital/)).toBeTruthy();
  });

  // It has no dismiss, so over a raised planner it would cover the tabs.
  it('steps the corridor strip aside while the planner is pulled up', async () => {
    await open();
    await fireEvent.press(screen.getByText('Nearest hospital'));
    await wait(100);
    await fireEvent.press(screen.getByLabelText('Green corridor'));
    await press(/Start green corridor/);
    await wait(100);
    const pull = (index: number) => act(async () => screen.getByTestId('planner').props.onChange(index));
    await pull(1);
    expect(screen.queryByText(/Green corridor to/)).toBeNull();
    await pull(0);
    expect(screen.getByText(/Green corridor to/)).toBeTruthy();
  });

  it('starts a corridor from the driving view', async () => {
    await open();
    await fireEvent.press(screen.getByText('Nearest hospital'));
    await wait(100);
    await drive(40, 3);
    await press('Start green corridor');
    await wait(100);
    expect(count('startCorridor')).toBe(1);
    expect(screen.getByText(/Green corridor to City General Hospital/)).toBeTruthy();
  });

  it('lets a warning be dismissed while a corridor is still opening', async () => {
    jest.mocked(planCorridor).mockReturnValueOnce(new Promise(() => {}));
    await open();
    await fireEvent.press(screen.getByText('Nearest hospital'));
    await wait(100);
    await drive(40, 3);
    await press('Start green corridor');
    await wait(100);
    await alert(1, 'HAZARD', 'CRITICAL', 'Collision risk: a vehicle is closing from your right, about 4 s away. Slow down.');
    await wait(700);
    await press('Dismiss warning');
    expect(screen.queryByText('Collision risk')).toBeNull();
  });

  it('shows the next warning when one is dismissed, and lets an expired one go', async () => {
    await open();
    await drive(40, 2);
    await alert(1, 'HAZARD', 'CRITICAL', 'Collision risk: a vehicle is closing from your right, about 4 s away. Slow down.');
    await alert(2, 'MESSAGE', 'INFO', 'Return to the depot.', 8);
    expect(screen.getByText('Collision risk')).toBeTruthy();
    expect(screen.getByText('1 more')).toBeTruthy();

    await drive(40, 1);
    await press('Dismiss warning');
    expect(screen.getByText('Message from control')).toBeTruthy();
    await drive(40, 8);
    expect(screen.queryByText('Message from control')).toBeNull();
    expect(screen.getByText('No warnings right now')).toBeTruthy();
  });

  it('follows the driver again when they move off', async () => {
    await open();
    await act(async () => camera().onTrackUserLocationChange({ nativeEvent: { trackUserLocation: null } }));
    expect(camera().trackUserLocation).toBeUndefined();
    await drive(40, 2);
    expect(camera().trackUserLocation).toBe('default');
  });

  it('lets a map moved while driving be centred again', async () => {
    await open();
    await drive(40, 2);
    expect(screen.queryByLabelText('Centre on me')).toBeNull();
    await act(async () => camera().onTrackUserLocationChange({ nativeEvent: { trackUserLocation: null } }));
    await press('Centre on me');
    expect(camera().trackUserLocation).toBe('default');
  });

  it('opens the planner by hand, and leaves it open while moving', async () => {
    mockAuthorized = false;
    await open();
    await drive(40, 3);
    await press('Open planner');
    expect(screen.getByTestId('planner')).toBeTruthy();
    await drive(40, 5);
    expect(screen.getByTestId('planner')).toBeTruthy();
  });

  it('lists the two most urgent warnings while stopped, each with its own dismiss', async () => {
    await open();
    await alert(1, 'HAZARD', 'CRITICAL', 'Collision risk: a vehicle is closing from your right, about 4 s away. Slow down.');
    await alert(2, 'MESSAGE', 'INFO', 'Return to the depot.');
    await alert(3, 'EMERGENCY', 'CRITICAL', 'Emergency vehicle UP 14 GT 1080 is approaching on your road. Keep left and give way.');
    const cards = screen.getAllByTestId(/^warning-/).map((card) => card.props.testID);
    expect(cards).toEqual(['warning-1', 'warning-3']);
    // Drawn over the planner, so pulling it up cannot hide a warning.
    const drawn = screen.getAllByTestId(/^(planner|warning-1)$/).map((e) => e.props.testID);
    expect(drawn).toEqual(['planner', 'warning-1']);
    await press('Dismiss Collision risk');
    expect(screen.getAllByTestId(/^warning-/).map((card) => card.props.testID)).toEqual(['warning-3', 'warning-2']);
  });

  it('shows the whole way to a destination once one is chosen', async () => {
    (fetchRoute as jest.Mock).mockResolvedValue([
      { latitude: 12.97, longitude: 77.59 },
      { latitude: 12.976, longitude: 77.601 },
    ]);
    await open();
    expect(camera().trackUserLocation).toBe('default');
    await fireEvent.press(screen.getByText('Nearest hospital'));
    await wait(100);
    expect(camera().bounds).toEqual([77.59, 12.97, 77.601, 12.976]);
    await press('Clear route');
    expect(camera().trackUserLocation).toBe('default');
  });

  it('leaves a moved map alone when a held point gets its name', async () => {
    (fetchRoute as jest.Mock).mockResolvedValue([
      { latitude: 12.97, longitude: 77.59 },
      { latitude: 12.98, longitude: 77.6 },
    ]);
    let answer: (name: string) => void = () => {};
    jest.mocked(describePoint).mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    await open();
    await act(async () => screen.getByTestId('map').props.onLongPress({ nativeEvent: { lngLat: [77.6, 12.98] } }));
    await wait(100);
    expect(camera().bounds).toBeTruthy();
    await press('Centre on me');
    expect(camera().bounds).toBeUndefined();
    await act(async () => answer('City Park'));
    expect(screen.getByText('Going to City Park')).toBeTruthy();
    expect(camera().bounds).toBeUndefined();
  });

  it('goes to the driving view by hand, and stays while standing', async () => {
    await open();
    await fireEvent.press(screen.getByText('Show driving screen'));
    expect(screen.queryByTestId('planner')).toBeNull();
    await drive(0, 10);
    expect(screen.queryByTestId('planner')).toBeNull();
  });

  it('comes back from Trips and history when the vehicle moves off', async () => {
    await open();
    mockFocused = false;
    await drive(40, 1);
    expect(count('back')).toBe(0);
    await drive(40, 1);
    expect(count('back')).toBe(1);
  });
});
