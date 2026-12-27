// Reading more rows than the server gives in one answer.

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
