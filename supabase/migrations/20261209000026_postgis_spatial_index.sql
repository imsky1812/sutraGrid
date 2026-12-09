-- PostGIS: a spatial index for the two lookups that scale with the fleet.
--
-- Phase 10 of the roadmap, brought forward. Two checks run on every position
-- and grow with scale:
--
--   * the road lookup (speed_limit_at, and the wrong-way check it shares) scans
--     road_segments with a latitude/longitude bounding box, whose btree index
--     narrows only by latitude - fine for one district, tens of milliseconds
--     per check once a city's few hundred thousand segments are imported;
--   * the radar (nearby_vehicles, and the collision check beside it) scans every
--     live position with no location index at all - fine at a few vehicles,
--     noticeable in the hundreds.
--
-- A GiST index over a geometry fixes both. This adds that geometry as a
-- generated column (so it can never drift from lat/lng), indexes it, and swaps
-- the two hot lookups' box-and-planar prefilter for ST_DWithin, which the index
-- answers directly.
--
-- IMPORTANT: this is the one migration the PGlite test harness cannot exercise.
-- PGlite (Postgres compiled to WASM) cannot load PostGIS, so everything here is
-- inside a guard and is a no-op there: the planar functions from migrations 12
-- and 21 stay in force, and their tests keep passing. The accelerated path can
-- only be confirmed on a Supabase branch database. The planar path remains the
-- behaviour contract; this only changes how fast the same answer is found.

do $$
begin
  -- Where PostGIS is not available - the test harness, above all - leave the
  -- planar distance path exactly as it was. Same answer, no index.
  if not exists (select 1 from pg_available_extensions where name = 'postgis') then
    raise notice 'postgis unavailable; keeping the planar distance path';
    return;
  end if;

  create extension if not exists postgis;

  -- PostGIS installs into a normal schema (on Supabase: extensions; a missing
  -- schema in a search_path is ignored, so naming both is safe wherever it
  -- landed). Set it for this block so the generated-column expressions, the
  -- geometry type and the GiST opclass resolve during the ALTERs below. The
  -- two functions carry the same search_path of their own, because they call
  -- PostGIS at run time - the reason an empty search_path would have let them
  -- create cleanly and then throw on the first real call.
  set local search_path = public, extensions;

  -- -------------------------------------------------------------------------
  -- Geometry kept in step with lat/lng by the database, and GiST-indexed.
  --
  -- NOTE: `add column ... generated ... stored` rewrites each table under an
  -- ACCESS EXCLUSIVE lock, and vehicle_positions is the live upsert path, so run
  -- this at low traffic. Each later upsert also recomputes the geometry and
  -- maintains the GiST index - acceptable at the scale this is for, but worth a
  -- load check before a large fleet relies on it.
  -- -------------------------------------------------------------------------

  -- One point per live vehicle, derived from its reported position.
  alter table public.vehicle_positions
    add column if not exists geom geometry(Point, 4326)
    generated always as (st_setsrid(st_makepoint(lng, lat), 4326)) stored;
  create index if not exists vehicle_positions_geom_idx
    on public.vehicle_positions using gist (geom);

  -- One line per imported road segment, derived from its two endpoints.
  alter table public.road_segments
    add column if not exists geom geometry(LineString, 4326)
    generated always as (
      st_setsrid(st_makeline(st_makepoint(a_lng, a_lat), st_makepoint(b_lng, b_lat)), 4326)
    ) stored;
  create index if not exists road_segments_geom_idx
    on public.road_segments using gist (geom);

  -- -------------------------------------------------------------------------
  -- The road lookup, answered by the index.
  --
  -- Byte-for-byte the planar speed_limit_at from migration 21, except the road
  -- segment's bounding box + segment_distance_m prefilter becomes ST_DWithin on
  -- the geometry (metres, via geography), ordered by true distance. The zone
  -- step, the heading test, and all four fallbacks are unchanged.
  -- -------------------------------------------------------------------------

  execute $exec$
    create or replace function public.speed_limit_at(
      p_lat     double precision,
      p_lng     double precision,
      p_heading double precision
    ) returns table (limit_kmh real, source text, place text)
    language plpgsql
    stable
    security definer
    set search_path = public, extensions
    as $fn$
    declare
      near_m  constant double precision := 20;
      pt      geography := st_setsrid(st_makepoint(p_lng, p_lat), 4326)::geography;
      z_limit real;
      z_name  text;
      r_name  text;
      r_class text;
      r_limit real;
      c_limit real;
    begin
      select z.speed_limit_kmh, z.name into z_limit, z_name
        from public.zones z
       where z.active
         and z.speed_limit_kmh is not null
         and p_lat between z.min_lat and z.max_lat
         and p_lng between z.min_lng and z.max_lng
         and public.point_in_polygon(p_lat, p_lng, z.polygon)
       order by z.speed_limit_kmh
       limit 1;
      if z_limit is not null then
        return query select z_limit, 'zone'::text, z_name;
        return;
      end if;

      select s.name, s.highway, s.maxspeed_kmh into r_name, r_class, r_limit
        from public.road_segments s
       where st_dwithin(s.geom::geography, pt, near_m)
         and (
           public.heading_gap(p_heading, s.bearing) < 45
           or (not s.oneway and public.heading_gap(p_heading, s.bearing + 180) < 45)
         )
       order by st_distance(s.geom::geography, pt)
       limit 1;

      if r_limit is not null then
        return query select r_limit, 'road'::text, coalesce(r_name, 'this road');
        return;
      end if;

      if r_class is not null then
        select c.limit_kmh into c_limit from public.road_class_limits c where c.highway = r_class;
        if c_limit is not null then
          return query select c_limit, 'road_class'::text, coalesce(r_name, r_class);
          return;
        end if;
      end if;

      return query select public.speed_limit_kmh(), 'default'::text, null::text;
    end;
    $fn$;
  $exec$;

  -- -------------------------------------------------------------------------
  -- The radar, answered by the index.
  --
  -- The planar nearby_vehicles from migration 12, with the box + approx_distance
  -- prefilter replaced by ST_DWithin over the position index. The ownership
  -- check, the opaque reference, the staleness window, the warned flag and the
  -- cap of 40 are unchanged.
  -- -------------------------------------------------------------------------

  execute $exec$
    create or replace function public.nearby_vehicles(
      p_vehicle_id uuid,
      p_radius_m   real default 400
    ) returns table (
      ref          text,
      lat          double precision,
      lng          double precision,
      speed        real,
      heading      real,
      vehicle_type text,
      is_emergency boolean,
      warned       boolean
    )
    language plpgsql
    security definer
    set search_path = public, extensions
    as $fn$
    declare
      radius  real := least(greatest(coalesce(p_radius_m, 400), 50), 1000);
      me      geography;
    begin
      if not exists (
        select 1 from public.vehicles v
        where v.id = p_vehicle_id and v.owner = (select auth.uid())
      ) then
        raise exception 'Not your vehicle.' using errcode = '42501';
      end if;

      select p.geom::geography into me
      from public.vehicle_positions p
      where p.vehicle_id = p_vehicle_id;

      if me is null then
        return;
      end if;

      return query
      select
        substr(md5(p.vehicle_id::text || p_vehicle_id::text), 1, 12),
        p.lat,
        p.lng,
        p.speed,
        p.heading,
        v.vehicle_type,
        v.is_emergency_authorized,
        exists (
          select 1
          from public.corridor_warnings w
          join public.corridors c on c.id = w.corridor_id
          where w.vehicle_id = p.vehicle_id
            and c.status = 'ACTIVE'
            and c.expires_at > now()
        )
      from public.vehicle_positions p
      join public.vehicles v on v.id = p.vehicle_id
      where p.vehicle_id <> p_vehicle_id
        and p.updated_at > now() - interval '15 seconds'
        and st_dwithin(p.geom::geography, me, radius)
      order by st_distance(p.geom::geography, me)
      limit 40;
    end;
    $fn$;
  $exec$;

  raise notice 'postgis spatial index installed; hot lookups now use the GiST index';
exception when others then
  -- If anything here fails, the planar functions are still in place from the
  -- earlier migrations, so the system keeps working - just without the index.
  raise warning 'postgis acceleration skipped: %', sqlerrm;
end
$$;
