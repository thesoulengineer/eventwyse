# Slices 5–6 — Later (outline only)

Write a full spec, in the same format as slices 1–4, before starting each of these. The boards are already on the canvas. Most of the **database** for slice 5 is already built (migrations 14 and 15), so it is mostly screens.

Slice 4 (add-ons) has its full spec in `04-add-ons.md`.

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
