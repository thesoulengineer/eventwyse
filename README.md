# EventWyse

Event registration and ticketing platform for **Sedibeng Studios** (Gaborone, Botswana).

A single operator runs the platform: admins create events and assign organisers to them, and attendees register.

> **Building the app?** Start with `CLAUDE.md` and `docs/handoff/`. The schema described below is v1; v2 (migrations 09–17) replaced much of it, and `docs/handoff/db-contract.md` describes the current schema.

- **Stack:** Next.js frontend, Supabase (Postgres + Auth + Storage), Resend for email.
- **Payments:** there's no payment gateway. Attendees upload a proof of payment (PoP), an organiser reviews it, and approval issues a ticket.
- **Check-in:** offline, in a separate desktop app. Supabase exports the roster before the event and imports check-ins after it.
- **Timezone:** Africa/Gaborone.

## Local development

Prerequisites: [Docker](https://docs.docker.com/get-docker/) and the [Supabase CLI](https://supabase.com/docs/guides/local-development/cli/getting-started).

```bash
supabase start                     # start the local stack
supabase db reset                  # apply migrations + seed from scratch
supabase test db                   # run pgTAP tests
supabase gen types typescript --local > src/types/supabase.ts
```

> Work against the **local** stack only. Do not link or push to any remote Supabase project (including the paused "EventWyse" one) without agreement.

## Backend v1 plan

### Migrations (`supabase/migrations/`, in order)

| # | File | Contents |
|---|------|----------|
| 1 | `…_01_extensions_enums.sql` | `pgcrypto`, `pg_cron`; enums `user_role`, `registration_status`, `event_status`, `pop_decision` |
| 2 | `…_02_tables.sql` | All tables, FKs, checks, partial unique `(event_id, phone)`, bus-seat uniques, `updated_at` triggers, indexes |
| 3 | `…_03_auth_helpers.sql` | `handle_new_user` trigger on `auth.users` (metadata → profile, phone normalised to `+267…`); `is_admin()`, `is_event_organiser(event_id)`, `owns_registration(id)`; trigger blocking non-admin `role` changes |
| 4 | `…_04_registration_rpcs.sql` | Internal `_log_transition`, `_issue_ticket`; RPCs `register`, `submit_pop`, `review_pop`, `approve_registration`, `cancel_registration`, `expire_overdue`, `assign_bus_seat` |
| 5 | `…_05_checkin_rpcs.sql` | `export_roster`, `import_check_ins` |
| 6 | `…_06_rls_grants.sql` | RLS on every table, policies, column-level grants (no direct writes to workflow tables), RPC `EXECUTE` grants |
| 7 | `…_07_storage.sql` | `pop` bucket (private, 5 MB, image/PDF, path-scoped) and `event-media` bucket (public read, admin write) |
| 8 | `…_08_cron.sql` | pg_cron: `expire_overdue()` every 5 minutes |

Also: `supabase/seed.sql`, pgTAP tests in `supabase/tests/`, generated types in `src/types/supabase.ts`.

### Schema

**Enums**
- `user_role`: admin, organiser, attendee
- `registration_status`: registered, awaiting_payment, pop_submitted, pending_approval, confirmed, expired, cancelled
- `event_status`: draft, open, closed
- `pop_decision`: approved, rejected

**Tables** (uuid PKs, `created_at`/`updated_at` where sensible)
- `profiles`: `id` references `auth.users`; full_name, phone (normalised), date_of_birth, role (default attendee). A row is created automatically on signup.
- `events`: title, slug (unique), description, venue, starts_at, ends_at, capacity, price (0 = free), requires_approval, payment_window_hours (default 48), has_bus_seating, status, created_by.
- `event_organisers`: (event_id, profile_id) composite PK.
- `registrations`: event_id, user_id, phone (copied at registration), status, payment_deadline, remaining_seconds_at_submit. Partial unique index on `(event_id, phone)` where status not in (cancelled, expired).
- `payment_proofs`: registration_id, storage_path, submitted_at, reviewed_by, reviewed_at, decision, rejection_reason. Every submission is kept.
- `tickets`: registration_id (unique), code (unique, ~10 chars, no 0/O/1/I), issued_at.
- `check_ins`: ticket_id (unique; first scan wins), scanned_at, device_id.
- `bus_seats`: event_id, bus_label, seat_no, registration_id (nullable). Unique (event_id, bus_label, seat_no); unique registration_id when not null.
- `registration_events`: append-only status history (registration_id, from_status, to_status, actor_id, note, created_at).

### Status machine (enforced in the database)

Clients never update `registrations.status` directly. Every transition goes through a `security definer` RPC (`set search_path = ''`, fully qualified names) and writes a `registration_events` row.

| RPC | Who | Transition |
|-----|-----|-----------|
| `register(p_event_id uuid)` | logged-in user, event `open` | Locks the event row (`FOR UPDATE`) and checks capacity. Free + no approval → `confirmed` + ticket; free + approval → `pending_approval`; paid → `awaiting_payment` with `payment_deadline = now() + payment_window_hours`. Errors: full, duplicate phone, event closed. |
| `submit_pop(p_registration_id uuid, p_storage_path text)` | owner | `awaiting_payment` → `pop_submitted`; stores `remaining_seconds_at_submit`, inserts a `payment_proofs` row |
| `review_pop(p_proof_id uuid, p_approve bool, p_reason text)` | admin / assigned organiser | Approve → `confirmed` + ticket. Reject (reason required) → `awaiting_payment` with `deadline = now() + remaining_seconds_at_submit` (never extended) |
| `approve_registration(p_registration_id uuid, p_approve bool)` | admin / assigned organiser | `pending_approval` → `confirmed` + ticket, or `cancelled` |
| `cancel_registration(p_registration_id uuid)` | owner / assigned organiser / admin | Any non-final state → `cancelled`; frees the seat and the bus seat |
| `expire_overdue()` | pg_cron (every 5 min) | Overdue `awaiting_payment` → `expired` (`pop_submitted` never expires) |
| `assign_bus_seat(p_registration_id uuid, p_bus_label text, p_seat_no int)` | owner of a confirmed registration, event `has_bus_seating` | Atomic claim; handles the race for the same seat |
| `export_roster(p_event_id uuid)` | admin / assigned organiser | Confirmed tickets: code, attendee name, phone, bus seat |
| `import_check_ins(p_event_id uuid, p_rows jsonb)` | admin / assigned organiser | Bulk insert, ignores duplicates; returns inserted / duplicate / unknown-code counts |

Organisers review; they do not edit registration details in v1.

### RLS

- **Attendees:** their own profile (update name, phone, DOB, but **not** role), registrations, proofs, tickets and bus seat.
- **Organisers:** registrations, proofs, tickets, check-ins and bus seats for their assigned events, plus those attendees' profiles.
- **Admins:** full access, via `is_admin()` / `is_event_organiser(event_id)`.
- **Anyone (including logged out):** public columns of events with status `open`.

### Storage

- `pop`: private bucket, path `{event_id}/{registration_id}/{filename}`. Only the registration's owner can upload, image/PDF up to 5 MB. The owner, assigned organisers and admins can read.
- `event-media`: public read, admin write.

### Tests (pgTAP, `supabase/tests/`)

1. Capacity can't be exceeded.
2. A duplicate phone is rejected, then allowed again after cancellation.
3. The full paid flow: register → PoP → reject → the deadline equals the remaining time → resubmit → approve → ticket exists.
4. `expire_overdue()` expires overdue rows and frees the seat.
5. RLS isolation between attendees and between organisers, and no direct status or role updates.

### Seed

One admin, one organiser assigned to one event, two attendees, a free event, a paid event with small capacity, and a bus-seating event.

### Proposed defaults (not yet confirmed)

- **Bus seats** are pre-created rows. Attendees claim a free one with an atomic `UPDATE … WHERE registration_id IS NULL`, and claiming a new seat releases the old one.
- **Phone normalisation:** strip spaces and dashes. An 8-digit local number becomes `+267XXXXXXXX`.
- **No phone:** `register` errors if the profile has no phone, because the duplicate check depends on it.
- **Cancelling a confirmed registration** is allowed and frees the seat. The ticket row is kept for audit.
- **PoP path:** `submit_pop` checks that the path starts with `{event_id}/{registration_id}/`.
- **Check-in rows:** each row is `{code, scanned_at, device_id}`. A code from another event counts as "unknown".
- **Timezone:** all timestamps are `timestamptz`, and the database timezone is set to Africa/Gaborone.

### Out of scope (v1)

Sabbath gating, payment gateway, email sending, frontend, white-label branding, signed ticket codes.
