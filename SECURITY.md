# SUTRA Grid — security model and setup

This is the honest, practical security note for SUTRA. It states what the system
protects, what it does **not**, and the one deployment step the hardened Edge
Functions require.

## What SUTRA protects

- **Emergency privilege cannot be self-granted.** `vehicles.is_emergency_authorized`
  and a privileged `vehicles.vehicle_type` (AMBULANCE/POLICE/FIRE) are refused for
  client roles by a `BEFORE INSERT OR UPDATE` trigger (`block_emergency_escalation`,
  migration `20261213000026_security_hardening`). Only an operator, through the
  `SECURITY DEFINER` function `set_emergency_authorization`, may grant them — and
  every grant is recorded in `emergency_grants`.
- **The live-position timestamp is server-owned.** A trigger stamps
  `vehicle_positions.updated_at = now()` for client roles, so a phone cannot back-
  or post-date a fix to dodge the staleness/proximity windows (nearby 15 s,
  conflicts 6 s, corridor 2 min). Buffered offline history keeps its own client
  timestamps, bounded to 12 h where replay needs them.
- **Row-level security on every table.** Drivers see only their own vehicles;
  operators see all through `is_operator()`. Internal functions are revoked from
  the public API.
- **Database-only Edge Functions require an internal secret** (see below) and fail
  closed without it.

## Required setup: the internal Edge Function secret

`notify`, `signal-dispatch` and `push-receipts` are called by the database
(`pg_net`) and `pg_cron`, never by the app. Their `verify_jwt` is **off** (see
`supabase/config.toml`) so a non-JWT secret can be used as the Bearer, and each
function verifies that secret with a constant-time comparison and **refuses every
request when it is unset**. Two values must be set to the **same** fresh random
string (not the anon key):

1. The function environment variable:

   ```sh
   npx supabase secrets set SUTRA_INTERNAL_SECRET="$(openssl rand -hex 32)"
   ```

2. The Vault secret the database sends as the Bearer. In the Supabase SQL editor:

   ```sql
   -- Set sutra_push_key to the SAME value as SUTRA_INTERNAL_SECRET above.
   select vault.create_secret('<the same random value>', 'sutra_push_key');
   -- (or update it if it already exists)
   ```

Until both are set, pushes and signal dispatch are refused (fail closed). This is
deliberate: an unset secret must never fall back to "any valid JWT", which is what
originally left these endpoints reachable with the public anon key.

## What SUTRA does NOT claim

- **Authenticated telemetry proves a key-holder, not the truth of a GPS fix.** A
  phone with a valid session can still report a spoofed position. SUTRA is
  integrity-protected in transit and rejects *implausible* values with database
  range checks; it is not spoof-proof and does not attest the device.
- The phone is a **proxy** for the vehicle, not a vehicle sensor.
- SUTRA is **research / advisory, not enforcement.** A flagged violation is not a
  legal challan — that needs a VAHAN registration link and an approved device
  under the Motor Vehicles Act (§136). Position SUTRA accordingly.
- Performance figures are **not benchmarked.** Any "per-fix" cost cited in the
  docs is illustrative until measured.

## Remaining / future work

- **Per-user rate limiting** on the user-facing Edge Functions (`directions`,
  `geocode`, `nearby`, `corridor`). They keep `verify_jwt = true`, so only a valid
  Supabase JWT reaches them, but they do not yet identify the user and throttle
  per user, nor cache upstream (OSRM/Nominatim/Google Places) results. A script
  holding the publishable key could still burn quota.
- **Ingest plausibility checks** (speed-vs-distance, timestamp monotonicity,
  impossible-jump rejection) as the credible defence against spoofing.
- **Device attestation** (Play Integrity / App Attest) and a device-key registry
  with revocation — the proper answer to key extraction; future scope.
- **Radar reference privacy:** `nearby_vehicles` returns a stable
  `md5(vehicle || caller)` reference per pair; a daily salted reference would stop
  a driver from following one stranger over time.
- **Forged self-receipts:** a driver can insert `alert_receipts` for their own
  vehicle against alerts not addressed to it (a data-integrity nuisance, not a
  cross-vehicle breach). Add an `exists` check that the alert applies.

## Reporting

This is a student research project with a public repository. Please open a GitHub
issue for anything security-relevant rather than posting exploit detail publicly.
