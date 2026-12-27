import { supabase } from './supabase';
import { distanceM } from './geo';

export type Place = {
  name: string;
  latitude: number;
  longitude: number;
};

type Point = { latitude: number; longitude: number };

const PHOTON_URL = 'https://photon.komoot.io';
const NOMINATIM_URL = 'https://nominatim.openstreetmap.org';
const TIMEOUT_MS = 10_000;
/** How long the server has before the phone starts looking too. */
const SERVER_HEAD_START_MS = 3_000;
const UNREACHABLE = 'Could not look up places. Check your connection and try again.';

/**
 * The server's answer, or the phone's own if the server fails, finds nothing or
 * is slow. The public map servers sometimes refuse a data centre while they
 * answer a phone. Null when nobody could be reached, which is not the same as
 * finding nothing.
 */
async function firstAnswer<T>(
  server: Promise<T[] | null>,
  phone: () => Promise<T[] | null>,
): Promise<T[] | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const slow = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => resolve(undefined), SERVER_HEAD_START_MS);
  });
  const early = await Promise.race([server, slow]);
  clearTimeout(timer);
  if (early?.length) return early;

  const asked = [early === undefined ? server : Promise.resolve(early), phone()];
  return new Promise((resolve) => {
    let waiting = asked.length;
    let reached = false;
    for (const each of asked) {
      void each.then((found) => {
        if (found?.length) resolve(found);
        if (found) reached = true;
        waiting -= 1;
        if (waiting === 0) resolve(reached ? [] : null);
      });
    }
  });
}

/** Ask one of our Edge Functions. Null if it could not answer. */
async function askServer<T extends Place>(name: string, body: object): Promise<T[] | null> {
  try {
    const { data, error } = await supabase.functions.invoke(name, { body });
    return error ? null : ((data?.places ?? []) as T[]);
  } catch {
    return null;
  }
}

/** Ask a public map server from the phone. Null if it could not answer. */
async function askMap(url: string, fetchImpl: typeof fetch): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetchImpl(url, {
      // Both refuse callers that do not say who they are.
      headers: { Accept: 'application/json', 'User-Agent': 'SUTRA-traffic/1.0 (place search)' },
      signal: controller.signal,
    });
    return response.ok ? await response.json() : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** Not URLSearchParams: its encoding of spaces differs between runtimes. */
const query = (params: Record<string, string | number>) =>
  Object.entries(params)
    .map(([key, value]) => `${key}=${encodeURIComponent(value)}`)
    .join('&');

const usable = (p: Place) => !!p.name && Number.isFinite(p.latitude) && Number.isFinite(p.longitude);

type PhotonFeature = {
  geometry?: { coordinates?: [number, number] };
  properties?: Record<string, string | undefined>;
};

/** Photon sends the address in parts, so the label is built, as the server does. */
function photonLabel(p: Record<string, string | undefined>): string {
  const street = p.street ? [p.housenumber, p.street].filter(Boolean).join(' ') : undefined;
  const parts = [p.name, street, p.district ?? p.locality, p.city ?? p.county, p.state];
  return parts.filter((part, i) => !!part && parts.indexOf(part) === i).join(', ');
}

async function askPhoton(
  path: string,
  label: (p: Record<string, string | undefined>) => string,
  fetchImpl: typeof fetch,
): Promise<Place[] | null> {
  const data = (await askMap(`${PHOTON_URL}/${path}`, fetchImpl)) as { features?: PhotonFeature[] } | null;
  if (!Array.isArray(data?.features)) return null;
  return data.features
    .map((f) => ({
      name: label(f.properties ?? {}),
      // GeoJSON order: longitude first.
      latitude: Number(f.geometry?.coordinates?.[1]),
      longitude: Number(f.geometry?.coordinates?.[0]),
    }))
    .filter(usable);
}

async function askNominatim(path: string, fetchImpl: typeof fetch): Promise<Place[] | null> {
  const data = await askMap(`${NOMINATIM_URL}/${path}`, fetchImpl);
  if (!data) return null;
  // A search answers with a list, a coordinate with one place.
  const rows = (Array.isArray(data) ? data : [data]) as { display_name?: string; lat?: string; lon?: string }[];
  return rows
    .map((row) => ({ name: row.display_name ?? '', latitude: Number(row.lat), longitude: Number(row.lon) }))
    .filter(usable);
}

/**
 * Search for a place by name or address.
 *
 * Goes through the `geocode` Edge Function first, for the same reason routing
 * does: the provider can be swapped by redeploying a function instead of
 * shipping a new APK, and the app carries no provider credentials.
 */
export async function searchPlaces(text: string, near?: Point, fetchImpl: typeof fetch = fetch) {
  const trimmed = text.trim();
  if (trimmed.length < 3) return [];

  const found = await firstAnswer(askServer<Place>('geocode', { query: trimmed, near }), async () => {
    const bias: Record<string, number> = near ? { lat: near.latitude, lon: near.longitude } : {};
    const photon = await askPhoton(
      `api/?${query({ q: trimmed, limit: 8, lang: 'en', ...bias })}`,
      photonLabel,
      fetchImpl,
    );
    if (photon?.length) return photon;
    const nominatim = await askNominatim(`search?${query({ q: trimmed, limit: 8, format: 'json' })}`, fetchImpl);
    return nominatim ?? photon;
  });
  if (!found) throw new Error(UNREACHABLE);
  return found;
}

/** Turn a map coordinate into a readable label, falling back to the numbers. */
export async function describePoint(
  latitude: number,
  longitude: number,
  fetchImpl: typeof fetch = fetch,
): Promise<string> {
  // A missing label is not worth failing a destination over.
  const found = await firstAnswer(askServer<Place>('geocode', { reverse: { latitude, longitude } }), () =>
    askPhoton(`reverse?${query({ lat: latitude, lon: longitude, limit: 1, lang: 'en' })}`, photonLabel, fetchImpl),
  );
  return found?.[0]?.name || `${latitude.toFixed(5)}, ${longitude.toFixed(5)}`;
}

/** The emergency services the dashboard offers as one-tap destinations. */
export type ServiceKind = 'hospital' | 'fire' | 'police';

export type NearestPlace = Place & { distanceMeters: number };

/** What each one means in OpenStreetMap, and what to call an unnamed one. */
const SERVICE_TAG: Record<ServiceKind, { tag: string; label: string }> = {
  hospital: { tag: 'amenity=hospital', label: 'Hospital' },
  fire: { tag: 'amenity=fire_station', label: 'Fire station' },
  police: { tag: 'amenity=police', label: 'Police station' },
};

/** Must match the Edge Function, so both widen the same way. */
const RADII_M = [5_000, 15_000, 40_000];
const MAX_RESULTS = 5;
const OVERPASS_URL = 'https://overpass-api.de/api/interpreter';
const OVERPASS_TIMEOUT_MS = 12_000;

/**
 * The nearest hospital, fire station or police station to the driver.
 *
 * These were three hardcoded Bengaluru coordinates until a driver in Delhi
 * tapped one and was routed two thousand kilometres south. There is no sensible
 * fallback: without a location there is no "nearest", so the caller must have
 * one before asking.
 */
export async function findNearestServices(
  kind: ServiceKind,
  near: Point,
  fetchImpl: typeof fetch = fetch,
): Promise<NearestPlace[]> {
  const found = await firstAnswer(askServer<NearestPlace>('nearby', { kind, near }), async () => {
    const photon = await findNearestInPhoton(kind, near, fetchImpl);
    if (photon?.length) return photon;
    return (await findNearestFromDevice(kind, near, fetchImpl)) ?? photon;
  });
  if (!found) throw new Error(UNREACHABLE);
  return found;
}

const nearestFirst = (places: Place[], near: Point): NearestPlace[] =>
  places
    .map((p) => ({ ...p, distanceMeters: distanceM([near.latitude, near.longitude], [p.latitude, p.longitude]) }))
    .sort((a, b) => a.distanceMeters - b.distanceMeters)
    .slice(0, MAX_RESULTS);

/** Every one mapped in a box around the driver, widened until there is one. */
async function findNearestInPhoton(
  kind: ServiceKind,
  near: Point,
  fetchImpl: typeof fetch,
): Promise<NearestPlace[] | null> {
  const { tag, label } = SERVICE_TAG[kind];
  let reached = false;
  for (const radius of RADII_M) {
    const dLat = radius / 110_540;
    const dLng = radius / (111_320 * Math.cos((near.latitude * Math.PI) / 180));
    const box = [near.longitude - dLng, near.latitude - dLat, near.longitude + dLng, near.latitude + dLat];
    const found = await askPhoton(
      `api/?include=osm.${tag.replace('=', '.')}&` +
        query({
          bbox: box.map((v) => v.toFixed(5)).join(','),
          lat: near.latitude,
          lon: near.longitude,
          // Ranked by Photon's own order, not distance: ask for plenty and sort.
          limit: 50,
          lang: 'en',
        }),
      (p) => p.name || label,
      fetchImpl,
    );
    if (!found) break;
    reached = true;
    if (found.length > 0) return nearestFirst(found, near);
  }
  return reached ? [] : null;
}

type OverpassElement = {
  lat?: number;
  lon?: number;
  center?: { lat?: number; lon?: number };
  tags?: Record<string, string>;
};

/** Overpass straight from the phone, or null if that failed too. */
export async function findNearestFromDevice(
  kind: ServiceKind,
  near: { latitude: number; longitude: number },
  fetchImpl: typeof fetch = fetch,
): Promise<NearestPlace[] | null> {
  const at = `${near.latitude.toFixed(6)},${near.longitude.toFixed(6)}`;
  let reachedTheServer = false;

  for (const radius of RADII_M) {
    const overpassQuery =
      `[out:json][timeout:20];` +
      `nwr(around:${radius},${at})[${SERVICE_TAG[kind].tag}];` +
      `out center ${MAX_RESULTS * 12};`;

    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), OVERPASS_TIMEOUT_MS);
      const response = await fetchImpl(OVERPASS_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          Accept: 'application/json',
          // overpass-api.de answers 406 to generic library agents, and okhttp's
          // is what React Native's fetch sends on Android by default.
          'User-Agent': 'SUTRA-traffic/1.0 (emergency service finder)',
        },
        body: `data=${encodeURIComponent(overpassQuery)}`,
        signal: controller.signal,
      }).finally(() => clearTimeout(timer));
      if (!response.ok) return null;

      const data = (await response.json()) as { elements?: OverpassElement[] };
      reachedTheServer = true;
      const found = (data.elements ?? [])
        .map((e) => {
          const latitude = typeof e.lat === 'number' ? e.lat : e.center?.lat;
          const longitude = typeof e.lon === 'number' ? e.lon : e.center?.lon;
          if (typeof latitude !== 'number' || typeof longitude !== 'number') return null;
          return {
            // An unnamed one is still somewhere to drive to.
            name: e.tags?.name ?? e.tags?.['name:en'] ?? SERVICE_TAG[kind].label,
            latitude,
            longitude,
            distanceMeters: distanceM([near.latitude, near.longitude], [latitude, longitude]),
          };
        })
        .filter((p): p is NearestPlace => p !== null)
        .sort((a, b) => a.distanceMeters - b.distanceMeters)
        .slice(0, MAX_RESULTS);

      if (found.length > 0) return found;
      // Nothing at this radius: widen rather than give up.
    } catch {
      return null;
    }
  }

  // Reached and genuinely empty is an answer; unreachable is not.
  return reachedTheServer ? [] : null;
}
