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
- **Ingest plausibility (impossible-jump detection).** A `BEFORE INSERT OR UPDATE`
  trigger flags any client fix whose implied speed from the vehicle's previous
  fix exceeds a road-vehicle ceiling (540 km/h) as `implausible`
  (`vehicle_positions.implausible`, migration `20261213000027`). It *flags*, not
  rejects, keeping the rule that one bad frame never blocks tracking. Combined
  with the server-owned timestamp (monotonicity) this is the cheap, credible
  defence against the fact that authenticated telemetry proves a key-holder, not
  a true GPS fix.
- **Receipts must apply.** `alert_receipts` inserts now require the alert to be a
  broadcast or addressed to the acknowledging vehicle, not just owned by the
  caller (audit finding E2, migration `20261213000027`).
- **`start_corridor` authorization.** A green corridor opens only for a vehicle
  the caller owns *and* whose operator-granted `is_emergency_authorized` flag is
  set. It does **not** key off `vehicle_type` — the flag is the whole gate — so
  closing the INSERT self-authorization hole (M1) is what protects the corridor;
  `vehicle_type` affects the radar/priority display and signal dispatch only.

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
  integrity-protected in transit, rejects *out-of-range* values with database
  constraints, and now flags *physically impossible* jumps (above); it is not
  spoof-proof and does not attest the device.
- The phone is a **proxy** for the vehicle, not a vehicle sensor.
- SUTRA is **research / advisory, not enforcement.** A flagged violation is not a
  legal challan — that needs a VAHAN registration link and an approved device
  under the Motor Vehicles Act (§136). Position SUTRA accordingly.

## Measured, not asserted

`node tools/evaluate.mjs` drives the real triggers over seeded, labelled drives
and writes [`docs/evaluation-results.md`](docs/evaluation-results.md). Current run:

- **Speeding** (limit 50 km/h, 2000 samples, Gaussian GPS speed error σ = 3 km/h):
  precision ~93%, recall ~93%, false-positive rate ~6%. The gap from 100% is the
  cost of measurement noise near the threshold, not a logic error — a hysteresis
  band or N-of-M confirmation would lower the false-positive rate.
- **Impossible-jump plausibility** (1000 balanced samples): 100% — the teleport
  and normal-move distributions are cleanly separated by the 540 km/h ceiling.
- **Ingest latency**, one client upsert through the full trigger cascade: median
  ~1.7 ms (in-process WASM Postgres; indicative, not a production benchmark).

This is a simulation with a stated noise model, not field drives — we have no
labelled real-world data. It is still a far stronger claim than "the rules exist."

## Deliberately NOT built (scope discipline)

- **No SCMS-style PKI and no C-V2X / DSRC radio stack.** For a cooperative,
  phone-as-proxy research system these are enormous effort for no marginal
  credibility. A device-key registry (below) plus the plausibility checks above
  tell the same integrity story far more cheaply.

## Remaining / future work

- **Per-user rate limiting** on the user-facing Edge Functions (`directions`,
  `geocode`, `nearby`, `corridor`). They keep `verify_jwt = true`, so only a valid
  Supabase JWT reaches them, but they do not yet identify the user and throttle
  per user, nor cache upstream (OSRM/Nominatim/Google Places) results. A script
  holding the publishable key could still burn quota.
- **Device attestation** (Play Integrity / App Attest) and a device-key registry
  with revocation — the proper answer to key extraction; future scope.
- **Radar reference privacy:** `nearby_vehicles` returns a stable
  `md5(vehicle || caller)` reference per pair; a daily salted reference would stop
  a driver from following one stranger over time.
- **Leaked-password protection is OFF** (verified 2026-12-13 via the Supabase
  security advisor). Enable it in the dashboard: Authentication → Password
  security → the HaveIBeenPwned check. It is the only hosted-auth gap the
  advisor flags — email confirmation and OTP expiry are not flagged.
- **Every regulatory specific** cited in the research notes (AIS-140, DPDP,
  AIS-230) is **unverified** — it came from search snippets. Verify each against
  its primary document before a paper cites it; the advisor cannot check these.
- **Advisor note (expected, not defects):** the 11 `authenticated`-callable
  `SECURITY DEFINER` RPC functions are the app's intended API and each
  self-authorizes (ownership or `is_operator()`); the four RLS-enabled tables
  with no policy (`conflict_warnings`, `operator_invites`, `wrong_way_streaks`,
  `zone_presence`) are internal, written by triggers and read via definer paths,
  so no client policy is wanted. `speed_limit_kmh()`'s `anon` EXECUTE was
  revoked (migration `20261213000028`).

## Reporting

This is a student research project with a public repository. Please open a GitHub
issue for anything security-relevant rather than posting exploit detail publicly.
