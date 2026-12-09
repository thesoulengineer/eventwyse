# Slices 4–6 — Later (outline only)

Write a full spec, in the same format as slices 1–3, before starting each of these. The boards are already on the canvas. Most of the **database** for slices 4 and 5 is already built (migrations 11, 14 and 15), so these slices are mostly screens.

## Slice 4 — Add-ons: catering, beds, transport, badges

Boards:
- **CateringSetup** (wizard step 3), **StaySetup** (step 4), **AddBus**: rows Admin 2 / Admin 4
- **Catering**, **Transport**, **Accommodation**, **Badges**: row Admin 4

Rules already agreed, and where the database has them:
- **Meals** (`meal_slots`, `meal_packages`, `meal_package_slots`): sold as packages, and the organiser decides which meals each package includes; the seed has 4, from full board to none. Super admins write these tables directly until Event Day. An attendee can upgrade after paying: `request_add_on_change(..., 'meals', ...)` charges the difference as `REG-0417-M`. Moving down is applied at once with no refund. A registration can't have meals without a ticket, because add-ons live on the registration. Kitchen numbers: `meal_headcounts`. Badge marker: `meal_package_marker` (`B L S`).
- **Beds** (`accommodation_options` → `accommodation_blocks` → `bed_assignments`): an option has a price, an optional capacity and a `gender_rule` (`none`, `women`, `men`, `same_gender`). Full or wrong-gender options are refused (`ACCOMMODATION_FULL`, `ACCOMMODATION_GENDER`). Beds are assigned automatically on confirmation; staff use `assign_bed`, `unassign_bed`, `auto_assign_beds`, `beds_waiting` and `room_list`. An option with no blocks (camping, not staying) never assigns beds.
- **Bus** (`buses`, `bus_held_seats`, `seat_assignments`): one return seat at `events.bus_price`, sold as an add-on (`wants_bus`; later `REG-0417-B`). A bus layout is `rows` × (`seats_left` + `seats_right`). The commuter template is 13 rows of 2 + 3 and the coach 15 rows of 2 + 2, so templates are UI presets, not stored. Draw the plan vertically: front at the top, driver on the right, no door. Each bus has `conductor_name` and `conductor_phone`. Seat picking opens once the bus is paid (`pick_seat`, once per registration); staff use `move_seat` and `unassign_seat`, and hold seats back with `bus_held_seats`. The plan comes from `bus_seat_map`, the manifest from `bus_manifest`.
- **One "add-ons close" date** (`events.add_ons_close_at`) stops add-on changes (`ADD_ONS_CLOSED`); closing the `add_ons_closed` phase stops all payments.
- **Every add-on purchase is a new payment** with a suffixed reference: `-M` meals, `-B` bus, `-A` accommodation (`payments.kind`). The review queue shows the kind.
- **Badges:** 4×6 in print layout, printed from the browser with `@page`. The barcode holds `registrations.ticket_token` (12 characters, `bwip-js`). The meal marker comes from `meal_package_marker`.

Still to build in the database:
- **Conductor invite:** a tickbox on AddBus invites the conductor as a volunteer (`checkin`) with station `board:<bus_id>`, through slice 1's invites.
- Wizard steps 3 and 4 need nothing new: they write the tables directly.

## Slice 5 — Event day

Boards:
- **EventDay** (live view), **HelpDesk**, **Checkin**, **MealScan**: row Admin 5
- **VolunteerHome**, **VolunteerScan**, **BusBoarding**: row Admin 7
- **HubStart**, **HubRunning**, **HubWrapUp**: row Admin 6

Already built:
- **Event day mode** locks setup (`private.event_editable` is false from `event_day`). Changes go through the help desk: `help_desk_find`, `help_desk_take_payment` (late payment, even for an expired hold if there's room), `help_desk_walk_in` (only when `allow_walk_ins`), `help_desk_log_case`, `help_desk_resolve_case`.
- **Scanning:** `scan(p_event_id, p_kind, p_token, p_scanner_id, p_meal_slot_id, p_bus_id, p_scan_id)`, with kinds `gate`, `meal` and `board`. Meals are identified by `meal_slot_id` and buses by `bus_id`, not by slot strings. Results: gate `valid / already_checked_in / not_paid / cancelled / not_found`; meal `included / already_served / not_in_package / no_meals / …`; board `boarded / already_boarded / wrong_bus / no_seat / …`. Show them full-screen: green for OK, dark for already scanned, red for a problem. The Sabbath strip flashes with the result colour.
- **Offline:** `scanner_snapshot` gives a laptop everything it needs; `sync_scans` uploads its log afterwards (idempotent by scan id, applied in `scanned_at` order); `scanner_heartbeat` feeds the live view (`event_day_overview`, `scanner_devices`).
- USB barcode scanners behave like a keyboard: keep an input focused and submit on Enter.

Still to build:
- **Stations:** volunteers see only the stations in `event_staff.stations` (slice 1): one station goes straight to it, several show the "Your stations" picker. Enforce the stations in `scan`, `sync_scans` and `scanner_snapshot` too.
- **Bus trips:** `seat_assignments.boarded_at` records one boarding, so going and return trips (roll-call tabs) need a trip column on board scans and per-trip boarding marks. "Bus is leaving" (marks no-shows as "missed the bus", tells the organiser, keeps their return seat) needs a function and a message key.
- **Conductor phones** away from the venue network: a per-bus `scanner_snapshot` and upload when there's signal.
- **The Hub desktop app** (one laptop per venue, likely Tauri + SQLite): local scanners in browsers talk to it over the venue network, and it syncs with `scanner_snapshot` / `sync_scans`. This is a separate app.

## Slice 6 — Attendee experience and WhatsApp

Boards: the whole left side of the canvas (Attendee 1–5) plus Style.

- **Neo-brutalist theme**, applied to attendee routes only.
  - Colours: parchment `#F4EDE0`, ink `#121212`, Hymnal Blue `#2747D9`, Trumpet Gold `#FFC83D`, Vesper Red `#E5482A`, Pasture Green `#15803D`.
  - Type: Noto Sans 900, Noto Serif italic, Noto Sans Mono.
  - 3px borders, hard offset shadows.
  - The Sabbath column is a 56px blue strip.
- **Registration flow:** steps 1–3 live in the app; step 4 calls `hold_seat` with everything at once. Pre-fill step 1 from the profile. File answers upload to `answers/{event_id}/{user_id}/…` during step 2.
- **WhatsApp:** Meta Cloud API with an authentication template.
  - v2 has **no** phone verification: `profiles.whatsapp` and `registrations.whatsapp` are plain numbers, and nothing blocks duplicates. (The hosted hotfix's `mark_phone_verified` was removed in slice 0.)
  - Add a private codes table with hashed codes, `profiles.whatsapp_verified_at`, and Edge Functions `send-phone-code` and `verify-phone-code`. The second sets the verification through a service-role-only function.
  - Then turn duplicate blocking back on in `hold_seat` for verified numbers only, and the Overview "duplicate numbers" row.
  - Add a `whatsapp` channel to `enqueue_message`; templates already have a `channel`.
- **Sabbath pause** (decision D4): registration, payment deadlines and messages pause from sunset Friday to sunset Saturday (Gaborone). Nothing in the database yet.
