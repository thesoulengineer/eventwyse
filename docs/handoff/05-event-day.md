# Slice 5 — Event day: live view, help desk, scanning

Canvas rows **Admin 5** (EventDay, HelpDesk, Checkin, MealScan) and **Admin 7** (VolunteerHome, VolunteerScan, BusBoarding). The **Admin 6** boards (HubStart, HubRunning, HubWrapUp) are *not* in this slice (D15): see `06-later-slices.md`.

When this slice is done, an event can run its day: volunteers scan tickets at the gate and at meals on a laptop or phone, conductors take the roll call on their bus, the organisers watch it live and fix problems at the help desk, and every scanner keeps working when the internet drops, uploading its scans when it comes back.

Most of the database exists (migration 15). This slice is mostly screens, plus station rules, bus departures, a required proof at the desk and a few read helpers.

## Who can do what

| | Super admin | Organiser (assigned) | Volunteer (`checkin`) |
|---|---|---|---|
| Event day live view, help desk, wrap up | Yes | Yes | No |
| Scan at the gate, meals | Any station | Any station | Only the stations in `event_staff.stations` |
| Board a bus, roll call, "Bus is leaving" | Any bus | Any bus | `board:*`, or `board:<bus_id>` for that bus only (a conductor, D14) |
| Offline copy (`scanner_snapshot`) | Everything | Everything | Only what their stations need (below) |

Volunteers sign in like staff (password + authenticator, slice 1) and land on `/scan`, never `/admin`.

"Event day mode" is phase `event_day`. Setup is already locked from then (`private.event_editable`, slice 4 notes). Scanning only works in `event_day`; the offline copy can be downloaded from `add_ons_closed`, so laptops can be prepared the day before. Uploading old scans still works in `wrapped_up`.

## Database work

**Already built (v2, migration 15):**
- **Scans:** `scan(p_event_id, p_kind, p_token, p_scanner_id, p_meal_slot_id, p_bus_id, p_scan_id)` → jsonb `{scan_id, result, kind, scanned_at, reg_number, full_name, meal_marker, …}`. Kinds `gate`, `meal`, `board`. Results:
  - gate `valid / already_checked_in / not_paid / cancelled / not_found`;
  - meal `included / already_served / not_in_package / no_meals / not_paid / cancelled / not_found`;
  - board `boarded / already_boarded / wrong_bus / no_seat / not_paid / cancelled / not_found`.
  "Already" results carry `first_scanned_at` and `first_scanner_id`; `wrong_bus` carries `bus` and `seat`. The token is matched case-insensitively, trimmed.
- Tables `scans` (every scan, id generated on the device), `gate_checkins`, `meal_servings`, `seat_assignments.boarded_at` / `boarded_scanner` (one boarding per seat, D16), `scanner_devices`.
- **Offline:** `scanner_snapshot(p_event_id, p_scanner_id, p_station)`, `sync_scans(p_event_id, p_rows)` (idempotent by scan id, applied in `scanned_at` order; an earlier offline scan wins over a later online one), `scanner_heartbeat(p_event_id, p_scanner_id, p_station, p_pending_scans)`.
- **Live view:** `event_day_overview(p_event_id)` → confirmed, checked_in, meals_today (headcount, served), beds (assigned, total), help_desk_open, scanners (online = heard from in the last 60 s, pending_scans, last_sync_at, snapshot_at).
- **Help desk** (managers, `event_day` only): `help_desk_find(p_event_id, p_query)` (name, REG code, phone or ticket token), `help_desk_take_payment`, `help_desk_walk_in` (only when `allow_walk_ins`), `help_desk_log_case(p_event_id, p_kind, p_registration_id, p_notes, p_resolved)`, `help_desk_resolve_case(p_case_id, p_notes)`. `help_desk_cases` (kind `late_payment / walk_in / badge_reprint / scan_problem / other`, status `open / resolved`) is readable by managers.
- `set_event_phase(…, 'wrapped_up')` ends the day.

**To build** (one migration for the enum value `missed_bus`, then one migration, plus pgTAP `14_event_day.sql`):
1. **Stations are enforced.** `private.can_scan_station(p_event_id, p_kind, p_bus_id)`: super admins and the event's organisers may scan anything; a volunteer needs `gate`, `meal`, `board:*` or `board:<p_bus_id>` in their `event_staff.stations`. `scan` refuses with `STATION_NOT_ALLOWED`. `sync_scans` gives a row it refuses the result `station_not_allowed` in its `results`, doesn't store it, and carries on with the batch. `scanner_heartbeat` checks the station the same way.
2. **The offline copy follows the stations.** `scanner_snapshot` gets `p_bus_id uuid default null` (an added parameter, agreed here). What it returns:
   - **Gate or meal:** the event's registrations as today, with no phone numbers.
   - **A bus (`p_station = 'board'` with `p_bus_id`):** only that bus's passengers, with `seat_number`, `whatsapp` (for the "Call" button) and `boarded_at`. It also includes every other ticket token with the bus and seat it belongs to, so that "wrong bus" works offline.
   - A volunteer asking for a station they don't have gets `STATION_NOT_ALLOWED`.
3. **"Bus is leaving" (D17).**
   - New columns: `buses.departed_at`, `buses.departed_by`, `seat_assignments.missed_at`.
   - `bus_departed(p_bus_id, p_departed_at default now())`: allowed for anyone who may board that bus, in `event_day`, and in `wrapped_up` so a departure queued offline still uploads (built that way).
     - It sets `departed_at`, stamps `missed_at` on every seat of that bus not boarded, and audits `bus.departed` with the missed count.
     - It queues one `missed_bus` email to each organiser of the event (super admins if it has none), with `{bus}`, `{count}` and `{names}`.
     - It returns the missed list. A second call returns `BUS_ALREADY_DEPARTED`.
     - The conductor's phone may send it late, from its queue: `p_departed_at` is when the button was pressed, and it can't be in the future.
   - A later boarding scan on that seat clears `missed_at`. The seat stays theirs for the return trip.
   - **Messages to staff:** `message_queue.registration_id` becomes nullable and `profile_id` is added, with a check that exactly one is set. `claim_messages` takes the address from the profile for those rows. A default `missed_bus` email template is added.
4. **A proof is required at the desk (D18).**
   - `help_desk_take_payment(p_registration_id, p_storage_path, p_notes default null)` and `help_desk_walk_in(…, p_storage_path, p_notes)`: both signatures change, agreed here.
   - Both take the path of a photo the staff member uploaded. It must be under `desk/{event_id}/` in the `pop` bucket; otherwise `PROOF_REQUIRED`.
   - A `proofs` row is stored as `accepted`, reviewed by the staff member, on the payment.
   - A free walk-in (amount P0) needs no proof.
   - Storage: assigned organisers and super admins may insert into `pop/desk/{event_id}/…` while the event is in `event_day`, and read it later (`can_read_pop`).
5. **Read helpers.**
   - `event_day_overview` gains:
     - `beds.occupied` (beds whose person has checked in);
     - `help_desk_resolved_today`;
     - `missed_bus` (count);
     - `buses[]` (name, departed_at, boarded, seats taken).
   - `still_to_arrive(p_event_id)`: active registrations (confirmed, awaiting payment, PoP submitted) not checked in, with reg_number, full_name, status and how they arrive (bus name, boarded, departs_at, or own transport). Confirmed first, then by name.
   - `my_scan_stations()`, for `/scan`: for each event in `add_ons_closed` or `event_day` that the user can scan, it gives the event (id, title, dates, phase) and the stations they may use (`gate`, `meal`, buses by id and name). Organisers and super admins get every station.

Error codes to add to `errors.ts`:

| Code | Copy |
|---|---|
| `STATION_NOT_ALLOWED` | "You aren't set up for this station. Ask an organiser." |
| `BUS_ALREADY_DEPARTED` | "This bus has already left." |
| `PROOF_REQUIRED` | "Add a photo of their proof of payment first." |

## Scan results on screen

One component for every station, matching **Checkin**, **MealScan**, **VolunteerScan** and **BusBoarding**:

- A large result card. The Sabbath strip on the right edge (`00-overview.md`) flashes the result colour for 1.2 s, then goes back to its neutral grey. The volunteer pages, which have no admin layout, get the same strip.
- **Green `#15803D`, white text:** an OK result. Gate "Welcome in" / "Confirmed ticket. Checked in now."; meal "Enjoy your meal" / "{meal} is included. Marked as served."; bus "Seat {n} · welcome" / "{name} · marked on board".
- **Dark `#262626`, white text:** already scanned. "Already checked in" / "Checked in at {time} on {scanner}."; "Already served" / "Served {meal} at {time}."; "Already on board" / "{name} · seat {n} · {time}".
- **Red, light `#FEE2E2` card with dark red text:** a problem.
  - "Not paid": "Status: awaiting payment. Send to the help desk."
  - "Not found": "No registration with this number" / "Check the number, or search by name."
  - "Cancelled".
  - "Not in their package": "Their package is {package meals}. Send them to the help desk to upgrade."
  - "No meal package": "Send to the help desk."
  - "Wrong bus": "{name} is on {bus} · seat {n}".
- **Amber `#FEF3C7`:** bus "No bus seat" / "Didn't pay for transport. Call the organiser."
- The kicker line shows `REG-0417` and the seat or package; the name is always shown big, to compare with the badge.
- Input: a text box that stays focused. USB scanners type into it and press Enter. Typing a REG code works too: look it up in the offline copy and scan that person's token. On phones, **Scan with camera** opens the camera (the browser's `BarcodeDetector` where it exists, else `@zxing/browser`). It reads Code 128 (badges, tickets) and QR.
- "Find by name": a search over the offline copy. Picking a person scans their token.

## Offline (every scanning screen)

- **Scanner id:** each browser gets a scanner id on first use (`crypto.randomUUID()`, kept in `localStorage`) and a name the person types once ("Scanner 1"), shown as "this laptop is Scanner 1". `scanner_id` is the name plus the first 4 characters of the id, so two laptops both called "Scanner 1" stay apart.
- **The event copy:** `scanner_snapshot` is kept in IndexedDB per event and station. "Download again" refreshes it. It's downloaded on opening a station, and again every 5 minutes while online.
- **Scanning:**
  - Online, each scan calls `scan`.
  - If the call fails for a network reason, or the browser says it's offline, the scan is worked out locally from the copy and logged in IndexedDB. The local copy is updated so that "already" works locally. The local result uses the same rules as `private.apply_scan`; keep that logic in one module with unit tests against the same cases as pgTAP.
  - Logged scans upload with `sync_scans` in batches of 200 when the connection is back, and every 30 s.
- **Heartbeat:** `scanner_heartbeat` every 15 s with the pending count.
- **Header:** a pill reading "Online", "Offline · {n} to upload" or "Offline mode". If the copy is older than 30 minutes while offline, a note: "Other scanners' scans since {time} aren't on this laptop."
- **Page loads:** the scanning pages are one client page each, so they keep working once loaded. Reloading with no internet is not supported in this slice. The Hub (D15) is the answer for venues with no internet at all.
- Signing out with scans waiting asks first: "{n} scans haven't uploaded. Sign out anyway?"

## Sidebar

During `event_day` and `wrapped_up`:
- **Event day** goes under Overview. Show it from `add_ons_closed` too, so the readiness part can be checked before the day.
- **Check-in** goes under Badges.
- Catering gets a **Meal service** button in its header.
- PoP review and Approvals stay; their queues should be empty by then.

## Event day — board **EventDay**

Route `/admin/events/[id]/event-day`.

- **Header:** "Event day", with "Day {n} of {m} · {weekday} · numbers are final" (Gaborone dates). Actions: **Open help desk** and **Wrap up event**.
- **Banner** (while `event_day`): "Event day mode is on. Registrations, payments and add-ons are locked. Changes go through the help desk." The board's "Sabbath · messages held until sunset" line belongs to slice 6 (D4); leave it out.
- **Tiles:**
  - "Checked in" {checked_in} / {confirmed}, "{n} still to arrive".
  - "Now serving · {meal}" {served} / {headcount}: the meal of today closest to now (breakfast until 10:30, lunch until 15:30, then supper), or "No meal now".
  - "Beds occupied" {occupied} / {total}, "{n} not yet arrived".
  - "Help desk cases" {open} open, "{n} solved today".
- **Scanners:** one row per scanner device: "{name} · {station}", "synced {time} ago" or "{n} scans waiting", and an Online or Offline pill.
- **Buses** (when there are buses): name, "{boarded} / {seats} on board", "Left {time}" or "Not left", and "{n} missed" as a link to Transport's missed list.
- **Still to arrive:** a list with the filters "All {n}", "Bus", "Not paid". Each row shows the name, then either "{bus} · boarded" / "{bus} · departs {time}", "Not paid · help desk" (a link to the help desk with that person found), or "Own transport".
- The page refreshes every 10 s (`event_day_overview`, `still_to_arrive`).
- **Wrap up event** opens a confirm: "Wrap up {event}? Scanning stops. Scanners can still upload what they have." If any scanner has pending scans: "{n} scans haven't uploaded yet from {scanners}." It calls `set_event_phase(…, 'wrapped_up')`.

## Help desk — board **HelpDesk**

Route `/admin/events/[id]/help-desk`. Subtitle "Online · the only place changes happen during the event. Every action is logged."

- **Find attendee:** one box searching by name, REG code, phone or ticket token (`help_desk_find`). The result card shows: name, REG code, phone, status pill, "owes P{amount}" when there's a payment open, the add-ons, and whether they've checked in.
- **Four actions** (radio cards; the copy is on the board):
  1. **Take a late payment.** Upload or photograph the proof (`<input type="file" accept="image/*,application/pdf" capture="environment">`, uploaded to `pop/desk/{event_id}/{uuid}`), show the amount due, then **Confirm and issue ticket** (`help_desk_take_payment`). The button stays disabled until a proof is attached (D18). Then: "{name} is confirmed. Ticket sent." with **Print badge**.
  2. **Reprint badge.** Opens the badge print page for that one person (slice 4, `?ids=`, 4×6) and logs a `badge_reprint` case, resolved. The code stays the same.
  3. **Fix a "not found".** Search by name or phone. Logs a `scan_problem` case with the code that was scanned and a note; **Resolve** when sorted.
  4. **Walk-in registration** (only when the event allows walk-ins; otherwise disabled with "This event doesn't take walk-ins."). The step-1 details, the add-ons with their prices, and the total. A proof upload is required when the total is above P0. Calls `help_desk_walk_in`. Then the same success and **Print badge**.
- **Today's cases:** a table with Time · Who · Case · Status, open first. Clicking a row shows its notes and a **Resolve** button with an optional note.

## Check-in — board **Checkin**

Route `/admin/events/[id]/check-in`: a gate scanner on an organiser's laptop.

- Header pill "Online" or "Offline · this laptop is {scanner}". "Offline mode" also shows the other gate scanners' sync times.
- The scan box ("Scan a ticket or type the reference"), the result card, "Checked in {n} of {confirmed}" with a progress bar, and "Last scans" (the last 5, each with a coloured tag: In, Already in, Not paid, Not found, Cancelled).
- "Find by name instead".

## Meal service — board **MealScan**

Route `/admin/events/[id]/meal-service`. Subtitle "Works offline · each ticket can be served once per meal."

- Meal tabs for every meal slot ("Fri supper", "Sat breakfast", …). The current meal is selected (the same rule as the Now serving tile).
- The scan box ("Scan a ticket or badge"), the result card, and "Served this meal {served} of {headcount}" (from the offline copy and local scans; refreshed from `event_day_overview` while online).
- "Back to catering".

## Volunteer stations — board **VolunteerHome**

Route `/scan`. This is not the admin layout: a plain header with "Sedibeng Events", "{event} · Volunteer · {stations}", an "Offline ready" pill, the person's name and Sign out.

- `my_scan_stations()` decides what shows:
  - nothing: "No stations yet. Ask an organiser to add you to an event.";
  - one event with one station: go straight to it;
  - otherwise: "Your stations" cards (Gate check-in, Meal service with "{meal} is being served now", "{bus} · boarding" for buses).
  - With several events, pick the event first.
- Copy: "An organiser gave you these {n}. Every scan shows the person's name: check it against their badge." and "Need another station? Ask an organiser to add it to your account. Bus boarding is done by each bus's conductor."
- **Offline readiness:** "Event copy downloaded {time}" with "Download again", "Registrations on this laptop {n} confirmed", "Other scanners" (from the last overview this device saw, managers only; hidden for volunteers), and "Scans waiting to upload {n}".
- The admin sign-in sends `checkin` users to `/scan`. `/admin` routes keep refusing them.

## Volunteer scanner — board **VolunteerScan**

Route `/scan/[eventId]/[station]`, where station is `gate` or `meal`.

- Tabs for the person's stations ("Gate", "Meal · {meal}").
- "{count} of {total} {checked in | served}" with a bar, the scan box, and the result card.
- "Find by name" and "Change station".
- Phone layout first; on a laptop the same page is centred at 640px.

## Bus boarding — board **BusBoarding**

Route `/scan/[eventId]/bus/[busId]`, for conductors (and organisers).

- **Header:** "{bus} · {layout}", "{conductor} · {event}", a pill "Offline · {n} to upload" or "Online".
- No trip tabs (D16: one boarding per seat). Drop the board's Going/Return tabs.
- "{n} of {passengers} on board" with a bar, and the pickup point.
- The scan box with the camera button, and the result card.
- **Roll call**, with the filters "Everyone" and "Not yet · {n}". Each row: seat number, name, "Call" (`tel:` the WhatsApp number), and an "On board" or "Not yet" pill.
  - Tapping "Not yet" boards them by hand: a `board` scan of their token from this phone, so it's logged like any scan.
  - There is no un-board: a mistake goes to the organiser.
- **Bus is leaving** opens: "{n} people aren't on board. They're marked "missed the bus" and the organiser is told. Their seat stays theirs for the return trip." with **Wait** and **Leave now**.
  - **Leave now** calls `bus_departed` (or queues it with the time pressed if offline).
  - The page then shows "Left {time} · {n} missed".
  - Once the bus has left, the button is gone. Scanning still works, for someone picked up on the way.

## Transport (slice 4 screen) during event day

- Each bus card adds "On board {n}" and "Left {time}".
- A **Missed the bus** tab lists name, REG, bus, seat and WhatsApp. It's empty until a bus leaves.

## Decisions (settled 12 Dec 2026)

- **D15 Hub:** the Event Day Hub desktop app (Admin 6 boards) is its own later slice. Slice 5 scanners work offline one device at a time: each keeps its own copy and uploads when back online. Two offline devices don't see each other's scans until they upload; the server keeps the earliest scan, and the later one shows as "already" afterwards.
- **D16 Bus trips:** one boarding per seat, as `seat_assignments.boarded_at` already records. No going/return roll calls, and no change to `scan` or `sync_scans`.
- **D17 Missed bus:** "Bus is leaving" marks everyone not on board as missed. They show on Event day and Transport, the event's organisers get an email (`missed_bus`), and their seat is kept.
- **D18 Desk proof:** a late payment or a paid walk-in at the help desk needs a photo of the proof. Cash at the desk is not taken.

## Done when

- An organiser moves an event to Event day. Event day shows checked-in, meal, bed and help-desk numbers that match `event_day_overview`, plus the scanners and the still-to-arrive list, refreshing on their own.
- A volunteer with only `gate` signs in at `/admin/login`, lands on the gate scanner, and can't open meals, buses or `/admin`. `scan` refuses them at the meal station (`STATION_NOT_ALLOWED`).
- At the gate:
  - a valid ticket is green;
  - the same ticket again is dark, with the first scan's time and scanner;
  - an unpaid ticket and an unknown code are red;
  - typing a REG code works, and so does "Find by name".
- Offline (the browser set offline): scans keep working from the copy, show "Offline · {n} to upload", and upload when back online. Two laptops scanning the same ticket offline end with one check-in and one "already" in `scans`.
- Meal service: each meal tab gives the right result for Full board, 2 meals a day and no meals, and "served" counts move.
- A conductor (`board:<bus>`) sees only their bus, boards people by scan and by hand, gets "Wrong bus" for another bus's ticket, and presses "Bus is leaving". The missed passengers show on Event day and Transport, and the organisers' email is in Mailpit.
- Help desk:
  - a late payment can't be confirmed without a proof; with one, the person is confirmed and ticketed, and the proof is on their record;
  - a walk-in works only when the event allows walk-ins;
  - a badge reprint opens the print page and logs a case;
  - cases resolve.
- Wrap up moves the event to `wrapped_up`. Scanning stops, and pending uploads still go through.
- pgTAP covers the new functions, including refusals. Playwright covers gate online and offline, a conductor's bus leaving, and a help-desk late payment.

## Build notes (slice 5 as built, 12 Dec 2026)

- `scanner_snapshot` also returns `unticketed` (REG code, name and status of registrations without a ticket), so typing an unpaid person's REG code offline shows "Not paid" rather than "No registration with this number". Those local results aren't logged.
- `bus_departed` works in `event_day` and `wrapped_up` (see above).
- The offline rules live in `src/lib/scanning/evaluate.ts` and mirror `private.apply_scan`; `evaluate.test.ts` covers them (`npm run test:unit`, also in CI).
- Seeded volunteer `gate@sedibeng.test` (stations `{gate}` on the youth camp) has the same seeded authenticator as the other staff users.
