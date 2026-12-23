// What the console decides to show, apart from how it draws it: which vehicles
// need attention, how the fleet is grouped, how events read, and the week strip.

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import { countFilters, groupFleet, isStale, motionOf } from '../../admin-dashboard/js/fleet.js';
import { buildAttention } from '../../admin-dashboard/js/attention.js';
import { corridorProgress, describeEvent, describeViolation } from '../../admin-dashboard/js/describe.js';
import { weekStrip } from '../../admin-dashboard/js/week.js';
import { parseRoute, vehicleHref } from '../../admin-dashboard/js/router.js';

const NOW = new Date(2026, 11, 23, 15, 0, 0).getTime();
const ago = (ms) => new Date(NOW - ms).toISOString();
const MIN = 60_000;

const entry = (id, { speed = 0, seen = 2_000, plate = id, driver = 'A Driver', emergency = false } = {}) => ({
  id,
  position: { vehicle_id: id, lat: 28.6, lng: 77.2, speed, updated_at: ago(seen) },
  vehicle: { vehicle_number: plate, driver_name: driver, vehicle_type: 'NORMAL', is_emergency_authorized: emergency },
});
const event = (vehicle_id, kind, age, detail = {}) => ({ vehicle_id, kind, occurred_at: ago(age), detail });
const attention = (given) =>
  buildAttention({ entries: [], corridors: [], events: [], speedLimit: 80, now: NOW, ...given });
const ids = (rows) => rows.map((e) => e.id);

describe('live or not', () => {
  test('a fix older than 30 seconds is offline', () => {
    assert.equal(isStale({ updated_at: ago(29_000) }, NOW), false);
    assert.equal(isStale({ updated_at: ago(31_000) }, NOW), true);
  });

  // NaN compares false with everything, so a bad timestamp used to read as live.
  test('a missing or garbled time is offline, never live', () => {
    assert.equal(isStale({ updated_at: null }, NOW), true);
    assert.equal(isStale({ updated_at: 'not a time' }, NOW), true);
    assert.equal(isStale(undefined, NOW), true);
  });

  test('an offline vehicle is quiet, whatever speed it last reported', () => {
    assert.equal(motionOf({ speed: 60, updated_at: ago(MIN) }, NOW), 'quiet');
    assert.equal(motionOf({ speed: 60, updated_at: ago(0) }, NOW), 'moving');
    assert.equal(motionOf({ speed: 0.6, updated_at: ago(0) }, NOW), 'stopped');
  });
});

describe('grouping the fleet', () => {
  const fleet = [
    entry('b', { speed: 30, plate: 'DL 2' }),
    entry('a', { speed: 95, plate: 'DL 1' }),
    entry('c', { plate: 'DL 3', driver: 'Meera Joshi', emergency: true }),
    entry('d', { speed: 120, seen: 5 * MIN, plate: 'DL 4' }),
  ];
  const group = (options) => groupFleet(fleet, { filter: 'all', sort: 'plate', query: '', speedLimit: 80, now: NOW, ...options });

  test('moving, stopped and quiet, by plate', () => {
    const g = group();
    assert.deepEqual([ids(g.moving), ids(g.stopped), ids(g.quiet)], [['a', 'b'], ['c'], ['d']]);
  });

  test('by speed, fastest first', () => {
    assert.deepEqual(ids(group({ sort: 'speed' }).moving), ['a', 'b']);
  });

  test('speeding means now: an offline vehicle is not speeding', () => {
    const g = group({ filter: 'speeding' });
    assert.deepEqual([ids(g.moving), ids(g.quiet)], [['a'], []]);
    assert.deepEqual(countFilters(fleet, { speedLimit: 80, now: NOW }), { all: 4, emergency: 1, speeding: 1 });
  });

  test('search matches plate or driver, ignoring case and spacing in the plate', () => {
    assert.deepEqual(ids(group({ query: 'meera' }).stopped), ['c']);
    assert.deepEqual(ids(group({ query: 'dl2' }).moving), ['b']);
  });

  test('a vehicle whose details have not loaded is still listed', () => {
    const g = groupFleet([{ ...entry('x', { speed: 20 }), vehicle: null }], { filter: 'all', sort: 'plate', query: '', speedLimit: 80, now: NOW });
    assert.deepEqual(ids(g.moving), ['x']);
  });
});

describe('needs attention', () => {
  test('nothing wrong, nothing shown', () => {
    assert.deepEqual(attention({ entries: [entry('a', { speed: 40 })] }), []);
  });

  test('corridor, then collision warning, then speeding, then rule breaks', () => {
    const items = attention({
      entries: [entry('breaks'), entry('fast', { speed: 96 }), entry('near'), entry('amb', { speed: 70, emergency: true })],
      corridors: [{ id: 7, vehicle_id: 'amb' }],
      events: [event('near', 'CONFLICT', MIN), event('breaks', 'HARSH_BRAKE', 4 * MIN)],
    });
    assert.deepEqual(items.map((i) => [i.vehicleId, i.kind]), [
      ['amb', 'corridor'], ['near', 'conflict'], ['fast', 'speeding'], ['breaks', 'breaks'],
    ]);
    assert.equal(items[0].corridorId, 7);
  });

  test('one card a vehicle: speeding with earlier rule breaks is not listed twice', () => {
    const items = attention({
      entries: [entry('a', { speed: 96 })],
      events: [event('a', 'OVERSPEED', MIN), event('a', 'HARSH_BRAKE', 5 * MIN)],
    });
    assert.equal(items.length, 1);
    assert.equal(items[0].kind, 'speeding');
    assert.equal(items[0].events.length, 2);
  });

  test('an ambulance on its corridor is not reported for speeding', () => {
    const items = attention({ entries: [entry('amb', { speed: 104, emergency: true })], corridors: [{ id: 1, vehicle_id: 'amb' }] });
    assert.deepEqual(items.map((i) => i.kind), ['corridor']);
  });

  test('a corridor is shown even when its vehicle is not reporting', () => {
    const items = attention({ corridors: [{ id: 1, vehicle_id: 'gone' }] });
    assert.deepEqual(items.map((i) => i.vehicleId), ['gone']);
  });

  test('old news drops off, and zone crossings never appear', () => {
    const items = attention({
      entries: [entry('a'), entry('b'), entry('c')],
      events: [event('a', 'CONFLICT', 3 * MIN), event('b', 'OVERSPEED', 11 * MIN), event('c', 'ZONE_ENTER', MIN)],
    });
    assert.deepEqual(items, []);
  });

  test('an offline vehicle is not speeding now', () => {
    assert.deepEqual(attention({ entries: [entry('a', { speed: 120, seen: 5 * MIN })] }), []);
  });
});

describe('wording', () => {
  test('a rule break says by how much, and for how long', () => {
    const v = describeViolation({
      kind: 'OVERSPEED', speed: 96, speed_limit: 80, lat: 28.61, lng: 77.2,
      occurred_at: ago(5 * MIN), cleared_at: ago(5 * MIN - 42_000), detail: null,
    });
    assert.equal(v.headline, 'Speeding, 96 km/h');
    assert.equal(v.why, '16 km/h over the 80 limit for 42s');
  });

  test('an event of a kind this console does not know still shows', () => {
    const e = describeEvent({ kind: 'SOMETHING_NEW', detail: null });
    assert.deepEqual(e, { title: 'Something new', detail: '', tone: 'plain' });
  });

  test('an event without its detail does not say undefined', () => {
    ['ZONE_ENTER', 'ZONE_EXIT', 'OVERSPEED', 'HARSH_BRAKE', 'WRONG_WAY', 'CONFLICT', 'CORRIDOR_START', 'CORRIDOR_END']
      .forEach((kind) => {
        const e = describeEvent({ kind, detail: null });
        assert.doesNotMatch(`${e.title} ${e.detail}`, /undefined|null|NaN/, kind);
      });
  });

  test('corridor progress counts junctions and names the next', () => {
    const p = corridorProgress([{ seq: 2, state: 'GREEN' }, { seq: 1, state: 'PASSED' }, { seq: 3, state: 'WAITING' }]);
    assert.deepEqual([p.total, p.cleared, p.next.seq], [3, 1, 2]);
    assert.deepEqual(corridorProgress([]), { total: 0, cleared: 0, next: null, ordered: [] });
  });
});

describe('the week strip', () => {
  const at = (day, hour) => new Date(2026, 11, day, hour, 0, 0).toISOString();

  test('today first, a trip placed by time of day', () => {
    const strip = weekStrip([{ started_at: at(23, 6), ended_at: at(23, 12) }], [{ occurred_at: at(23, 9) }], { days: 7, now: NOW });
    assert.equal(strip.length, 7);
    assert.equal(strip[0].date.getDate(), 23);
    assert.deepEqual([strip[0].blocks[0].from, strip[0].blocks[0].to], [0.25, 0.5]);
    assert.deepEqual(strip[0].marks, [0.375]);
  });

  test('a trip across midnight is on both days', () => {
    const strip = weekStrip([{ started_at: at(21, 23), ended_at: at(22, 1) }], [], { days: 7, now: NOW });
    const on = (d) => strip.find((row) => row.date.getDate() === d).blocks;
    assert.equal(on(21).length, 1);
    assert.equal(on(21)[0].to, 1);
    assert.equal(on(22)[0].from, 0);
    assert.equal(on(20).length, 0);
  });
});

describe('the address', () => {
  test('a vehicle link survives the round trip', () => {
    assert.deepEqual(parseRoute(vehicleHref('a/b c')), { name: 'vehicle', id: 'a/b c' });
    assert.deepEqual(parseRoute('#/zones'), { name: 'zones', id: null });
    assert.deepEqual(parseRoute('#/access'), { name: 'access' });
  });

  // Auth links put their tokens in the hash, and must not be read as a page.
  test('anything else is the live map', () => {
    ['', undefined, '#', '#/', '#access_token=abc&type=recovery', '#/vehicle', '#/vehicle/%E0%A4%A', '#/nowhere', '#/access/1']
      .forEach((hash) => assert.deepEqual(parseRoute(hash), { name: 'home' }, String(hash)));
  });
});
