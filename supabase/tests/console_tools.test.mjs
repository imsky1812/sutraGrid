// The console's smaller tools, each without a browser: a zone's outline, the
// activity list, the weekly report, reading every page, and the second press.

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import { secondPress } from '../../admin-dashboard/console-math.js';
import { fetchAll } from '../../admin-dashboard/js/pages.js';
import { edgesCross, insertAt } from '../../admin-dashboard/js/outline.js';
import { keepsEntry, vehiclesMatching } from '../../admin-dashboard/js/activity.js';
import { eventEntry } from '../../admin-dashboard/js/describe.js';
import { toCsv, weekRows } from '../../admin-dashboard/js/report.js';

const at = (...pairs) => pairs.map(([lat, lng]) => ({ lat: 28.6 + lat / 1000, lng: 77.2 + lng / 1000 }));
const SQUARE = at([0, 0], [0, 4], [4, 4], [4, 0]);

describe('a zone outline', () => {
  test('a plain shape is fine, bent inwards or not', () => {
    assert.equal(edgesCross(SQUARE), false);
    assert.equal(edgesCross(at([0, 0], [0, 4], [4, 4], [1, 2])), false);
    assert.equal(edgesCross(at([0, 0], [0, 4], [4, 4])), false);
  });

  test('a bow tie crosses itself', () => assert.equal(edgesCross(at([0, 0], [4, 4], [0, 4], [4, 0])), true));
  test('so does a shape whose closing edge cuts another', () =>
    assert.equal(edgesCross(at([0, 0], [0, 4], [4, 4], [4, 2], [-2, 2])), true));
  test('and a corner resting on another edge', () =>
    assert.equal(edgesCross(at([0, 0], [0, 4], [4, 4], [0, 2], [4, 0])), true));

  test('a new corner goes into the edge it was placed nearest', () => {
    const [p] = at([2, 4.2]);
    assert.equal(insertAt(SQUARE, p), 2);
    assert.equal(insertAt(SQUARE, at([2, -0.2])[0]), 4); // the closing edge
  });
});

describe('a second press', () => {
  test('confirms within four seconds, and not after', () => {
    const p = secondPress();
    assert.deepEqual([p.press(0), p.press(1500), p.press(2500)], [false, true, false]);
    assert.equal(p.press(9000), false);
  });
  test('a double-click is one press', () => {
    const p = secondPress();
    assert.deepEqual([p.press(0), p.press(150), p.press(1200)], [false, false, true]);
  });
  test('can be called off', () => {
    const p = secondPress();
    p.press(0);
    p.reset();
    assert.equal(p.press(1500), false);
  });
});

describe('reading every page', () => {
  // As the server does: never more than 1,000 rows, whatever is asked for.
  const table = (n) => () => ({
    range: async (from, to) => ({ data: Array.from({ length: Math.max(0, Math.min(n, to + 1, from + 1000) - from) }, (_, i) => from + i), error: null }),
  });
  test('more than one page', async () => assert.equal((await fetchAll(table(3500))).length, 3500));
  test('stops at the most it may read', async () => assert.equal((await fetchAll(table(9000), 2000)).length, 2000));
  test('an error is not a short answer', () =>
    assert.rejects(fetchAll(() => ({ range: async () => ({ data: null, error: { message: 'no' } }) })), /no/));
});

describe('the activity list', () => {
  const vehicles = new Map([
    ['v1', { id: 'v1', vehicle_number: 'DL 01 AB 1234', driver_name: 'Meera Joshi' }],
    ['v2', { id: 'v2', vehicle_number: 'UP 14 CD 5678', driver_name: 'Arjun Das' }],
  ]);
  const row = (kind, vehicle_id = 'v1') => eventEntry({ id: 5, kind, vehicle_id, occurred_at: '2026-12-23T09:00:00Z', detail: null });
  const keeps = (entry, query = '', group = 'all') => keepsEntry(entry, { query, group }, vehicles);

  test('by plate or driver, ignoring case and spacing', () => {
    assert.deepEqual(vehiclesMatching('dl01', vehicles), ['v1']);
    assert.deepEqual(vehiclesMatching('ARJUN', vehicles), ['v2']);
    assert.equal(keeps(row('CONFLICT'), 'meera'), true);
    assert.equal(keeps(row('CONFLICT', 'v2'), 'meera'), false);
  });
  test('by kind', () => {
    assert.deepEqual(['OVERSPEED', 'CONFLICT', 'ZONE_ENTER', 'CORRIDOR_END'].map((k) => keeps(row(k), '', 'breaks')), [true, true, false, false]);
    assert.equal(keeps(row('ZONE_EXIT'), '', 'zones'), true);
    assert.equal(keeps(row('CORRIDOR_START'), '', 'corridors'), true);
  });
  test('an entry that is not from the events table shows only when nothing is chosen', () => {
    const offline = { key: 'local-1', title: 'Offline', vehicleId: 'v1', at: 0 };
    assert.deepEqual([keeps(offline), keeps(offline, 'dl 01'), keeps(offline, '', 'breaks')], [true, true, false]);
    assert.equal(keeps({ key: 'local-2', title: 'Zone added', vehicleId: null, at: 0 }, 'dl'), false);
  });
});

describe('the weekly report', () => {
  const vehicles = [
    { id: 'v1', vehicle_number: 'DL 01 AB 1234', driver_name: 'Meera "M" Joshi' },
    { id: 'v2', vehicle_number: 'UP 14 CD 5678', driver_name: '=HYPERLINK("http://bad.example","x")' },
  ];
  const trips = new Map([['v1', [
    { started_at: '2026-12-22T08:00:00Z', ended_at: '2026-12-22T09:30:00Z', distance_m: 40_000, top_speed: 82.4 },
    { started_at: '2026-12-22T12:00:00Z', ended_at: '2026-12-22T12:30:00Z', distance_m: 10_000, top_speed: 61 },
  ]]]);
  const breaks = [
    { vehicle_id: 'v1', kind: 'SPEEDING' }, { vehicle_id: 'v1', kind: 'SPEEDING' }, { vehicle_id: 'v1', kind: 'HARSH_BRAKE' },
  ];
  const [head, first, second, total] = weekRows(vehicles, trips, breaks);

  test('one line a vehicle, and one for the fleet', () => {
    assert.deepEqual(head, ['Vehicle', 'Driver', 'Trips', 'Distance (km)', 'Driving (hours)', 'Top speed (km/h)',
      'Speeding', 'Harsh braking', 'Wrong way', 'Rule breaks per 100 km']);
    assert.deepEqual(first.slice(2), [2, 50, 2, 82, 2, 1, 0, 6]);
    assert.deepEqual(total, ['Whole fleet', '', 2, 50, 2, 82, 2, 1, 0, 6]);
  });
  test('a vehicle that did not drive is listed, with no rate made up for it', () =>
    assert.deepEqual(second.slice(2), [0, 0, 0, 0, 0, 0, 0, '']));

  // Drivers type their own names, and a spreadsheet runs a cell starting with =.
  test('a name cannot become a formula, and quotes survive', () => {
    const csv = toCsv([head, first, second]);
    assert.match(csv, /"Meera ""M"" Joshi"/);
    assert.match(csv, /"'=HYPERLINK\(""http/);
    ['+1', '-1', '@x', '\tx'].forEach((name) => assert.ok(toCsv([[name]]).includes(`'${name}`), name));
    assert.ok(toCsv([[-5]]).endsWith('-5\r\n'), 'a number stays a number');
  });
});
