-- Which vehicles an operator has already dealt with.
--
-- The console lists vehicles that need attention, and an operator could not say
-- "I have this one": a card left only when it grew old. One row per vehicle says
-- up to what moment it has been dealt with. Anything newer brings it back.
--
-- It is kept here, not in the browser, so that every operator sees it.

create table public.attention_handled (
  vehicle_id uuid primary key references public.vehicles (id) on delete cascade,
  up_to      timestamptz not null,
  handled_by uuid references auth.users (id) on delete set null,
  handled_at timestamptz not null default now()
);

create index attention_handled_by_idx on public.attention_handled (handled_by);

alter table public.attention_handled enable row level security;

-- Operators only. A driver must not be able to put away their own rule breaks.
create policy attention_handled_operators on public.attention_handled
  for all to authenticated
  using ((select public.is_operator()))
  with check ((select public.is_operator()));

revoke all on public.attention_handled from anon;

create or replace function public.stamp_attention_handled()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.handled_by := auth.uid();
  new.handled_at := now();
  -- A moment still to come would silence the vehicle for good.
  new.up_to := least(new.up_to, now());
  -- Two operators may press at once; the slower one must not bring back what
  -- the other has dealt with.
  if tg_op = 'UPDATE' then
    new.up_to := greatest(new.up_to, old.up_to);
  end if;
  return new;
end;
$$;

create trigger attention_handled_stamp
  before insert or update on public.attention_handled
  for each row execute function public.stamp_attention_handled();

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.attention_handled;
  end if;
end
$$;
