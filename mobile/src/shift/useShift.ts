import { useCallback, useEffect, useState } from 'react';
import { acknowledgeAlert, Alert, fetchActiveAlerts, subscribeToAlerts } from '../alerts';
import { announceAlert, prepareAlertSound } from '../alertSound';
import { registerForPush } from '../push';
import { startTelemetry, stopTelemetry } from '../telemetry';
import { listMyVehicles, Vehicle } from '../vehicles';

/** Whether this phone is sending its position. */
export type Reporting = 'starting' | 'on' | 'off';

/**
 * The shift itself: which vehicle, its alerts, and the position reporting that
 * runs for exactly as long as the screen using this hook is open.
 */
export function useShift(vehicleId: string) {
  const [vehicle, setVehicle] = useState<Vehicle | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reporting, setReporting] = useState<Reporting>('starting');
  const [alerts, setAlerts] = useState<Alert[]>([]);

  useEffect(() => {
    let active = true;
    let unsubscribe: (() => void) | null = null;

    (async () => {
      try {
        const vehicles = await listMyVehicles();
        const found = vehicles.find((v) => v.id === vehicleId) ?? null;
        if (!active) return;

        if (!found) {
          // RLS means the list only ever holds this user's vehicles, so a miss
          // is a bad id rather than a permissions problem.
          setError('Vehicle not found. It may belong to another account.');
          setLoading(false);
          return;
        }

        setVehicle(found);
        setLoading(false);

        // Existing alerts first, so a driver opening mid-shift sees what is
        // already in force rather than only what arrives next.
        fetchActiveAlerts(found.id)
          .then((current) => {
            if (active) setAlerts(current);
          })
          .catch(() => {});

        unsubscribe = subscribeToAlerts(found.id, (alert) => {
          if (!active) return;
          setAlerts((current) => [alert, ...current.filter((a) => a.id !== alert.id)]);
          // Only new alerts beep. Ones already in force at launch were
          // fetched above and are shown quietly.
          void announceAlert(alert);
          acknowledgeAlert(alert.id, found.id).catch(() => {});
        });

        // Before telemetry, so the notification prompt comes up while the
        // driver is still looking at the screen rather than mid-drive.
        await prepareAlertSound();
        // So an alert still reaches this phone once the app is closed. Not
        // awaited: it is a network round trip the shift should not wait on,
        // and it reports its own failures.
        void registerForPush(found.id);
        await startTelemetry(found);
        if (active) setReporting('on');
      } catch (e) {
        if (active) {
          setError((e as Error).message);
          setReporting('off');
          setLoading(false);
        }
      }
    })();

    return () => {
      active = false;
      unsubscribe?.();
      // The foreground service must not outlive the screen that started it.
      stopTelemetry();
    };
  }, [vehicleId]);

  const dismiss = useCallback(
    (id: number) => setAlerts((current) => current.filter((a) => a.id !== id)),
    [],
  );

  return { vehicle, loading, error, reporting, alerts, dismiss };
}
