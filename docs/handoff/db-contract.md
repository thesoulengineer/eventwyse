# Database contract (repo v2, as of 13 Dec 2026)

The source of truth is **this repository's migrations**: `supabase/migrations/20261208000001`–`…017`. Files 01–08 are v1. Migration 09 tears down the v1 workflow tables, and 10–17 build v2.

> **The hosted project is on v2.** `vsnrvvjyapbkkojcxdam` ("EventWyse") has migrations 01–17 (slice 0) and `20261209000001` (slice 1) since 9 Dec 2026, and `20261212000001` (slice 2) since 12 Dec 2026. Two earlier hotfixes applied straight to it are gone: migration 09 drops their objects, and they're kept for reference in `hosted-hotfixes/`. Build and test against the local stack first (`supabase start`, `supabase db reset`).

Slice 2 adds migration `20261212000001_slice2_event_setup.sql` (event setup, publishing rules, overview, churches). It is on the hosted project since 12 Dec 2026.

Generated types: `supabase gen types typescript --local > src/types/supabase.ts`.

## Roles

There is one account per person. Staff are marked by `profiles.staff_role`; attendees have `null`.

| `staff_role` | UI name | Event access |
|---|---|---|
| `super_admin` | Super admin | Every event |
| `organiser` | Organiser | Events listed for them in `event_staff` |
| `checkin` | Volunteer | Events listed for them in `event_staff`; scanning only |
| `null` | Attendee | Their own registrations |

A person has **one** staff role across the workspace. `event_staff` says which events they work on.

Every staff permission needs an MFA session. `has_mfa()` checks the JWT `aal = 'aal2'`, and `is_super_admin()`, `can_manage_event(id)` and `can_scan_event(id)` all return false without it. A staff member signed in with only a password is treated as an attendee.

| Helper | True for |
|---|---|
| `is_super_admin()` | super admin (aal2) |
| `can_manage_event(id)` | super admin, or an organiser assigned to the event (aal2) |
| `can_scan_event(id)` | the above, or a `checkin` assigned to the event (aal2) |
| `my_staff_role()` | returns the caller's `staff_role` (no MFA needed: use it to route the sign-in) |

## Event phases

`draft → registration_open → registration_closed → add_ons_closed → event_day → wrapped_up` (enum `event_phase`; note **`add_ons_closed`**, with an underscore).

| Phase | What works |
|---|---|
| `draft` | Setup only. Not public. |
| `registration_open` | `hold_seat`, payments, proofs, add-on changes. `registration_closes_at` (if set) and `starts_at` also stop new holds automatically, without changing the phase. |
| `registration_closed` | No new registrations. Payments, proofs and add-on changes go on. |
| `add_ons_closed` | No payments of any kind. Entering it cancels every unpaid payment. Proofs already submitted can still be reviewed. |
| `event_day` | Scanning and the help desk. Setup is read-only (`private.event_editable` is false). |
| `wrapped_up` | Read-only. |

Phases change only through `set_event_phase`, and `open_scheduled_events()` (cron) for a draft whose `registration_opens_at` has passed.

**Who moves phases (decision D9, 12 Dec 2026):** leaving `draft` (publishing) is super admin only and runs the publish checks (`PUBLISH_BLOCKED`): a paid event needs a bank name and account number, and `registration_closes_at` must be before `starts_at`. Any manager moves forward one step after that, and back one step, except back into `draft`, which is super admin only.

## Registration and payment statuses

`registration_status`: `registered` (internal, immediately confirmed), `pending_approval`, `awaiting_payment`, `pop_submitted`, `confirmed`, `expired`, `cancelled`.

Money lives on **payments**, not registrations. A registration has at most one open payment of each kind:

| `payment_kind` | Reference | What |
|---|---|---|
| `registration` | `REG-0417` | Ticket plus every add-on chosen at registration |
| `meals` | `REG-0417-M` | A later meal-package upgrade |
| `bus` | `REG-0417-B` | Adding the bus later |
| `accommodation` | `REG-0417-A` | A later accommodation upgrade |

`payment_status`: `awaiting_payment`, `pop_submitted`, `accepted`, `expired`, `cancelled`. `payment_method`: `bank_transfer`, `help_desk`. `proof_status`: `submitted`, `accepted`, `rejected`.

The registration's own status mirrors its `registration` payment (`awaiting_payment` ↔ `pop_submitted` → `confirmed`). Add-on payments never change the registration's status.

REG numbers are **per event** (`registrations.reg_number`, shown with `reg_code()` as `REG-0417`), so a REG code is unique only within its event.

## Tables (public schema)

"Direct write" means the app may write the table through RLS. Everything else is written only by functions.

| Table | What | App can |
|---|---|---|
| `profiles` | id, email, full_name, staff_role, and last-used pre-fill values: whatsapp, date_of_birth, gender, home_church | Read own; super admins read all; managers read their attendees. Update own full_name, date_of_birth, gender, home_church, whatsapp (column grants). `staff_role` only through `set_staff_role`. |
| `events` | title, slug, description, venue, starts_at, ends_at, capacity, price, requires_approval, time_to_pay_hours, reminder_hours (1–168, default 24; slice 3), transport_enabled, bus_price, seat_self_pick, seat_holds_on, seat_changes_staff_only (D13, all default true; slice 4), allow_walk_ins, phase, registration_opens_at, registration_closes_at, add_ons_close_at, bank_name, bank_account, cover_path, logo_path | Anyone reads non-draft events (anon gets a column subset without bank details or `registration_opens_at`; `public_events` view). **Direct write: super admins** (insert/update on listed columns, not `phase`), until Event Day. Organisers change settings through `update_event_settings`. Checks: `events_opens_before_closes`, `events_closes_before_start` (`registration_closes_at <= starts_at`), `events_add_ons_close_before_start`. The slug can't change after publishing (`SLUG_LOCKED`). |
| `event_staff` | event_id + profile_id + stations (`gate`, `meal`, `board:*`, `board:<bus_id>`; empty for organisers) | **Direct write: super admins** (insert, delete, update `stations`), only for profiles whose role is organiser or checkin. Prefer `set_event_staff`. Audited by trigger (`staff.assigned`, `staff.unassigned`, `staff.stations_changed`). |
| `staff_invites` | email, staff_role, event_ids, stations, invited_by, expires_at (7 days), accepted_at, revoked_at, token_hash | Nothing directly (no grants). Read through `staff_directory()` / `my_staff_invite()`; the server looks invites up by `token_hash` with the service role. |
| `event_questions` | label, help_text, type, options, required, show_if, sort_order, is_dietary | Public with the event. **Direct write: super admins**, until Event Day. The type is locked once the question has answers (`QUESTION_LOCKED`); an answered question can't be deleted (23503 on `answers_question_id_fkey`). |
| `meal_slots`, `meal_packages`, `meal_package_slots` | Meals per day and the packages that include them | Public with the event. **Direct write: super admins**, until Event Day. |
| `accommodation_options`, `accommodation_blocks` | What attendees book; blocks are rooms/dorms with beds | Options public. **Direct write: super admins**, until Event Day. |
| `buses`, `bus_held_seats` | Layout (rows × seats_left + seats_right), departs_at, pickup_point, conductor_name/phone; seats held back. A bus with seated passengers can't be deleted (`BUS_HAS_PASSENGERS`, slice 4). `departed_at`, `departed_by` (slice 5) are set only by `bus_departed` | **Direct write: managers** (`can_manage_event`), until Event Day |
| `message_templates` | Per key and channel; `event_id null` = workspace default, an event row overrides it | **Direct write: managers** for their events; super admins for defaults. Editable on Event Day. |
| `registrations` | reg_number, status, the step-1 details (full_name, whatsapp, date_of_birth, gender, home_church, and guardian_name, guardian_phone for under-18s, D5), add-ons booked (meal_package_id, wants_bus, accommodation_option_id) and amounts paid for each, ticket_token, confirmed_at, is_walk_in, badge_role (`attendee`/`leader`/`volunteer`/`speaker`, D10; slice 4, set with `set_badge_role`) | Read own, managers read the event's. No writes. |
| `answers` | registration_id, question_id, value (jsonb) | Read own / managers |
| `payments` | kind, amount_due, line_items (jsonb `[{label, amount}]`), reference, status, method, due_at, remaining_seconds_at_submit, target add-on | Read own / managers |
| `proofs` | payment_id, storage_path, amount, uploaded_at, status, rejection_reason, reviewed_by, reviewed_at. Every upload is kept. | Read own / managers |
| `bed_assignments` | registration_id, block_id, bed_number, assigned_by (null = automatic) | Read own / managers |
| `seat_assignments` | bus_id, seat_number, registration_id, boarded_at, boarded_scanner, missed_at (slice 5: set by `bus_departed`, cleared if they board later) | Read own / scanners of the event |
| `scans`, `gate_checkins`, `meal_servings`, `scanner_devices` | Scan log and its results | Scanners of the event |
| `help_desk_cases` | Event Day cases | Managers |
| `message_queue` | Outgoing messages: template_key, channel, variables, status (queued/sent/failed/cancelled), send_after, attempts, error. One recipient: `registration_id` (attendee) or, since slice 5, `profile_id` + `event_id` (a staff member, e.g. `missed_bus`); check `message_queue_one_recipient` | Managers read. Sent by `/api/outbox` (see Outbox). |
| `registration_notes` | registration_id, author_id, body (1–2000 chars), created_at. Slice 3. | Managers read. Written by `add_registration_note`. |
| `churches` | id, name (unique ignoring case and spaces) | Anyone reads. **Direct write: super admins.** Audited (`church.added`, `church.renamed`, `church.removed`). Registrations keep `home_church` as free text (decision D3). |
| `audit_log` | at, actor_id (null = System), action, event_id, target_type, target_id, details | **Super admins only.** Kept 12 months (`purge_audit_log` cron). |

Views: `public_events` (non-draft events, public columns) and `pop_review_queue` (every submitted proof with payment and registration details; RLS applies).

There is **no** `registration_events` table in v2: a registration's history is in `audit_log`, which organisers can't read. `registration_history()` (slice 3) gives managers that history plus notes, messages and check-ins.

Storage:
- `pop`: private, path `{event_id}/{registration_id}/{file}`. The owner uploads while a payment is open; the owner and managers read. No update or delete. Help desk proofs (slice 5, D18) go under `desk/{event_id}/{file}`: managers upload while the event is on its day, and `help_desk_take_payment` / `help_desk_walk_in` check the file exists.
- `answers`: private, path `{event_id}/{user_id}/{file}`. File answers, uploaded during step 2 before the registration exists.
- `event-media`: public read. Super admins write anywhere; managers write under `{event_id}/` for their events while the event is editable (cover and logo).

Cron (migration 17):
- `expire_overdue()` every 5 min: an unpaid `registration` payment past `due_at` expires and frees the place, seat and bed. An unpaid add-on payment just lapses.
- `enqueue_payment_reminders()` every 5 min: queues `payment_reminder` `events.reminder_hours` before `due_at` (default 24, D8).
- `enqueue_bus_details()` hourly: queues `bus_details` 2 days before the event (template off by default).
- `purge_audit_log()` daily.
- `send-outbox` every minute (slice 3): `private.kick_outbox()` POSTs to the app's `/api/outbox` when something is due. See Outbox.
- `open_scheduled_events()` every 5 min (slice 2): opens drafts whose `registration_opens_at` has passed, with the publish checks; a failure is logged once per opening time (`event.scheduled_open_failed`).

## Functions the app calls

All are `security definer`, check the caller inside, and raise coded errors.

### Registration and payment

| Function | Who | Does |
|---|---|---|
| `hold_seat(p_event_id, p_details, p_answers, p_meal_package_id, p_wants_bus, p_accommodation_option_id)` | Signed-in attendee with a **verified email** | Step 4 "Review and hold seat". `p_details` = `{full_name, whatsapp, date_of_birth, gender: "female"\|"male", home_church, guardian_name, guardian_phone}`; the guardian keys are required when the attendee is under 18 on the event's start date (Africa/Gaborone), else ignored (`GUARDIAN_REQUIRED`, D5); `p_answers` = `{question_id: value}`. Something owed → `awaiting_payment` + `registration` payment, deadline `time_to_pay_hours`. Nothing owed and approval → `pending_approval`. Otherwise → `confirmed` + ticket. Queues `seat_held`. Updates the profile's pre-fill values. |
| `submit_pop(p_payment_id, p_storage_path)` | Owner | Upload to `pop/{event_id}/{registration_id}/…` first. Pauses the clock (`remaining_seconds_at_submit`). Queues `pop_received`. |
| `review_pop(p_proof_id, p_accept, p_reason)` | Managers | Accept: payment accepted; registration payment → confirmed + ticket + bed; add-on → applied. Reject (reason required): back to awaiting payment with exactly the time it had left; queues `pop_rejected`. Returns `payments`. |
| `approve_registration(p_registration_id, p_approve, p_reason default null)` | Managers | Only for `pending_approval`, which means **free** events (D7: paid events never wait for approval). Approve → confirmed + ticket. Decline needs a reason (`REASON_REQUIRED`) → cancelled, queues `declined` with `{reason}`, audits `registration.declined`. The 2-argument version is gone (slice 3). |
| `cancel_registration(p_registration_id)` | Owner or managers | Cancels open payments, frees bus seat and bed. Queues `cancelled`. Phases registration_open → add_ons_closed. |
| `request_add_on_change(p_registration_id, p_kind, p_meal_package_id, p_wants_bus, p_accommodation_option_id)` | Owner | More expensive than what was paid → new payment for the difference (`-M`/`-B`/`-A`). Same or cheaper → applied at once, no refund. Returns `{applied, payment_id, amount_due, reference}`. |
| `set_event_phase(p_event_id, p_phase, p_notify default false)` | Publishing: **super admin**. Then managers, one step forward or back; back into draft: **super admin** (D9) | Leaving draft runs the publish checks (`PUBLISH_BLOCKED`, detail lists what's missing). Entering `add_ons_closed` cancels every unpaid payment (and queues `expired` for registrations that end). `p_notify` queues `phase_notice` with `{phase}` to every active registration. Logged by the events audit trigger. The 2-argument version is gone (slice 3). |
| `set_staff_role(p_user_id, p_role)` | Super admin | `null` removes staff access and every assignment. Can't change own role (`CANNOT_DEMOTE_SELF`). |

### Staff access (slice 1, migration `20261209000001`)

| Function | Who | Does |
|---|---|---|
| `set_event_staff(p_profile_id, p_event_ids, p_stations)` | Super admin | Replaces a person's assignments. Organisers: stations ignored. Volunteers: at least one station; a `board:<bus_id>` is kept only on that bus's event. Super admins: clears rows. Raises `EVENT_REQUIRED`, `STATION_REQUIRED`, `INVALID_STATION`, `NOT_STAFF`, `EVENT_NOT_FOUND`. |
| `create_staff_invite(p_email, p_role, p_event_ids, p_stations)` | Super admin | Returns `invite_id, email, expires_at, has_account, token`. `token` is the link secret, returned only here (the table keeps its sha256). Supersedes any open invite for the email. Audits `staff.invited`. Raises `ALREADY_STAFF`, `INVALID_EMAIL`, `ROLE_REQUIRED`, `EVENT_REQUIRED`, `STATION_REQUIRED`, `INVALID_STATION`. |
| `revoke_staff_invite(p_invite_id)` | Super admin | Audits `staff.invite_revoked`. `INVITE_INVALID` if already used or revoked. |
| `my_staff_invite()` | Signed-in invitee (no MFA needed) | The open invite for the caller's email: role, inviter's first name, event titles, `status` `open`/`expired`. |
| `accept_staff_invite()` | Signed-in invitee | Sets `staff_role`, replaces `event_staff` rows from the invite, audits `staff.invite_accepted`. `INVITE_INVALID` if expired, used or revoked. |
| `log_authenticator_reset(p_user_id)` | Super admin (not for themselves) | Audits `staff.mfa_reset`; the server then deletes the factors with the service role. Raises `CANNOT_RESET_SELF`, `NOT_STAFF`. |
| `admin_event_summaries()` | Staff with MFA | All events (super admin) or assigned ones: counts of active registrations, proofs waiting, oldest proof, organisers. Empty without MFA. |
| `staff_directory()` | Super admin | Staff (`kind = 'person'`, with `last_sign_in_at`, `mfa_enrolled`, assignments) and open invites (`kind = 'invite'`). |

### Event setup (slice 2, migration `20261212000001`)

| Function | Who | Does |
|---|---|---|
| `update_event_settings(p_event_id, p_changes jsonb)` | Managers, draft to add-ons closed | Organisers' settings: title, description, venue, starts_at, ends_at, capacity, registration_closes_at, add_ons_close_at, cover_path, logo_path, allow_walk_ins, reminder_hours (slice 3). Any other key → `FORBIDDEN`. Returns `events`. |
| `slug_available(p_slug, p_event_id default null)` | Super admin | The live link check (RLS hides other drafts). |
| `reorder_event_questions(p_event_id, p_ids uuid[])` | Super admin, while editable | Writes every `sort_order`; `INVALID_INPUT` unless each question is listed once. |
| `event_overview(p_event_id)` | Managers | jsonb: `capacity`, `counts` by status, `active`, `deadlines_24h`, `reminder_hours`, `proofs_waiting`, `oldest_proof {reg_code, uploaded_at, registration_id}`, `recent` (last 10 audit rows with `actor_name`, 'System' when null). |
| `open_scheduled_events()` | Cron only | See Cron. |

### Payment loop and messages (slice 3, migrations `20261213000001`–`…002`)

| Function | Who | Does |
|---|---|---|
| `approval_queue(p_event_id)` | Managers | `pending_approval` registrations, oldest first: reg_number, full_name, age, home_church, church_unlisted, guardian_name/phone, under_18, first_time, answers_summary, meal_package, wants_bus, accommodation. |
| `registration_history(p_registration_id)` | Managers | Timeline rows `at, kind (audit/note/message/checkin), action, details, actor_name`. |
| `registration_account(p_registration_id)` | Managers | The attendee's account email, created date and number of events. |
| `add_registration_note(p_registration_id, p_body)` | Managers | Internal note (`NOTE_REQUIRED`); audits `registration.note_added`. |
| `resend_ticket(p_registration_id)` | Managers | Confirmed only (`INVALID_STATUS`); queues `ticket_issued` again; audits `registration.ticket_resent`. |
| `message_attendee(p_registration_id, p_subject, p_body)` | Managers | Queues `direct` (`NO_EMAIL` for walk-ins); audits `message.direct`. |
| `broadcast_recipients(p_event_id, p_statuses)` | Managers | Count of registrations with an email in those statuses. |
| `send_broadcast(p_event_id, p_statuses, p_subject, p_body)` | Managers | Queues `broadcast` to each (`RECIPIENTS_REQUIRED`); returns the count; audits `message.broadcast`. Subject ≤ 200, body ≤ 5000 (`SUBJECT_REQUIRED`, `MESSAGE_REQUIRED`, `MESSAGE_TOO_LONG`). |
| `send_payment_reminders_now(p_event_id)` | Managers | Queues `payment_reminder` for every open deadline in the next `reminder_hours` not yet reminded; returns the count; audits `message.reminders_sent`. |
| `effective_message_templates(p_event_id)` | Managers | Per key: the event's own row if any, else the default; `is_custom`, `template_id`. The app edits `message_templates` directly (select, then update or insert: the partial unique indexes rule out upsert). |
| `claim_messages(p_limit)`, `finish_message(p_id, p_ok, p_error)` | **service_role only** | The outbox. `claim` leases due queued email messages for 5 minutes (`attempts + 1`) and returns everything needed to send. `finish` marks sent, or retries after 5 × attempts minutes, failing for good after 4 attempts. |

New message keys: `declined`, `pop_received`, `expired`, `cancelled`, `phase_notice`, `broadcast`, `direct` (`{subject}`/`{body}` templates). `private.queue_message` always queues; `private.enqueue_message` respects `auto_send` (an organiser can switch an automatic message off).

**Outbox (sender decision, slice 3).** Email goes out through a Next.js route, not an Edge Function. `send-outbox` (pg_cron, every minute) calls `private.kick_outbox()`, which reads two Vault secrets, `outbox_url` (e.g. `https://eventwyse.vercel.app/api/outbox`) and `outbox_secret`, and POSTs with `Authorization: Bearer <outbox_secret>` through pg_net, only when a message is due. The route checks the bearer against `OUTBOX_SECRET`, claims batches with the service role, renders the template and sends with `src/lib/email.ts` (Mailpit locally, Resend in production). Without both Vault secrets the job does nothing, so the hosted project sends nothing until they're set:

```sql
select vault.create_secret('https://eventwyse.vercel.app/api/outbox', 'outbox_url');
select vault.create_secret('<same value as OUTBOX_SECRET in Vercel>', 'outbox_secret');
```

Locally, call the route yourself (`curl -X POST -H "Authorization: Bearer $OUTBOX_SECRET" http://127.0.0.1:3000/api/outbox`), as the Playwright tests do.

### Read helpers and exports

| Function | Who | Returns |
|---|---|---|
| `event_spots_remaining(p_event_id)` | Anyone | Places left |
| `accommodation_availability(p_event_id)` | Anyone | Places left per option |
| `meal_package_marker(p_package_id)` | Anyone | `B L S` badge marker |
| `meal_headcounts(p_event_id)` | Managers | Per meal slot: headcount and dietary totals (logged) |
| `export_registrations(p_event_id)` | Managers | One row per registration, answers as jsonb (logged) |
| `beds_waiting`, `room_list`, `assign_bed`, `unassign_bed`, `auto_assign_beds` | Managers | Accommodation |
| `pick_seat` (owner, bus paid; switches below), `move_seat`, `unassign_seat`, `bus_seat_map`, `bus_manifest` | See migration 14 and slice 4 | Transport |

### Add-ons (slice 4, migration `20261214000001`)

| Function | Who | Does |
|---|---|---|
| `set_badge_role(p_registration_id, p_role)` | Managers | Sets `registrations.badge_role` (D10); audits `registration.badge_role_changed`. |
| `pick_seat(p_registration_id, p_bus_id, p_seat_number)` | Owner | Same signature. Self-pick off → `SEAT_PICKING_OFF`. Holds off → held seats can be picked. Changes not staff-only → the owner can pick again until add-ons close (`ADD_ONS_CLOSED`), audited `seat.changed`; otherwise `SEAT_ALREADY_CHOSEN`. |
| `bus_seat_map(p_bus_id)` | As before (migration 14) | With holds off, attendees see held seats as free; staff still see `held`. |
| `update_event_settings` | Managers | Also takes `seat_self_pick`, `seat_holds_on`, `seat_changes_staff_only`. |
| `invite_conductor(p_bus_id, p_email)` | Managers of the bus's event (D14) | Returns `invite_id, email, expires_at, has_account, token`. An existing volunteer gets `board:<bus_id>` added to their stations (token null); an open volunteer invite is merged; an organiser, super admin or other open staff invite → `ALREADY_STAFF`. Audited. The app emails the link (`StaffInviteEmail`). |
| `catering_summary(p_event_id)` | Managers | jsonb: eating, meals_to_serve, meal_income, upgrades_waiting, slots[] (headcount, dietary), packages[] (sold), dietary_question, dietary. |
| `accommodation_summary(p_event_id)` | Managers | jsonb: options[] (booked, confirmed, beds), blocks[] (assigned, gender), waiting. |
| `block_beds(p_block_id)` | Managers | Every bed in a room with who has it. |
| `transport_summary(p_event_id)` | Managers | jsonb: buses[] (taken, held, free), riders, without_seat[]. |
| `badge_list(p_event_id)` | Managers | Confirmed registrations: registration_id, reg_number, full_name, home_church, badge_role, ticket_token. The barcode is Code 128 of `ticket_token`, drawn server-side (`src/lib/barcode.ts`). |

### Event day (slice 5, migrations `20261215000001`–`…002`)

Stations: `event_staff.stations` holds `gate`, `meal`, `board:*` (any bus) or `board:<bus_id>`. Managers may use any station. A volunteer scanning elsewhere gets `STATION_NOT_ALLOWED` (`private.require_station`).

| Function | Who | Does |
|---|---|---|
| `scan(p_event_id, p_kind, p_token, p_scanner_id, p_meal_slot_id, p_bus_id, p_scan_id)` | Scanners of that station | Online scan. `p_kind`: `gate`, `meal`, `board`. Returns `{result, …}` (results listed on `scans.result`). Boarding clears `missed_at`. |
| `sync_scans(p_event_id, p_rows)` | Scanners | Upload an offline scan log; idempotent by scan id. Rows for a station the scanner isn't set up for aren't stored; the reply counts them as `refused`. |
| `scanner_snapshot(p_event_id, p_scanner_id, p_station, p_bus_id)` | Scanners of that station | Everything a device needs offline (logged). Gate and meal copies: event (ends_at, phase), registrations by token with meal_package, meal slots and packages, current marks. A bus copy: that bus, registrations with their bus, `passengers` (seat, whatsapp, boarded_at, missed_at) and all buses. Both list `unticketed` (reg_number, full_name, status) so an unpaid REG code reads "Not paid" offline. `p_bus_id` is new in slice 5. |
| `scanner_heartbeat(…)` | Scanners of that station | For the live view |
| `bus_departed(p_bus_id, p_departed_at default now())` | Board scanners of that bus, managers; `event_day` or `wrapped_up` | "Bus is leaving" (D17). Sets `departed_at` (never later than now), marks confirmed passengers not on board as missed, audits `bus.departed`, and queues `missed_bus` to the event's organisers (super admins if it has none) when someone missed it. Returns `{bus_id, departed_at, missed_count, missed[]}`. Twice → `BUS_ALREADY_DEPARTED`. |
| `my_scan_stations()` | Any staff | Events in `add_ons_closed` or `event_day` the caller can scan, with their stations (`gate`, `meal`, `board` with bus id, name, departs_at, departed_at) and whether they manage the event. Drives `/scan`. |
| `event_day_overview(p_event_id)` | Managers | Live view numbers: checked in, meals, beds (with occupied), help desk (open, resolved today), scanners, `missed_bus`, `buses[]` (taken, boarded, missed, departs_at, departed_at), phase |
| `still_to_arrive(p_event_id)` | Managers | Table of people not checked in: confirmed first, then unpaid, with their bus seat and whether the bus left |
| `transport_summary(p_event_id)` | Managers | Adds `boarded` and `departed_at` per bus and `missed[]` (who missed which bus) |
| `help_desk_find`, `help_desk_log_case`, `help_desk_resolve_case` | Managers | Help desk; only in `event_day` |
| `help_desk_take_payment(p_registration_id, p_storage_path, p_notes)` | Managers; `event_day` | Late payment (D18): needs a proof under `desk/{event_id}/` that exists (`PROOF_REQUIRED`). Stores it as an accepted proof, confirms and issues the ticket. |
| `help_desk_walk_in(p_event_id, p_details, p_answers, p_meal_package_id, p_wants_bus, p_accommodation_option_id, p_storage_path, p_notes)` | Managers; `event_day` | Walk-in; a proof is needed when the total is above P0. |

`expire_overdue`, `enqueue_payment_reminders`, `enqueue_bus_details` and `purge_audit_log` are cron-only.

## Error codes → UI copy (`src/lib/errors.ts`)

Supabase returns `error.message` = code, `error.details` = readable detail. Unique-constraint violations come back as Postgres code `23505` with the constraint name; map those too.

| Code | Message |
|---|---|
| `NOT_AUTHENTICATED` | Please sign in again. |
| `FORBIDDEN` | You don't have permission to do that. |
| `EVENT_NOT_FOUND`, `REGISTRATION_NOT_FOUND`, `PAYMENT_NOT_FOUND`, `PROOF_NOT_FOUND`, `PROFILE_NOT_FOUND`, `BUS_NOT_FOUND`, `BLOCK_NOT_FOUND`, `CASE_NOT_FOUND` | We couldn't find that. It may have been removed. |
| `EVENT_PHASE` | That isn't possible in this phase of the event. (Show `details`: it names the phase.) |
| `INVALID_PHASE_CHANGE` | An event moves one phase at a time. Refresh and try again. |
| `REGISTRATION_CLOSED` | Registration for this event is closed. |
| `ADD_ONS_CLOSED` | Meals, beds and the bus can't be changed any more. |
| `EVENT_FULL` | This event is full. |
| `ALREADY_REGISTERED` | You're already registered for this event. |
| `EMAIL_NOT_VERIFIED` | Verify your email address first. We sent you a link. |
| `NAME_REQUIRED` | Enter your full name. |
| `INVALID_WHATSAPP` | Enter the number in international format, e.g. +267 71 234 567. |
| `INVALID_DATE_OF_BIRTH` | Enter a valid date of birth. |
| `GENDER_REQUIRED` | Choose female or male. |
| `ANSWER_REQUIRED` | Answer this question. (`details` names it; highlight the field.) |
| `INVALID_ANSWER`, `INVALID_ANSWERS`, `UNKNOWN_QUESTION` | Check your answers and try again. |
| `MEAL_PACKAGE_REQUIRED` | Choose a meal package. |
| `ACCOMMODATION_REQUIRED` | Choose where you'll stay. |
| `ACCOMMODATION_FULL` | That accommodation is full. Pick another option. |
| `ACCOMMODATION_GENDER` | That accommodation is for another group. Pick another option. |
| `INVALID_MEAL_PACKAGE`, `INVALID_ACCOMMODATION`, `INVALID_ADD_ON`, `NO_TRANSPORT`, `INVALID_BUS`, `INVALID_MEAL_SLOT` | That option isn't available for this event. |
| `NO_CHANGE` | Nothing changed. |
| `PAYMENT_PENDING` | Finish the payment that's already open first. |
| `INVALID_STATUS` | This has changed since you opened it. Refresh to see where it stands. |
| `DECISION_REQUIRED` | Choose approve or reject. |
| `REASON_REQUIRED` | Add a reason. It's sent to the attendee. |
| `PROOF_ALREADY_REVIEWED` | Someone else already reviewed this proof. |
| `PAYMENT_DEADLINE_PASSED` | The payment deadline has passed. |
| `INVALID_STORAGE_PATH`, `FILE_NOT_FOUND` | Upload the file again, then submit. |
| `SEAT_TAKEN`, `BED_TAKEN` | Someone just took that one. Pick another. |
| `SEAT_NOT_FOUND`, `SEAT_HELD`, `BED_NOT_FOUND`, `BUS_SEATING_DISABLED` | That seat isn't available. |
| `SEAT_ALREADY_CHOSEN` | You've already chosen your seat. Ask an organiser to move it. |
| `SEAT_PICKING_OFF` | Your organiser will give you a seat. |
| `BUS_HAS_PASSENGERS` | Move or unassign everyone on this bus first. |
| `ALREADY_STAFF` from `invite_conductor` | {email} already has a staff account. Assign them from Organisers. (`CONDUCTOR_ALREADY_STAFF` in `errors.ts`) |
| `BUS_NOT_BOOKED` | Add the bus to your registration first. |
| `LAYOUT_CUTS_SEATS`, `CAPACITY_CUTS_BEDS` | Someone is already in a seat or bed this change would remove. Move them first. |
| `BUS_EVENT_FIXED`, `SLOT_EVENT_MISMATCH`, `INVALID_SHOW_IF` | Something went wrong. Try again. (log it) |
| `WALK_INS_NOT_ALLOWED` | This event doesn't take walk-ins. |
| `CASE_ALREADY_RESOLVED` | This case is already resolved. |
| `STATION_NOT_ALLOWED` | You aren’t set up for this station. Ask an organiser. |
| `BUS_ALREADY_DEPARTED` | This bus has already left. |
| `PROOF_REQUIRED` | Add a photo of their proof of payment first. |
| `SCANNER_ID_REQUIRED` | This scanner isn't set up. Reload the scanner page. |
| `ROLE_CHANGE_FORBIDDEN`, `CANNOT_DEMOTE_SELF` | You can't change your own admin role. |
| `INVALID_PAYLOAD`, `INVALID_SEAT_COUNT`, `USE_DEDICATED_ACTION` | Something went wrong. Try again. (log it) |
| `ALREADY_STAFF` | {email} already has a staff account. Use Edit to change their access. |
| `EVENT_REQUIRED` | Choose at least one event. |
| `STATION_REQUIRED` | Choose at least one station. |
| `INVALID_STATION` | That station isn't available for the chosen events. |
| `INVITE_INVALID` | This invite has expired or was already used. Ask {inviter} to send a new one. |
| `INVALID_EMAIL` | Enter a valid email address. |
| `ROLE_REQUIRED` | Choose a role. |
| `NOT_STAFF` | This person doesn't have staff access. |
| `CANNOT_RESET_SELF` | Ask another super admin to reset your authenticator. |
| `PUBLISH_BLOCKED` | The `detail`: what's missing ("Paid events need a bank name and account number."). |
| `SLUG_LOCKED` | The link can't change after publishing: it would break links already shared. |
| `QUESTION_LOCKED` | People have already answered this, so its answer type is locked. |
| `INVALID_INPUT` | Something went wrong. Refresh and try again. |
| `GUARDIAN_REQUIRED` | Under-18s need a parent or guardian's name and phone number. |
| `SUBJECT_REQUIRED` | Add a subject. |
| `MESSAGE_REQUIRED` | Write a message. |
| `MESSAGE_TOO_LONG` | That's too long. Keep the subject under 200 characters and the message under 5,000. |
| `RECIPIENTS_REQUIRED` | Choose who gets this message. |
| `NO_EMAIL` | Walk-ins have no email address, so we can't email them. |
| `NOTE_REQUIRED` | Write a note first. |
| `MESSAGE_NOT_FOUND` | We couldn't find that. It may have been removed. |
| `23514` on `events_reminder_hours_range` / `registration_notes_body_check` | Under the field: "Enter between 1 and 168 hours." / "Notes can be up to 2,000 characters." |
| `23505` on `events_slug_key` | That link is taken. Try another. |
| `23514` on `events_closes_before_start` / `events_opens_before_closes` / `events_add_ons_close_before_start` | Shown under the field: "Registration must close before the event starts.", etc. (`CONSTRAINT_COPY` in `errors.ts`) |
| `23503` on `answers_question_id_fkey` | People have answered this. Make it optional instead. |
| `23505` on `churches_name_uq` | That church is already on the list. |
| anything else | Something went wrong. Try again. (log with the code and detail) |

New functions in slices 1–3 add codes. Add each to this table and to `errors.ts` in the same change.

## Pattern for new write functions

```sql
create or replace function public.do_thing(p_id uuid, ...)
returns public.some_table
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := private.require_user();   -- raises NOT_AUTHENTICATED
  v_row public.some_table;
begin
  select * into v_row from public.some_table where id = p_id for update;
  if not found then
    raise exception 'THING_NOT_FOUND' using errcode = 'P0002', detail = 'Thing not found.';
  end if;
  if not public.can_manage_event(v_row.event_id) then
    raise exception 'FORBIDDEN' using errcode = '42501', detail = '...';
  end if;
  perform private.require_phase(v_row.event_id,
    array['registration_open', 'registration_closed']::public.event_phase[], 'Doing the thing');
  -- state checks, then the change, then:
  perform private.audit('thing.done', v_row.event_id, 'thing', v_row.id, jsonb_build_object(...));
  perform private.enqueue_message(v_registration_id, 'some_key', jsonb_build_object(...));  -- if the attendee is told
  return v_row;
end;
$$;
revoke all on function public.do_thing(uuid, ...) from public, anon;
grant execute on function public.do_thing(uuid, ...) to authenticated;
```

Test every new function with pgTAP (`supabase/tests/NN_*.sql`, run with `supabase test db`) as each role, including the refusals: `set local role authenticated` + `set_config('request.jwt.claims', '{"sub":…,"aal":"aal2"}', true)`. Tests 01–09 already show the pattern.

## Open decisions (ask Katlego before building these parts)

- ~~**D1**~~ Decided 9 Dec 2026: no backup codes in v1; a super admin resets the authenticator from Organisers (audited `staff.mfa_reset`). Note: supabase-js now has experimental MFA recovery codes, worth revisiting later.
- ~~**D2**~~ Decided 9 Dec 2026: no "Keep me signed in" checkbox; session length is set project-wide in the dashboard.
- ~~**D3**~~ Decided 12 Dec 2026: a managed list (`churches`, super admins edit it under Churches) plus "not listed → type it". Registrations keep free text.
- ~~**D4**~~ Decided 12 Dec 2026: Sabbath pause is later, not v1. The Settings card is hidden; the publish checklist lists it as later.
- ~~**D5**~~ Decided 12 Dec 2026: collect a guardian name and phone for anyone under 18 on the event's start date; shown on Approvals and the attendee record.
- **D6** Refund policy on cancellation (the database refunds nothing; amounts paid stay on the registration)
- ~~**D7**~~ Decided 12 Dec 2026: keep it as built. Paid events never wait for approval; "Approve each registration" applies to free events only (the switch says so).
- ~~**D8**~~ Decided 12 Dec 2026: per-event `events.reminder_hours`, default 24, set on the Messages screen.
- ~~**D9**~~ Decided 12 Dec 2026: publishing is super admin only; organisers can move back one phase too (reopen registration), except back into draft.
- ~~**D10**~~ Decided 12 Dec 2026: badge roles (Attendee, Leader, Volunteer, Speaker) set by organisers per registration, `registrations.badge_role` (built in slice 4).
- ~~**D11**~~ Decided 12 Dec 2026: no badge printed tracking.
- ~~**D12**~~ Decided 12 Dec 2026: badges carry name, role, church and barcode, under a role-coloured band with the event name, dates and venue; meals are checked at the scan.
- ~~**D13**~~ Decided 12 Dec 2026: three event seat switches (`seat_self_pick`, `seat_holds_on`, `seat_changes_staff_only`, default on) that `pick_seat` respects (built in slice 4).
- ~~**D14**~~ Decided 12 Dec 2026: organisers can invite a conductor limited to one bus of their event, `invite_conductor` (built in slice 4).
- ~~**D15**~~ Decided 12 Dec 2026: the Event Day Hub desktop app is its own slice after slice 5; slice 5 scanners work offline one device at a time.
- ~~**D16**~~ Decided 12 Dec 2026: one boarding per bus seat (`seat_assignments.boarded_at`); no going/return roll calls.
- ~~**D17**~~ Decided 12 Dec 2026: "Bus is leaving" marks unboarded passengers as missed, shows them on Event day and Transport, emails the event's organisers (`missed_bus`) and keeps their seat. Built in slice 5.
- ~~**D18**~~ Decided 12 Dec 2026: a late payment or paid walk-in at the help desk needs a proof photo; `help_desk_take_payment` and `help_desk_walk_in` gain `p_storage_path`. Built in slice 5.
