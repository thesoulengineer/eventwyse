# Later slices (outline only)

Write a full spec, in the same format as slices 1–5, before starting each of these. The boards are already on the canvas.

Slice 4 (add-ons) has its full spec in `04-add-ons.md`, slice 5 (event day) in `05-event-day.md`.

## Event Day Hub (after slice 5, decision D15)

Boards **HubStart**, **HubRunning**, **HubWrapUp** (row Admin 6). A desktop app (likely Tauri + SQLite), one laptop per venue. The browser scanners from slice 5 connect to it over the venue Wi-Fi, so scanners see each other's scans with no internet; it uploads with `sync_scans` when online and downloads with `scanner_snapshot`.
- Start: pick the event, download the event copy (names, ticket codes, statuses, meal packages, bus seats and beds; no proofs, dates of birth or phone numbers), readiness checks (event in Event day mode, power, Wi-Fi, internet optional, backup).
- Running: connect a scanner by QR or address, scanners table, internet status, scans waiting, a backup every 10 minutes.
- Wrap up: upload everything, save a backup file, stop the hub (wipes the copy).
- Still open: how a browser scanner finds and trusts the hub (local TLS), and signing and installing the app on Windows and macOS.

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
