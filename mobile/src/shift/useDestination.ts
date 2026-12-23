import { useCallback, useState } from 'react';
import { fetchRoute } from '../directions';
import type { LatLng } from '../geo';
import { findNearestServices, NearestPlace, Place, searchPlaces, ServiceKind } from '../places';
import { Destination, setDestination as reportDestination } from '../telemetry';
import type { Say } from './useNotice';

/** Where the driver is going: searching for it, and the route to it. */
export function useDestination(here: LatLng | null, say: Say, clearNotice: () => void) {
  const [destination, setDestination] = useState<Destination | null>(null);
  const [preset, setPreset] = useState<ServiceKind | null>(null);
  const [route, setRoute] = useState<LatLng[]>([]);
  const [routing, setRouting] = useState(false);
  const [places, setPlaces] = useState<Place[]>([]);
  const [searching, setSearching] = useState(false);
  // The nearest hospital, fire station and police station, once looked up.
  // Cached for the session: they do not move, and the driver does not move far
  // enough between taps for it to matter.
  const [services, setServices] = useState<Partial<Record<ServiceKind, NearestPlace>>>({});
  const [finding, setFinding] = useState<ServiceKind | null>(null);

  const goTo = useCallback(
    async (target: Destination, kind?: ServiceKind) => {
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

      try {
        setRoute(await fetchRoute(here, next));
      } catch (e) {
        setRoute([]);
        say((e as Error).message);
      } finally {
        setRouting(false);
      }
    },
    [here, say, clearNotice],
  );

  /** Route to the nearest hospital, fire station or police station. */
  async function goToNearest(kind: ServiceKind) {
    clearNotice();
    if (!here) return say('Waiting for your location before finding the nearest one.');

    const known = services[kind];
    if (known) return goTo(known, kind);

    setFinding(kind);
    try {
      const found = await findNearestServices(kind, here);
      if (found.length === 0) {
        return say('Nothing of that kind is mapped near you. Try searching by name.');
      }
      setServices((current) => ({ ...current, [kind]: found[0] }));
      await goTo(found[0], kind);
    } catch (e) {
      say((e as Error).message);
    } finally {
      setFinding(null);
    }
  }

  async function search(query: string) {
    clearNotice();
    setSearching(true);
    try {
      setPlaces(await searchPlaces(query, here ?? undefined));
    } catch (e) {
      setPlaces([]);
      say((e as Error).message);
    } finally {
      setSearching(false);
    }
  }

  function goToTyped(lat: string, lng: string, name = 'Custom destination') {
    const latitude = Number(lat);
    const longitude = Number(lng);
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
      return say('Enter a valid latitude and longitude.');
    }
    void goTo({ latitude, longitude, name });
  }

  function clear() {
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
    goToNearest,
    search,
    goToTyped,
    clear,
  };
}
