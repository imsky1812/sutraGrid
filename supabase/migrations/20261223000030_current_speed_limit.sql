-- A speeding break now also says which limit applies where the vehicle is.
--
-- One break lasts for as long as the vehicle is speeding, and keeps the
-- strictest limit it was broken against. That is right for the record and wrong
-- for the live view: a driver who left a 25 zone at 78, on a road that allows
-- 80, was still "53 over the 25 limit", and the break stayed open because 78 is
-- within 5 of the new limit.

create or replace function public.record_speed_violation()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  lim       record;
  broken    record;
begin
  select * into lim from public.speed_limit_at(new.lat, new.lng, new.heading);

  select id, coalesce((detail ->> 'now_limit')::real, speed_limit) as now_limit into broken
    from public.violations
   where vehicle_id = new.vehicle_id
     and kind = 'SPEEDING'
     and cleared_at is null
   order by occurred_at desc limit 1;

  if new.speed > lim.limit_kmh then
    if broken.id is null then
      insert into public.violations (vehicle_id, kind, speed, speed_limit, lat, lng, detail)
      values (new.vehicle_id, 'SPEEDING', new.speed, lim.limit_kmh, new.lat, new.lng,
              jsonb_build_object('limit_source', lim.source, 'place', lim.place));
    else
      -- Keep the worst speed, and the strictest limit it was broken against,
      -- with the place that limit belongs to.
      update public.violations
         set speed = greatest(speed, new.speed),
             speed_limit = least(speed_limit, lim.limit_kmh),
             detail = coalesce(detail, '{}'::jsonb)
               || case when lim.limit_kmh < speed_limit
                       then jsonb_build_object('limit_source', lim.source, 'place', lim.place)
                       else '{}'::jsonb end
               || jsonb_build_object('now_limit', lim.limit_kmh, 'now_place', lim.place)
       where id = broken.id;
    end if;
  elsif broken.id is not null
    -- Hovering at one limit is one break. Reaching a faster road is the end of it.
    and (new.speed < lim.limit_kmh - 5 or lim.limit_kmh > broken.now_limit) then
    update public.violations set cleared_at = now() where id = broken.id;
  end if;

  return new;
exception when others then
  -- This now does a zone and road lookup on every position. Like the newer
  -- checks, it must never cost a vehicle its tracking.
  raise warning 'speeding check failed for %: %', new.vehicle_id, sqlerrm;
  return new;
end;
$$;
