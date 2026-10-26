# ETA From My Location Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** When a passenger shares their location, every route card shows when a vehicle will reach them in both directions, calculated in the browser.

**Architecture:** Pure functions in `frontend/src/lib/eta.ts` project the user and each vehicle onto the route path (local flat-earth metres), keep vehicles that are on the path, heading the right way and before the user, and turn the remaining distance into a minute range. A small component `RouteEta` renders the result inside each route card in `UserPage`. No backend change, no new table or API.

**Tech Stack:** React 19, TypeScript 6, Vite 8, react-leaflet, `vitest` (new devDependency).

**Spec:** `docs/superpowers/specs/2026-10-26-eta-from-my-location-design.md`

## Global Constraints

- Frontend only. No backend change, no new table, column or API. The user's location never leaves the browser.
- Work on a branch `feature/eta-from-my-location` cut from `main`. Commit messages carry no Claude/AI attribution ("Generated with", "Co-authored-by"). Never push. Never open `backend/.env*`. Do not start or stop servers.
- The only new dependency is `vitest` as a devDependency (user approved), plus the `npm test` script (`vitest run`). No new runtime dependency.
- Constants live at the top of `eta.ts`: `NEAR_ROUTE_METERS = 300`, `VEHICLE_ON_PATH_METERS = 100`, `AMBIGUITY_PERPENDICULAR_METERS = 30`, `AMBIGUITY_ALONG_METERS = 500`, `FAST_SPEED_KMH = 25`, `SLOW_SPEED_KMH = 15` (the spec's assumed middle speed is 20 km/h; the range uses 25 and 15), `ACCURACY_WARN_METERS = 200`, `ACCURACY_HIDE_METERS = 1000`.
- Minutes are rounded up (`Math.ceil`) with a minimum of 1. Equal low and high show one number.
- UI copy is Thai and exactly: `ประมาณ N–M นาที` (en dash) or `ประมาณ N นาที`, suffix ` (จำลอง)` when the vehicle used is simulated, `ไม่ผ่านบริเวณนี้`, `ตอนนี้ไม่มีรถวิ่งมาทางนี้`, direction labels `ไป <destination_name ?? route.name>` (outbound) and `ไป <origin_name ?? route.name>` (inbound), accuracy warning `ตำแหน่งของคุณคลาดเคลื่อนมาก`, accuracy hidden message `ตำแหน่งของคุณคลาดเคลื่อนมาก ลองอัปเดตอีกครั้ง`.
- `npm run build`, `npm run lint` and `npm test` (all in `frontend/`) must pass at the end of each task.
- Run frontend commands from `C:\Users\USER\Desktop\try\frontend`.

## Review Focus

1. User on a loop route like M where the path comes close to itself → ambiguous position yields "no vehicle coming", never a wrong number. (Task 2)
2. A vehicle already past the user, off the path by more than 100 m, offline, or without a position is never counted. (Task 2)
3. A route with no inbound geometry shows only the outbound line and ignores inbound vehicles; both-empty geometry shows nothing. (Task 2, Task 3)
4. Geometry still loading or failed → no ETA area at all, not "ไม่ผ่านบริเวณนี้". (Task 2 returns `unavailable`, Task 3 renders nothing)
5. Accuracy over 1000 m hides times, 200–1000 m warns. (Task 2 `accuracyState`, Task 3)

---

## File Structure

- Create `frontend/src/lib/eta.ts` — constants, `projectOnPath`, `computeRouteEta`, `formatEtaRange`, `directionLabel`, `accuracyState`.
- Create `frontend/src/lib/eta.test.ts` — unit tests for all of the above.
- Create `frontend/src/components/RouteEta.tsx` — renders the ETA lines for one route card.
- Modify `frontend/package.json` (+ lockfile) — `vitest` devDependency, `test` script.
- Modify `frontend/src/pages/UserPage.tsx` — use `RouteEta` in route cards, auto-request granted location, accuracy messaging, remove the selected-stop panel, hint overlay and marker click handler.
- Modify `frontend/src/App.css` — remove styles used only by the removed panel; add small styles for the ETA lines.
- Modify docs: `docs/07-roadmap.md`, `docs/09-devlog.md` and any doc that describes the selected-stop ETA.

---

### Task 1: vitest and path projection

**Files:**
- Modify: `frontend/package.json`, `frontend/package-lock.json`
- Create: `frontend/src/lib/eta.ts`, `frontend/src/lib/eta.test.ts`

**Interfaces:**
- Produces in `eta.ts` (all exported): the constants listed in Global Constraints;
  `type PathProjection = { alongMeters: number; offMeters: number; ambiguous: boolean }`;
  `function projectOnPath(path: Point[], point: Point): PathProjection | null` where `Point` is `[lat, lon]` from `../types`; returns `null` when `path.length < 2`.
  Semantics: distances use a local flat-earth approximation (metres per degree latitude 111320, longitude 111320·cos(latitude of the point)). `alongMeters` is the cumulative path length from the first vertex to the closest point on the path; `offMeters` is the distance from `point` to that closest point. `ambiguous` is true when a segment other than the best one has `offMeters` within `AMBIGUITY_PERPENDICULAR_METERS` of the best `offMeters` and its along-distance differs from the best by more than `AMBIGUITY_ALONG_METERS`.
- Test helper (defined in `eta.test.ts`, reused by Task 2 tests): `pointAlong(meters: number, offMeters = 0): Point` returning `[15 + offMeters / 111320, 104.8 + meters / 107529]` and `LINE: Point[] = [pointAlong(0), pointAlong(10000)]` (a straight 10 km west-to-east path at latitude 15).

- [ ] **Step 1: Install the test runner.** In `frontend/` run `npm install -D vitest` (latest stable compatible with Vite 8), add the script `"test": "vitest run"`, and add `src/**/*.test.ts` coverage by keeping tests under `src` (`tsconfig.app.json` already includes `src`). Import `describe/it/expect` explicitly from `vitest` (no globals).
- [ ] **Step 2: Write the failing tests** in `eta.test.ts`: `projects a point on a straight path` (`projectOnPath(LINE, pointAlong(2500))` → `alongMeters` within 5 of 2500, `offMeters` < 5, `ambiguous === false`); `reports distance off the path` (`pointAlong(2500, 80)` → `offMeters` within 5 of 80); `clamps beyond the ends` (`pointAlong(-500)` → `alongMeters` 0; `pointAlong(12000)` → within 5 of 10000); `returns null for a path with fewer than two points` (empty and one point); `flags a loop that comes back near itself as ambiguous` using the path `[pointAlong(0), pointAlong(5000), [15 + 20/111320, 104.8 + 5000/107529], pointAlong(0, 20)]` style hairpin (out 5 km, short connector, back along a line 20 m north) and a point midway at 2500 m with 10 m offset → `ambiguous === true`; `is not ambiguous when the two passes are far apart` (hairpin legs 400 m apart → `ambiguous === false`).
- [ ] **Step 3: Run** `npm test` — Expected: FAIL (module missing).
- [ ] **Step 4: Implement** `projectOnPath` and the constants in `eta.ts`; project the point onto each segment in local metres, keep the best and track the second-best candidate for the ambiguity rule.
- [ ] **Step 5: Run** `npm test`, `npm run build`, `npm run lint` — Expected: all PASS.
- [ ] **Step 6: Commit** `feat: add path projection and test runner for arrival estimates`.

---

### Task 2: Route ETA computation and formatting

**Files:**
- Modify: `frontend/src/lib/eta.ts`, `frontend/src/lib/eta.test.ts`

**Interfaces:**
- Consumes: `projectOnPath`, constants, `pointAlong`, `LINE` (Task 1); `RouteData` from `../types`.
- Produces in `eta.ts`:
  - `type DirectionKey = 'outbound' | 'inbound'`
  - `type EtaVehicle = { id: string; direction: DirectionKey; location: Point; simulated: boolean }` — callers pass only usable vehicles (running, not stopped, with a position); `computeRouteEta` does not check status.
  - `type DirectionEta = { direction: DirectionKey; status: 'eta'; minMinutes: number; maxMinutes: number; vehicleId: string; distanceMeters: number; simulated: boolean } | { direction: DirectionKey; status: 'none' }`
  - `type RouteEta = { status: 'unavailable' } | { status: 'not-nearby' } | { status: 'ok'; directions: DirectionEta[] }`
  - `function computeRouteEta(geometry: { outbound: Point[]; inbound: Point[] }, vehicles: EtaVehicle[], user: Point): RouteEta`
  - `function formatEtaRange(minMinutes: number, maxMinutes: number, simulated: boolean): string`
  - `function directionLabel(route: Pick<RouteData, 'name' | 'origin_name' | 'destination_name'>, direction: DirectionKey): string`
  - `type AccuracyState = 'ok' | 'warn' | 'hidden'`; `function accuracyState(accuracyMeters: number): AccuracyState` (≤200 ok, ≤1000 warn, above hidden; non-finite → `'hidden'`).
- Rules for `computeRouteEta`: only directions whose path has ≥ 2 points are considered; if none, return `unavailable`. If the user's smallest `offMeters` over considered paths is more than `NEAR_ROUTE_METERS`, return `not-nearby`. Otherwise `ok` with one entry per considered direction in the order outbound, inbound. For a direction: if the user's projection on that path is farther than `NEAR_ROUTE_METERS` or `ambiguous`, entry is `none`. Else among vehicles with the same `direction`, whose projection on that path is not ambiguous, has `offMeters ≤ VEHICLE_ON_PATH_METERS` and `alongMeters ≤` the user's `alongMeters`, choose the largest `alongMeters` (closest behind the user); `distanceMeters` = difference; `minMinutes = max(1, ceil(distance / (FAST_SPEED_KMH·1000/60)))`, `maxMinutes = max(1, ceil(distance / (SLOW_SPEED_KMH·1000/60)))`; no such vehicle → `none`.
- Format: `formatEtaRange(3, 4, false)` → `ประมาณ 3–4 นาที`; `(2, 2, false)` → `ประมาณ 2 นาที`; `(3, 4, true)` → `ประมาณ 3–4 นาที (จำลอง)`.

- [ ] **Step 1: Write the failing tests** (all with `LINE` as both outbound and a separate reversed array for inbound where noted): `eta for a vehicle 1000 m behind the user` (user `pointAlong(5000)`, vehicle outbound at `pointAlong(4000)` → outbound entry `status 'eta'`, `minMinutes 3`, `maxMinutes 4`, `distanceMeters` within 5 of 1000, `vehicleId` preserved); `uses the closest vehicle behind the user` (vehicles at 1000 and 3500 behind → 3500's distance); `ignores a vehicle that already passed the user` (vehicle at `pointAlong(6000)` → `none`); `ignores a vehicle heading the other way` (vehicle direction inbound while checking outbound → outbound `none`); `ignores a vehicle off the path` (`pointAlong(4000, 150)` → `none`); `distance 0 gives one minute` (vehicle at user position → min 1, max 1); `both directions are reported in order` (reversed path as inbound, an inbound vehicle behind the user along the reversed path → entries `[outbound, inbound]` with the inbound `eta`); `not-nearby when the user is farther than 300 m from every path` (`pointAlong(5000, 400)`); `none for a direction whose path is farther than 300 m even when the route is near` (inbound path shifted 500 m north, user on outbound); `route without inbound geometry reports only outbound` (`inbound: []` → `directions.length === 1`, `directions[0].direction === 'outbound'`, an inbound vehicle is ignored); `unavailable when both paths are empty`; `ambiguous user position yields none` (hairpin path from Task 1, user at the ambiguous spot, vehicle behind on the first leg → `none`); `simulated flag follows the chosen vehicle`; `formatEtaRange` three cases above; `directionLabel` four cases (outbound with destination name → `ไป มหาวิทยาลัยอุบลราชธานี`; inbound with origin name; both null → `ไป สาย 7`); `accuracyState` boundaries: 200 → ok, 201 → warn, 1000 → warn, 1001 → hidden, NaN → hidden.
- [ ] **Step 2: Run** `npm test` — Expected: new tests FAIL (symbols missing).
- [ ] **Step 3: Implement** the types and functions above in `eta.ts`, following the rules in Interfaces.
- [ ] **Step 4: Run** `npm test`, `npm run build`, `npm run lint` — Expected: all PASS.
- [ ] **Step 5: Commit** `feat: compute arrival time ranges per route direction`.

---

### Task 3: Route card UI and removal of the stop panel

**Files:**
- Create: `frontend/src/components/RouteEta.tsx`
- Modify: `frontend/src/pages/UserPage.tsx`, `frontend/src/App.css`

**Interfaces:**
- Consumes: everything exported by `eta.ts` (Task 2); `useRouteGeometries` result shape `Record<string, { outbound: Point[]; inbound: Point[] }>`; `displayVehicles` / `activeVehicles` in `UserPage`.
- Produces: `export function RouteEta(props: { route: RouteData; geometry: { outbound: Point[]; inbound: Point[] } | undefined; vehicles: EtaVehicle[]; user: Point | null; accuracy: number }): JSX.Element | null`. Renders nothing when `user` is null, `geometry` is undefined, `computeRouteEta` is `unavailable`, or `accuracyState(accuracy) === 'hidden'`. For `not-nearby` renders one muted line `ไม่ผ่านบริเวณนี้`. For `ok` renders one row per direction: label from `directionLabel` on the left and on the right either `formatEtaRange(...)` (green text, the first/soonest row not required) or muted `ตอนนี้ไม่มีรถวิ่งมาทางนี้`. When `accuracyState` is `warn` it also renders a small muted line `ตำแหน่งของคุณคลาดเคลื่อนมาก`.

- [ ] **Step 1: Create `RouteEta.tsx`** per the Interfaces block, using existing CSS custom classes (add `.route-eta`, `.eta-row`, `.eta-value`, `.eta-muted` to `App.css` in the file's existing minified one-rule-per-block style, matching the existing colours `#7d899f` for muted and a green such as `#1f9d55` for times).
- [ ] **Step 2: Wire into `UserPage.tsx`:** inside each route card (`routes.map(route => <button className="route-card" ...>`) render `<RouteEta .../>` under the existing lines with `vehicles` built from `activeVehicles` of that route that have `location` (`{ id, direction, location: [latitude, longitude], simulated: connection_state === 'demo' }`), `user={userPosition}`, `accuracy={accuracy}`. Because the card is a `<button>`, keep the markup valid (use `span`/`div`-free inline-level wrappers consistent with the existing card children; no nested buttons). Clicking the card keeps its current behaviour (select/deselect the route).
- [ ] **Step 3: Accuracy messaging in the "ตำแหน่งของฉัน" card:** when `userPosition` exists and `accuracyState(accuracy) === 'hidden'`, `locationStatus` shows `ตำแหน่งของคุณคลาดเคลื่อนมาก ลองอัปเดตอีกครั้ง`. The existing button stays the only control; the update button must re-request even when a position exists (currently `requestLocation` returns early when `userPosition` is set — change it so the button labelled `อัปเดตอีกครั้ง` really requests a new position).
- [ ] **Step 4: Auto-request when already granted:** in a `useEffect` on mount, if `navigator.permissions?.query` exists, query `{ name: 'geolocation' }` and, only when `state === 'granted'`, call the same location request (swallow errors; never prompt otherwise).
- [ ] **Step 5: Remove the stop panel:** delete the `selectedStop` state, its `Stop` import usage if unused, the `eta` constant, the `selected-stop` section, the `onClick`/`eventHandlers` that call `setSelectedStop`, and the `bottom-left` overlay with `💡 แตะที่ป้ายจอดเพื่อดูรถที่กำลังจะมาถึง`. The origin/destination markers and their tooltips stay. Remove the CSS rules `.selected-stop`, `.arrival-list`, `.arrival` (including the mobile `.selected-stop` rule and the `.bottom-left` mobile rule if it becomes unused).
- [ ] **Step 6: Verify** `npm run build`, `npm run lint`, `npm test` — Expected: all PASS with no unused-variable errors. Do not start servers; the controller verifies in a browser afterwards.
- [ ] **Step 7: Commit** `feat: show arrival times on route cards and remove stop panel`.

---

### Task 4: Documentation

**Files:**
- Modify: `docs/07-roadmap.md`, `docs/09-devlog.md`, and any file under `docs/` or `README.md` that still describes the "จุดจอดที่เลือก" ETA panel or tapping stop markers (grep for `จุดจอดที่เลือก`, `แตะที่ป้ายจอด`, `ETA`, `เวลามาถึง`)

- [ ] **Step 1: Roadmap:** in `docs/07-roadmap.md` mark "เวลาที่รถจะมาถึงจากตำแหน่งของฉัน" as done and keep as limitations: speed is a constant assumption (about 20 km/h, shown as a 15–25 km/h range), shown only after the user shares location, not tested on real devices, no per-vehicle history so a loop route may show "no vehicle" in ambiguous spots; remove the line "ETA ยังเป็นการประมาณเบื้องต้น" or rewrite it to match.
- [ ] **Step 2: Devlog:** add the next numbered entry dated 26 ตุลาคม 2026 summarising what shipped, the removed stop panel, `vitest` added, and the constants (300 m / 100 m / 30 m / 500 m / 15–25 km/h / 200 m / 1000 m).
- [ ] **Step 3: Other docs:** fix any statement found by the greps so it matches the new behaviour.
- [ ] **Step 4: Run** `npm run build` and `npm test` in `frontend/` — Expected: PASS.
- [ ] **Step 5: Commit** `docs: describe arrival times from the user's location`.
