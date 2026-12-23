import { useEffect, useRef, useState } from 'react';
import * as Location from 'expo-location';
import { headingFrom, type LatLng, type Point } from '../geo';

/** Where the driver is, for the map, routing and the radar. */
export function useHere() {
  const [here, setHere] = useState<LatLng | null>(null);
  // Derived rather than read straight from the sensor, which reports 0
  // whenever the phone is still.
  const [heading, setHeading] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const lastFix = useRef<Point | null>(null);

  useEffect(() => {
    let active = true;
    let watch: Location.LocationSubscription | null = null;

    (async () => {
      try {
        // Permission has to be granted before any position call. Asking late
        // once had the watch rejected, and the map stuck on the fallback city.
        const { status } = await Location.requestForegroundPermissionsAsync();
        if (status !== 'granted') {
          if (active) setError('Location permission denied, so the map cannot follow you.');
          return;
        }
        if (!active) return;

        // One immediate fix, because watchPositionAsync only reports on the
        // next update and the map would otherwise sit on the fallback until the
        // driver moved.
        const first = await Location.getCurrentPositionAsync({
          accuracy: Location.Accuracy.Balanced,
        });
        if (!active) return;
        lastFix.current = [first.coords.latitude, first.coords.longitude];
        setHere({ latitude: first.coords.latitude, longitude: first.coords.longitude });

        const sub = await Location.watchPositionAsync(
          { accuracy: Location.Accuracy.Balanced, timeInterval: 4000, distanceInterval: 10 },
          (loc) => {
            if (!active) return;
            const point: Point = [loc.coords.latitude, loc.coords.longitude];
            const from = lastFix.current;
            // The radar rotates to this, so a wrong value spins the whole view.
            setHeading((last) =>
              headingFrom(
                loc.coords.heading,
                Math.max(0, (loc.coords.speed ?? 0) * 3.6),
                from,
                point,
                last,
              ),
            );
            lastFix.current = point;
            setHere({ latitude: point[0], longitude: point[1] });
          },
        );
        watch = sub;
        if (!active) sub.remove();
      } catch (e) {
        // Reported rather than swallowed: silence here is what hid the bug.
        if (active) setError((e as Error)?.message ?? 'Could not read your location.');
      }
    })();

    return () => {
      active = false;
      watch?.remove();
    };
  }, []);

  return { here, heading, error };
}
