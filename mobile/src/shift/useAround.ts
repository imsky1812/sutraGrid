import { useEffect, useState } from 'react';
import { TrackedNeighbour, watchSurroundings } from '../surroundings';
import { cadenceFor } from '../telemetry';
import type { Vehicle } from '../vehicles';

/** The SUTRA vehicles around this one, while the driver is looking at them. */
export function useAround(vehicle: Vehicle | null, visible: boolean) {
  const [neighbours, setNeighbours] = useState<TrackedNeighbour[]>([]);
  const [error, setError] = useState<string | null>(null);

  // Polled only while visible. It is a request every second or two, and
  // nothing else on the screen uses the answer.
  useEffect(() => {
    if (!visible || !vehicle) return;

    const stop = watchSurroundings(
      vehicle.id,
      cadenceFor(vehicle.is_emergency_authorized),
      (found) => {
        setNeighbours(found);
        setError(null);
      },
      // A dropped request on a moving phone is ordinary, and the loop keeps
      // going, so this must not clear the screen or shout.
      setError,
    );
    return () => {
      stop();
      setNeighbours([]);
      setError(null);
    };
  }, [visible, vehicle]);

  return { neighbours, error };
}
