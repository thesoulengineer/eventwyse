# Slice 3 — The payment loop

Canvas row **Admin 3**: Approvals, Review (PoP review), Registrations, Attendee, Messages. Stretch goal: the phone screens MobileReview and MobileAttendee in row **Admin 7**.

When this slice is done, you can run a real simple paid event with manual payment checks. That's the first finish line.

## Test harness first

The admin screens have nothing to review until people register, so build these two things before the screens.

1. **Bare attendee test pages** at `/dev/*`, shown only when `NEXT_PUBLIC_DEV_PAGES=1`.
   - The flow: sign up (the local stack confirms email automatically; the hosted one needs the email link, or `hold_seat` raises `EMAIL_NOT_VERIFIED`) → pick an event → details (name, WhatsApp, date of birth, gender, church) → its questions → meal package, bus, accommodation if offered → `hold_seat(...)` → upload a proof to `pop/{event_id}/{registration_id}/{file}` → `submit_pop(payment_id, path)`, with the open payment's id from `payments`.
   - Unstyled is fine. The real attendee design comes later and replaces these pages.
2. **Extend `supabase/seed.sql`** (local stack only). It already has a super admin, an organiser, a volunteer (`checkin`), two attendees, and three events: free, paid with add-ons, and free with approval.
   - Add a paid event with approval (after D7 below) and about 40 registrations across every status: some with a rejected and then a re-uploaded proof, some due within 24h, one add-on upgrade waiting for review.
   - Generate them by calling the real functions as each fake user (`set_config('request.jwt.claims', …)`), not with direct inserts. That way payments and the audit log are real.
   - TOTP for staff: `scripts/enrol_mfa.py` enrols a factor interactively. For Playwright, seed a known TOTP secret into `auth.mfa_factors` for the seed staff and document it in the seed file.

## Database work

**Already built (v2):**
- `hold_seat`, `submit_pop(p_payment_id, p_storage_path)`, `review_pop(p_proof_id, p_accept, p_reason)` with `PROOF_ALREADY_REVIEWED`, `cancel_registration`, `approve_registration(p_registration_id, p_approve)`.
- `pop_review_queue` view: one row per proof waiting, with proof_id, payment_id, kind, reference, amount_due, line_items, storage_path, uploaded_at, remaining_seconds_at_submit, reg_number, full_name, whatsapp, event_id. It covers ticket and add-on payments. RLS limits it to the caller's events.
- Expiry (`expire_overdue`, every 5 min) and payment reminders (`enqueue_payment_reminders`, 6h before the deadline).
- `message_templates` (keys `seat_held`, `payment_reminder`, `pop_rejected`, `ticket_issued`, `bus_details`; email defaults seeded with `event_id` null; an event row overrides a default; `auto_send` = the On/Off switch) and `message_queue` (status `queued/sent/failed/cancelled`, `send_after`, `error`). `private.enqueue_message` queues email only and skips walk-ins. It's called for `seat_held`, `pop_rejected`, `ticket_issued`, `payment_reminder` and `bus_details`. **Nothing sends yet.**
- `export_registrations(p_event_id)` (answers as jsonb, logged).
- The `pop` bucket; managers can read proofs through `private.can_read_pop`.

**To build:**
1. **Approval before payment (decision D7, recommended).** Today `hold_seat` skips approval whenever money is owed. Change it so `requires_approval` always means `pending_approval` first:
   - `private.create_registration`: for approval events, store the computed line items on the registration (new column `registrations.pending_line_items jsonb`) and open no payment yet. That way prices at hold time still apply ("price changes only apply to new registrations").
   - Replace `approve_registration(p_registration_id, p_approve)` with `approve_registration(p_registration_id, p_approve, p_reason text default null)`. No screen calls it yet, so the signature change is safe; drop the old one in the same migration. Approve: if something is owed, open the `registration` payment from `pending_line_items`, with `due_at = now() + time_to_pay_hours`, and queue `seat_held`; otherwise confirm. Decline: reason required (`REASON_REQUIRED`) → cancelled, and queue `declined` with `{reason}`.
   - Update tests 02 and 03.
2. **Messages.**
   - New `message_key` values (their own migration): `declined`, `pop_received`, `expired`, `cancelled`, `phase_notice`, `broadcast`, `direct`. Seed their default email text from the Messages board. The handoff's `confirmed_ticket` is `ticket_issued`, and `deadline_reminder` is `payment_reminder`.
   - Queue them: `submit_pop` → `pop_received`; `end_unpaid_payment` for a registration payment → `expired`; `cancel_registration` → `cancelled`; `set_event_phase` → `phase_notice` when asked. That needs a new defaulted parameter `p_notify boolean default false`: drop and recreate the function so there's no overload.
   - Reminder timing (decision D8): `events.reminder_hours integer not null default 24`, used by `enqueue_payment_reminders` in place of the fixed 6 hours.
   - Add `message_queue.attempts integer not null default 0`.
   - **Sender**: an Edge Function `send-outbox`, called every minute by pg_cron with pg_net (or a Vercel cron). It claims rows with a service-role function `claim_messages(p_limit)` (`for update skip locked`, `send_after <= now()`), renders the effective template (event row, else default) with `variables`, fills `{link}` with the attendee's page URL, looks the email up through `registrations.user_id → profiles.email`, sends through Resend, and calls `finish_message(p_id, p_ok, p_error)`. On failure it retries 3 times with backoff by moving `send_after`, then marks the row `failed`.
   - `send_broadcast(p_event_id, p_statuses registration_status[], p_subject, p_body)` (managers): queues one `broadcast` per matching registration with the subject and body in `variables`, writes `message.broadcast` to the audit log and returns the count. `broadcast_recipients(p_event_id, p_statuses)` returns the count for the live preview.
   - `message_attendee(p_registration_id, p_subject, p_body)` → `direct`; `resend_ticket(p_registration_id)` → `ticket_issued`, confirmed only. Both for managers, audited.
3. **Notes.** `registration_notes (id, registration_id, author_id, body, created_at)`, append-only, readable by managers. `add_registration_note(p_registration_id, p_body)` (managers) also writes `registration.note_added`.
4. **History.** v2 has no `registration_events`, and organisers can't read `audit_log`. Add `registration_history(p_registration_id)` (managers): the audit entries whose target is the registration or one of its payments, plus its notes and queued messages, newest first, each with a type, a short line, the actor's name and a timestamp.
5. **`approval_queue(p_event_id)`** (managers): `pending_approval` registrations, oldest first, with age at `starts_at`, home_church, a short answers summary, add-ons (package name, bus, accommodation), and flags `under_18`, `first_time` (no earlier confirmed registration for this account) and `church_unlisted` (only if D3 picks the managed list).
6. **Proof images:** `supabase.storage.from('pop').createSignedUrl(path, 120)`. Show PDFs in an `<object>` with a "Download" fallback.
7. **CSV export:** a server action that calls `export_registrations` and spreads `answers` into one column per question (labels from `event_questions`). Write UTF-8 **with a BOM**, so Excel shows Setswana characters correctly. Prefix any cell starting with `=`, `+`, `-`, `@`, tab or carriage return with `'`: answers are typed by attendees (CSV injection).

## Approvals — board **Approvals**

Route `/admin/events/[id]/approvals`. Visible only when the event requires approval.

**Header**
- Title: "Approvals"
- Subtitle: "This event approves each registration before payment"
- Right side: "{n} waiting" in muted text and "Approve all shown" (outline, ConfirmDialog: "Approve {n} registrations? Each gets the 'Seat held' message and {hours} hours to pay.")

**List of cards**, oldest first. Cards, not a table, because each needs reading.
- **Left side**
  - Data: `approval_queue(event_id)`.
  - Name: link to the attendee record, 600 weight, 15px.
  - Then "REG-0452 · age 17 · [church]" in 12px muted.
  - Add-ons line, 13px neutral-600.
  - Flag line in amber-800: "Under 18 · guardian: [name]", "First time attending", "Typed church: [name]".
- **Right side**
  - "Decline…" (outline, red text): opens ReasonDialog with presets "Event is full for this group", "Age requirement not met", "Duplicate registration", or Other with text. The reason is sent to the attendee.
  - "Approve": filled green-700. Calls `approve_registration(id, true)`; Decline calls it with `false` and the reason.
- **After acting**, the card stays in place, its buttons replaced by a status badge: "Approved · payment clock started" (green) or "Declined · message sent" (red). Cards leave the list on the next load, so the layout doesn't jump while the person works.

**Footer note:** "Approving starts their {hours}-hour payment clock and sends the 'Seat held' message. Declining releases the seat and asks you for a short reason that goes to the attendee."

**Empty:** "No one is waiting for approval."

**Decision D5, guardians:** the board shows a guardian name for under-18s, but no screen collects one yet. Either add "Guardian name and phone" to the always-asked fields for under-18s, or drop the flag detail. Confirm with Katlego.

## PoP review — board **Review**

Route `/admin/events/[id]/review`. This is the screen staff use most, so speed matters.

**Layout:** three columns.

1. **Queue**, about 280px. Data: `pop_review_queue` for this event, ordered by `uploaded_at`.
   - Each item: reference (`REG-0417`, or `REG-0417-M` for an upgrade), time left, name, kind and WhatsApp.
   - Time left is `remaining_seconds_at_submit`: the clock is paused while a proof waits, and that's what the attendee gets back if it's rejected. Amber under 24h, red under 2h.
   - Kind: `registration` → "Ticket" (or "Ticket + add-ons" when there are several line items), `meals` → "Meal upgrade", `bus` → "Bus", `accommodation` → "Accommodation upgrade".
   - The selected item is outlined in neutral-900.
   - Header: "{n} waiting · oldest first".
2. **Proof**, flexible width.
   - The image fits the panel, with "Open full size" opening it in a new tab, plus zoom on click.
   - Loading: a skeleton. Missing file: "This file couldn't be loaded. Ask the attendee to upload it again." The Reject action stays available.
3. **Details**, about 320px.
   - Name and "PoP submitted" badge.
   - Fields: Reference, **Amount due** (`amount_due`, large, tabular numbers), WhatsApp, Time left, then `line_items` (label and amount each).
   - "Confirm and issue ticket" ("Confirm payment" for an add-on): full width, green-700, 44px. Calls `review_pop(proof_id, true)`.
   - "Reject with reason": a preset Select ("Amount doesn't match", "Proof is unreadable", "Wrong reference used", Other with text), then a "Reject" button in red outline. Calls `review_pop(proof_id, false, reason)`.
   - Note: "The attendee keeps their remaining time; the deadline isn't extended."

**Shortcuts** are shown in the header: **A** confirm · **R** reject (focuses the reason) · **J/K** next/previous.
- They're inactive while typing in a field.
- Every one has a button equivalent.
- `aria-keyshortcuts` is set on the buttons.

**After an action**
- Toast: "Confirmed · ticket sent" or "Rejected · {name} has {time} left".
- Move to the next item automatically.
- Announce the new item through aria-live.

**Concurrency:** if two staff review the same proof, the second gets `PROOF_ALREADY_REVIEWED`. Show "Someone else already reviewed this proof," then refresh the queue. (Organisers can't read other staff's profiles, so the name isn't available without another function. Leave it out.)

**Empty:** "All caught up. No proofs waiting." with a link to Registrations.

**Responsive:** under 1024px, the queue becomes a Select above the proof. Organisers on phones get **MobileReview** (stretch, see below).

## Registrations — board **Registrations**

Route `/admin/events/[id]/registrations`.

**Header**
- Title: "Registrations"
- Subtitle: "{n} shown · filter by status"
- Action: "Export CSV" (outline), which exports the current filter with every answer as columns. Use a server action, then a download.

**FilterTabs** with counts: All · Pending approval · Awaiting payment · PoP submitted · Confirmed · Expired · Cancelled. The filter lives in the URL (`?status=`), so Overview tiles can link here.

**Search** by name, ref or phone. Debounce it, and run it server-side once there are more than 200 rows.

**DataTable columns**
- Ref (monospace, `reg_code(reg_number)`)
- Name
- WhatsApp
- Status: StatusBadge
- Registered: RelativeTime
- Deadline: the open `registration` payment's `due_at` for awaiting payment, otherwise "—"; amber under 24h
- "Open"

Sort by Registered (newest first) by default, or by Deadline. Rows link to the attendee record.

**Empty:** "No registrations with this status."

## Attendee record — board **Attendee**

Route `/admin/events/[id]/registrations/[ref]` (`ref` = `REG-0417`; REG codes are unique only within an event, so always look it up with the event id).

**Header**
- Breadcrumb: "Registrations / REG-0417".
- Name (h1), StatusBadge, and "REG-0417 · registered 29 Nov".
- Actions:
  - "Resend ticket", for confirmed only (`resend_ticket`).
  - "Message": a Dialog with a subject, body and the variables listed (`message_attendee`).
  - "Cancel registration": ConfirmDialog, destructive. Copy: "Cancel {name}'s registration? Their seat is released and they're told by email. Payments already made aren't refunded automatically." **Decision D6:** the refund policy is still open.

**Two-column cards**
- **Details**, "From step 1 of their registration.": Email (from the account; walk-ins have none), WhatsApp (no verification until slice 6), Date of birth with age, Gender, Home church, Account (since, number of events), "Walk-in" badge when `is_walk_in`.
- **Answers**, "This event's questions.": label and value pairs from `answers`. Files open in a new tab (signed URL from the `answers` bucket).
- **Add-ons**, read-only: meal package (with its B L S marker), bus, accommodation and bed. The data exists already; changing add-ons from here waits for slice 4.
- **Payment**
  - One block per payment (`REG-0417`, then any `-M`/`-B`/`-A`): status, amount, its line items as "P{total} = Ticket P350 + Meals P420 …", method (bank transfer or help desk) and accepted date.
  - Under each, its proofs newest first: thumbnail, "Proof #2 · 03 Dec 19:40", and a status badge (Accepted green, Rejected red with the reason, Waiting amber).
  - Confirmed date.
- **Transport**, read-only: bus and seat from `seat_assignments`, or "No seat chosen yet".
- **History:** `registration_history(id)`, newest first. Each entry has a short line and a timestamp. Include "Checked in" (from `gate_checkins`) or "Not yet".
- **Internal note:** a textarea and "Save note" (`add_registration_note`). Notes appear in History with the author. They're staff-only, never sent to the attendee.

## Messages — board **Messages**

Route `/admin/events/[id]/messages`.

**Header**
- Title: "Messages"
- Subtitle: "What attendees receive, and when."
- Action: "New broadcast" (primary). It opens a Sheet with:
  - a status checklist for who gets it, showing a live recipient count (`broadcast_recipients`)
  - subject and body
  - a preview
  - "Send to {n}", which uses a ConfirmDialog and calls `send_broadcast`

**Left: "Automatic messages."**
- One row per `message_key`: Seat held ("When a seat is held"), Payment reminder ("{reminder_hours}h before the deadline"), Proof received, Proof rejected, Ticket issued, Declined, Expired, Cancelled, Phase change, Bus details ("2 days before the event", off by default), each with an On/Off switch (`auto_send`).
- Editing a row for the first time inserts an event-level copy of the default template (`event_id` = this event); managers may write `message_templates` directly. "Reset to default" deletes the event row.
- Selecting a row opens it on the right.
- In v1, a Sabbath note row is hidden.

**Right: the editor**
- Template name and "Sends {when} · {channel}" (Email in v1).
- Subject and body textarea.
- "Insert" chips: `{first_name}` `{event}` `{reg_number}` `{reference}` `{deadline}` `{price}` `{reason}` `{link}`, which insert at the cursor. Bus details also has `{bus}` `{plate}` `{seat}` `{pickup_point}` `{departs_at}` `{conductor_name}` `{conductor_phone}`.
- A preview, rendered with a sample registration. The board shows a WhatsApp bubble; in v1, show an email-style preview and keep the bubble for later.
- "Save" (primary).
- Validation: unknown `{variables}` are marked in red: "Unknown field {x}".

**The payment reminder** is a template plus `events.reminder_hours` (default 24, decision D8) and the existing pg_cron job. The Overview "Send reminder now" action queues it at once for that group: add `send_payment_reminders_now(p_event_id)` (managers), which sets `reminder_queued_at` so nobody gets two.

## Stretch: phone screens — boards **MobileReview**, **MobileAttendee**

For organisers reviewing on a phone at 390px wide. Top bar: event name and role. A bottom tab bar: Overview · Review · People · Check-in.

- **MobileReview**
  - The proof image (260px tall, pinch to zoom), then a card with the name, ref, time left, line items and "Should match P{total}".
  - Two large buttons, 52px tall: Reject… (1/3 width, red outline) and Confirm (2/3, green).
  - After acting, a full-width result panel with "Next proof →".
- **MobileAttendee**
  - Status badge.
  - WhatsApp and "Resend ticket" buttons side by side.
  - Cards: Details, Add-ons, Payments (with proof statuses).
  - "Cancel registration" at the bottom.

## Done when

- Using the test pages, an attendee can:
  - register for a paid event that needs approval
  - be approved, which starts the payment clock
  - upload a proof that gets rejected, then a second that's confirmed
  - receive every email along the way (check Resend logs)
- Everything is visible in the attendee record history, for an organiser as well as a super admin.
- An unpaid registration expires on schedule, its place, bus seat and bed free up, and the email goes out.
- Two browsers reviewing the same proof: one succeeds, the other sees the friendly message.
- CSV export opens correctly in Excel, including answers with commas and Setswana characters.
- Playwright covers the full loop.
