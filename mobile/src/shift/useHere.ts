import { useCallback, useEffect, useRef, useState } from 'react';
import * as Location from 'expo-location';
import { type Fix, type Mode, speedOf } from '../driving/motion';
import { distanceM, headingFrom, type LatLng, type Point } from '../geo';

/**
 * No minimum distance in either: a vehicle at rest still has to be heard from,
 * or nothing would know that it is at rest. This watch stops by itself when
 * the app leaves the screen; the background service has its own settings.
 */
const WATCH: Record<Mode, Location.LocationOptions> = {
  driving: { accuracy: Location.Accuracy.High, timeInterval: 1000, distanceInterval: 0 },
  stopped: { accuracy: Location.Accuracy.High, timeInterval: 4000, distanceInterval: 0 },
};

const TRAIL_MS = 5000;

/** Where the driver is and how fast they are going. */
export function useHere(mode: Mode, onSpeed: (speed: number | null) => void) {
  const [here, setHere] = useState<LatLng | null>(null);
  // Derived rather than read straight from the sensor, which reports 0
  // whenever the phone is still.
  const [heading, setHeading] = useState(0);
  const [error, setError] = useState<string | null>(null);
  // The last speed that could be believed, and when it was.
  const [reading, setReading] = useState<{ speed: number; at: number } | null>(null);
  const [ready, setReady] = useState(false);
  const trail = useRef<Fix[]>([]);
  const turnedAt = useRef<Point | null>(null);

  const take = useCallback(
    (loc: Location.LocationObject) => {
      const { latitude, longitude, speed: speedMs, accuracy } = loc.coords;
      const point: Point = [latitude, longitude];
      const fix: Fix = { point, at: loc.timestamp, speedMs, accuracyM: accuracy };
      trail.current = trail.current.filter((f) => fix.at - f.at <= TRAIL_MS);
      const speed = speedOf(fix, trail.current);
      trail.current.push(fix);

      setHere({ latitude, longitude });
      if (speed !== null) setReading({ speed, at: Date.now() });
      onSpeed(speed);

      // The radar rotates to this, so a wrong value spins the whole view. The
      // direction of travel is taken over at least 5 m, not between two fixes
      // a second apart.
      const from = turnedAt.current;
      setHeading((last) => headingFrom(loc.coords.heading, speed ?? 0, from, point, last));
      if (!from || distanceM(from, point) >= 5) turnedAt.current = point;
    },
    [onSpeed],
  );

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        // Permission has to be granted before any position call. Asking late
        // once had the watch rejected, and the map stuck on the fallback city.
        const { status } = await Location.requestForegroundPermissionsAsync();
        if (!active) return;
        if (status !== 'granted') {
          setError('Location permission denied, so the map cannot follow you.');
          return;
        }

        // One immediate fix, because watchPositionAsync only reports on the
        // next update and the map would otherwise sit on the fallback until the
        // driver moved.
        const first = await Location.getCurrentPositionAsync({
          accuracy: Location.Accuracy.Balanced,
        });
        if (!active) return;
        take(first);
        setReady(true);
      } catch (e) {
        // Reported rather than swallowed: silence here is what hid the bug.
        if (active) setError((e as Error)?.message ?? 'Could not read your location.');
      }
    })();
    return () => {
      active = false;
    };
  }, [take]);

  useEffect(() => {
    if (!ready) return;
    let active = true;
    let watch: Location.LocationSubscription | null = null;
    Location.watchPositionAsync(WATCH[mode], (loc) => {
      if (active) take(loc);
    })
      .then((sub) => {
        watch = sub;
        if (!active) sub.remove();
      })
      .catch((e) => {
        if (active) setError((e as Error)?.message ?? 'Could not read your location.');
      });
    return () => {
      active = false;
      watch?.remove();
    };
  }, [ready, mode, take]);

  return { here, heading, error, speed: reading?.speed ?? null, fixAt: reading?.at ?? null };
}
