# Driver App Redesign Implementation Plan

> Executed inline in one session; steps use checkboxes for tracking.

**Goal:** Give the driver a screen that can be used at a glance while moving and a separate one for planning while stopped, without losing anything the app does today.

**Architecture:** One route, two views. `app/dashboard.tsx` stays mounted for the whole shift and only composes: hooks in `src/shift/` own the data and its lifecycle, pure modules in `src/driving/` decide what to show, and `src/screens/` draws it. The split comes first, under the existing tests, so that no behaviour moves and changes at the same time.

**Tech Stack:** Expo SDK 57, React Native 0.86, expo-router, MapLibre React Native 11, `@gorhom/bottom-sheet` 5. New: `react-native-svg` 15.15.4, `expo-font` ~57.0.1, `@expo-google-fonts/overpass` 0.4.2, `expo-keep-awake` ~57.0.1.

**Spec:** `docs/superpowers/specs/2026-12-23-redesign-design.md`, section "The driver app".

**What it will look like:** `docs/superpowers/plans/2026-12-23-driver-app-mockup.png` (a drawing, not the app).

## Global Constraints

- Red only for emergency vehicles, green only for corridors, amber for rule breaks, warnings and errors, blue for selected or pressable, violet for zones. Every coloured state also has words or a shape.
- Colour values equal `admin-dashboard/css/tokens.css`; icon paths equal `admin-dashboard/js/icons.js` where both have the icon. Tests compare the files.
- Any view of a corridor says "Simulated signals". The app warns; it never claims to control anything.
- No change to the database, Edge Functions, or `admin-dashboard/`.
- `src/telemetry.ts` changes in one literal only (`notificationColor`). `src/alertSound.ts` is not touched: Android fixes a channel's settings when it is created, and the server names `sutra-alerts-v1`.
- Nothing is pushed, built on EAS, or opened as a pull request without asking. The new native packages mean phones see none of this until a new build.
- Read the SDK 57 page for each Expo package before using it (`mobile/AGENTS.md`).

## Decisions this plan makes

The spec gives the driver app five lines. These fill the gaps.

1. **Two views, not two routes.** Leaving `dashboard` stops telemetry and ends an open corridor. Two routes would do that every time the vehicle moved off.
2. **When it switches.** To *driving* after two fixes in a row at 10 km/h or more. Back to *stopped* after 20 s below 3 km/h, so a red light does not flip the screen. Unknown speed changes nothing. It waits while the keyboard is open or a request is running.
3. **It can be overridden.** "Open planner" on the driving screen (an ambulance has a crew) and "Show driving screen" on the stopped one. A choice made by hand lasts until the vehicle has next been stopped for 20 s.
4. **Speed can be unknown.** On Android the location library reports a missing speed as 0. A 0 that cannot be true is ignored or replaced by distance over time (rules in Task 3). Once the last good reading is 5 s old the screen shows "–", never the old number.
5. **One warning at a time while driving**, the most urgent, with "2 more" when there are others. Expired ones leave by themselves. Speeding shows for 30 s, because its alert lives 10 minutes and the driver has usually slowed down by then.
6. **One large button.** A warning is showing: "Dismiss warning". Otherwise, for an authorized vehicle: "End green corridor" (two presses) or "Start green corridor". Otherwise "Open planner".
7. **"No warnings right now"**, not "Road clear": the app only knows about vehicles running SUTRA.
8. **The screen stays on in the driving view only.** Today it goes dark mid-drive.
9. **Settings is a tab** in the stopped view (theme, coordinates by hand), so a typed destination needs no second route.

Faults in today's app that this fixes: a warning stays on screen after it has expired; only the two newest alerts are shown, so a routine message can push out a collision warning; "Arrived. Green corridor closed." is shown as an error.

## Review Focus

1. A moving phone whose fix carries no speed: the screen must not say 0. (Task 3)
2. GPS lost in a tunnel or under a flyover: "–" within 5 s, not the last speed. (Tasks 3, 5)
3. A red light or slow queue: the view must not flip back and forth. (Task 3)
4. The large button changing meaning just as a finger lands on it: that press does nothing. (Task 5)
5. A 360×640 phone with the system text at its largest: speed, warning and button all visible. (Tasks 5, 8)

## File Structure

```
mobile/
  app/dashboard.tsx          composes the shift; about 150 lines, from 1,073
  src/theme.ts               day and night tokens, spacing, type
  src/themeContext.tsx       ThemeProvider, useTheme, makeStyles
  src/icons.tsx              Icon, drawn from paths
  src/ui.tsx                 Button, IconButton, Plate, Field, Tabs, Notice, Card
  src/driving/               pure: motion.ts, hazard.ts, action.ts
  src/shift/                 hooks: useShift, useHere, useDestination, useCorridor,
                             useAround, useKeyboardSheet, useNotice
  src/screens/               ShiftMap, DrivingView, StoppedView, MainButton,
                             WarningCard, CorridorStrip
  src/screens/planner/       GoTo, CorridorSetup, AroundMe, Settings
```

---

### Task 1: Split the main screen without changing it

**Files:** Create `src/shift/{useShift,useHere,useDestination,useCorridor,useAround,useKeyboardSheet,useNotice}.ts`. Modify `app/dashboard.tsx`. Test: `__tests__/dashboard.test.tsx`, **unchanged**, plus `__tests__/shift.test.tsx`.

**Interfaces — produces:**
- `useNotice(): { notice: { text: string; tone: 'warning' | 'plain' } | null; say(text: string, tone?: 'warning' | 'plain'): void; clear(): void }`
- `useShift(vehicleId: string): { vehicle: Vehicle | null; loading: boolean; error: string | null; alerts: Alert[]; dismiss(id: number): void }`
- `useHere(): { here: LatLng | null; heading: number; error: string | null }` (Task 5 adds speed)
- `useDestination(here, say): { destination: Destination | null; route: LatLng[]; routing: boolean; places: Place[]; searching: boolean; services: Partial<Record<ServiceKind, NearestPlace>>; finding: ServiceKind | null; goTo(d: Destination, preset?: ServiceKind): Promise<void>; goToNearest(k: ServiceKind): Promise<void>; search(q: string): Promise<void>; goToTyped(lat: string, lng: string, name: string): void; clear(): void }`
- `useCorridor(vehicle, here, destination, say): { id: string | null; plan: CorridorPlan | null; signals: CorridorSignal[]; next: ReturnType<typeof nextSignal>; busy: boolean; open(): Promise<void>; end(): Promise<void> }`
- `useAround(vehicle, visible: boolean, radar: boolean): { neighbours: TrackedNeighbour[]; frame: number; error: string | null }`
- `useKeyboardSheet(sheetRef): { typing: boolean; onSheetChange(index: number): void }`

- [ ] Create the branch: `git switch -c redesign/driver-app` from `redesign/console`
- [ ] Run `npx jest dashboard` before touching anything: 26 pass
- [ ] Write `shift.test.tsx` for the order the old effect relied on: `prepareAlertSound` resolves before `startTelemetry` is called; `registerForPush` never resolving does not hold up `startTelemetry`; unmounting during `getCurrentPositionAsync` removes the watch; unmounting with a corridor open calls `endCorridor` once and `stopTelemetry` once
- [ ] Move the code into the hooks; `npm test`, `npm run typecheck`, `npm run lint` pass with `dashboard.test.tsx` untouched
- [ ] Commit: `refactor(app): split the shift screen into hooks`

### Task 2: Colours, typeface, icons and controls

**Files:** Extend `src/theme.ts`, `src/ui.tsx`. Create `src/themeContext.tsx`, `src/icons.tsx`. Modify `app/_layout.tsx`, `app.config.ts`, `package.json`, `src/mapStyle.ts`, `src/telemetry.ts` (one literal), `scripts/generate-assets.mjs` and its output. Test: `__tests__/theme.test.tsx`, `__tests__/ui.test.tsx`.

**Interfaces — produces:**
- `theme.ts`: `type Theme = { name: 'day' | 'night'; panel; sunken; line; lineStrong; ink; muted; blue; blueFill; onBlue; blueWash; red; redFill; onRed; redWash; green; greenFill; onGreen; greenWash; amber; amberFill; onAmber; amberWash; violet; plate; plateInk; plateEdge }`, `day: Theme`, `night: Theme`, `space`, `radius`, `text` (sizes and weights, family `Overpass`)
- `themeContext.tsx`: `ThemeProvider`, `useTheme(): { theme: Theme; choice: ThemeChoice; choose(c: ThemeChoice): void }`, `type ThemeChoice = 'system' | 'day' | 'night'`, `makeStyles(build: (t: Theme) => T): () => T`; stored under `sutra-theme`
- `icons.tsx`: `Icon({ name, size, color })`
- `ui.tsx`: `Button({ label, onPress, kind: 'main' | 'plain' | 'corridor', icon?, busy?, disabled? })`, `IconButton({ name, label, onPress })` (48 px), `Plate({ children, size? })`, `Field`, `Tabs({ items, value, onChange })`, `Notice({ text, tone })`, `Card`
- `mapStyle.ts`: `MAP_STYLE: Record<Theme['name'], string>` = OpenFreeMap `positron` and `fiord`

The old exports of `theme.ts` and `ui.tsx` stay beside the new ones until Task 7 removes their last user, so every screen keeps working between tasks.

- [ ] Failing tests: every colour in `day` and `night` equals the console's token of that name (parsed from `tokens.css`); every shared icon path equals the console's; each text/background pair is at least 4.5:1; the system scheme is followed until a choice is made, then the choice wins; a storage read that rejects leaves the system scheme; `Button` with `busy` ignores presses
- [ ] Install with `npx expo install react-native-svg expo-font expo-keep-awake` and `npm i @expo-google-fonts/overpass`; fonts go through the `expo-font` config plugin (400, 600, 800 as one Android family `Overpass`), so text is right on the first frame
- [ ] `app.config.ts`: `userInterfaceStyle: 'automatic'`, splash with a `dark` variant, notification colour `#1257B8`; icon art recoloured to a white route mark on blue
- [ ] `npx expo config --type introspect` runs without a warning and lists the three fonts
- [ ] Commit: `feat(app): the console's colours, typeface and icons`

### Task 3: Deciding what a driver sees

**Files:** Create `src/driving/{motion,hazard,action}.ts`. Test: `__tests__/driving.test.ts`.

**Interfaces — produces:**
- `motion.ts`: `type Fix = { point: Point; at: number; speedMs: number | null; accuracyM: number | null }`, `speedOf(fix: Fix, trail: Fix[]): number | null` (km/h; `trail` is the fixes of the 5 s before it, oldest first), `shownSpeed(speed: number | null, fixAt: number | null, now: number): number | null`, `type Mode = 'stopped' | 'driving'`, `type ModeState`, `initialMode: ModeState`, `nextMode(s: ModeState, speed: number | null, now: number, busy: boolean): ModeState`, `chooseMode(s: ModeState, mode: Mode): ModeState`
- `hazard.ts`: `type Hazard = { id: number; tone: 'emergency' | 'warning' | 'plain'; title: string; detail: string; others: number }`, `byUrgency(alerts: Alert[], now: number): Alert[]`, `nextHazard(alerts: Alert[], now: number): Hazard | null`
- `action.ts`: `type Action = 'dismiss' | 'endCorridor' | 'startCorridor' | 'planner'`, `mainAction(s: { hazard: Hazard | null; authorized: boolean; corridorOpen: boolean; hasDestination: boolean; hasPosition: boolean }): Action`

Speed, first rule that fits:

1. The fix is worse than 50 m: no reading.
2. The reported speed is above 0: use it.
3. A fix in the trail did report a speed. Getting from there to 0 would take harder braking than 8 m/s²: no reading. Otherwise 0 is a real stop.
4. No fix in the trail reported a speed, so this phone may not be giving one. Use distance over time from the oldest, if that is above 10 km/h and further than the two accuracies added together.
5. A reported 0 is 0. Negative or null is no reading.

No reading leaves the last good one on screen until it is 5 s old, and does not count towards switching views.

Tried on a simulated minute (pull away, 50 km/h, brake, rest), one fix a second. A phone that always reports speed: never wrong. One that drops every fourth: 0 shown once while pulling away. One that never reports: 0 for 3 s while pulling away, and a few seconds late when braking. That is the limit of this rule; the drive goes into the tests with those numbers as the ceiling.

| Alert | Title | Tone | Order |
| --- | --- | --- | --- |
| text starts "Collision risk:" | Collision risk | warning | 1 |
| EMERGENCY | Give way | emergency | 2 |
| any other CRITICAL ("Wrong way:" → Wrong way, else Danger) | as given | warning | 3 |
| HAZARD | Take care | warning | 4 |
| RULE ("Overspeeding:" → Slow down, else Rule break) | as given | warning | 5 |
| CONGESTION | Traffic ahead | warning | 6 |
| MESSAGE | Message from control | plain | 7 |

Within one order, newest first. The prefix is dropped from the detail; an alert without one keeps its whole message.

- [ ] Failing tests, one behaviour each:

```ts
// at(seconds, metres along the road, reported m/s, accuracy = 8)
const silent = [at(0, 0, 0), at(1, 14, 0), at(2, 28, 0), at(3, 42, 0)];
expect(speedOf(at(4, 56, 0), silent)).toBeCloseTo(50, 0);                 // never reports a speed
expect(speedOf(at(4, 6, 0), [at(0, 0, 0), at(2, 3, 0)])).toBe(0);         // parked, GPS wobble
expect(speedOf(at(1, 13, 0), [at(0, 0, 13)])).toBeNull();                 // 47 to 0 in 1 s: a dropout
expect(speedOf(at(4, 20, 0), [at(0, 0, 10), at(2, 16, 5)])).toBe(0);      // ordinary braking: a real stop
expect(speedOf(at(0, 0, -1), [])).toBeNull();
expect(speedOf(at(0, 0, 12, 80), [])).toBeNull();
expect(shownSpeed(46, 1000, 6001)).toBeNull();
```

  - mode: one fix at 12 km/h stays stopped, the second switches; 19 s at 0 stays driving, 20 s switches; 0 for 15 s, 8 km/h, 0 for 15 s stays driving; `null` neither counts nor resets; `busy` holds the switch and it happens on the first fix after; `chooseMode('stopped')` at 40 km/h stays stopped until 20 s at rest, after which two fast fixes switch again
  - hazard: a newer MESSAGE does not displace a collision; expired alerts are gone; speeding is gone after 30 s but still in `byUrgency`; `others` counts the rest; an operator's CRITICAL HAZARD "Bridge closed" reads "Danger", not "Collision risk"; an unknown category from a newer server is shown as a message, not a crash
  - action: every row of decision 6, and an authorized vehicle without a position gets `planner`
- [ ] Implement; `npx jest driving` passes
- [ ] Commit: `feat(app): decide the view, the warning and the button`

### Task 4: The map and what floats on it

**Files:** Create `src/screens/{ShiftMap,WarningCard,CorridorStrip}.tsx`. Modify `src/Radar.tsx`, `src/corridor.ts` (colours leave it), `app/dashboard.tsx`. Test: `__tests__/shiftMap.test.tsx`, `__tests__/radar.test.tsx`.

**Interfaces — produces:** `ShiftMap({ here, follow, onFollowChange, route, corridor, signals, destination, neighbours, onPick(point: LatLng), padding: { top: number; bottom: number } })`, `WarningCard({ hazard, large? })`, `CorridorStrip({ destination, next, total })`

- [ ] Failing tests: changing theme changes `mapStyle` and keeps route, corridor and pin; an emergency neighbour is red and says so in its label, on radar and map; junction states differ by shape as well as colour (hollow waiting, half clearing, solid green, tick passed); attribution stays on; the strip always contains "Simulated signals"; with no destination position the camera uses the fallback city but nothing routes from it
- [ ] Implement; signals waiting are drawn in ink, not red, because red means an emergency vehicle
- [ ] Commit: `feat(app): a map that can be read by day and by night`

### Task 5: The driving screen

**Files:** Create `src/screens/{DrivingView,MainButton}.tsx`. Modify `src/shift/useHere.ts`, `app/dashboard.tsx`. Test: `__tests__/drivingView.test.tsx`.

**Interfaces:** `useHere(mode: Mode)` also returns `speed: number | null; fixAt: number | null`. `DrivingView({ plate, speed, hazard, corridor, action, onAction, onPlanner, error })`. `MainButton({ action, onPress })`.

GPS watch: High accuracy, every 1 s with no minimum distance while driving; High, 4 s and 10 m while stopped. The library stops this watch in the background, so the cost is only while the screen is on. The background service keeps its own settings.

- [ ] Failing tests: speed is read out as "46 kilometres per hour"; "–" and "No GPS" 5 s after the last fix, with no new fix needed; a press within 600 ms of the button changing meaning is ignored; ending a corridor needs a second press within 4 s; dismissing shows the next warning; keep-awake is on in this view and off in the other; the map follows again on entering; telemetry and the corridor are not restarted by a switch (`startTelemetry` called once, `endCorridor` not called); if Trips and history is open when the vehicle moves off, the app returns to the driving screen
- [ ] At 360×640 and font scale 2: number capped with `maxFontSizeMultiplier`, a long warning is cut to 4 lines, the button is never pushed off
- [ ] Implement
- [ ] Commit: `feat(app): a driving screen for a glance`

### Task 6: The stopped screen

**Files:** Create `src/screens/StoppedView.tsx`, `src/screens/planner/{GoTo,CorridorSetup,AroundMe,Settings}.tsx`. Modify `app/dashboard.tsx`, `__tests__/dashboard.test.tsx`. Test: `__tests__/stoppedView.test.tsx`.

Tabs with words: **Go to** (search, nearest three, clear route, Trips and history, Show driving screen), **Corridor**, **Around me**, **Settings**. Sheet rests at 44% and 88%.

`dashboard.test.tsx` keeps every assertion about behaviour. Only this visible text changes in it: `Route` → `Go to`, `No destination set` → `Where to?`, `SIM` → `Simulated signals`, `Green corridor active` → `Green corridor to`, `City General Hospital · 640 m` → name and `640 m` separately, `Next junction … · Clearing` → `Next junction …, clearing`.

- [ ] Change those strings in the test first and watch them fail
- [ ] More failing tests: End shift stops telemetry then leaves; up to two warnings listed, most urgent first, with dismiss; "Arrived. Green corridor closed." has a plain tone; coordinates outside ±90 / ±180 are refused; a vehicle without authorization still sees why; the "Only vehicles running SUTRA appear here" note stays
- [ ] Implement; keyboard behaviour unchanged (its three tests are not edited)
- [ ] Commit: `feat(app): a planner for when the vehicle is stopped`

### Task 7: The other screens

**Files:** Modify `app/{login,vehicle-setup,history,_layout,index}.tsx`, `src/ErrorBoundary.tsx`. Tests: the existing ones, plus sign-out order in `__tests__/vehicleSetup.test.tsx`.

- [ ] Restyle with the new parts. Plates for vehicles; the reporting line says what telemetry now does ("Every second while moving"), not "every 3s"; theme choice reachable before a shift
- [ ] Failing test first: signing out calls `forgetThisDevice` before `supabase.auth.signOut`
- [ ] Delete the old theme and control exports; typecheck proves nothing used them
- [ ] `git grep -nE "D7F94A|0D0F0B"` in `mobile/` finds only `alertSound.ts`
- [ ] Commit: `feat(app): sign-in, vehicles and history in the new look`

### Task 8: Check it

- [ ] `npm test`, `npm run typecheck`, `npm run lint` pass; `npx expo export --platform android` bundles
- [ ] The real screens in a browser harness (kept outside the repo; map, sheet and network replaced by stand-ins), Day and Night, 360×640 and 412×915, text at normal and largest: every feature in the list below used, no console errors
- [ ] README, `docs/project-record.html`, `docs/roadmap.html` and its PDF say what changed and that no phone has run it yet
- [ ] Commit: `docs: the driver app's new screens`

**Every current feature, to tick off:** sign in, create account, confirm-email notice · list, register with validation, sign out, start shift · vehicle not found · streaming with adaptive rate, start failure shown · alerts fetched, beeped, acknowledged, dismissed · follow, recentre, long-press destination · search, nearest three, typed coordinates, clear route · corridor plan, start, next junction, junction list, arrival, end, end on leaving, lookup-unavailable note, refusal explained · radar, map mode, list, giving way · keyboard handling · trips, summary, rule breaks, pull to refresh · missing-config screen, last-crash screen, error boundary.

## What this cannot prove

There is no phone here. GPS behaviour, the native map in both styles, sound, keep-awake, the sheet's gestures and the embedded font need a new build on a real phone, which is a separate step to ask for.
