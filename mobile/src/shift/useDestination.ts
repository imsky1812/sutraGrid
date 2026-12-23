import { useCallback, useRef, useState } from 'react';
import { fetchRoute } from '../directions';
import { distanceM, type LatLng } from '../geo';
import { describePoint, findNearestServices, NearestPlace, Place, searchPlaces, ServiceKind } from '../places';
import { Destination, setDestination as reportDestination } from '../telemetry';
import type { Say } from './useNotice';

/** How far the driver can go before the nearest hospital may be another one. */
const STILL_NEAREST_M = 1000;

/** Where the driver is going: searching for it, and the route to it. */
export function useDestination(here: LatLng | null, say: Say, clearNotice: () => void) {
  const [destination, setDestination] = useState<Destination | null>(null);
  const [preset, setPreset] = useState<ServiceKind | null>(null);
  const [route, setRoute] = useState<LatLng[]>([]);
  const [routing, setRouting] = useState(false);
  const [places, setPlaces] = useState<Place[]>([]);
  const [searching, setSearching] = useState(false);
  // The nearest hospital, fire station and police station, once looked up, and
  // where the driver was then.
  const [lookups, setLookups] = useState<Partial<Record<ServiceKind, { place: NearestPlace; from: LatLng }>>>({});
  const [finding, setFinding] = useState<ServiceKind | null>(null);

  // Counts the driver's choices. An answer to an older one is thrown away, or
  // a slow route would be drawn to a place they no longer want.
  const choice = useRef(0);

  const goTo = useCallback(
    async (target: Destination, kind?: ServiceKind) => {
      const mine = ++choice.current;
      const next = { latitude: target.latitude, longitude: target.longitude, name: target.name };
      clearNotice();
      setPlaces([]);
      setRouting(true);
      setPreset(kind ?? null);
      reportDestination(target);
      setDestination(next);

      // No fallback origin. Routing from a guessed city centre is how a
      // destination two thousand kilometres away looked like a working route.
      if (!here) {
        setRoute([]);
        setRouting(false);
        return say('Waiting for your location before planning a route.');
      }

      setRoute([]);
      try {
        const found = await fetchRoute(here, next);
        if (mine === choice.current) setRoute(found);
      } catch (e) {
        if (mine === choice.current) say((e as Error).message);
      } finally {
        if (mine === choice.current) setRouting(false);
      }
    },
    [here, say, clearNotice],
  );

  /** Go to a point held on the map. Its name follows when it is known. */
  const goToPoint = useCallback(
    async (point: LatLng) => {
      void goTo({ ...point, name: 'Chosen point' });
      const mine = choice.current;
      const named = { ...point, name: await describePoint(point.latitude, point.longitude) };
      if (mine !== choice.current) return;
      reportDestination(named);
      setDestination(named);
    },
    [goTo],
  );

  const nearest = (kind: ServiceKind) => {
    const known = lookups[kind];
    if (!known || !here) return undefined;
    const moved = distanceM([known.from.latitude, known.from.longitude], [here.latitude, here.longitude]);
    return moved < STILL_NEAREST_M ? known.place : undefined;
  };
  const services: Partial<Record<ServiceKind, NearestPlace>> = {
    hospital: nearest('hospital'),
    fire: nearest('fire'),
    police: nearest('police'),
  };

  /** Route to the nearest hospital, fire station or police station. */
  async function goToNearest(kind: ServiceKind) {
    clearNotice();
    if (!here) return say('Waiting for your location before finding the nearest one.');

    const known = services[kind];
    if (known) return goTo(known, kind);

    const mine = ++choice.current;
    setFinding(kind);
    try {
      const found = await findNearestServices(kind, here);
      if (found.length === 0) {
        return say('Nothing of that kind is mapped near you. Try searching by name.');
      }
      setLookups((current) => ({ ...current, [kind]: { place: found[0], from: here } }));
      if (mine === choice.current) await goTo(found[0], kind);
    } catch (e) {
      say((e as Error).message);
    } finally {
      setFinding(null);
    }
  }

  async function search(query: string) {
    clearNotice();
    if (query.trim().length < 3) return say('Type at least 3 letters to search.');
    setSearching(true);
    try {
      const found = await searchPlaces(query, here ?? undefined);
      setPlaces(found);
      if (found.length === 0) say('Nothing found by that name. Try a street or a landmark.');
    } catch (e) {
      setPlaces([]);
      say((e as Error).message);
    } finally {
      setSearching(false);
    }
  }

  function goToTyped(lat: string, lng: string, name = 'Custom destination') {
    // An empty box counts as 0, which is a real place in the Atlantic.
    const latitude = lat.trim() ? Number(lat) : NaN;
    const longitude = lng.trim() ? Number(lng) : NaN;
    if (!(Math.abs(latitude) <= 90) || !(Math.abs(longitude) <= 180)) {
      return say('Enter a latitude from -90 to 90 and a longitude from -180 to 180.');
    }
    void goTo({ latitude, longitude, name });
  }

  function clear() {
    choice.current += 1;
    clearNotice();
    setRouting(false);
    setRoute([]);
    setDestination(null);
    setPreset(null);
    reportDestination(null);
  }

  return {
    destination,
    preset,
    route,
    routing,
    places,
    searching,
    services,
    finding,
    goTo,
    goToPoint,
    goToNearest,
    search,
    goToTyped,
    clear,
  };
}
