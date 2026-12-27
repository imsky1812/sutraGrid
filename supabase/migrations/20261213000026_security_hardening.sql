-- Security hardening: close three gaps found in a security audit.
--
-- These are written as a new migration (never by editing the originals) so the
-- replay stays deterministic: an environment that already ran the earlier files
-- simply applies this one on top.
--
--   M1  A driver could self-grant emergency privilege at INSERT. The original
--       block_emergency_escalation fired BEFORE UPDATE only and compared
--       new.is_emergency_authorized to old; on INSERT there is no old row, so a
--       plain `insert ... (is_emergency_authorized) values (true)` sailed past
--       it. start_corridor gates solely on that flag, so self-granting it let a
--       civilian command real drivers to give way.
--   M2  vehicles_update_own / the insert path let a driver set vehicle_type to a
--       privileged value (AMBULANCE/POLICE/FIRE), which neighbours see on the
--       radar. Type must come from an operator, like the flag.
--   M3  The phone set vehicle_positions.updated_at from its own clock, and every
--       staleness/proximity window trusts it (nearby 15 s, conflicts 6 s,
--       corridor 2 min). A position stamped in the future stayed "fresh". The
--       server must own that timestamp.
--
-- The legitimate grant path, set_emergency_authorization(), is SECURITY DEFINER
-- and runs as the function owner, so current_user is not 'authenticated' there
-- and the guard below does not fire for it. Administrators in the SQL editor run
-- as 'postgres' and are likewise unaffected. Only the client roles are blocked.

-- M1 + M2 -------------------------------------------------------------------

create or replace function public.block_emergency_escalation()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_user in ('authenticated', 'anon') then
    if tg_op = 'INSERT' then
      -- A driver may only ever create an ordinary, unauthorized vehicle.
      if new.is_emergency_authorized then
        raise exception 'is_emergency_authorized cannot be set by this role'
          using errcode = 'P0001';
      end if;
      if new.vehicle_type is distinct from 'NORMAL' then
        raise exception 'vehicle_type cannot be set by this role'
          using errcode = 'P0001';
      end if;
    elsif tg_op = 'UPDATE' then
      if new.is_emergency_authorized is distinct from old.is_emergency_authorized then
        raise exception 'is_emergency_authorized cannot be changed by this role'
          using errcode = 'P0001';
      end if;
      if new.vehicle_type is distinct from old.vehicle_type then
        raise exception 'vehicle_type cannot be changed by this role'
          using errcode = 'P0001';
      end if;
    end if;
  end if;
  return new;
end;
$$;

-- Re-point the trigger at INSERT as well as UPDATE. The original name is reused
-- so there is one trigger, not two.
drop trigger if exists vehicles_block_escalation on public.vehicles;
create trigger vehicles_block_escalation
  before insert or update on public.vehicles
  for each row execute function public.block_emergency_escalation();

-- M3 ------------------------------------------------------------------------

-- The live-position row's timestamp is authoritative server time, never the
-- client's. Buffered history (position_history) keeps its own client timestamps,
-- which are separately bounded to a 12 h window where they are needed for replay.
create or replace function public.stamp_position_server_time()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  -- Only the client roles are untrusted here. Trusted writers (the service
  -- role, an admin in the SQL editor, the test harness simulating the passage
  -- of time) may still set updated_at explicitly; the same current_user test
  -- the emergency guard uses keeps that distinction consistent.
  if current_user in ('authenticated', 'anon') then
    new.updated_at := now();
  end if;
  return new;
end;
$$;

drop trigger if exists vehicle_positions_server_time on public.vehicle_positions;
create trigger vehicle_positions_server_time
  before insert or update on public.vehicle_positions
  for each row execute function public.stamp_position_server_time();
