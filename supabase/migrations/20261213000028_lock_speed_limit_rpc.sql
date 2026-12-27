-- Supabase security advisor tidy-up (lint 0028).
--
-- speed_limit_kmh() is SECURITY DEFINER and was executable by the anon role via
-- /rest/v1/rpc/speed_limit_kmh. It only returns the configured speed limit - a
-- non-secret constant the app already shows - so this is cosmetic, not a leak.
-- Still, nothing signed-out needs to read it, so revoke anon and leave it to
-- authenticated callers (the app reads it while signed in).
--
-- The function stays SECURITY DEFINER on purpose: it reads public.settings,
-- which is locked down to clients, so it must run with owner rights. The
-- remaining "authenticated can execute a SECURITY DEFINER function" advisories
-- are expected for a PostgREST RPC API - every such function self-authorizes
-- internally (ownership or is_operator()).
-- Revoke from public too: if anon's privilege came via PUBLIC rather than an
-- explicit grant, revoking from anon alone is a no-op. Re-assert authenticated
-- so the app keeps access.
revoke execute on function public.speed_limit_kmh() from anon, public;
grant execute on function public.speed_limit_kmh() to authenticated;
