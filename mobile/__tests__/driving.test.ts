import type { Alert } from '../src/alerts';
import { mainAction } from '../src/driving/action';
import { byUrgency, nextHazard } from '../src/driving/hazard';
import { chooseMode, type Fix, initialMode, nextMode, shownSpeed, speedOf } from '../src/driving/motion';
import { project } from '../src/geo';

const START: [number, number] = [28.6, 77.2];

/** A fix `seconds` in, `metres` along a straight road. */
const at = (seconds: number, metres: number, speedMs: number | null, accuracyM: number | null = 8): Fix => ({
  at: seconds * 1000,
  point: project(START, 90, metres),
  speedMs,
  accuracyM,
});

describe('speedOf', () => {
  it('uses the speed the phone reports', () => {
    expect(speedOf(at(0, 0, 12), [])).toBeCloseTo(43.2);
  });

  // Android passes "speed unknown" on as 0. Shown as it is, a moving driver
  // would read 0 km/h.
  it('works the speed out for a phone that never reports one', () => {
    const silent = [at(0, 0, 0), at(1, 14, 0), at(2, 28, 0), at(3, 42, 0)];
    expect(speedOf(at(4, 56, 0), silent)).toBeCloseTo(50, 0);
  });

  it('does not turn the wobble of a parked phone into speed', () => {
    expect(speedOf(at(4, 6, 0), [at(0, 0, 0), at(2, 3, 0)])).toBe(0);
  });

  it('gives no reading when the reported speed drops out', () => {
    expect(speedOf(at(1, 13, 0), [at(0, 0, 13)])).toBeNull();
  });

  it('believes 0 after ordinary braking', () => {
    expect(speedOf(at(4, 20, 0), [at(0, 0, 10), at(2, 16, 5)])).toBe(0);
  });

  it('gives no reading from a missing speed or a poor fix', () => {
    expect(speedOf(at(0, 0, -1), [])).toBeNull();
    expect(speedOf(at(0, 0, null), [])).toBeNull();
    expect(speedOf(at(0, 0, 12, 80), [])).toBeNull();
  });

  // A minute on the road: pull away, 50 km/h, brake, rest. The ceilings are
  // what the rule managed when it was written; they may only go down.
  it.each([
    ['always reports speed', () => false, { wrong: 0, zeroWhileMoving: 0 }],
    ['drops every fourth', (i: number) => i % 4 === 0, { wrong: 1, zeroWhileMoving: 1 }],
    ['never reports speed', () => true, { wrong: 14, zeroWhileMoving: 3 }],
  ])('over a whole drive on a phone that %s', (_name, missing, ceiling) => {
    const trail: Fix[] = [];
    let metres = 0;
    let wrong = 0;
    let zeroWhileMoving = 0;
    for (let i = 0; i < 60; i++) {
      const real = i < 10 ? i * 1.4 : i < 40 ? 13.9 : Math.max(0, 13.9 - 3 * (i - 40));
      metres += real;
      const fix = at(i, metres, missing(i) ? 0 : real);
      const speed = speedOf(fix, trail.filter((f) => fix.at - f.at <= 5000));
      if (speed !== null && Math.abs(speed - real * 3.6) > 8) wrong++;
      if (speed === 0 && real * 3.6 > 10) zeroWhileMoving++;
      trail.push(fix);
    }
    expect(wrong).toBeLessThanOrEqual(ceiling.wrong);
    expect(zeroWhileMoving).toBeLessThanOrEqual(ceiling.zeroWhileMoving);
  });
});

describe('shownSpeed', () => {
  it('stops showing a speed that is more than 5 seconds old', () => {
    expect(shownSpeed(46, 1000, 6000)).toBe(46);
    expect(shownSpeed(46, 1000, 6001)).toBeNull();
    expect(shownSpeed(null, null, 6000)).toBeNull();
  });
});

describe('which view is open', () => {
  /** Feeds [second, km/h] pairs through and returns the last state. */
  const drive = (steps: [number, number | null][], from = initialMode, busy = false) =>
    steps.reduce((state, [second, speed]) => nextMode(state, speed, second * 1000, busy), from);
  const driving = drive([
    [0, 30],
    [1, 30],
  ]);

  it('opens the driving view on the second fast fix', () => {
    expect(drive([[0, 12]]).mode).toBe('stopped');
    expect(driving.mode).toBe('driving');
  });

  it('is not fooled by one fast fix at a time', () => {
    expect(
      drive([
        [0, 12],
        [1, 2],
        [2, 12],
        [3, 2],
      ]).mode,
    ).toBe('stopped');
  });

  it('stays open through a red light, and closes after 20 seconds at rest', () => {
    const waiting = drive([[10, 0], [29, 0]], driving);
    expect(waiting.mode).toBe('driving');
    expect(drive([[30, 0]], waiting).mode).toBe('stopped');
  });

  it('starts the 20 seconds again when a queue creeps forward', () => {
    expect(drive([[10, 0], [25, 0], [26, 8], [27, 0], [42, 0]], driving).mode).toBe('driving');
  });

  it('lets an unknown speed change nothing', () => {
    expect(drive([[0, 12], [1, null], [2, 12]]).mode).toBe('driving');
    expect(drive([[10, 0], [20, null], [30, 0]], driving).mode).toBe('stopped');
  });

  it('waits while the driver is typing', () => {
    const held = drive([[0, 30], [1, 30], [2, 30]], initialMode, true);
    expect(held.mode).toBe('stopped');
    expect(drive([[3, 30]], held).mode).toBe('driving');
  });

  it('keeps a planner opened by hand until the vehicle has rested', () => {
    const planner = chooseMode(driving, 'stopped');
    const moving = drive([[2, 40], [3, 40], [4, 40]], planner);
    expect(moving.mode).toBe('stopped');
    const rested = drive([[10, 0], [30, 0]], moving);
    expect(drive([[31, 30], [32, 30]], rested).mode).toBe('driving');
  });

  it('keeps a driving view opened by hand at a standstill', () => {
    const early = chooseMode(initialMode, 'driving');
    const waiting = drive([[0, 0], [60, 0]], early);
    expect(waiting.mode).toBe('driving');
    const moved = drive([[61, 30], [62, 30]], waiting);
    expect(drive([[70, 0], [90, 0]], moved).mode).toBe('stopped');
  });
});

describe('the warning shown', () => {
  const NOW = Date.parse('2026-12-23T10:00:00Z');
  let id = 0;
  const alert = (
    category: string,
    severity: Alert['severity'],
    message: string,
    { ageS = 0, livesS = 600 } = {},
  ): Alert =>
    ({
      id: ++id,
      vehicle_id: 'v1',
      category,
      severity,
      message,
      created_at: new Date(NOW - ageS * 1000).toISOString(),
      expires_at: new Date(NOW - ageS * 1000 + livesS * 1000).toISOString(),
    }) as Alert;

  const collision = alert('HAZARD', 'CRITICAL', 'Collision risk: a vehicle is closing from your right, about 4 s away. Slow down.', { ageS: 10, livesS: 60 });
  const speeding = alert('RULE', 'WARNING', 'Overspeeding: 62 km/h on Station Road, where the limit is 40 km/h. Slow down.');
  const giveWay = alert('EMERGENCY', 'CRITICAL', 'Emergency vehicle UP 14 GT 1080 is approaching on your road. Keep left and give way.');
  const message = alert('MESSAGE', 'INFO', 'Return to the depot after this trip.');

  it('is the most urgent one, not the newest', () => {
    expect(nextHazard([message, speeding, giveWay, collision], NOW)).toEqual({
      id: collision.id,
      tone: 'warning',
      title: 'Collision risk',
      detail: 'A vehicle is closing from your right, about 4 s away. Slow down.',
      others: 3,
    });
  });

  it('names each kind in a few words', () => {
    const title = (a: Alert) => nextHazard([a], NOW)?.title;
    expect(title(giveWay)).toBe('Give way');
    expect(title(speeding)).toBe('Slow down');
    expect(title(alert('RULE', 'CRITICAL', 'Wrong way: Station Road is one-way. Stop safely and turn around.'))).toBe('Wrong way');
    expect(title(alert('HAZARD', 'CRITICAL', 'Bridge closed at Yamuna Bank.'))).toBe('Danger');
    expect(title(alert('HAZARD', 'WARNING', 'School zone. Children crossing.'))).toBe('Take care');
    expect(title(alert('RULE', 'INFO', 'No heavy vehicles after 8.'))).toBe('Rule reminder');
    expect(title(alert('CONGESTION', 'INFO', 'Queue at the toll plaza.'))).toBe('Traffic ahead');
    expect(title(message)).toBe('Message from control');
  });

  it('is red only for an emergency vehicle, and plain for a message', () => {
    expect(nextHazard([giveWay], NOW)?.tone).toBe('emergency');
    expect(nextHazard([speeding], NOW)?.tone).toBe('warning');
    expect(nextHazard([message], NOW)?.tone).toBe('plain');
  });

  it('keeps the whole message when it has no known opening', () => {
    expect(nextHazard([alert('HAZARD', 'CRITICAL', 'Note: bridge closed.')], NOW)?.detail).toBe('Note: bridge closed.');
  });

  it('leaves by itself when it expires', () => {
    expect(nextHazard([collision], NOW + 49_000)).not.toBeNull();
    expect(nextHazard([collision], NOW + 51_000)).toBeNull();
  });

  it('drops speeding after 30 seconds, but the planner still lists it', () => {
    expect(nextHazard([speeding], NOW + 31_000)).toBeNull();
    expect(byUrgency([speeding], NOW + 31_000)).toEqual([speeding]);
  });

  it('shows the newest of two equally urgent ones', () => {
    const older = alert('HAZARD', 'WARNING', 'School zone.', { ageS: 30 });
    const newer = alert('HAZARD', 'WARNING', 'Hospital zone.');
    expect(nextHazard([older, newer], NOW)?.detail).toBe('Hospital zone.');
  });

  it('treats a kind it does not know as a message', () => {
    expect(nextHazard([alert('WEATHER', 'INFO', 'Fog on the expressway.')], NOW)).toMatchObject({
      title: 'Message from control',
      detail: 'Fog on the expressway.',
    });
  });

  it('is nothing when there are no alerts', () => {
    expect(nextHazard([], NOW)).toBeNull();
  });
});

describe('the large button', () => {
  const nothing = { hazard: null, authorized: false, corridorOpen: false, hasDestination: false, hasPosition: true };
  const hazard = { id: 1, tone: 'warning', title: 'Take care', detail: '', others: 0 } as const;

  it.each([
    ['an ordinary vehicle', {}, 'planner'],
    ['an ordinary vehicle with a route', { hasDestination: true }, 'planner'],
    ['a warning', { hazard }, 'dismiss'],
    ['a warning over an open corridor', { hazard, authorized: true, corridorOpen: true }, 'dismiss'],
    ['an open corridor', { authorized: true, corridorOpen: true, hasDestination: true }, 'endCorridor'],
    ['an ambulance with somewhere to go', { authorized: true, hasDestination: true }, 'startCorridor'],
    ['an ambulance with nowhere to go', { authorized: true }, 'planner'],
    ['an ambulance that does not know where it is', { authorized: true, hasDestination: true, hasPosition: false }, 'planner'],
  ])('for %s', (_name, change, action) => {
    expect(mainAction({ ...nothing, ...change })).toBe(action);
  });
});
