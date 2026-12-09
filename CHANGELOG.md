# Changelog

Publishing a GitHub release deploys that version to Cloudflare Pages (see README, "Releases and deployment").

## Unreleased

- **Colour frames re-coded:** the frame of a connection now says only two things: whose connection it is, and whether it is disrupted. How urgent leaving is shows in the countdown alone.
  - **Blue** is a remembered connection, **violet** (new) your usual connection, with its own violet calendar icon, button, hints and Planner line. Taking another connection instead of the usual one is now blue (your own choice) instead of orange.
  - **Orange** means disrupted but still possible: your connection is late beyond your delay threshold ("8 min late" in the title), a transfer got tight, or a stand-in for a cancelled usual connection. **Red** means a transfer is at risk, on the big card, en route, in the classic view and in Planner. Transfers that are planned short are how the connection always is and are not flagged.
  - **Green** marks the faster train instead of a late usual connection, with a green "Take this one" button.
  - **Hurrying no longer turns the frame red;** the countdown is red from under 3 minutes and while hurrying (it was orange under 3 minutes).
  - In "More connections" the row of the connection in the big card carries the card's frame. "Remembered connection no longer possible" is now an orange warning, and the other-mode line ("On foot … in 6 min") is neutral grey instead of blue.
- **Tailwind CSS 4:** the styles moved from `tailwind.config.ts` into `client/src/index.css` (`@theme`), with tailwind-merge 3 and tw-animate-css instead of tailwindcss-animate; the unused typography plugin is gone. Pages look the same as before (compared screenshot by screenshot, light and dark). One deliberate difference: the station search field now has the light border it always asked for, like the other fields, instead of a dark one.

## 0.5.1

- **Long line names fit in Glance:** under "More connections" the train column showed every line of a connection ("FlixBus N3217 › RE6 › RB89"), which could push the table wider than the screen. It now shows the line you board first and the number of further lines ("FlixBus N3217 +2"); the full chain is in the tooltip and read out by screen readers. A single name that is still too long is cut off with "…".
- **Long-distance switch in the settings:** the "Exclude long-distance trains" checkbox is now a switch, set the same way as the one in Planner (on = ICE, IC and EC included). The text below it says what you get: "All connections" or "Only regional trains, S-Bahn, subway, tram and bus".
- **Wording:** "Planner is only available on desktops and tablets" (no longer "laptops, desktops and tablets").
- **Development:** `npm run dev` showed a blank page because a type was imported like a value; the client typecheck now uses `verbatimModuleSyntax`, as the server already did, so this is caught before it ships.
- **Dependencies:** Dependabot checks npm packages and GitHub Actions every Monday and opens pull requests (minor and patch updates grouped in one, majors separately). Wrangler is now a pinned devDependency instead of being fetched by `npx wrangler@…`, so it is updated the same way; the workflows use the installed version.
- **Dependency updates:** Vite 8, zod 4 (with @hookform/resolvers 7), date-fns 4, framer-motion 14, wrangler 4.169, actions/checkout 7 and actions/setup-node 6, plus minor and patch updates. 28 unused UI components and 25 packages that only they needed are removed. Tailwind CSS 4 and tailwind-merge 3 follow separately.

## 0.5.0

- **Usual connection (#30):** remember the connection you usually take, one per direction, with its weekdays (Mon–Fri to start with). Glance: long-press a connection, then "Remember as usual connection" on the big card; classic view and Planner: the calendar button on each connection. On its days the usual connection leads: Glance counts down to it, the classic view puts it on top, Planner highlights it and marks its planned time with a dashed line.
  - **Late:** from a delay you choose (+3, +5 or +10 min) a hint says so. If several connections are late and another one now leaves at about your usual time (within ±3, ±5 or ±10 min) and arrives at least 3 min earlier, the hint names it and marks it "leaves at your usual time"; in Glance, "Take this one" switches the countdown to it, with a way back.
  - **Not running:** if your usual connection is missing although its departure time was loaded, Glance switches to the connection that arrives first and says why. After three days without it, Pendel-Pilot says it seems to have stopped running (e.g. after a timetable change) and suggests remembering a new one; it never picks one on its own.
  - **Planner centres on it:** for "now", from an hour before your usual connection until it has left, the rows are centred on it, so earlier connections that are running late show up around it.
  - **Settings:** a new "Usual connections" section, folded by default: folded it shows a small card per direction with line, time and days (or "No connection chosen"); open, it changes the days, removes a connection (with undo) and holds the two values above. Everything stays on this device; there are no notifications while the app is closed.
- **"Remembered connection":** the big card in Glance now says "Remembered connection" instead of "Your connection", next to "Your usual connection".
- **Followed until it arrives:** a remembered connection no longer disappears once its leave time has passed, so at the station and on the train you still see your track, delays and the next transfer. From its leave time Glance shows the next step instead of a leave countdown: "Departs in 4 min" with line and track, on the train "Change in 14 min" at the transfer station with the next train, its track and the minutes to change, and on the last train "Arriving in". It is dropped when it arrives, or with the known hint when it breaks or is cancelled. The usual connection is followed the same way on its days. Below it, "Missed it?" (remembered) or "Not on it today?" (usual) names the next connection you can still make, and "Hide" ends the following (for the usual connection, for today). To keep a train that has left on screen, Glance also loads it from its planned departure, from 10 minutes before it leaves until it arrives.

## 0.4.1

- **Invited people show up in the list:** in "Share access" the list of invited people stayed empty on the live site: Cloudflare's listing of stored entries did not return them. The list is now kept as one entry of its own, and a new invitation appears in it right away. Invitations made with 0.4.0 keep working but may be missing from the list; invite those people again to see them there.

## 0.4.0

- **Access by invitation (optional):** with the secret `ADMIN_CODE` set, Pendel-Pilot opens only for invited people, without user accounts. In Settings → "Share access" (only visible to the admin) you invite someone by name, optionally for 1 month or 1 year; they scan the QR code or open the shared link and are in for good. The list shows who is invited and when they last used the app; "Revoke" locks someone out within a minute. Without `ADMIN_CODE` nothing changes. Setup: README, "Access by invitation".
- **One choice for the view:** the separate Glance and Planner checkboxes in the settings are replaced by one "View" choice: Classic, Glance or Planner. Phones never offer Planner (it is greyed out). On laptops, desktops and tablets Planner shows from 1024 px window width; in narrower windows (for example a tablet held upright) the classic view appears until the window is wide enough again.
- **Settings save themselves:** the Save button is gone. Every change is stored after a short pause, addresses as soon as you leave their field (they are looked up then). Next to the title, "Saving…" and "Saved" show what happens; "Not saved: details missing" appears while something required is still empty. A wrong address shows its error right under the field, and everything else keeps saving with the last address that worked. First setup no longer jumps to "To work" on its own.
- **Wrong addresses are caught:** the address lookup used to take whatever came first, anywhere in the world, so gibberish was routed from a hamlet in Liberia. Now it prefers places near the station you picked for that place, an address found more than 100 km from that station is rejected with an error under the field (naming what was found and how far away it is), and under each address you see what was found, e.g. "Found: Schloßplatz 1, 10178 Berlin". Picking a station far from an already saved address flags the address too. Profiles whose station was saved before stations had coordinates are not checked until the station is picked again.
- **Settings in a new order:** View, long-distance trains, then Routing. Routing holds home and work and folds away; folded, it shows your two stations. It is open during first setup and when you come from "Set up your commute" on the start page, which now jumps straight there. The "Routes calculated" note with its button moved into this section, and "Recalculate routes" now really looks up both addresses again.
- **Tidier bottom navigation:** the three entries are evenly spaced whatever the label length, the active entry gets a pill behind its icon, and tapping no longer leaves a frame around it on Android (the focus ring now only shows for keyboard use).
- **Glance shows a fixed number of connections:** the next connection in the big card plus four in the list, on every load. Before, the list showed whatever the last load had collected, between a handful and fifteen connections depending on the moment, so refreshing could shorten it.
- **Remembered connection stays:** every load reaches the remembered connection, so refreshing no longer drops it and no longer shows "Remembered connection no longer possible" by mistake. That hint now only appears when the connection was missed, or is missing although its departure time was loaded (connection broken, train cancelled).
- **Fresh data when you come back:** returning to the app after more than 5 minutes reloads the connections right away.

## 0.3.0

- **Remember a connection in Glance (#13):** long-press a connection (the big card or a row in "Later connections") to remember it. The big card then follows that connection as "Your connection", with countdown and delays, and its row in the list gets the same blue frame; the list itself stays as it is. Long-press it again to forget it. Once it can no longer be made (missed, connection broken, train cancelled), it is dropped, Glance shows the next connection you can make again, and "Remembered connection no longer possible" appears for 5 minutes. One connection per direction, kept on this device only. Until you have used it once, a line under the list explains the long press; with a keyboard or screen reader, each connection has its own button.
- **Immersive mode on Android:** no more empty band above the title bar, and the bottom navigation stays clear of the home-screen pill. In immersive mode Chrome reports the hidden status bar as reserved space at the top and nothing at the bottom; Pendel-Pilot now keeps only room for the camera at the top and enough room for the pill at the bottom.
- **No empty band in Android browsers:** some browsers (for example DuckDuckGo and other WebView-based ones) report reserved space at the top although the page already starts below the status bar and address bar. Pendel-Pilot now only keeps that space free when it really fills the whole screen.
- **Browser bars follow the app theme:** the status bar and address bar colour now match the light or dark theme chosen in the app, not only the system setting.
- **Dark bars for the installed app:** the installed app's status bar and start screen now use the dark header and background colours instead of blue and light grey; some browsers (for example Firefox on Android) take these from the app manifest. Reinstall the app from the browser to pick this up.

## 0.2.0

- **Settings by place:** the "Preparation buffers" section is gone. Home and work each have their own section with address, station, how you get to the station, and their own buffers, because the two places mean different ways:
  - **Leaving buffer:** time inside the building (stairs, lift), walking and cycling.
  - **Bike buffer:** getting the bike out or putting it away; now separate for home and work.
  - **Bike parking ↔ platform (new):** walking from where you park the bike to the platform.
  - The walking buffer is gone; the leaving buffer covers it. The previous bike buffer becomes the starting value on both sides.
- **Buffers to the second:** all buffers are entered as mm:ss instead of whole minutes. On a phone, "1,30" or "1.30" works too, since number pads have no colon. Saved minutes carry over.
- **Buffers on arrival too:** a place's buffers now count when you arrive there as well, not only when you leave. Arrival times at the address get correspondingly later.
- **Fixed times instead of routing (#6):** for each place, walking and cycling can each use your own door-to-platform time (mm:ss) instead of the route. It replaces the route and that mode's buffers. With both times fixed, the address is not needed and is greyed out, but kept.
- **Start page:** `/` now explains Pendel-Pilot: who it is for, what it does and what not, and which apps suit you better for tickets, disruption alerts or changing destinations (operator apps, open-source apps, Transitous). It leads you to the settings to set up your commute, or straight to your commute once it is set up. A short section at the bottom points developers to GitHub.
- **Home-screen app opens your commute:** the installed web app starts at `/towork` instead of `/`.
- **OpenStreetMap attribution:** the footer now credits "© OpenStreetMap contributors" (German: "© OpenStreetMap-Mitwirkende"), as OpenStreetMap asks.
- **Browser language:** until you choose a language in the settings, the app uses your browser's language (German or English) instead of always starting in English.
- **Glance on phones:** the refresh button no longer slides under the bottom navigation on phones with a gesture bar; it now always sits just above it. The bottom navigation is a bit more compact and no longer adds extra space on top of the gesture bar.
- **Full-screen and immersive browsers:** the app now draws edge-to-edge and keeps clear of the camera cutout, rounded screen corners and the gesture bar. The title bar no longer disappears into the corners in immersive mode, and in landscape the content stays clear of the notch.

## 0.1.5

- **Planner fits the screen:** Planner shows exactly as many connections as fit without scrolling, measured on the actual page. Paging, legend, keyboard shortcuts and the data source links always stay visible at the bottom; use Earlier/Later to see more.
- **More room on desktop:** Planner's header is a single line and the rows are more compact, so more connections fit above the bottom navigation.
- **Fixed jumbled timelines:** when several connections shared their first train, rows could show stale timelines at the wrong position. Each connection now has its own identity.
- **Alternatives sorted sensibly:** connections that start with the same train (for example RE1 → ICE 108 and RE1 → RB89) are all listed; the one that arrives earlier comes first. Exact duplicates are shown once.
- **Clearer grid:** the half-hour lines and the 10-minute lines in the timeline are drawn darker, so they stay visible on white and in dark mode.
- **Continuous "now" line:** the red line for the current time runs through the whole timeline, from the time axis down to the last row, instead of one short mark per row.
- **Missed connection stays on top:** the one just-missed connection in "Now" always comes first.

## 0.1.4

- **"Now" means leaving now:** Planner's "Now" view lists the connections you can still make on foot or by bike, including those that need you to hurry, and above them at most the one you just missed. Trains you would have had to leave for already no longer fill the list.
- **Same in the classic view:** its "Now" list also shows only connections you can still make with your usual way to the station (both ways when set to spontaneous), plus the one just missed. Glance gets the same top-up, so it finds the next reachable connection more often.
- **Topped up automatically:** when "now" connections fall out of reach, Planner loads further ones in the background, so the list stays full.
- **Earlier/Later from what you see:** paging continues right after (or before) the rows on screen.

## 0.1.3

- **Planner on large screens:** Planner now uses the full window width instead of stopping at 1536 px, so the timeline grows with the display. Taller windows show more connections: 6 on a 13" laptop, up to 12 on large screens.
- **Finer time axis:** small marks every 10 minutes between the labelled half hours.
- **Calmer rows:** the "Fastest" and "Fewest" badges are gone; duration and transfers stand on their own, and the narrower transfers column leaves more room for the timeline.
- **Short ways stay readable:** when the way to or from the station is too short for its icon, the icon sits just outside the bar (before the way to the station, after the way from it) in a colour readable on the row background, instead of being cut off.
- **Walk above bike:** with both modes shown, the walk lane sits above the bike lane, and leave, arrive and duration list walking first, since you leave earlier on foot.
- **One request less on load:** the dashboards wait for the saved settings before choosing a view, so opening Planner or Glance no longer fires a request for the classic view first.

## 0.1.2

- **Saving with address lookup problems:** if the address lookup (Photon) fails or times out, the app now retries once and looks up home and work one after the other instead of at the same time. If it still fails, the message explains what went wrong in plain language and names the technical cause (for example "photon responded with HTTP 403."), instead of showing "geocoding-network".
- **Honest save feedback:** "Settings saved" now appears only once the addresses are found and the profile is stored. Before, it showed immediately, and on first setup the app moved on to the dashboard even if saving failed in the background.
- **Clear API errors:** when Photon or Transitous fail, address and station search answer with a reason (503, or 504 on timeout) instead of a bare 500, and the cause is logged for Cloudflare.

## 0.1.1

- **Planner:** the desktop planning view is now called Planner (title bar "Pendel-Pilot PLANNER", settings card "Planner"). Saved settings carry over unchanged.
- **App icon:** a high-speed train in side view, heading right, in white on the brand blue. It is used in the title bar, as the browser tab icon, and as the home-screen icon. A web app manifest makes the app installable with its own name, icon and colours.
- **Clearer addresses:** `/towork`, `/tohome` and `/settings` replace `/`, `/andback` and `/how`. `/` opens `/towork`, and the old addresses redirect, so existing bookmarks and home-screen links keep working.
- **Train symbol:** the same train replaces the tram symbol in line pills, empty states and error messages.
- **CI:** the GitHub Actions workflows use `actions/checkout` and `actions/setup-node` v5 (Node 24).

## 0.1.0

First release deployed to Cloudflare Pages: classic dashboards for both directions, Glance (mobile countdown), Planner (desktop timeline), walk and bike times at both ends, every leg with track and real-time departure, dark mode, and German and English.
