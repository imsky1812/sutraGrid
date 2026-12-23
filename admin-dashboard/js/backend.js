// The database client: the real one, or the public demo's stand-in.
//
// ?demo runs this same console on a made-up fleet held in the page (demo.js).
// The real client is then never loaded, so no session or data can be reached.

const CONFIG = window.SUTRA_CONFIG || {};

export const DEMO = new URLSearchParams(window.location.search).has('demo');
export const APK_URL = CONFIG.APK_URL || '';

/** Arrived from a password-reset email. Read now: the client clears the address. */
export const RECOVERING = /[#&?]type=recovery\b/.test(window.location.hash + window.location.search);

async function connect() {
  if (DEMO) return (await import('../demo.js')).startDemo();
  const { createClient } = await import('https://esm.sh/@supabase/supabase-js@2.112.3');
  return createClient(CONFIG.SUPABASE_URL, CONFIG.SUPABASE_ANON_KEY);
}

export const supabase = await connect();

/** One request's worth. PostgREST caps a response at 1,000 rows. */
const PAGE = 1000;

/** Every row of a query, a page at a time. `build` makes a fresh query. */
export async function fetchAll(build, max = Infinity) {
  const rows = [];
  for (let from = 0; from < max; from += PAGE) {
    const { data, error } = await build().range(from, from + PAGE - 1);
    if (error) throw new Error(error.message);
    rows.push(...(data ?? []));
    if (!data || data.length < PAGE) break;
  }
  return rows;
}
