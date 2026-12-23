import { useCallback, useEffect, useRef, useState } from 'react';
import {
  CorridorPlan,
  CorridorSignal,
  endCorridor,
  fetchSignals,
  nextSignal,
  planCorridor,
  progressAlong,
  startCorridor,
  watchCorridor,
} from '../corridor';
import type { LatLng } from '../geo';
import { Destination, setAlertMessage } from '../telemetry';
import type { Vehicle } from '../vehicles';
import type { Say } from './useNotice';

/** A green corridor, for emergency-authorized vehicles only. */
export function useCorridor(
  vehicle: Vehicle | null,
  here: LatLng | null,
  destination: Destination | null,
  say: Say,
  clearNotice: () => void,
) {
  const [id, setId] = useState<string | null>(null);
  // Where it goes, which is not always the destination now chosen.
  const [to, setTo] = useState('');
  const [plan, setPlan] = useState<CorridorPlan | null>(null);
  const [signals, setSignals] = useState<CorridorSignal[]>([]);
  const [busy, setBusy] = useState(false);
  // Read by unmount cleanup, which cannot see current state.
  const openId = useRef<string | null>(null);
  const left = useRef(false);

  const close = useCallback(() => {
    openId.current = null;
    setId(null);
    setPlan(null);
    setSignals([]);
    setAlertMessage(null);
  }, []);

  const vehicleId = vehicle?.id;
  useEffect(() => {
    left.current = false;
    return () => {
      left.current = true;
      // A corridor with nobody driving it would keep warning drivers about an
      // ambulance that is not coming.
      if (openId.current) endCorridor(openId.current).catch(() => {});
    };
  }, [vehicleId]);

  // Follow the live corridor: signal transitions, and the database ending it
  // on arrival.
  useEffect(() => {
    if (!id) return;
    let active = true;
    fetchSignals(id)
      .then((current) => {
        if (active) setSignals(current);
      })
      .catch(() => {});
    const unwatch = watchCorridor(
      id,
      (changed) => {
        if (active) setSignals((current) => current.map((s) => (s.id === changed.id ? changed : s)));
      },
      () => {
        if (!active) return;
        close();
        say('Arrived. Green corridor closed.', 'plain');
      },
    );
    return () => {
      active = false;
      unwatch();
    };
  }, [id, close, say]);

  async function open() {
    if (!vehicle || !destination) return;
    clearNotice();
    if (!here) return say('Waiting for your location before opening a corridor.');

    setBusy(true);
    try {
      const made = await planCorridor(here, {
        latitude: destination.latitude,
        longitude: destination.longitude,
      });
      // Opening takes seconds, and the driver may have left meanwhile.
      if (left.current) return;
      const started = await startCorridor(vehicle.id, destination.name || 'Destination', made);
      if (left.current) return void (await endCorridor(started).catch(() => {}));
      openId.current = started;
      setTo(destination.name || 'your destination');
      setPlan(made);
      setId(started);
      // Shown next to this vehicle on the operator's map.
      setAlertMessage(`Green corridor to ${destination.name || 'destination'}`);
      if (!made.signalsAvailable) {
        say('Junction lookup is unavailable right now. Drivers ahead are still being warned.');
      }
    } catch (e) {
      say((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function end() {
    if (!id) return;
    setBusy(true);
    try {
      await endCorridor(id);
      close();
    } catch (e) {
      say((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const progress = plan && here ? progressAlong(plan.route, here) : 0;
  const next = id ? nextSignal(signals, progress) : null;

  return { id, to, plan, signals, progress, next, busy, open, end };
}
