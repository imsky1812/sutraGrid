// The public demo: a made-up fleet behind the same calls the console makes.
// What matters most is that it cannot reach anything real.

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createDemo, inside } from '../../admin-dashboard/demo.js';

const NOW = new Date(2026, 9, 16, 15, 0, 0).getTime();
const demo = () => createDemo({ now: NOW });
const rows = async (q) => (await q).data;
const flush = () => new Promise((r) => setTimeout(r));

describe('isolation', () => {
  test('makes no request, and names no backend', async () => {
    const real = globalThis.fetch;
    let calls = 0;
    globalThis.fetch = () => { calls++; throw new Error('the demo must not fetch'); };
    try {
      const d = demo();
      d.advance(120);
      await d.client.from('vehicles').select('*');
    } finally {
      globalThis.fetch = real;
    }
    assert.equal(calls, 0);
    const source = readFileSync(new URL('../../admin-dashboard/demo.js', import.meta.url), 'utf8');
    assert.doesNotMatch(source, /supabase\.co|SUTRA_CONFIG|https?:|WebSocket|localStorage/);
  });

  test('every plate uses an RTO code that is never issued', async () => {
    const vehicles = await rows(demo().client.from('vehicles').select('*'));
    assert.ok(vehicles.length >= 8);
    vehicles.forEach((v) => assert.match(v.vehicle_number, /^DL 00 /));
  });

  test('what one visitor changes, another does not see', async () => {
    const a = demo().client;
    await a.from('zones').delete().eq('id', (await rows(a.from('zones').select('*')))[0].id);
    assert.equal((await rows(a.from('zones').select('*'))).length, 2);
    assert.equal((await rows(demo().client.from('zones').select('*'))).length, 3);
  });
});

describe('the fleet', () => {
  test('moves along roads at believable speeds, with one vehicle offline', async () => {
    const d = demo();
    const before = await rows(d.client.from('vehicle_positions').select('*'));
    d.advance(60);
    const after = await rows(d.client.from('vehicle_positions').select('*'));
    const moved = after.filter((p, i) => p.lat !== before[i].lat || p.lng !== before[i].lng);
    assert.ok(moved.length >= 6, `${moved.length} moved`);
    after.forEach((p) => assert.ok(p.speed >= 0 && p.speed < 110, `${p.speed}`));
    const offline = after.filter((p) => d.now() - Date.parse(p.updated_at) > 30_000);
    assert.equal(offline.length, 1);
  });

  test('a trip replays the points it was totalled from', async () => {
    const { client } = demo();
    for (const v of await rows(client.from('vehicles').select('*'))) {
      const trips = await rows(client.rpc('vehicle_trips', { p_vehicle_id: v.id, p_days: 7 }));
      const trip = trips[1];
      if (!trip) continue;
      const points = [];
      for (let from = 0; ; from += 1000) {
        const page = await rows(client.from('position_history').select('*').eq('vehicle_id', v.id)
          .gte('recorded_at', trip.started_at).lte('recorded_at', trip.ended_at)
          .order('recorded_at', { ascending: true }).range(from, from + 999));
        points.push(...page);
        if (page.length < 1000) break;
      }
      assert.equal(points.length, trip.points);
      assert.equal(Math.max(...points.map((p) => p.speed)), trip.top_speed);
      const broken = await rows(client.from('violations').select('*').eq('vehicle_id', v.id)
        .gte('occurred_at', trip.started_at).lte('occurred_at', trip.ended_at));
      assert.equal(broken.length, trip.violations);
    }
  });
});

// The console trusts the database about speeding, so the demo has to record it
// the way the database does or it would hide a mistake in the console.
describe('speeding, recorded as the database records it', () => {
  test('one break at a time, opened over the limit and closed once slower', async () => {
    const d = demo();
    let opened = 0;
    let closed = 0;
    for (let i = 0; i < 90; i++) {
      d.advance(20);
      const open = await rows(d.client.from('violations').select('*').eq('kind', 'SPEEDING').is('cleared_at', null));
      const at = new Map((await rows(d.client.from('vehicle_positions').select('*'))).map((p) => [p.vehicle_id, p]));
      assert.equal(new Set(open.map((v) => v.vehicle_id)).size, open.length);
      open.forEach((v) => assert.ok(at.get(v.vehicle_id).speed >= v.speed_limit - 5, `${at.get(v.vehicle_id).speed} under ${v.speed_limit}`));
      opened += open.length;
    }
    const since = new Date(NOW).toISOString();
    closed = (await rows(d.client.from('violations').select('*').gte('occurred_at', since))).filter((v) => v.kind === 'SPEEDING' && v.cleared_at).length;
    assert.ok(opened > 0 && closed > 0, `${opened} open, ${closed} closed`);
    const kinds = new Set((await rows(d.client.from('violations').select('*'))).map((v) => v.kind));
    assert.deepEqual([...kinds].filter((k) => !['SPEEDING', 'HARSH_BRAKE', 'WRONG_WAY'].includes(k)), []);
  });
});

describe('what a visitor can try', () => {
  test('marking a vehicle handled is kept, told to every console, and can be undone', async () => {
    const d = demo();
    const heard = [];
    d.client.channel('x').on('postgres_changes', { event: '*', table: 'attention_handled' }, (p) => heard.push(p)).subscribe(() => {});
    const table = () => d.client.from('attention_handled');
    await table().upsert({ vehicle_id: 'demo-04', up_to: new Date(NOW).toISOString() });
    await table().upsert({ vehicle_id: 'demo-04', up_to: new Date(NOW + 1000).toISOString() });
    assert.equal((await rows(table().select('*'))).length, 1);
    await table().delete().eq('vehicle_id', 'demo-04');
    await flush();
    assert.deepEqual(heard.map((p) => p.eventType), ['INSERT', 'UPDATE', 'DELETE']);
    assert.equal(heard[2].old.vehicle_id, 'demo-04');
  });

  test('an alert is received by a live vehicle and not by the offline one', async () => {
    const d = demo();
    const heard = [];
    d.client.channel('x').on('postgres_changes', { event: 'INSERT', table: 'alert_receipts' }, (p) => heard.push(p.new)).subscribe(() => {});
    const { data: alert } = await d.client.from('alerts')
      .insert({ created_by: 'demo-operator', vehicle_id: null, category: 'MESSAGE', severity: 'INFO', message: 'Hello' })
      .select('*').single();
    d.advance(6);
    await flush();
    const got = heard.filter((r) => r.alert_id === alert.id);
    assert.equal(got.length, 10);
  });

  test('a zone drawn over a vehicle reports it entering', async () => {
    const d = demo();
    const p = (await rows(d.client.from('vehicle_positions').select('*')))[3];
    const polygon = [[p.lat - 0.01, p.lng - 0.01], [p.lat - 0.01, p.lng + 0.01], [p.lat + 0.01, p.lng + 0.01], [p.lat + 0.01, p.lng - 0.01]];
    assert.ok(inside(polygon, p.lat, p.lng));
    await d.client.from('zones').insert({ name: 'Mine', kind: 'CUSTOM', polygon, alert_message: null, speed_limit_kmh: null });
    d.advance(2);
    const events = await rows(d.client.from('events').select('*'));
    assert.ok(events.some((e) => e.kind === 'ZONE_ENTER' && e.detail.zone === 'Mine' && e.vehicle_id === p.vehicle_id));
  });

  test('a corridor is open on arrival, clears junctions, ends and comes round again', async () => {
    const d = demo();
    const active = () => rows(d.client.from('corridors').select('*').eq('status', 'ACTIVE'));
    const [c] = await active();
    assert.ok(c);
    d.advance(200);
    const signals = await rows(d.client.from('corridor_signals').select('*').eq('corridor_id', c.id));
    assert.ok(signals.some((s) => s.state === 'PASSED') && signals.some((s) => s.state === 'WAITING'));
    d.advance(3600);
    const all = await rows(d.client.from('corridors').select('*'));
    assert.ok(all.length >= 2);
    assert.ok(all.filter((x) => x.status === 'ACTIVE').length <= 1);
  });

  test('revoking authorization closes the corridor', async () => {
    const d = demo();
    const [c] = await rows(d.client.from('corridors').select('*').eq('status', 'ACTIVE'));
    await d.client.rpc('set_emergency_authorization', { p_vehicle_id: c.vehicle_id, p_authorized: false, p_vehicle_type: 'AMBULANCE' });
    d.advance(30);
    assert.equal((await rows(d.client.from('corridors').select('*').eq('status', 'ACTIVE'))).length, 0);
  });
});
