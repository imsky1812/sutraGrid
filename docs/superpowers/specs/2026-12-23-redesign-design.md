# SUTRA redesign: console first, then the driver app

Approved 23 December 2026. This is the design as agreed, plus the calls left to
the builder, marked **(call)**.

## Why

SUTRA works, but it does not look or behave like a finished product when
someone opens it. The console gives an ambulance on an emergency run the same
colour as a selected filter chip. Its map is close to black on black. The
driver app puts everything on one screen with equal weight. Both are hard to
change: most of the console is one 2,578-line file, and the main driver screen
is 1,073 lines.

## Goals

1. An operator sees what needs them first, without reading the whole screen.
2. A colour means one thing everywhere.
3. One page per vehicle: status, trips, alerts and rule breaks together.
4. The map can be read, by day and by night.
5. A driver can use the driving screen at a glance.
6. Each part of the code can be read and changed on its own.

## Non-goals

- Rebuilding the backend. Schema, row-level security, triggers and Edge
  Functions stay. The database changes only if a screen cannot work without it.
- New product features. Everything the console and app do today, they still do.
- Real signal control, a PKI, or anything the roadmap lists as deliberately out.

## What would make this a failure

- Losing a behaviour the old code had learned the hard way (listed below).
- Any screen that makes simulated signals look real.
- Replacing the live site before the replacement is approved.

## Approaches considered

| | Trade-off |
| --- | --- |
| **Rebuild both interfaces, keep the backend** (chosen) | Every visible part changes; the tested security model does not move. |
| Rebuild the backend as well | Weeks of risk in the strongest part, and reports that describe it go stale, for little anyone would see. |
| Restyle only | Quick, but leaves the attention problem and the single large file. |

**(call)** The console stays plain ES modules with no build step. It is deployed
by copying a folder, and a framework would add a toolchain without changing
what an operator sees.

## The console

### Layout

```
+--------------------------------------------------------------------------+
| SUTRA Control   Live map  Zones  Access      9 live   Day/Night  Message |
+----------------+---------------------------------------+-----------------+
| Needs attention|                                       | [DL 00 AB 1234] |
|  corridor card |                                       | Driver · Live   |
|  speeding card |                 map                   | 47 km/h  NE     |
| Fleet|Activity |                                       | Follow  Alert   |
|  Moving (6)    |                                       | This week       |
|  Stopped (2)   |                                       | Trips           |
|  Quiet (1)   > |            [ replay bar ]             | Rule breaks     |
+----------------+---------------------------------------+-----------------+
```

The right panel holds one thing at a time: a vehicle, zones, emergency access,
or a fleet message. It is addressable (`#/vehicle/<id>`), so Back works and a
vehicle can be linked to.

### Needs attention

One card per vehicle, most urgent first:

1. an open green corridor
2. a collision warning in the last 2 minutes
3. speeding right now
4. rule breaks in the last 10 minutes

When there is nothing, it says so. Zone crossings are routine and go to
Activity only.

### Colour

| Colour | Means | Never used for |
| --- | --- | --- |
| Red | an emergency vehicle | errors, delete buttons, speeding |
| Green | a green corridor | "live", success |
| Amber | a rule break, a warning, an error | decoration |
| Blue | selected, or can be pressed | status |
| Violet | a zone | anything else |

Every coloured state also has words or a shape, so nothing depends on colour
alone.

### Look

- **Signature: the number plate.** A vehicle is identified by its plate, so it
  is drawn as one, in the list, on the map and on its page.
- **Type:** Overpass, a typeface descended from highway sign lettering.
- **Themes:** Day and Night, following the system until the operator chooses.
  Each has its own map style.
- Drawn icons replace the emoji.

### The vehicle page

Status, a week strip (one row a day, trips as blocks, rule breaks as amber
ticks), trips with replay, rule breaks, and alerts with delivery. An operator
can also send an alert from here.

### Behaviour that must survive

- Telemetry and alert text are untrusted: text nodes only, never HTML.
- Losing WebGL costs the map, not the fleet list.
- An offline vehicle never shows its last speed as current.
- Realtime is backed by a 15 s re-read, rejoin with backoff, and a token
  refresh into the socket.
- A row pressed while the list redraws still registers the click.
- Panels update in place, so focus and hover are not lost.
- A late replay result is ignored if the operator has moved on.
- Vehicles already offline at load are not announced as changes.
- A missing alert receipt reads "not yet seen", never "failed".
- Deleting a zone takes two presses.
- The corridor view always says its signals are simulated.
- `?demo` never creates the real client.

### Fixed along the way

- Events that name "—" or "Vehicle": plates are loaded for the whole directory
  up front, not one request per live vehicle.
- The map opens on the fleet, not on Bangalore.
- Following a selected vehicle no longer fights the operator's own panning.
- Password recovery uses a form instead of a browser prompt.

### Code

```
admin-dashboard/
  index.html  confirmed.html  app.js        entry point only
  demo.js  demo-routes.js                   unchanged
  console-math.js  replay-math.js           unchanged, already tested
  css/   tokens, layout, panels, map
  js/    pure (tested in Node): fleet, attention, describe, week
         browser: backend, store, dom, icons, theme, gate, live, map,
                  corridors, zones, replay, heatmap, router
  js/panels/  fleet, activity, vehicle, zones, access, message
```

Pure modules import nothing from the browser or the network, so they run in the
existing `node --test` suite.

## The driver app (second, with its own plan)

- **Driving screen:** speed, the next hazard, and one large action.
- **Stopped screen:** search, nearby services, corridor setup, history.
- Manual coordinates move into settings.
- Same colours, plate and typeface as the console.

## Release

Built on `redesign/console`, which joins the security-hardening branch and the
public demo. Nothing is deployed until the replacement is approved.
