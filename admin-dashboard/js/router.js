// What the right-hand panel shows, kept in the address so Back works and a
// vehicle can be linked to.

const NAMES = new Set(['zones', 'access', 'message']);

/** Anything that is not one of ours is home: an auth link also uses the hash. */
export function parseRoute(hash) {
  const match = /^#\/([a-z]+)(?:\/([^/]+))?$/.exec(hash ?? '');
  if (!match) return { name: 'home' };
  const [, name, raw] = match;
  let id = null;
  try {
    id = raw === undefined ? null : decodeURIComponent(raw);
  } catch {
    return { name: 'home' }; // a mangled link
  }
  if (name === 'vehicle' && id) return { name, id };
  if (name === 'zones') return { name, id };
  return NAMES.has(name) && !id ? { name } : { name: 'home' };
}

export const vehicleHref = (id) => `#/vehicle/${encodeURIComponent(id)}`;

export function go(hash) {
  if (window.location.hash !== hash) window.location.hash = hash;
}
