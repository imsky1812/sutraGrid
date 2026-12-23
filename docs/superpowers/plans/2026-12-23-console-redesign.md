# Console Redesign Implementation Plan

> Executed inline in one session; steps use checkboxes for tracking.

**Goal:** Replace the operator console's interface with one built around what needs attention, without losing a behaviour the old one had.

**Architecture:** Plain ES modules, no build step. Pure modules decide *what* to show and are tested in Node; browser modules draw it. A small store emits change events so panels never call each other.

**Tech Stack:** ES modules, MapLibre GL 5.6.1, supabase-js 2.112.3, `node --test`.

**Spec:** `docs/superpowers/specs/2026-12-23-redesign-design.md`

## Global Constraints

- Red only for emergency vehicles, green only for corridors, amber for rule breaks and errors, blue for selected or pressable, violet for zones.
- Untrusted text goes in through `textContent` only. No `innerHTML`.
- Corridor views always state that signals are simulated.
- `demo.js`, `demo-routes.js`, `console-math.js`, `replay-math.js` keep their exports.
- Nothing is deployed.

## Review Focus

1. A vehicle row that arrives before its `vehicles` row: named once the directory loads, never "—" for good.
2. A corridor whose vehicle is not in the live fleet: still listed, still named.
3. A garbage or missing timestamp: treated as offline, not as live.
4. A trip that crosses midnight: drawn on both days of the week strip.
5. A vehicle that is both speeding and has recent rule breaks: one card, not two.

### Task 1: Deciding what needs attention

**Files:** Create `admin-dashboard/js/fleet.js`, `js/attention.js`, `js/describe.js`, `js/week.js`. Test `supabase/tests/console_views.test.mjs`.

**Produces:**
- `fleet.js`: `STALE_AFTER_MS`, `isStale(position, now)`, `motionOf(position, now): 'moving'|'stopped'|'quiet'`, `groupFleet(entries, { filter, sort, query, speedLimit, now }): { moving, stopped, quiet }`, `countFilters(entries, { speedLimit, now }): { all, emergency, speeding }`
- `attention.js`: `buildAttention({ entries, corridors, events, speedLimit, now }): Item[]` with `Item = { key, vehicleId, kind: 'corridor'|'conflict'|'speeding'|'breaks', corridorId?, speed?, events }`
- `describe.js`: `describeViolation(v)`, `describeEvent(e): { title, detail, tone: 'warn'|'corridor'|'zone'|'plain' }`, `corridorProgress(signals): { total, cleared, next }`
- `week.js`: `weekStrip(trips, violations, { days, now }): { date, blocks: { from, to, trip }[], marks: number[] }[]`, positions as fractions of the day

- [ ] Write failing tests, one per Review Focus line plus ordering, grouping and filters
- [ ] Implement until `node --test console_views.test.mjs` passes
- [ ] Commit

### Task 2: Shell, themes and sign-in

**Files:** Rewrite `index.html`, `app.js`, `confirmed.html`. Create `css/{tokens,layout,panels,map}.css`, `js/{backend,store,dom,icons,theme,router,gate}.js`. Delete `style.css`.

- [ ] Build; recovery uses an in-page form
- [ ] Commit

### Task 3: Map and live data

**Files:** Create `js/{live,map,corridors,heatmap}.js`.

**Produces:** `overlay(id, draw)` re-adds a layer after every style change, so switching theme keeps zones, corridors, tracks and the rule-break map.

- [ ] Port reconcile, rejoin, token refresh, label layout, corridor sweep
- [ ] Commit

### Task 4: Panels

**Files:** Create `js/panels/{fleet,activity,vehicle,zones,access,message}.js`, `js/{zones,replay}.js`.

- [ ] Port each feature; update in place
- [ ] Commit

### Task 5: Check it

- [ ] Full database suite passes
- [ ] In the browser on `?demo`: every feature exercised, Day and Night, desktop and phone width, no console errors
- [ ] Contrast of text colours measured, 4.5:1 or better
- [ ] README, project record and roadmap updated
