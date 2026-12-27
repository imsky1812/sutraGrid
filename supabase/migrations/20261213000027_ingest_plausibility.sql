-- Ingest plausibility + a receipt integrity fix, from the security audit's
-- "add an honest evaluation and a cheap spoofing defence" recommendation.
--
-- Two independent changes:
--
-- 1. Plausibility flag on vehicle_positions. Authenticated telemetry proves a
--    key-holder, not the truth of a GPS fix: a phone with a valid session can
--    still report a spoofed position. The credible, cheap defence is not a PKI
--    or a radio stack but a plausibility check at ingest. We flag (never drop) a
--    fix whose implied speed from the vehicle's previous fix is physically
--    impossible for a road vehicle. Flagging, not rejecting, keeps the system's
--    rule that one bad frame never blocks tracking; the flag is there for the
--    operator and for evaluation. Timestamp monotonicity is already enforced:
--    updated_at is server-stamped for client roles (migration ...000026), so a
--    client cannot move time backwards to fake a slow jump.
--
-- 2. Receipt applies-to check (audit finding E2, downgraded to low/medium: the
--    caller must already own the vehicle, so this is self-acknowledgement
--    nuisance, not a cross-vehicle breach). The old insert policy let a driver
--    write an alert_receipts row for any alert against a vehicle they own, even
--    an alert not addressed to that vehicle. Require that the alert actually
--    applies: a broadcast, or one addressed to this vehicle.

-- 1a. The flag. Default false; nullable-free so every row has a definite value.
alter table public.vehicle_positions
  add column if not exists implausible boolean not null default false;

-- 1b. The check. Reuses approx_distance_m (green corridor). Client roles only,
-- matching the server-time stamp and the emergency guard: trusted writers (the
-- service role, the SQL editor, the test/eval harness that simulates time and
-- teleports fixtures on purpose) are left alone.
-- SECURITY INVOKER (the default): the current_user gate below must see the real
-- caller's role, not this function's owner. The function only reads NEW/OLD and
-- a public immutable helper, so it needs no elevated rights.
create or replace function public.flag_implausible_jump()
returns trigger language plpgsql set search_path = '' as $$
declare
  -- A road vehicle cannot exceed ~540 km/h. Anything above this between two
  -- consecutive fixes is a teleport: a spoof, a GPS glitch, or a clock lie.
  ceiling_mps constant double precision := 150.0;
  -- Below this gap we cannot judge an implied speed (two fixes in the same
  -- instant divide by ~zero); leave the flag as it is.
  min_gap_s constant double precision := 0.5;
  gap_s     double precision;
  dist_m    double precision;
begin
  if current_user not in ('authenticated', 'anon') then
    return new;  -- trusted writer; do not second-guess it
  end if;

  -- No previous fix to compare against on a first insert.
  if tg_op = 'UPDATE' and old.updated_at is not null then
    gap_s := extract(epoch from (now() - old.updated_at));
    if gap_s >= min_gap_s then
      dist_m := public.approx_distance_m(old.lat, old.lng, new.lat, new.lng);
      new.implausible := (dist_m / gap_s) > ceiling_mps;
      return new;
    end if;
  end if;

  new.implausible := false;
  return new;
end;
$$;

-- Fires independently of the server-time stamp: it reads now() and the old row
-- directly, so trigger order does not matter.
drop trigger if exists vehicle_positions_plausibility on public.vehicle_positions;
create trigger vehicle_positions_plausibility
  before insert or update on public.vehicle_positions
  for each row execute function public.flag_implausible_jump();

-- 2. Receipt applies-to check.
drop policy if exists receipts_insert_own on public.alert_receipts;
create policy receipts_insert_own on public.alert_receipts
  for insert to authenticated
  with check (
    exists (select 1 from public.vehicles v
             where v.id = vehicle_id and v.owner = (select auth.uid()))
    and exists (
      select 1 from public.alerts a
       where a.id = alert_id
         and (a.vehicle_id is null or a.vehicle_id = alert_receipts.vehicle_id)
    )
  );
