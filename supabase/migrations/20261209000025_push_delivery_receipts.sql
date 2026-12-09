-- Push delivery receipts: did the phone actually get it?
--
-- Sending a push is two steps, and until now only the first was read. The
-- `notify` function hands Expo a batch and gets back a *ticket* per message:
-- status "ok" means Expo accepted it, not that the phone received it. FCM can
-- still drop it afterwards - the device uninstalled, the rate was exceeded, the
-- sender id was wrong - and that only shows up in a *receipt*, fetched from Expo
-- minutes later with the ticket id.
--
-- So a push the console reported as sent could have been silently dropped by
-- FCM, and nobody would know. This records every ticket id, checks the receipts
-- a quarter-hour later, and marks each push delivered or failed. A device Expo
-- now reports as unregistered is forgotten, the same as on the send path.
--
-- This is the counterpart to alert_receipts (migration 24). An alert_receipt
-- means "an open app received it over Realtime"; a push_receipt here means "FCM
-- delivered the push to the device". A closed app leaves the first empty and
-- the second filled; an open app that was also pushed fills both.

-- ---------------------------------------------------------------------------
-- One row per push ticket.
-- ---------------------------------------------------------------------------

create table public.push_receipts (
  -- Expo's receipt id, taken from the send ticket. The handle used to ask Expo
  -- whether this particular push was delivered.
  ticket_id   text primary key,
  alert_id    bigint not null references public.alerts (id) on delete cascade,
  -- The device the push was addressed to. Kept so a DeviceNotRegistered receipt
  -- can forget exactly that device, and so a driver may read their own.
  token       text not null,
  status      text not null default 'pending'
                check (status in ('pending', 'delivered', 'failed')),
  -- Expo's error code on a failed receipt (DeviceNotRegistered, MessageTooBig,
  -- MessageRateExceeded, MismatchSenderId, ...). Null while pending or delivered.
  error       text,
  created_at  timestamptz not null default now(),
  checked_at  timestamptz
);

-- The poller asks for pending tickets oldest first; a partial index keeps that
-- cheap as delivered rows accumulate.
create index push_receipts_pending_idx
  on public.push_receipts (created_at)
  where status = 'pending';
create index push_receipts_alert_idx on public.push_receipts (alert_id);

alter table public.push_receipts enable row level security;

-- An operator sees every push's fate; a driver sees only pushes sent to one of
-- their own devices. Mirrors receipts_select_own on alert_receipts. There is no
-- client write policy at all: rows are written only by the functions below,
-- under the service key.
create policy push_receipts_select_own on public.push_receipts
  for select to authenticated using (
    public.is_operator()
    or exists (
      select 1 from public.device_tokens d
      where d.token = push_receipts.token and d.user_id = (select auth.uid())
    )
  );

-- ---------------------------------------------------------------------------
-- Recording tickets, on the send path.
-- ---------------------------------------------------------------------------

/**
 * Record the tickets `notify` got back, so their receipts can be checked later.
 *
 * p_rows is a json array of { ticket_id, alert_id, token }. A ticket id Expo
 * has already given us is ignored, so a replayed send records nothing twice.
 */
create or replace function public.record_push_tickets(p_rows jsonb)
returns integer
language sql
security definer
set search_path = ''
as $$
  with incoming as (
    select
      r->>'ticket_id'          as ticket_id,
      (r->>'alert_id')::bigint as alert_id,
      r->>'token'              as token
    from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb)) as r
    where r->>'ticket_id' is not null
  ),
  saved as (
    insert into public.push_receipts (ticket_id, alert_id, token)
    select ticket_id, alert_id, token from incoming
    on conflict (ticket_id) do nothing
    returning 1
  )
  select count(*)::integer from saved;
$$;

-- ---------------------------------------------------------------------------
-- Checking receipts, on the poll path.
-- ---------------------------------------------------------------------------

/**
 * The ticket ids still waiting for a receipt and old enough to have one.
 *
 * Expo keeps receipts for 24 hours and asks senders to wait a little before the
 * first check, so pushes younger than p_older_than_seconds are left alone. A
 * ticket that never gets a receipt simply stays pending and ages out with the
 * table's retention.
 */
create or replace function public.pending_push_tickets(
  p_older_than_seconds integer default 900,
  p_limit              integer default 1000
)
returns table (ticket_id text)
language sql
security definer
set search_path = ''
as $$
  select p.ticket_id
  from public.push_receipts p
  where p.status = 'pending'
    and p.created_at < now() - make_interval(secs => greatest(coalesce(p_older_than_seconds, 900), 0))
  order by p.created_at
  limit least(coalesce(p_limit, 1000), 1000);
$$;

/**
 * Apply the receipts Expo returned.
 *
 * p_results is a json array of { ticket_id, status, error }, where status is
 * "ok" or "error". An "ok" receipt marks the push delivered; anything else
 * marks it failed and keeps Expo's error code. A DeviceNotRegistered receipt
 * also forgets that device, exactly as the send path does, so a dead phone
 * stops being pushed to.
 */
create or replace function public.apply_push_receipts(p_results jsonb)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  updated integer;
  gone    jsonb;
begin
  with results as (
    select
      r->>'ticket_id' as ticket_id,
      r->>'status'    as status,
      r->>'error'     as error
    from jsonb_array_elements(coalesce(p_results, '[]'::jsonb)) as r
    where r->>'ticket_id' is not null
  ),
  applied as (
    update public.push_receipts p
       set status     = case when res.status = 'ok' then 'delivered' else 'failed' end,
           error      = case when res.status = 'ok' then null else res.error end,
           checked_at = now()
    from results res
    where p.ticket_id = res.ticket_id
      and p.status = 'pending'
    returning p.token, p.created_at, res.error
  )
  -- Count what settled, and collect only the devices this call found
  -- unregistered, each with the time its push was sent.
  select
    count(*)::integer,
    coalesce(
      jsonb_agg(jsonb_build_object('token', token, 'sent_at', created_at))
        filter (where error = 'DeviceNotRegistered'),
      '[]'::jsonb
    )
  into updated, gone
  from applied;

  -- Forget a device Expo reports as unregistered, the same as on send - but
  -- only the ones in this call, and only if the device has not been registered
  -- again since that push was sent. A token can move to another account
  -- (register_push_token), and an old failure must never drop a live, newer
  -- registration of the same token.
  delete from public.device_tokens d
   using jsonb_to_recordset(gone) as g(token text, sent_at timestamptz)
   where d.token = g.token
     and d.updated_at <= g.sent_at;

  return updated;
end;
$$;

-- All three are server-only. A client that could record tickets would poison
-- the delivery record; one that could apply receipts could mark someone's push
-- delivered, or forget someone else's device.
revoke execute on function public.record_push_tickets(jsonb) from public, anon, authenticated;
revoke execute on function public.pending_push_tickets(integer, integer) from public, anon, authenticated;
revoke execute on function public.apply_push_receipts(jsonb) from public, anon, authenticated;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.record_push_tickets(jsonb) to service_role;
    grant execute on function public.pending_push_tickets(integer, integer) to service_role;
    grant execute on function public.apply_push_receipts(jsonb) to service_role;
  end if;
end
$$;

-- ---------------------------------------------------------------------------
-- Live in the console, and retained.
-- ---------------------------------------------------------------------------

-- The select policy above lets an operator read every row, so publishing widens
-- nothing - the console sees a push flip from pending to delivered or failed.
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (
       select 1 from pg_publication_tables
       where pubname = 'supabase_realtime'
         and schemaname = 'public'
         and tablename = 'push_receipts'
     ) then
    alter publication supabase_realtime add table public.push_receipts;
  end if;
end
$$;

-- A receipt is only interesting next to its alert, which is kept 30 days, so the
-- receipts follow the same window.
insert into public.retention_policy (table_name, keep_days)
values ('push_receipts', 30)
on conflict (table_name) do nothing;

-- ---------------------------------------------------------------------------
-- Firing the check on a schedule.
-- ---------------------------------------------------------------------------

/**
 * Ask the push-receipts function to check what is pending.
 *
 * Same shape as request_alert_push: reads its address and key from Vault, does
 * nothing without pg_net or the secrets, and never raises - a missed check just
 * leaves rows pending until the next run.
 */
create or replace function public.request_push_receipt_check()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  base_url text;
  api_key  text;
begin
  if not exists (
    select 1 from pg_catalog.pg_proc p
    join pg_catalog.pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'net' and p.proname = 'http_post'
  ) then
    return;
  end if;

  -- Nothing to check: do not wake the function.
  if not exists (select 1 from public.push_receipts where status = 'pending') then
    return;
  end if;

  execute $q$
    select
      (select decrypted_secret from vault.decrypted_secrets where name = 'sutra_project_url'),
      (select decrypted_secret from vault.decrypted_secrets where name = 'sutra_push_key')
  $q$ into base_url, api_key;

  if base_url is null or api_key is null then
    raise warning 'push receipts not configured: missing vault secrets';
    return;
  end if;

  execute $q$
    select net.http_post(
      url := $1,
      body := $2,
      headers := $3,
      timeout_milliseconds := 10000
    )
  $q$
  using
    base_url || '/functions/v1/push-receipts',
    '{}'::jsonb,
    jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || api_key
    );
exception when others then
  raise warning 'push receipt check failed to fire: %', sqlerrm;
end;
$$;

revoke execute on function public.request_push_receipt_check() from public, anon, authenticated;

-- Every five minutes, best-effort. Guarded exactly like the nightly prune: the
-- function is the contract, the schedule is a convenience that the PGlite
-- harness does without.
do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron;
    perform cron.schedule('sutra-push-receipts', '*/5 * * * *', 'select public.request_push_receipt_check()');
  end if;
exception when others then
  raise notice 'pg_cron unavailable, skipping push-receipt schedule: %', sqlerrm;
end
$$;
