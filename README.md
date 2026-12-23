# SUTRA — Real-Time Vehicle Telemetry

A driver's phone streams live GPS to Supabase. An operator watches the fleet on
a map, sends alerts, and reviews where and when rules were broken.

| Component | What it is | Status |
| --- | --- | --- |
| `mobile/` | Expo (React Native) vehicle client | current |
| `admin-dashboard/` | Operator + driver console, vanilla JS | current |
| `supabase/` | Postgres schema, RLS, Edge Functions, tests | current |

The original Kotlin client (`apk/`) and Node WebSocket relay (`backend-mock/`)
were removed once the Expo app and Supabase replaced them. They remain in git
history if ever needed.

**Live**

- Dashboard — https://sutra-control.expo.app
- Demo, no account — https://sutra-control.expo.app/?demo
- Supabase project — `ytqpjxpzhgintwpbujcy`
- Android APK — built via EAS, see *Setup*

---

## How it works

```mermaid
sequenceDiagram
    participant App as Expo client
    participant SB as Supabase
    participant Dash as Console

    App->>SB: sign in (email + password)
    App->>SB: select vehicles (RLS: own only)
    Note over App: expo-location background task starts
    loop every 1s moving or emergency, 3s slow, 10s parked
        App->>SB: upsert vehicle_positions
        Note over SB: constraints validate,<br/>triggers append history + violations
        SB-->>Dash: Realtime postgres_changes
    end
    Dash->>SB: insert alert (operators only)
    SB-->>App: Realtime alert, scoped by RLS
    Note over App: beep + notification
```

One account works in both the app and the dashboard. Role is decided by data,
not by a separate login.

---

## Roles

| | Operator | Driver |
| --- | --- | --- |
| Fleet map and list | every vehicle | own vehicles |
| Drive history and violations | every vehicle | own vehicles |
| Send alerts | yes | no |
| Green corridor | watch all | open one, only if authorized |

An operator is a row in `operators`. Nobody can self-promote: the table has no
insert policy. Access is granted by adding an address to `operator_invites`,
which a trigger honours on signup.

The console is deliberately **one interface for both roles**. Scope is enforced
by row-level security rather than by hiding things in the browser, so an
operator's list contains every vehicle because the database returns every
vehicle.

An operator sees each alert land. The app writes an `alert_receipts` row the
moment an alert reaches it open, and the console shows those live against each
alert and on the vehicle's card, and warns before sending to an offline
vehicle. A missing receipt reads "not yet seen in the app", never "failed": an
alert pushed to a closed app leaves no receipt.

The console opens on what needs someone now: active corridors, vehicles about to
cross paths, speeding, and rule breaks in the last few minutes. Everything about
one vehicle is on one page with its own address (`#/vehicle/<id>`), so it can be
linked and the Back button works.

An operator can mark a card *Handled*. It goes from every operator's console
(`attention_handled`) and comes back when something newer happens to that
vehicle. An active corridor cannot be put away. The bell in the header turns on a
sound for anything new, and a desktop notification while another window is in
front; it is off until asked for. *Activity* can be searched, goes back as far as
events are kept, and saves a weekly report as a CSV file.

It is plain ES modules with no build step:

| In `admin-dashboard/` | What it holds |
| --- | --- |
| `js/attention.js`, `fleet.js`, `describe.js`, `week.js`, `activity.js`, `report.js`, `outline.js`, `router.js`, `console-math.js`, `replay-math.js` | What to show. No page needed, tested in Node |
| `js/store.js`, `live.js`, `backend.js`, `pages.js`, `handled.js` | The data: one shared state, kept fresh from Realtime and a 15 second re-read |
| `js/notify.js` | The sound and the desktop notification |
| `js/map.js`, `corridors.js`, `zones.js`, `heatmap.js`, `replay.js` | What is drawn on the map |
| `js/panels/` | One file for each panel |
| `css/` | Colours and type, layout, panels, map |

`supabase/tests/console_queries.test.mjs` runs every query found in that source
against the real schema, because nothing else would notice a misspelled column.

---

## The driver app

A shift has two views, and the vehicle's speed chooses between them. Above
10 km/h the **driving view** opens: the map, the speed, at most one warning at a
time, and one large button. After 20 seconds at rest the **planner** comes back
with four tabs: *Go to*, *Corridor*, *Around me* and *Settings*. Either can be
opened by hand. The screen stays on while driving.

The large button does whatever matters most: dismiss the warning, end the
corridor, open one, or open the planner. For 0.6 seconds after it changes it
ignores a press, so a finger already on its way does nothing it did not mean.
Ending a corridor takes a second press.

The speed is the phone's, and it says "No GPS" rather than showing a number
older than 5 seconds. Android passes an unknown speed on as 0, so a 0 that no
car could have braked to is not believed.

| In `mobile/` | What it holds |
| --- | --- |
| `app/` | The routes: sign-in, vehicles, the shift, trips and history |
| `src/driving/` | What to show: which view, which warning, what the button does. No screen needed |
| `src/shift/` | What a shift does: reporting, alerts, position, destination, corridor |
| `src/screens/` | The two views, the map and the planner's tabs |
| `src/theme.ts`, `src/ui.tsx`, `src/icons.tsx` | Colours, type and controls, for Day and Night |

---

## Security model

Emergency privilege is a database column an administrator sets, not something a
driver can claim — at either INSERT or UPDATE.

- `vehicles.is_emergency_authorized` and `vehicles.vehicle_type` are protected by
  a `BEFORE INSERT OR UPDATE` trigger (`block_emergency_escalation`), because
  Postgres has no column-level RLS. A client role (`authenticated`/`anon`) that
  tries to set the flag, or to set/alter `vehicle_type` to a privileged value
  (AMBULANCE/POLICE/FIRE), gets `P0001` — whether it inserts a new row or updates
  an existing one. An operator still grants both through the checked
  `set_emergency_authorization` function, which runs as the owner and records
  who granted what. (An earlier version guarded `UPDATE` only, so the flag could
  be self-granted at INSERT; closed in migration
  `20261213000026_security_hardening`, with tests on both paths.)
- `vehicle_positions` has **no emergency column at all**. Status is derived by
  joining to `vehicles`, so a modified client has nothing to forge there.
- `vehicle_positions.updated_at` is **stamped server-side** by a trigger for
  client roles, so a phone cannot back- or post-date a fix to dodge the
  staleness and proximity windows that read it. Buffered offline history keeps
  its own client timestamps, separately bounded to 12 h.
- Range checks on latitude, longitude, speed and heading are database
  constraints, not application code.
- History and violations are written by triggers, so they cannot be skipped by a
  modified client.
- Alerts are readable only by their addressee or as a broadcast. Only operators
  can send, and only under their own identity.
- The database-only Edge Functions (`notify`, `signal-dispatch`,
  `push-receipts`) require a dedicated internal secret as their Bearer and
  **fail closed** without it — the public anon key alone cannot reach them. See
  [SECURITY.md](SECURITY.md) for the required `SUTRA_INTERNAL_SECRET` setup.
- A phone cannot teleport past the proximity windows: a trigger flags any fix
  whose implied speed from the previous fix is physically impossible
  (`vehicle_positions.implausible`). It flags rather than drops, so one bad
  frame never blocks tracking — the cheap, credible answer to "signing proves a
  key-holder, not a true GPS fix." Detection is measured, not asserted (below).
- A driver can only acknowledge an alert that is a broadcast or addressed to
  their vehicle, not any alert against a vehicle they happen to own.

### What this does *not* claim

Being honest about the boundary matters more than overstating it:

- **Authenticated telemetry proves a key-holder, not the truth of a GPS fix.** A
  phone with a valid session can still report a spoofed position. SUTRA defends
  against *out-of-range* data with range checks (speed/lat/lng/heading) and
  flags *physically impossible* jumps (the plausibility trigger above), but it
  is **not** spoof-proof and does not attest the device. Device attestation is
  future work.
- The phone is a **proxy** for the vehicle, not a vehicle sensor.
- SUTRA is **research/advisory, not enforcement**: a flagged violation is not a
  legal challan (that needs a VAHAN link and an approved device under the Motor
  Vehicles Act).
- User-facing Edge Functions require a valid Supabase JWT; **per-user
  rate-limiting is not yet implemented** (see [SECURITY.md](SECURITY.md)).

Authorize a vehicle:

```sql
update public.vehicles
   set is_emergency_authorized = true
 where vehicle_number = 'KA-03-AB-1234';
```

Grant operator access:

```sql
insert into public.operator_invites (email, note)
values ('ops@example.com', 'Control room');

select public.sync_operator_invites();  -- if the account already exists
```

---

## Alerts that make a sound

Every new alert beeps (a bundled three-pulse tone), vibrates and posts a
max-importance notification on its own Android channel. Nothing needs a tap:
a driver should never have to touch the phone to hear a warning.

Alerts come from three places:

| Source | Category | When |
| --- | --- | --- |
| An operator on the dashboard | CONGESTION, HAZARD, RULE, MESSAGE | on demand |
| The database, on a speeding episode | RULE, "Overspeeding: 95 km/h in a 80 km/h zone" | once per episode |
| A green corridor | EMERGENCY, "Emergency vehicle ... give way" | once per vehicle per corridor |

Alerts ride Supabase Realtime while the app is running, and are **also pushed**,
so they reach a phone whose app has been closed:

```
alert inserted → trigger → pg_net → notify Edge Function → Expo → FCM → phone
```

`notify` takes only an alert id and trusts nothing else in the request. It
calls `claim_alert_push`, which stamps `alerts.pushed_at` and returns the
recipients, so a replayed or duplicated call sends nothing. An addressed alert
goes to the phone currently driving that vehicle (`device_tokens.vehicle_id`),
a broadcast to every registered phone, and an expired one to nobody: a give-way
warning that arrives after the ambulance has passed is wrong, not just late.
Each push's time-to-live is the alert's remaining life for the same reason.

Push is sent even to phones that are open, because Realtime has been seen to
die silently. The phone collapses the two into one: both carry the identifier
`sutra-alert-<id>`, which on Android is the notification's tag, so the second
replaces the first in the tray; and the app silences a push for an alert it has
already sounded.

**Push needs Firebase, which is set up outside the code.** Until it is, the app
builds and behaves exactly as before - alerts over Realtime while it runs - and
registration logs why it could not get a token:

1. Create a Firebase project and add an Android app with package
   `com.sutra.vehicle`. Download `google-services.json` into `mobile/`. It holds
   public identifiers and may be committed; `app.config.ts` picks it up
   automatically when present.
2. In Firebase, *Project settings → Service accounts → Generate new private
   key*. Upload that JSON to EAS (*expo.dev → Credentials → Android → FCM V1
   service account key*). **It is a private credential: never commit it.**
   `.gitignore` blocks the usual file names.
3. Rebuild the APK.

---

## Green corridor

An emergency vehicle an operator has authorized picks a destination and opens a
corridor. What is real and what is not is stated everywhere it is shown,
because this is meant to be put in front of traffic authorities:

| Part | Status |
| --- | --- |
| Fastest route (OSRM), drawn in green | real |
| SUTRA drivers ahead on the route warned to give way, with a beep | real |
| The actual junctions on the route (OpenStreetMap `highway=traffic_signals`) | real |
| Those junctions turning amber, then green, as the vehicle approaches | **simulated** |

SUTRA does not and cannot legally control traffic lights. The simulated states
show what integrating with a city's adaptive signal control would do.

All the per-frame work happens in one Postgres trigger on
`vehicle_positions`, so it keeps working when the ambulance's app is in the
background. On each position it finds the vehicle's progress along the stored
route, advances junction states (pre-empt within 500 m, green within 200 m,
passed once cleared), warns vehicles within 150 m of the route in the next
1.5 km, and ends the corridor on arrival. Corridors also lapse after an hour.

Design: `docs/superpowers/specs/2026-09-22-green-corridor-design.md`.

Limits worth saying out loud in a pitch: OSRM's "fastest" uses speed limits,
not live traffic; only drivers running SUTRA are warned; the public Overpass
servers that supply junctions are often busy, so the lookup is retried from
the phone and a corridor starts without junctions if both fail.

---

## Data model

| Table | Purpose |
| --- | --- |
| `vehicles` | One row per vehicle, owned by a driver |
| `vehicle_positions` | Live position, one upserted row per vehicle |
| `position_history` | Append-only track, written by trigger |
| `violations` | Speeding episodes with where, when and peak speed |
| `attention_handled` | Up to what moment an operator has dealt with each vehicle, shared by all of them |
| `alerts`, `alert_receipts` | Operator and system alerts, and when each reached an open app (live in the console) |
| `corridors`, `corridor_route_points`, `corridor_signals`, `corridor_warnings` | Green corridors: route, simulated junction states, drivers warned |
| `operators`, `operator_invites` | Who may watch the whole fleet |
| `device_tokens` | Which phone is in which vehicle, for push |
| `push_receipts` | One row per push ticket, marked delivered or failed once Expo's receipt is checked |
| `events` | Everything that happens to a vehicle, in a fixed set of kinds |
| `zones`, `zone_presence` | Operator-drawn areas, and who is inside them |
| `road_segments` | OpenStreetMap roads: direction, one-way, posted limit |
| *(function)* `nearby_vehicles()` | What a driver may see around them, with identities stripped |
| `settings` | Speed limit, shared by trigger and clients |
| `retention_policy` | Prune windows, as data rather than code |

Violations are recorded as **episodes**, not per frame: one row per period above
the limit, keeping the worst speed, closed on dropping 5 km/h under it so
hovering at the limit does not churn. The row keeps the strictest limit it was
broken against, for the record, and `detail.now_limit` says which one applies
where the vehicle is now. The console shows that one, and takes speeding from
these rows rather than comparing speeds with a limit of its own.

Retention runs nightly via `pg_cron`. Open violations are exempt, since an old
row for a vehicle speeding right now is not stale data.

---

## No API keys for maps

| Layer | Provider | Key required |
| --- | --- | --- |
| Map rendering | MapLibre GL | none |
| Tiles | OpenFreeMap (OpenStreetMap data) | none |
| Routing | OSRM | none |
| Geocoding | Photon, Nominatim as fallback | none |
| Nearest hospital / fire / police | Photon, Overpass as fallback; Google Places if a key is set | none |
| Traffic signals | Overpass (OpenStreetMap) | none |

Routing and geocoding go through Edge Functions rather than being called
directly, so a provider can be swapped by redeploying a function instead of
shipping a new app. The public OSRM and Nominatim endpoints are free but
intended for light use; point `ROUTER_URL` and `GEOCODER_URL` at your own
instances before depending on them.

---

## Setup

### 1. Configuration

```bash
cp mobile/.env.example               mobile/.env
cp admin-dashboard/config.example.js admin-dashboard/config.js
```

Both need only a Supabase URL and anon key. The anon key is publishable by
design and constrained by RLS; a `service_role` key must never appear in either.

The mobile app also carries these in `app.config.ts` `extra`, so a build cannot
ship without them. Environment variables still take precedence when set.

### 2. Database

```bash
npx supabase link --project-ref <ref>
npx supabase db push
npx supabase functions deploy directions
npx supabase functions deploy geocode
npx supabase functions deploy corridor
npx supabase functions deploy nearby
npx supabase functions deploy notify
npx supabase functions deploy push-receipts
```

Push also needs two Vault secrets the alerts trigger reads, so migrations stay
free of project-specific values:

```sql
select vault.create_secret('https://<ref>.supabase.co', 'sutra_project_url');
select vault.create_secret('<anon key>', 'sutra_push_key');
```

### 3. Dashboard

```bash
cd admin-dashboard && python -m http.server 8080
```

Apply new migrations before deploying a console that uses them. It listens to
every table it shows on one Realtime channel, and Supabase refuses the whole
channel if one of them does not exist, so the console would get no live updates.

Deploy it packed, never as it is:

```bash
cd tools  && npm install && npm run build-console       # writes mobile/console-dist/
cd mobile && npx eas deploy --export-dir console-dist   # a preview address
cd mobile && npx eas deploy:alias --prod --id <the preview's id>
```

The host refuses a visitor after about 110 requests in a few seconds, counting
everyone behind one address together. Unpacked, one visit is 37 requests, so
three people on the same Wi-Fi could lock each other out; packed, it is 4.

After `deploy:alias` the live address can keep serving the previous version from
the host's cache for about three minutes. It is served whole, so nobody gets a
mix of the two.

Supabase needs to know where auth emails may return to. In
**Authentication → URL Configuration**, set the site URL to
`https://sutra-control.expo.app/confirmed.html` and add
`https://sutra-control.expo.app/**` under redirect URLs. Left at the default,
confirmation emails link to `localhost:3000`, a dead page on a phone - the
email is still confirmed, but it looks like a failure. The dashboard derives its own
redirect from `window.location.origin`, so it follows wherever it is served -
but Supabase will only honour an address on that list.

Only the deployed URL is currently listed. A password reset started from a
locally served copy therefore lands on the deployed dashboard rather than
`localhost`. That still completes the reset; add `http://localhost:8080` to the
list if you would rather it come back to the local copy.

#### The public demo

`?demo` runs the same console on a made-up fleet. `admin-dashboard/demo.js`
stands in for the Supabase client: the real client is never created, there is
no account behind it, and changes live in that tab until reload. It is not a
shared operator login on purpose, since an operator can read the whole fleet
and send alerts. Plates use RTO code 00, which is never issued.
`supabase/tests/demo.test.mjs` covers it, and `tools/make-demo-routes.mjs`
regenerates the roads it drives (© OpenStreetMap contributors).

### 4. Android app

```bash
cd mobile
npm install
npm run build:apk        # EAS cloud build, all four ABIs
```

EAS is the recommended path. A local build works but needs the Android SDK and
enough free RAM:

```bash
npm run prebuild         # expo prebuild, then reapply Gradle memory tuning
npm run apk              # gradlew assembleDebug with ninja parallelism capped
```

---

## Testing

```bash
cd mobile         && npm test && npm run typecheck   # 378 tests
cd supabase/tests && npm install && npm test         # 538 tests
```

Schema and RLS tests run against **PGlite** — Postgres compiled to WASM, in
process — so no Docker and no hosted database are needed. The `auth` schema is a
stub matching Supabase's shape, so these verify policy logic rather than
Supabase's own runtime; `db push` is where that gets confirmed.

The runner is pinned to `--test-concurrency=1`: each test boots its own WASM
Postgres, and running files in parallel exhausts memory.

Both suites run in **CI** on every push and pull request
(`.github/workflows/tests.yml`), on Node 24, needing no Docker and no hosted
database. Node 24 matters: the handler tests import the functions' `.ts` files
directly and rely on native TypeScript type-stripping.

---

## Emergency destinations

One tap routes to the nearest hospital, fire station or police station. These
are looked up around the driver in OpenStreetMap, not stored: they were three
fixed Bengaluru coordinates until a driver in Delhi tapped one and got a
2,000 km route.

The search widens through 5, 15 and 40 km until something is found, so a rural
road still gets an answer. If no location fix has arrived yet the buttons are
disabled and routing refuses - a guessed origin is what made the wrong route
look like a working one. An answer is kept until the vehicle is a kilometre from
where it was asked for, then looked up again.

## Around me

A driver-centred view of the SUTRA vehicles nearby: the driver fixed at the
centre pointing up, others placed by distance and by how many degrees off the
nose. A toggle swaps the radar for the same vehicles on the map.

Tesla does this with cameras on the car, which see all traffic. A phone cannot,
so this is the connected-vehicle version - and the screen says so, the same way
the corridor labels its signals simulated.

Realtime cannot serve it: a driver may select only their own `vehicle_positions`
row, and Realtime delivers only rows the subscriber may select, so a
subscription returns their own vehicle and nothing else. Widening that policy
would hand every signed-in account the live position of the whole fleet.
Instead `nearby_vehicles()` runs as the owner and returns position, speed,
heading, type and a `warned` flag under an **opaque per-caller reference** -
never a plate, a driver name or a vehicle id. Two drivers cannot compare
references to re-identify anyone.

Positions arrive every one to three seconds. Each vehicle is carried forward
along its own heading and speed in between, and stops being guessed after six
seconds, because a car that braked or turned would otherwise sail on through a
wall.

## A simulated fleet

Step-by-step instructions, every option, and a recorded test run are in
[`tools/README.md`](tools/README.md).

`tools/` runs vehicles that behave like phones, so the system can be shown
without one device per vehicle:

```bash
cd tools && npm install
copy .env.example .env    # then put your login in tools/.env
node simulate.mjs --count 5 --speeder --for 120
```

They centre on wherever your own vehicle last reported, so simulated traffic
appears around the real phone. Pass `--near lat,lng` to put them somewhere
else, and `--speeder` to make one exceed the limit, which is the quickest way
to see an automatic violation alert arrive on a real device.

Nothing here is a shortcut: each one registers a real vehicle and upserts
through the same client the app uses, so the triggers, violations, corridor
warnings and the surroundings view all see it - none of them can tell the
difference, and row-level security applies exactly as it would to a driver.
Plates all begin `SIM `. `--for` stops and removes them by itself; otherwise
Ctrl-C does. `--cleanup` removes leftovers from an interrupted run. Removal goes
through `remove_simulated_vehicles()`, which lets an operator delete only their
own simulated vehicles: vehicles have no delete policy, because deleting one
would erase its violations.

## Trips and replay

`vehicle_trips()` groups `position_history` into journeys, built from **moving
points only** (above walking pace), split where movement stops for more than
five minutes. Summing every recorded point would count a parked phone's GPS
wobble as distance: an hour parked became kilometres "driven". It runs as the
caller, so row-level security decides whose trips come back.

A vehicle's page in the console shows its week hour by hour and lists its trips;
any of them replays on the map with a moving marker, the speed at each moment,
and a pin wherever a rule was broken. *Rule-break map* draws a heatmap of the
last 30 days weighted by how far over the limit. Drivers see their own week under *Trips and history*.

## Collision warnings

When two vehicles are heading for the same point, both are warned a few
seconds ahead and told which side the other is coming from. It is closest
point of approach on current speed and heading, limited on purpose to paths
crossing at 30-150 degrees: phone GPS is good to 5-10 m and lanes are 3.5 m
apart, so a plain proximity test fires on every oncoming car and overtake.
Braking drivers, parked vehicles and stale positions are skipped. Thresholds
(`conflict_*`) are rows in `settings`, tunable without a deploy.

## Harsh braking and wrong way

Harsh braking (`harsh_brake_mps2`, 0.4 g by default) is the speed drop between
two fixes; it is recorded but never announced, because beeping at someone just
after an emergency stop distracts them at the worst moment.

Wrong way needs to know which roads are one-way. Load OpenStreetMap roads for
each area you operate in:

```bash
cd tools && node import-roads.mjs --near 28.6241,77.4356 --radius 3000
```

It runs from a laptop because the public Overpass servers refuse Supabase's
runtime. Three fixes in a row against a one-way road, above 10 km/h, with no
road nearby the vehicle may legally be on (the far side of a dual carriageway
is often within GPS error), flags it and alerts the driver. Areas without
imported roads are simply not checked.

Every one of these checks runs inside the phone's position update, so each
logs and lets the position through if it ever fails.

## Speed limits by place

`speed_limit_at()` gives the limit where a vehicle is, in order: a zone with a
limit (the strictest, where zones overlap), the limit posted on the road it is
on (`road_segments.maxspeed_kmh`), a default for that kind of road from
`road_class_limits`, then the global `speed_limit_kmh` setting. The road it is
on is the nearest imported segment running the way it is travelling, so a
service lane is not held to the highway beside it. `road_class_limits` starts
empty on purpose: limits are set by state notification and vary by vehicle
class, so an operator fills in what applies:

```sql
insert into public.road_class_limits (highway, limit_kmh, note)
values ('residential', 30, 'State notification, 2024');
```

## Signal adapter

The interface for connecting a city's traffic-signal controller is
[`docs/signal-adapter.md`](docs/signal-adapter.md). Every junction change on a
corridor is recorded in `signal_commands` as the request SUTRA would make;
in the default `simulation` mode nothing is sent. `tools/mock-signal-adapter.mjs`
is a reference implementation of the city's side. Corridors whose vehicle has
been silent for two minutes, or that are past their hour, are ended every
minute by `end_stale_corridors()`, which releases any junction still held.

## How often a vehicle reports

A phone's GPS gives about one fix a second, so 1 s is the floor - sending more
often would repeat the same position. Processing one fix (the upsert plus the
per-row safety triggers) is cheap relative to that cadence; the limits are the
GPS and the mobile network, not the server. The in-process evaluation harness
([`docs/evaluation-results.md`](docs/evaluation-results.md), run with
`node tools/evaluate.mjs`) measures a median of ~1.7 ms per upsert through the
full trigger cascade - on a WASM Postgres, so indicative rather than a
production benchmark.

| Vehicle | Sends |
| --- | --- |
| Emergency (authorized) | every 1 s, always |
| Moving, 20 km/h and up | every 1 s |
| Slow traffic, under 20 km/h | every 3 s |
| Parked, under 2 km/h | every 10 s |

The GPS itself is asked for a fix every second while driving and every 10 s
once a vehicle has been still for 30 s (a red light is not parking); it is the
GPS, not the upload, that costs battery. That rate changes only between parked
and driving, a few times a trip, because restarting location updates - the
background service especially - is the fragile part of the app; if a restart
fails, the previous rate is put back.

## Without signal

A position that fails to get through for want of a network is kept on the
phone (`src/offlineBuffer.ts`, in AsyncStorage) and sent once a live position
succeeds again, oldest first, through `record_buffered_positions()`. It goes
into `position_history` only - never `vehicle_positions` - because replaying
old fixes as live ones would move the vehicle backwards on every map and run
every safety check on stale data. Trips and replay include the stretch without
signal; speeding is not judged on late, phone-timestamped points.

## Zones and events

Operators draw zones on the console's map (school, hospital, restricted,
depot). Entering or leaving one is recorded, and a zone can carry a message
sent to the driver on entry, which arrives by push like any alert. Leaving
takes two fixes outside, so GPS jitter on a boundary does not flap.

Everything that happens to a vehicle - zone crossings, speeding, harsh braking,
wrong way, collision warnings, corridor start and end - lands in one `events`
table, which the console's log reads live. Events are kept 30 days.

## Roadmap

`docs/roadmap.html`, and the same thing as `docs/SUTRA-roadmap.pdf`: the
remaining features as fourteen phases, ordered by dependency, with what each
one delivers and what it honestly cannot. Kept up to date alongside the record.

## Project record

`docs/project-record.html` is the running record of the project: what it is,
how it is built, what was done and when, and what is still open. Open it in a
browser. It is updated with every change to the project.

---

## Design

The console and the app share one design. Each colour has one meaning, and is
never used for anything else: red is an emergency vehicle, green a corridor,
amber a warning, a broken rule or a fault, blue something selected or pressable,
violet a zone. Each also has words or a shape, so nothing depends on seeing
colour. Both have a Day and a Night theme, and vehicles are named by their
number plate everywhere. The reasoning is in
`docs/superpowers/specs/2026-12-23-redesign-design.md`.

The app follows the phone's theme until the driver picks one. Its typeface
(Overpass, drawn from highway signs) is built into it, so the first screen
already has it.

Icon, adaptive layers, splash and favicon are generated from code so the mark
stays editable:

```bash
cd mobile && npm run generate-assets
```

---

## Notes for whoever picks this up

Things that cost real time here and are worth knowing:

- **`legacy-peer-deps` is required** for Expo 57's `react-dom` version skew, but
  it silently skips missing peers. Three surfaced as build or runtime failures:
  `@react-native/jest-preset`, `test-renderer`, `expo-linking`. Run
  `npx expo export` before an EAS build; it catches this class in seconds rather
  than after a queue wait.
- **EAS environment variables did not reach the bundle**, despite existing, the
  profile declaring `environment: preview`, and `eas config` confirming they
  loaded. Two builds shipped broken before config moved into `app.config.ts`
  `extra`.
- **`org.gradle.workers.max` does not reach ninja.** Local native builds need
  `CMAKE_BUILD_PARALLEL_LEVEL`, which is what `npm run apk` sets. Without it,
  clang dies with `LLVM ERROR: out of memory` on a machine with little free RAM.
- **A Realtime channel that drops is not coming back on its own,** and the
  socket stays open looking healthy. The console now rejoins with backoff,
  hands Realtime each refreshed token (they expire hourly, after which rows are
  silently withheld), and re-reads positions every 15 seconds regardless.
  Treat Realtime as the fast path, never as the only one.
- **EAS Hosting counts requests, not visitors.** It answers 429 after about 110
  in a few seconds from one address, and answers 200 with the home page for a
  file that does not exist. So the console is deployed packed, and a deploy is
  checked by comparing the files, not the status codes.
- **PostgREST never returns more than 1,000 rows, and does not say so.** Asking
  for 5,000 is not an error; the answer is just short. The rule-break map showed
  1,000 as if they were all of them. `js/pages.js` reads page by page, and a test
  refuses any `.limit()` above the cap.
- **The `hidden` attribute is only `display: none` in the UA stylesheet.** Any
  author `display` rule beats it, which silently broke the dashboard's sign-in
  gate: login succeeded and the console rendered underneath it.
- **A throw in the background location task kills the app**, since it runs
  outside any React error boundary.
- **overpass-api.de answers 406 to generic library user agents** (curl,
  okhttp), and okhttp is what React Native's `fetch` sends on Android. Always
  send `Accept: application/json` and a real `User-Agent`. It also 406s, 504s
  or 429s the Edge Function unpredictably, hence the phone-side retry. On 15
  October the same query that returned 200 from an ordinary network was
  answered 406 by Overpass, 500 by its mirror and 403 by Nominatim when it came
  from the Edge runtime, so **every** OpenStreetMap lookup needs that retry,
  not just the corridor's junctions. On 16 October Nominatim went further and
  refused every request from the Edge runtime with 403, breaking place search,
  so `geocode` now asks Photon (photon.komoot.io, also OpenStreetMap, no key)
  first and keeps Nominatim as the fallback. The same day every public
  Overpass server was down at once, so `nearby` (the Nearest hospital, fire
  and police buttons) also asks Photon first, by category
  (`include=osm.amenity.hospital`) inside a box, and sorts by distance.
  OpenStreetMap's coverage of Indian cities is thin, though - no police or fire
  station within 3 km of a phone where Google showed both within 2 - so
  `nearby` uses Google Places first when the server secret
  `GOOGLE_PLACES_KEY` is set (Dashboard → Edge Functions → Secrets), and
  falls back to the free sources without it.
  On 24 December Photon refused the Edge runtime's connections too, and every
  lookup failed. The phone now asks Photon itself when the function fails, finds
  nothing or takes over 3 seconds (`mobile/src/places.ts`).
- **Android fixes a notification channel's sound on first creation.** Changing
  the beep means a new channel id (`sutra-alerts-v1` → `-v2`).
- **Functions in `public` are REST endpoints.** Postgres grants EXECUTE to
  PUBLIC by default, so every SECURITY DEFINER helper needs an explicit revoke
  (migration `000010`) unless clients are meant to call it.
- An early commit contained a Google Maps key. It has since been revoked - the
  key now returns `REQUEST_DENIED: The provided API key is invalid` - and the
  project no longer uses Google at all. The dead string remains in history,
  which is harmless and not worth rewriting published history to remove.

---

## Known limitations

- The redesigned app has been opened on one phone, not yet checked on a drive.
  Otherwise it is checked by tests, as an Android
  bundle, and with its real screens in a browser, where the map, the panel and
  the network are stand-ins. GPS, the native map, sound, gestures and keeping
  the screen on need a phone.
- `position_history` grows at roughly 1,200–3,600 rows per vehicle-hour. The
  prune keeps 30 days.
- Public OSRM, Nominatim and Overpass endpoints carry no availability
  guarantee.
- Push receipts are not yet checked, so a delivery Expo accepted but FCM
  later dropped is not visible.
- Signal states are simulated until an authority connects a controller
  (`docs/signal-adapter.md`).
- Green-corridor signal states are simulated (see above).
