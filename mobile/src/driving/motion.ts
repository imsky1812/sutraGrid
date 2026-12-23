import { distanceM, type Point } from '../geo';

/** One GPS fix. `speedMs` is what the phone said, before any judgement of it. */
export type Fix = {
  point: Point;
  at: number;
  speedMs: number | null;
  accuracyM: number | null;
};

const POOR_FIX_M = 50;
const HARDEST_BRAKING_MS2 = 8;

/**
 * Speed in km/h, or null when this fix cannot say.
 *
 * Android's location library passes "speed unknown" on as 0, so a 0 has to be
 * checked before a moving driver is told they are standing still. `trail` is
 * the fixes of the 5 seconds before this one, oldest first.
 */
export function speedOf(fix: Fix, trail: Fix[]): number | null {
  if (fix.accuracyM !== null && fix.accuracyM > POOR_FIX_M) return null;
  if (fix.speedMs !== null && fix.speedMs > 0) return fix.speedMs * 3.6;

  const reported = fix.speedMs === 0 ? 0 : null;

  // This phone does report speed. A 0 it could only have reached by braking
  // harder than a car can is a dropout.
  const lastMoving = trail.filter((f) => f.speedMs !== null && f.speedMs > 0).at(-1);
  if (lastMoving) {
    const seconds = (fix.at - lastMoving.at) / 1000;
    return lastMoving.speedMs! / seconds > HARDEST_BRAKING_MS2 ? null : reported;
  }

  // It may be a phone that never reports one. Distance over time will do, once
  // the distance is more than the two fixes could be wrong by.
  const oldest = trail[0];
  if (oldest && fix.at > oldest.at) {
    const metres = distanceM(oldest.point, fix.point);
    const kmh = (metres / ((fix.at - oldest.at) / 1000)) * 3.6;
    const error = (fix.accuracyM ?? POOR_FIX_M) + (oldest.accuracyM ?? POOR_FIX_M);
    if (kmh > 10 && metres > error) return kmh;
  }

  return reported;
}

/** A speed is only worth showing for 5 seconds after the fix it came from. */
export function shownSpeed(speed: number | null, fixAt: number | null, now: number): number | null {
  return fixAt !== null && now - fixAt <= 5000 ? speed : null;
}

export type Mode = 'stopped' | 'driving';

export type ModeState = {
  mode: Mode;
  /** Fast fixes in a row. */
  fast: number;
  /** When the vehicle came to rest, if it is at rest. */
  restSince: number | null;
  /** The driver picked this view, so it stays until the vehicle does the opposite. */
  byHand: boolean;
};

export const initialMode: ModeState = { mode: 'stopped', fast: 0, restSince: null, byHand: false };

const MOVING_KMH = 10;
const AT_REST_KMH = 3;
const FAST_FIXES = 2;
const REST_MS = 20_000;

/**
 * Which view is open, after one more fix. `busy` is the driver typing: the
 * driving view waits rather than taking the keyboard away.
 */
export function nextMode(s: ModeState, speed: number | null, now: number, busy: boolean): ModeState {
  if (speed === null) return s;

  const fast = speed >= MOVING_KMH ? s.fast + 1 : 0;
  const restSince = speed < AT_REST_KMH ? (s.restSince ?? now) : null;
  const moving = fast >= FAST_FIXES;
  const rested = restSince !== null && now - restSince >= REST_MS;

  if (s.mode === 'driving') {
    if (rested && !s.byHand) return { mode: 'stopped', fast, restSince, byHand: false };
    return { mode: 'driving', fast, restSince, byHand: s.byHand && !moving };
  }
  if (moving && !s.byHand && !busy) return { mode: 'driving', fast, restSince, byHand: false };
  return { mode: 'stopped', fast, restSince, byHand: s.byHand && !rested };
}

export function chooseMode(s: ModeState, mode: Mode): ModeState {
  return { ...s, mode, fast: 0, byHand: true };
}
