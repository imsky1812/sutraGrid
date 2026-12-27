import React from 'react';
import { act, fireEvent, render, renderHook, screen } from '@testing-library/react-native';

const mockFetchRoute = jest.fn();
const mockSearchPlaces = jest.fn();
const mockFindNearest = jest.fn();
const mockDescribePoint = jest.fn();
const mockReport = jest.fn();

jest.mock('../src/directions', () => ({ fetchRoute: (...a: unknown[]) => mockFetchRoute(...a) }));
jest.mock('../src/places', () => ({
  searchPlaces: (...a: unknown[]) => mockSearchPlaces(...a),
  findNearestServices: (...a: unknown[]) => mockFindNearest(...a),
  describePoint: (...a: unknown[]) => mockDescribePoint(...a),
}));
jest.mock('../src/telemetry', () => ({ setDestination: (...a: unknown[]) => mockReport(...a) }));

import { AroundMe } from '../src/screens/planner/AroundMe';
import { CorridorSetup } from '../src/screens/planner/CorridorSetup';
import { GoTo } from '../src/screens/planner/GoTo';
import { Settings } from '../src/screens/planner/Settings';
import { useDestination } from '../src/shift/useDestination';
import { useNotice } from '../src/shift/useNotice';
import { ThemeProvider, useTheme } from '../src/themeContext';

const HERE = { latitude: 12.97, longitude: 77.59 };
const A = { name: 'City Park', latitude: 12.98, longitude: 77.6 };
const B = { name: 'Station', latitude: 12.99, longitude: 77.61 };
const wayTo = (p: typeof A) => [HERE, { latitude: p.latitude, longitude: p.longitude }];
const later = <T,>() => {
  let resolve: (value: T) => void = () => {};
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
};
const press = (name: string | RegExp) => fireEvent.press(screen.getByRole('button', { name }));

beforeEach(() => {
  jest.clearAllMocks();
  mockFetchRoute.mockResolvedValue([]);
  mockSearchPlaces.mockResolvedValue([]);
});

describe('choosing a destination', () => {
  const start = async () => {
    const say = jest.fn();
    const clear = jest.fn();
    const { result } = await renderHook(() => useDestination(HERE, say, clear));
    return { going: () => result.current, say };
  };

  it('ignores a route that arrives after another place was chosen', async () => {
    const first = later<unknown[]>();
    mockFetchRoute.mockReturnValueOnce(first.promise).mockResolvedValueOnce(wayTo(B));
    const { going } = await start();
    await act(async () => void going().goTo(A));
    await act(async () => void going().goTo(B));
    await act(async () => first.resolve(wayTo(A)));
    expect(going().destination?.name).toBe('Station');
    expect(going().route).toEqual(wayTo(B));
    expect(going().routing).toBe(false);
  });

  it('ignores a route that arrives after it was cleared', async () => {
    const first = later<unknown[]>();
    mockFetchRoute.mockReturnValueOnce(first.promise);
    const { going } = await start();
    await act(async () => void going().goTo(A));
    await act(async () => going().clear());
    expect(going().routing).toBe(false);
    await act(async () => first.resolve(wayTo(A)));
    expect(going().route).toEqual([]);
    expect(going().destination).toBeNull();
  });

  it('does not replace a newer choice when a slow lookup answers', async () => {
    const lookup = later<unknown[]>();
    mockFindNearest.mockReturnValueOnce(lookup.promise);
    const { going } = await start();
    await act(async () => void going().goToNearest('hospital'));
    await act(async () => void going().goTo(B));
    await act(async () => lookup.resolve([{ ...A, distanceMeters: 900 }]));
    expect(going().destination?.name).toBe('Station');
    // Still worth keeping for the next tap.
    expect(going().services.hospital?.name).toBe('City Park');
  });

  it('goes to a point held on the map at once, and names it when the name arrives', async () => {
    const name = later<string>();
    mockDescribePoint.mockReturnValueOnce(name.promise);
    mockFetchRoute.mockResolvedValue(wayTo(A));
    const { going } = await start();
    await act(async () => void going().goToPoint({ latitude: A.latitude, longitude: A.longitude }));
    expect(going().destination).toMatchObject({ latitude: A.latitude, longitude: A.longitude });
    expect(going().route).toEqual(wayTo(A));
    await act(async () => name.resolve('City Park'));
    expect(going().destination?.name).toBe('City Park');
    expect(going().route).toEqual(wayTo(A));
    expect(mockReport).toHaveBeenLastCalledWith(expect.objectContaining({ name: 'City Park' }));
  });

  it('does not go back to a held point when its name arrives late', async () => {
    const name = later<string>();
    mockDescribePoint.mockReturnValueOnce(name.promise);
    const { going } = await start();
    await act(async () => void going().goToPoint({ latitude: A.latitude, longitude: A.longitude }));
    await act(async () => void going().goTo(B));
    await act(async () => name.resolve('City Park'));
    expect(going().destination?.name).toBe('Station');
  });

  // An ambulance crosses a city in one shift.
  it('looks for the nearest one again after a kilometre', async () => {
    mockFindNearest.mockResolvedValue([{ ...A, distanceMeters: 900 }]);
    const { result, rerender } = await renderHook(
      ({ here }: { here: typeof HERE }) => useDestination(here, jest.fn(), jest.fn()),
      { initialProps: { here: HERE } },
    );
    await act(async () => void result.current.goToNearest('hospital'));
    await rerender({ here: { ...HERE, latitude: HERE.latitude + 0.005 } });
    await act(async () => void result.current.goToNearest('hospital'));
    expect(mockFindNearest).toHaveBeenCalledTimes(1);

    await rerender({ here: { ...HERE, latitude: HERE.latitude + 0.02 } });
    expect(result.current.services.hospital).toBeUndefined();
    mockFindNearest.mockResolvedValue([{ ...B, distanceMeters: 300 }]);
    await act(async () => void result.current.goToNearest('hospital'));
    expect(result.current.destination?.name).toBe('Station');
  });

  // An empty box counts as the number 0, which is a real place in the Atlantic.
  it.each([
    ['', '77.6'],
    ['12.9', ' '],
    ['91', '77.6'],
    ['-90.1', '77.6'],
    ['12.9', '180.5'],
    ['north', '77.6'],
  ])('refuses the coordinates "%s", "%s"', async (lat, lng) => {
    const { going, say } = await start();
    await act(async () => going().goToTyped(lat, lng));
    expect(say).toHaveBeenCalledWith(expect.stringMatching(/latitude.*longitude/i));
    expect(mockReport).not.toHaveBeenCalled();
    expect(going().destination).toBeNull();
  });

  it('accepts coordinates at the edges of the world', async () => {
    const { going } = await start();
    await act(async () => going().goToTyped('-90', '180'));
    expect(going().destination).toMatchObject({ latitude: -90, longitude: 180 });
  });

  it('says so when a search is too short or finds nothing', async () => {
    const { going, say } = await start();
    await act(async () => going().search(' ab '));
    expect(say).toHaveBeenLastCalledWith(expect.stringMatching(/at least 3/i));
    expect(mockSearchPlaces).not.toHaveBeenCalled();
    await act(async () => going().search('Nowhere Lane'));
    expect(say).toHaveBeenLastCalledWith(expect.stringMatching(/nothing found/i));
  });
});

describe('the line that answers an action', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('lets good news go after 10 seconds and keeps a problem', async () => {
    const { result } = await renderHook(() => useNotice());
    await act(async () => result.current.say('Arrived. Green corridor closed.', 'plain'));
    await act(async () => void jest.advanceTimersByTime(9000));
    expect(result.current.notice?.tone).toBe('plain');
    await act(async () => void jest.advanceTimersByTime(1500));
    expect(result.current.notice).toBeNull();

    await act(async () => result.current.say('Could not look up the nearest one.'));
    await act(async () => void jest.advanceTimersByTime(60_000));
    expect(result.current.notice?.tone).toBe('warning');
  });
});

describe('Go to', () => {
  const going = (change = {}) =>
    ({
      destination: null,
      preset: null,
      route: [],
      routing: false,
      places: [],
      searching: false,
      services: {},
      finding: null,
      goTo: jest.fn(),
      goToPoint: jest.fn(),
      goToNearest: jest.fn(),
      search: jest.fn(),
      goToTyped: jest.fn(),
      clear: jest.fn(),
      ...change,
    }) as React.ComponentProps<typeof GoTo>['going'];
  const show = (g: ReturnType<typeof going>, change = {}) =>
    render(<GoTo going={g} hasPosition typing={false} onHistory={jest.fn()} onDriving={jest.fn()} {...change} />);

  it('searches for what was typed and goes to the place that is pressed', async () => {
    const g = going({ places: [A] });
    await show(g);
    await fireEvent.changeText(screen.getByLabelText('Search a place'), 'city park');
    await press('Search');
    expect(g.search).toHaveBeenCalledWith('city park');
    await press('City Park');
    expect(g.goTo).toHaveBeenCalledWith(A);
  });

  it('waits for a position before it offers the nearest ones', async () => {
    const g = going();
    await show(g, { hasPosition: false });
    expect(screen.getByText('Waiting for your location to find these.')).toBeTruthy();
    await press('Nearest hospital');
    expect(g.goToNearest).not.toHaveBeenCalled();
  });

  it('says how far the chosen place is by road', async () => {
    await show(going({ destination: A, route: wayTo(A) }));
    expect(screen.getByText('Going to City Park')).toBeTruthy();
    expect(screen.getByText('1.5 km by road')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Clear route' })).toBeTruthy();
  });

  it('leaves only the search and its results while typing', async () => {
    await show(going({ places: [A] }), { typing: true });
    expect(screen.queryByText('Where to?')).toBeNull();
    expect(screen.getByLabelText('Search a place')).toBeTruthy();
    expect(screen.getByText('City Park')).toBeTruthy();
  });
});

describe('Corridor', () => {
  const corridor = (change = {}) =>
    ({ id: null, to: '', plan: null, signals: [], progress: 0, next: null, busy: false, open: jest.fn(), end: jest.fn(), ...change }) as React.ComponentProps<
      typeof CorridorSetup
    >['corridor'];

  it('tells a vehicle without authorization why, and offers nothing to press', async () => {
    await render(<CorridorSetup authorized={false} corridor={corridor()} destination={A} onChoose={jest.fn()} />);
    expect(screen.getByText('Not authorized')).toBeTruthy();
    expect(screen.getByText(/an administrator has authorized/)).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('asks for a destination before it can start', async () => {
    const c = corridor();
    const onChoose = jest.fn();
    await render(<CorridorSetup authorized corridor={c} destination={null} onChoose={onChoose} />);
    await press('Start green corridor');
    expect(c.open).not.toHaveBeenCalled();
    await press('Choose a destination');
    expect(onChoose).toHaveBeenCalled();
  });

  it('lists the junctions with how far each is and its state in words', async () => {
    const signals = [
      { id: 1, seq: 1, lat: 0, lng: 0, along_m: 120, state: 'PASSED' },
      { id: 2, seq: 2, lat: 0, lng: 0, along_m: 620, state: 'PREEMPT' },
    ];
    await render(
      <CorridorSetup authorized corridor={corridor({ id: 'c1', signals, progress: 200 })} destination={A} onChoose={jest.fn()} />,
    );
    expect(screen.getByLabelText('Junction 1, passed')).toBeTruthy();
    expect(screen.getByLabelText('Junction 2, clearing, 420 m')).toBeTruthy();
    expect(screen.getByText(/does not control traffic lights/)).toBeTruthy();
    // First, so it is on screen without pulling the panel up.
    const order = screen.getAllByLabelText(/^(End green corridor|Junction)/).map((e) => e.props.accessibilityLabel);
    expect(order[0]).toBe('End green corridor');
  });
});

describe('Around me', () => {
  const near = { ref: 'a', lat: 12.9716, lng: 77.59, speed: 36, heading: 0, vehicle_type: 'AMBULANCE', is_emergency: true, warned: true };

  it('names each vehicle and says when it is giving way', async () => {
    await render(
      <AroundMe here={HERE} heading={0} neighbours={[{ ...near, seenAt: Date.now() }]} mode="map" onMode={jest.fn()} />,
    );
    expect(screen.getByText('Ambulance, giving way')).toBeTruthy();
    expect(screen.getByText(/^1\d\d m ahead at 36 km\/h$/)).toBeTruthy();
    expect(screen.getByText(/Only vehicles running SUTRA/)).toBeTruthy();
  });
});

describe('Settings', () => {
  const Current = () => <>{useTheme().theme.name === 'night' ? <Settings {...props} /> : <Settings {...props} />}</>;
  const props = { authorized: false, destination: null, busy: false, typing: false, onSet: jest.fn() };

  it('changes the colours', async () => {
    await render(
      <ThemeProvider>
        <Current />
      </ThemeProvider>,
    );
    await act(async () => {});
    await fireEvent.press(screen.getByRole('radio', { name: 'Night' }));
    expect(screen.getByRole('radio', { name: 'Night' }).props.accessibilityState.checked).toBe(true);
  });

  it('starts from the chosen destination and passes on what was typed', async () => {
    await render(<Settings {...props} destination={A} />);
    expect(screen.getByLabelText('Latitude').props.value).toBe('12.98');
    await fireEvent.changeText(screen.getByLabelText('Latitude'), '12.5');
    await press('Set destination');
    expect(props.onSet).toHaveBeenCalledWith('12.5', '77.6');
  });

  it('leaves only the coordinates while typing', async () => {
    await render(<Settings {...props} typing />);
    expect(screen.queryByRole('radio')).toBeNull();
    expect(screen.getByLabelText('Longitude')).toBeTruthy();
  });
});
