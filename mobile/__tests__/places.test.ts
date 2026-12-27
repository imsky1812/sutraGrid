// Finding the nearest emergency service.
//
// The chips this serves were hardcoded Bengaluru coordinates, so a driver in
// Delhi who tapped "police" was routed 2,000 km. The cases that matter are the
// ones where a provider is unhelpful: the app must then say so, or try the
// other route to the data, never fall back to a guess.

const mockInvoke = jest.fn();

jest.mock('../src/supabase', () => ({
  supabase: { functions: { invoke: (...a: unknown[]) => mockInvoke(...a) } },
}));

import { describePoint, findNearestFromDevice, findNearestServices, searchPlaces } from '../src/places';

const DELHI = { latitude: 28.6139, longitude: 77.209 };

const place = (name: string, latitude: number, longitude: number, distanceMeters: number) => ({
  name,
  latitude,
  longitude,
  distanceMeters,
});

const overpassOk = (elements: unknown[]) =>
  jest.fn().mockResolvedValue({
    ok: true,
    json: async () => ({ elements }),
  } as unknown as Response);

const feature = (name: string, latitude: number, longitude: number, more = {}) => ({
  geometry: { coordinates: [longitude, latitude] },
  properties: { name, ...more },
});

/** The internet as the phone sees it: what each host answers. */
const internet = (hosts: Record<string, unknown>) =>
  jest.fn().mockImplementation(async (url: string) => {
    const host = Object.keys(hosts).find((h) => url.includes(h));
    if (!host) throw new Error('refused');
    return { ok: true, json: async () => hosts[host] };
  });

const serverDown = () => mockInvoke.mockResolvedValue({ data: null, error: { message: 'Function returned 502' } });

beforeEach(() => jest.clearAllMocks());

test('returns what the function found, without touching the network itself', async () => {
  const found = [place('AIIMS', 28.5672, 77.21, 5200)];
  mockInvoke.mockResolvedValue({ data: { places: found, source: 'overpass' }, error: null });
  const fetchImpl = jest.fn();

  await expect(findNearestServices('hospital', DELHI, fetchImpl as never)).resolves.toEqual(found);
  expect(mockInvoke).toHaveBeenCalledWith('nearby', { body: { kind: 'hospital', near: DELHI } });
  expect(fetchImpl).not.toHaveBeenCalled();
});

// Measured against the live project: from the Edge runtime overpass-api.de
// answers 406 and Nominatim 403, while the same query from an ordinary network
// returns 200. Without this retry the chips simply do not work.
test('retries from the phone when the function comes back empty', async () => {
  mockInvoke.mockResolvedValue({ data: { places: [] }, error: null });
  const fetchImpl = overpassOk([
    { type: 'node', lat: 28.62, lon: 77.21, tags: { name: 'Connaught Place Police Station' } },
  ]);

  const places = await findNearestServices('police', DELHI, fetchImpl as never);
  expect(places[0].name).toBe('Connaught Place Police Station');
});

test('retries from the phone when the function itself failed', async () => {
  mockInvoke.mockResolvedValue({ data: null, error: { message: 'Function returned 502' } });
  const fetchImpl = overpassOk([{ type: 'node', lat: 28.62, lon: 77.21, tags: { name: 'Fire HQ' } }]);

  const places = await findNearestServices('fire', DELHI, fetchImpl as never);
  expect(places[0].name).toBe('Fire HQ');
});

test('surfaces the failure when both routes fail', async () => {
  mockInvoke.mockResolvedValue({ data: null, error: { message: 'Function returned 502' } });
  const fetchImpl = jest.fn().mockRejectedValue(new Error('offline'));

  await expect(findNearestServices('fire', DELHI, fetchImpl as never)).rejects.toThrow(/Check your connection/);
});

describe('from the device', () => {
  test('sorts by distance and reads a building through its centre', async () => {
    const fetchImpl = overpassOk([
      { type: 'node', lat: 28.70, lon: 77.209, tags: { name: 'Far' } },
      { type: 'way', center: { lat: 28.62, lon: 77.209 }, tags: { name: 'Near' } },
    ]);

    const places = await findNearestFromDevice('hospital', DELHI, fetchImpl as never);
    expect(places?.map((p) => p.name)).toEqual(['Near', 'Far']);
    expect(places?.[0].distanceMeters).toBeLessThan(1000);
  });

  test('names an unnamed one after what it is', async () => {
    const fetchImpl = overpassOk([{ type: 'node', lat: 28.62, lon: 77.21, tags: {} }]);
    const places = await findNearestFromDevice('police', DELHI, fetchImpl as never);
    expect(places?.[0].name).toBe('Police station');
  });

  test('widens the search when nothing is close by', async () => {
    const radii: number[] = [];
    const fetchImpl = jest.fn().mockImplementation((_url: string, init: { body: string }) => {
      radii.push(Number(/around%3A(\d+)/.exec(init.body)![1]));
      return Promise.resolve({
        ok: true,
        json: async () => ({
          elements: radii.length === 3 ? [{ type: 'node', lat: 28.9, lon: 77.3, tags: {} }] : [],
        }),
      } as unknown as Response);
    });

    const places = await findNearestFromDevice('hospital', DELHI, fetchImpl as never);
    expect(radii).toEqual([5000, 15000, 40000]);
    expect(places).toHaveLength(1);
  });

  // An empty answer from a working server is an answer; a refusal is not.
  test('tells a genuine empty area apart from a refusal', async () => {
    const empty = overpassOk([]);
    await expect(findNearestFromDevice('fire', DELHI, empty as never)).resolves.toEqual([]);

    const refused = jest.fn().mockResolvedValue({ ok: false, status: 406 } as unknown as Response);
    await expect(findNearestFromDevice('fire', DELHI, refused as never)).resolves.toBeNull();
  });

  test('identifies itself, because overpass-api.de refuses callers that do not', async () => {
    const fetchImpl = overpassOk([{ type: 'node', lat: 28.62, lon: 77.21, tags: {} }]);
    await findNearestFromDevice('hospital', DELHI, fetchImpl as never);

    const init = fetchImpl.mock.calls[0][1] as { headers: Record<string, string> };
    expect(init.headers.Accept).toBe('application/json');
    expect(init.headers['User-Agent']).toMatch(/SUTRA/);
  });
});

// 24 December: Photon refused the server's connections, Nominatim answered it
// 403 and Overpass was full, so every lookup in the app failed. Photon still
// answered an ordinary connection.
describe('when the server cannot look places up', () => {
  test('the phone finds the nearest one itself, nearest first', async () => {
    serverDown();
    const web = internet({
      'photon.komoot.io': { features: [feature('Far', 28.7, 77.209), feature('Near', 28.62, 77.209)] },
    });
    const places = await findNearestServices('hospital', DELHI, web as never);
    expect(places.map((p) => p.name)).toEqual(['Near', 'Far']);
    const [url, init] = web.mock.calls[0];
    expect(url).toContain('include=osm.amenity.hospital');
    // Photon refuses callers that do not say who they are.
    expect(init.headers['User-Agent']).toMatch(/SUTRA/);
  });

  test('the phone widens its search', async () => {
    serverDown();
    let asked = 0;
    const web = jest.fn().mockImplementation(async () => ({
      ok: true,
      json: async () => ({ features: ++asked === 3 ? [feature('', 28.9, 77.3)] : [] }),
    }));
    const places = await findNearestServices('fire', DELHI, web as never);
    expect(places.map((p) => p.name)).toEqual(['Fire station']);
  });

  test('the phone searches by name itself', async () => {
    serverDown();
    const web = internet({
      'photon.komoot.io': {
        features: [feature('Connaught Place', 28.63, 77.22, { city: 'New Delhi', state: 'Delhi' })],
      },
    });
    await expect(searchPlaces('Connaught Place', DELHI, web as never)).resolves.toEqual([
      { name: 'Connaught Place, New Delhi, Delhi', latitude: 28.63, longitude: 77.22 },
    ]);
    expect(web.mock.calls[0][0]).toContain('q=Connaught%20Place');
    expect(web.mock.calls[0][0]).toContain('lat=28.6139');
  });

  test('a second map search is asked when the first is down', async () => {
    serverDown();
    const web = internet({
      'nominatim.openstreetmap.org': [{ display_name: 'India Gate, New Delhi', lat: '28.6129', lon: '77.2295' }],
    });
    const places = await searchPlaces('India Gate', DELHI, web as never);
    expect(places).toEqual([{ name: 'India Gate, New Delhi', latitude: 28.6129, longitude: 77.2295 }]);
  });

  test('a held point still gets its name', async () => {
    serverDown();
    const web = internet({ 'photon.komoot.io/reverse': { features: [feature('City Park', 28.61, 77.2)] } });
    await expect(describePoint(28.61, 77.2, web as never)).resolves.toBe('City Park');
  });

  test('a search that reaches nobody says what to do', async () => {
    serverDown();
    await expect(searchPlaces('India Gate', DELHI, internet({}) as never)).rejects.toThrow(/Check your connection/);
  });
});

// The server took up to 40 seconds to give up, with a driver waiting.
describe('a slow server', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  test('is not waited for beyond 3 seconds', async () => {
    mockInvoke.mockReturnValue(new Promise(() => {}));
    const web = internet({ 'photon.komoot.io': { features: [feature('Near', 28.62, 77.209)] } });
    const looking = findNearestServices('police', DELHI, web as never);
    await jest.advanceTimersByTimeAsync(2900);
    expect(web).not.toHaveBeenCalled();
    await jest.advanceTimersByTimeAsync(200);
    expect((await looking)[0].name).toBe('Near');
  });

  test('is still used when it answers and the phone cannot', async () => {
    let answer: (v: unknown) => void = () => {};
    mockInvoke.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    const looking = findNearestServices('police', DELHI, internet({}) as never);
    await jest.advanceTimersByTimeAsync(5000);
    answer({ data: { places: [place('Thana', 28.62, 77.21, 700)] }, error: null });
    expect((await looking)[0].name).toBe('Thana');
  });
});
