# Architecture

## Request flow

```mermaid
flowchart LR
  UI[Browser UI] --> Stations[GET /api/stations/search]
  UI --> Geocode[GET /api/addresses/geocode]
  UI --> Calculate[POST /api/journeys/calculate]
  Stations --> Transit[Transitous]
  Geocode --> Photon[Photon]
  Calculate --> Transit
  Calculate --> OSRM[OSRM]
```

The browser UI is the React app in `client/`; it never calls providers directly, only the `/api` routes (`client/src/lib/api-client.ts`). Pages Functions under `functions/api/` validate HTTP input and delegate to services in `src/services/`. Provider adapters in `src/clients/` isolate Transitous, OSRM, and Photon formats. The transit contract is `TransitClient` (`src/clients/transit.client.ts`), implemented by `HttpTransitousClient`. The frontend renders loading, no-route, partial-result, stale, delay, and validation-failure states; preserve entered values whenever a request fails.

The UI geocodes home and work addresses once when settings are saved (re-geocoding only changed addresses) and stores the coordinates with the profile. Each dashboard load posts the profile to `/api/journeys/calculate` with `results: 5`; every returned option becomes one journey card.

The dashboards come in three views (`client/src/hooks/use-active-view.ts`): the classic cards, Glance (a one-handed countdown, opt-in) and Planner (opt-in, only from 1024 px wide). Planner (`client/src/pages/dashboard-plan.tsx`, logic in `client/src/lib/plan.ts`) loads 12 options per request and shows as many as fit on screen without scrolling (`useFittingRows` measures the rendered rows and keeps clear of the bottom navigation), lists every alternative once (`uniqueConnections`; same departure sorts by earlier arrival, then fewer transfers) for an explicit anchor built from a Europe/Berlin date and time, draws each option as a door-to-door timeline on a shared axis (full window width, labels every 30 min with 10-minute minor ticks; each train shows its line and track in the bar, its departure time and delay above it; with both modes the walk lane sits above the bike lane), for "now" shows only connections still reachable on foot or by bike (by hurrying, too) plus the most recently missed one, paging further until the list is full (`fetchPlanJourneys`, `selectNowRows`; the classic view and Glance use the same "now" request, the classic view the same selection for the modes set in the profile), flags tight transfers (under 5 min, at risk at 1 min or less) and pages with Earlier/Later by re-anchoring: later departs one minute after the last train, earlier arrives one minute before the first. Its long-distance switch writes `excludeFernverkehr` to the saved profile.

A usual connection (in code "regular train", logic in `client/src/lib/regular-train.ts`, hooks in `client/src/hooks/use-regular-train.ts`) is the connection someone usually takes in one direction: the first leg's line plus its planned departure as Berlin wall-clock time (`HH:MM`) and ISO weekdays, one per direction. It is set from the dashboards (Glance: on a remembered connection; classic cards and Planner: the calendar button on each connection) and judged on the "now" load every view makes anyway, with no extra provider request; every "now" load reaches today's usual connection (`through`, like the remembered connection in Glance; Planner 30 min past it). On its weekdays it is *active* while it can be made, *late* from the delay threshold (+3/+5/+10 min, default +5), *cancelled* when a load that reached past its planned departure does not list it (Transitous leaves cancelled trips out), and *off* once its planned time has passed. While it is late, a *better* connection is another reachable one whose real departure lies within the window around the usual departure (±3/±5/±10 min, default ±5) and that arrives at least 3 min earlier at the station. Glance counts down to the usual connection and only offers "Take this one" (which remembers that connection for the trip); when it is cancelled, the countdown switches to the reachable connection arriving first. The classic view puts it on top while reachable; Planner highlights it, draws its planned time as a dashed line and, for "now", centres the rows on it from 60 min before its departure until it has left. Missing on three days without being seen in between, it is reported as probably gone from the timetable; it is never replaced automatically. In the settings its section is folded by default and then only shows a read-only card per direction.

Glance follows a connection until it arrives (`client/src/lib/en-route.ts`): the remembered connection, else today's usual connection. A load from now no longer lists a train once it has left, so from 10 minutes before the followed connection's planned departure until it arrives (at most 4 h) Glance also loads the connections leaving from one minute before that planned departure (`useFollowJourneys`, 3 results; one extra request per refresh while following) and judges the remembered and usual connection on both loads together. Once its leave time has passed (no counted mode can make it, hurrying included) the big card shows the next step from the real-time leg times: the train to board with its track, the next transfer (station, next train, track, minutes to change) or the arrival. A remembered connection is dropped when it arrives (silently) or when a load that covered its departure, including the load from its departure once it has left, no longer lists it (with the "no longer possible" hint). Below a followed connection Glance names the next connection still reachable; "Hide" forgets a remembered connection or hides the usual connection for the rest of the day.

`/` is a standalone page that explains the app and leads to `/settings`; the installed web app starts at `/towork`. Routes name the direction, not the view: `/towork`, `/tohome` and `/settings` ( the pre-0.1.1 paths `/andback` and `/how` redirect, in `client/public/_redirects` and in the client router). Which view a direction shows is the profile setting plus the screen width, so a shared or bookmarked link works on any device.

### API contracts

| Endpoint | Input | Result |
| --- | --- | --- |
| `GET /api/stations/search` | `query` (2–100 chars), optional `limit` (1–20; default 5) | Transitous stop matches (IDs such as `de-DELFI_de:03241:31`). |
| `GET /api/addresses/geocode` | non-empty `q`, optional `limit` (1–10; default 5) | Photon address candidates and coordinates. |
| `POST /api/journeys/calculate` | home/work station IDs, home/work coordinates (a side's may be left out when both of its ways are fixed), `direction` (`work` or `home`), `departureTime` and/or `arrivalTime` (ISO; departure wins when both are sent), optional per-side `buffers` in seconds, optional `fixedDurations`, optional `results` (1–12, default 1), optional `excludeLongDistance` | `options[]` (one canonical journey per connection, plus `lineName`, `transfers` and `legs[]` with line, departure/arrival times, delays, tracks and stop names) and `calculatedJourneys` holding the first option. |

All endpoints use `{ "success": true, "data": ... }` on success and `{ "success": false, "error": { "code", "message", "details" } }` on failure. Validate external data before presenting it; a missing canonical field is an upstream-bad-response error, not an invitation to invent an alias.

## Journey model and contracts

The fixed journey is `A → B → C → D`:

- `A`: `homeAddress`; `B`: `homeStation`; `C`: `workStation`; `D`: `workAddress`.
- `x` is the home address/station route, `y` is station-to-station public transport, and `z` is the work station/address route.
- `journeyWork` travels A→D; `journeyHome` travels D→A. Segment `y` is named `transportWork` or `transportHome` to match direction.
- `homeStationTime` and `workStationTime` are immutable station-time anchors. `routeHomeWalkSec`, `routeHomeBikeSec`, `routeWorkWalkSec`, and `routeWorkBikeSec` are durations in seconds.
- All durations are whole seconds. Buffers (0–3600 s; a missing one is 0, an unknown key is rejected) exist per side: `bufferLeaveHomeSec`/`bufferLeaveWorkSec` (inside the building; walking and cycling), `bufferBikeHomeSec`/`bufferBikeWorkSec` (getting the bike out or putting it away; cycling only) and `bufferBikeParkingHomeSec`/`bufferBikeParkingWorkSec` (bike parking ↔ platform; cycling only). They have the same names in the request and in the canonical journey. No buffer is shared between the sides.
- Optional `fixedDurations` (`homeWalkSec`, `homeBikeSec`, `workWalkSec`, `workBikeSec`; whole seconds up to 3 h) replace the route and all buffers of that side and mode. OSRM is not asked for a fixed way, and the journey carries `fixedHomeWalkSec` etc. with the matching `route*Sec` set to the same value. A side whose walk and bike times are both fixed needs no address in the request.
- The canonical outputs are `homeAddressWalkTime`, `homeAddressBikeTime`, `workAddressWalkTime`, and `workAddressBikeTime`, all ISO 8601 timestamps.

The way of a side is the same in both directions, so its buffers apply both when leaving towards the station and when arriving from it:

- home walk = `fixedHomeWalkSec` or `routeHomeWalkSec + bufferLeaveHomeSec`
- home bike = `fixedHomeBikeSec` or `routeHomeBikeSec + bufferLeaveHomeSec + bufferBikeHomeSec + bufferBikeParkingHomeSec`
- the work side likewise with its own fields.

For `journeyWork`, subtract the home way from `homeStationTime` and add the work way to `workStationTime`. For `journeyHome`, add the home way to `homeStationTime` and subtract the work way from `workStationTime`. The implementations and runtime validation live in `src/models/canonicalJourney.ts`.

## Providers and resilience

| Provider | Responsibility | Failure policy |
| --- | --- | --- |
| Transitous (`/api/v1/geocode`, `/api/v5/plan`) | Canonical timing for segment `y` and station search. Long-distance filter maps to MOTIS `transitModes`. | Fail closed: never fabricate station anchors. A clearly labeled stale result may be used for up to 10 minutes. |
| OSRM | Walk/bike duration and distance for `x` and `z`, routed from the station point the user picked (`homeStationLocation`/`workStationLocation`) rather than the per-connection platform, unless the connection uses a stop more than 600 m away. | Fail open: use a bounded cached or estimated duration and label it stale/estimated. |
| Photon | Address query to coordinates. | Existing saved coordinates may continue to work; a new unresolved address requires retry/correction. |

Use request deduplication, debounce address searches by 300–500 ms, and honor the stricter of provider terms and project caps. Default per-session caps are Transitous 1 request/sec (3 per 5 sec burst), OSRM 1/sec (FOSSGIS policy; enforced in `HttpOsrmClient`, routes cached 14 days in the Workers cache), and Photon 1/sec while typing (5 per 10 sec). Provider attribution belongs in relevant results and the About/Legal surface. Outbound requests use the descriptive User-Agent configured in `src/clients/providerCompliance.ts`; do not spoof browser headers. Walk/bike routing uses the FOSSGIS OSRM instances (`routing.openstreetmap.de/routed-foot` and `/routed-bike`); the public project-osrm.org demo only routes cars. FOSSGIS allows light use with a valid User-Agent (max. 1 request/sec), so heavier production traffic needs a self-hosted option.

## Browser storage

The React UI keeps everything in `localStorage`; there is no other browser state and no server-side user data:

- `pendelpilot.settings.v1` — the profile: addresses with coordinates, stations, per-side buffers and fixed times, travel modes, long-distance filter, view choices, language, usual connections with their delay threshold and window (`client/src/lib/settings-storage.ts`, which also migrates older profiles). The usual-connection fields (`REGULAR_FIELDS`) are written straight from the dashboards and the settings section; a save of the settings form keeps their stored values.
- `pendelpilot.glance.pins.v1` — the connection remembered in Glance per direction, for the current trip only (until it arrives).
- `pendelpilot.regular.dismissed.v1` — per direction, the day on which a followed usual connection was hidden ("Not on it today?").
- `pendelpilot.regular.status.v1` — per direction, the days on which the usual connection was missing from a load that covered it, for "probably no longer runs".
- `pendelpilot.theme` and `language` — appearance and language until a profile is saved.
- `pendelpilot.api-metrics` — local request counters (`client/src/lib/metrics.ts`).

Journeys are not stored in the browser; each view asks `/api/journeys/calculate` again. Walk and bike durations are cached by the backend (see "Providers and resilience").

## Access by invitation

Optional and off until the secret `ADMIN_CODE` is set. `functions/_middleware.ts` runs `accessGate` (`src/access/gate.ts`) on every request:

- `/join/<code>` (link or QR code) and `POST /join` (the code form, which also accepts a pasted link) set the `HttpOnly` cookie `pp_access` for 400 days and redirect: guests to `/`, the admin (who enters `ADMIN_CODE`) to `/settings#access`.
- Pages and `/api/*` need a valid cookie; without one, pages show a self-contained code page (`src/access/loginPage.ts`) and `/api` answers 401 `ACCESS_REQUIRED`, upon which the UI goes to `/join`. Other static files stay public.
- Invitations live in the KV namespace bound as `ACCESS` in `wrangler.toml` (`src/access/store.ts`; the id there is the original deployment's, a fork that deploys itself replaces it with its own): `grant:<id>` holds name, dates and the SHA-256 of the code's secret part (the code is `<id>.<secret>`, shown only once); `index:grants` holds the admin list as one document (KV's `list()` can show new keys only after a delay; invitations from before the index are still picked up from `list()`); `seen:<id>` holds the last use, written at most once a day per device (cookie `pp_seen`), kept apart so a late write cannot revive a revoked invitation. Invitations are read with a 60 s edge cache, so revoking takes up to a minute. Expired invitations are refused and removed by KV.
- The admin cookie holds a hash of `ADMIN_CODE`; changing it logs the admin out.

| Endpoint | Who | Result |
| --- | --- | --- |
| `GET /api/access/me` | anyone | `{ enabled, role: 'admin' \| 'guest' \| null, name? }` |
| `GET /api/access/grants` | admin | invitations that still work, newest first (`id`, `name`, `createdAt`, `expiresAt`, `lastUsedAt`) |
| `POST /api/access/grants` | admin | `{ name (1–40), validDays? (1–3650 or null) }` → `{ grant, code, link }` |
| `DELETE /api/access/grants/:id` | admin | revokes it |

The UI shows "Share access" (`client/src/components/access-share-section.tsx`) in Settings for the admin only: invite by name, QR code (`client/src/lib/qr.ts`) and share/copy, list with revoke.

## Operations

Cloudflare Pages serves `dist/` (the built UI) and maps `functions/api/**` to API routes. Keep `wrangler.toml` aligned with the Pages project; it pins the project name, output directory, and compatibility date. CI and the production workflow run `npm run check` before deployment. For a timeout, identify the provider, check its rate/status, confirm the permitted cache fallback, then lower request rates or disable high-volume features if necessary. For a policy change, verify the provider’s published terms, update code/configuration and attribution, and restrict non-compliant behavior until fixed.
