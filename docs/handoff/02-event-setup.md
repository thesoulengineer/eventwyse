# Slice 2 — Event setup, overview and phases

Canvas rows **Admin 2** (EventCreate, FormBuilder, CateringSetup, StaySetup, PublishStep) and **Admin 3** (Overview, PhaseConfirm, Settings).

> **Built 12 Dec 2026.** Decisions made for this slice: **D3** managed church list (`churches` + a Churches screen) with free text kept on registrations; **D4** Sabbath pause is later, not v1; **D9** publishing is super admin only, and organisers can move back one phase too, except into draft. Where this spec says only a super admin can move back, D9 wins. Not done here: the `/[slug]` check in "Done when" needs slice 3's test page; the KPI tiles' links to Registrations and the PoP Review link point at slice 3 routes.

In this slice, build wizard steps **1, 2 and 5**. Steps 3 (Catering) and 4 (Stay & travel) come with add-ons in slice 4. Until then, their stepper entries show "Optional · coming soon" and Continue skips past them.

The database for steps 3 and 4 (meals, accommodation, buses) is already built, so those steps can come forward if there's time. The screens are specified in slice 4.

## Database work

**Already built (v2):**
- **Phases:** `events.phase` (`event_phase`, six values) and `set_event_phase(p_event_id, p_phase)`. Managers move forward one step; only a super admin moves back one step. Entering `add_ons_closed` cancels every unpaid payment, so unpaid holds expire. The `events_audit` trigger logs every change with old and new values.
- **Visibility:** anon and attendees see every phase except `draft` (`public_events`, RLS); `hold_seat` only works in `registration_open`, before `registration_closes_at` and before `starts_at`.
- **Event columns:** title, slug (format-checked, unique), description, venue, starts_at, ends_at, capacity, price, requires_approval, `time_to_pay_hours`, `transport_enabled`, `bus_price`, `allow_walk_ins`, `registration_closes_at`, `add_ons_close_at`. Super admins insert and update them directly (column grants, not `phase`) until Event Day.
- **Questions:** `event_questions` (label, help_text, type, options, required, show_if, sort_order, is_dietary). Super admins write them directly until Event Day. Types: `short_text`, `long_text`, `single_choice`, `multiple_choice`, `yes_no`, `date`, `number`, `file`. `show_if` is `{"question_id": "<uuid>", "equals": <value>}` or `{"question_id", "in": [...]}`, pointing at an earlier question. At most one question per event has `is_dietary`; its answers are totalled for the kitchen.
- **Answers:** `answers (registration_id, question_id, value)`, written by `hold_seat` (`p_answers` = `{question_id: value}`), which raises `ANSWER_REQUIRED` for a missing required, visible answer and drops answers to hidden questions. File answers go to the `answers` bucket at `{event_id}/{user_id}/{file}`.
- **Always-asked fields:** each registration stores full_name, whatsapp, date_of_birth, gender (`female`/`male`) and home_church (free text), and the profile keeps them as pre-fill. Email comes from the account.

**To build:**
1. **New event columns:** `registration_opens_at`, `bank_name`, `bank_account`, `cover_path` (event-media bucket), `logo_path`. Add them to the insert/update column grants. Leave them out of the anon column grant and `public_events`: attendees see bank details on their own payment screen. (Signed-in users can read every column of a non-draft event, which is acceptable for bank details.)
2. **Date rules** as check constraints: `registration_opens_at < registration_closes_at`, `registration_closes_at <= starts_at`, `add_ons_close_at <= starts_at`. Map the constraint names to field errors in `errors.ts`.
3. **Publishing (decision D9).** In `set_event_phase`, leaving `draft` is super admin only and runs the publish checks: paid events (price > 0) need bank name and account; `registration_closes_at` before `starts_at`. Refuse with `PUBLISH_BLOCKED`, with `detail` listing what's missing.
4. **Scheduled opening.** `open_scheduled_events()`, run by pg_cron every 5 minutes, moves `draft` events whose `registration_opens_at` has passed to `registration_open`, with the same checks (audit actor null = System). An event that fails them stays draft, and the failure is logged.
5. **Organiser settings.** `update_event_settings(p_event_id, p_changes jsonb)` (managers, until Event Day): title, description, venue, starts_at, ends_at, capacity, registration_closes_at, add_ons_close_at, cover_path, logo_path, allow_walk_ins. It refuses price, bus_price, time_to_pay_hours, bank details, requires_approval and slug (`FORBIDDEN`). Super admins keep writing directly.
6. **Slug.** A trigger refuses a slug change once the event has left draft (`SLUG_LOCKED`). Add `slug_available(p_slug)` (super admin) for the live check, because RLS hides other drafts.
7. **Question rules.** A trigger refuses a `type` change once the question has answers (`QUESTION_LOCKED`). Answers reference questions with `on delete restrict`, so a question with answers can't be deleted: the editor disables Delete and says "People have answered this. Make it optional instead." Optional: `reorder_event_questions(p_event_id, p_ids uuid[])`, so a drag writes every `sort_order` at once.
8. **`event_overview(p_event_id)`** (managers) returns in one call:
   - counts by registration status, and capacity
   - registration payments awaiting payment with `due_at` in the next 24h
   - proofs waiting (`pop_review_queue`) and the oldest `uploaded_at`
   - the latest 10 audit entries for the event, with actor names. Organisers can't read `audit_log` directly, so this function returns them.
   - Leave out duplicate phone numbers: v2 doesn't verify numbers, so a match proves nothing. It comes back with WhatsApp verification in slice 6.
9. **Home church (decision D3).** It's free text today. If Katlego picks the managed list, add a `churches` table (super admin writes) and an admin screen. The registration keeps free text either way, so "not in the list → type it" still works and the Approvals flag compares against the list.

## Wizard frame (steps 1–5)

Route `/admin/events/new`, then `/admin/events/[id]/setup/[step]`.

- The event is saved as a draft from step 1 onwards: a direct insert into `events` (super admin), then updates. The header subtitle reads "Step N of 5 · saved as draft".
- **Stepper** on the left, about 240px wide. Each step shows a number circle (✓ when complete) and its name: Basics & payment · Registration form · Catering · Stay & travel · Organisers & publish.
  - The current step has `aria-current="step"`.
  - Completed steps are links.
  - Under 1024px the stepper sits above the form.
- Header actions: "← Back" (outline) and "Continue →" (primary). On step 1 they're "Save draft" and "Continue to form →".
- Leaving with unsaved changes shows the browser's "Leave site?" prompt; also autosave every 2 seconds after typing stops.

## Step 1: Basics & payment — board **EventCreate**

**Basics card**, "What attendees see on the event page.":
- **Event name** (`title`): required, max 80 characters.
- **Public link** (`slug`): prefix `[domain]/` plus a slug field, auto-filled from the name until edited. Lowercase letters, digits and single hyphens (the database checks the format). Live check with `slug_available` shows "✓ available" or "Taken"; debounce it by 400ms.
- **Starts / Ends:** date and time, required. Ends must be after Starts.
- **Capacity:** integer of at least 1.
- **Venue**
- **Registration closes** (`registration_closes_at`): datetime, must be before Starts.
- **Description:** textarea, max 2,000 characters, with a counter.
- **Cover** (`cover_path`): dropzone "Upload cover image". JPG/PNG/WebP up to 10 MB, shown as a 16:9 preview with Replace/Remove.

**Payment card**, "Leave off for free events.":
- **Paid event** switch: "Attendees upload proof of payment." Off hides the fields below and saves `price = 0`. It's a UI switch, not a column.
- **Price (BWP):** greater than 0, two decimals.
- **Time to pay (hours)** (`time_to_pay_hours`): default 48, between 1 and 336.
- **Bank** (`bank_name`)
- **Account number** (`bank_account`): shown to attendees after they register.
- **Approve each registration** switch (`requires_approval`): "Adds Pending approval before payment or confirmation." This is independent of Paid. Until slice 3 changes it (decision D7), the database only asks for approval when nothing is owed.

Errors show under each field. Continue is disabled until all required fields are valid; clicking it scrolls to the first error and focuses it.

## Step 2: Registration form — board **FormBuilder**

Three columns at 1280px: stepper, question list, and an editor panel (about 320px).

- **"Always asked"** card, read-only rows, each with its source on the right:
  - Full name · From account
  - Email · From account
  - WhatsApp number · From account. ("Verified by code" once slice 6 adds verification.)
  - Date of birth · Date
  - Gender · Female / Male
  - Home church · Free text ("Single choice" if decision D3 picks the managed list)
- **"This event's questions"** card, "Shown on step 2 of registration.":
  - A sortable list with a drag handle (dnd-kit) and keyboard reordering: Alt+↑/↓ on a focused row, announced through aria-live.
  - Each row shows the label, the type and "Required" or "Optional".
  - "Add a question" opens a menu of the 8 types.
- **Editor panel** for the selected question:
  - Question (max 120 characters)
  - Answer type, locked once the question has answers (`QUESTION_LOCKED`), with the hint "Locked: people have already answered"
  - Help text
  - Options (single or multi choice), each with × and "+ Add option"; minimum 2
  - Required switch
  - "Kitchen totals" switch (`is_dietary`), for single choice, multiple choice or short text; only one question per event, so turning it on turns it off elsewhere
  - **Show only if:** Always show, or "when [question] is [answer]"
  - Delete (ConfirmDialog). Disabled once the question has answers: "People have answered this. Make it optional instead."
- **Empty state:** "No extra questions. Attendees will only fill in the always-asked details."

## Step 5: Organisers & publish — board **PublishStep**

Two columns:

**Left column**
- **"Who runs this event"** card: a checkbox list of organisers and volunteers (super admins see every event already), each with a role badge, plus an "Invite someone" link to Organisers. Ticking writes `event_staff` (or `set_event_staff` for volunteers' stations).
- **"When registration opens"** card, a radio group:
  - "Now, when I publish"
  - "On a date: [date]", which sets `registration_opens_at`; the phase moves to `registration_open` at that time through a pg_cron check every 5 minutes

**Right column, "Ready to publish?" checklist.** Each row has a green ✓, or an amber ! with a "Fix" link to the step that needs it:
- Basics and payment
- Registration form
- Catering
- Stay & travel
- Sabbath pause (later slice)
- Messages

Red-flag rules that block publishing (amber ! and the button disabled). The database checks the first two again (`PUBLISH_BLOCKED`):
- paid event without bank details
- registration closes after the event starts
- no organiser assigned (a warning only: a super admin can run the event alone)

Capacity is required by the database, so it can't be missing.

The primary button reads "Publish and open registration", or "Publish (opens {date})" when a date is set. It calls `set_event_phase(registration_open)` (super admin only, decision D9), or stores `registration_opens_at`, then goes to Overview with a toast: "Youth Camp Meeting is live. Share the link."

Under the button: "You can still edit most things after publishing. Price changes only apply to new registrations."

"Preview event page" opens the attendee page in a new tab with a draft banner (attendee side, later; link to `/[slug]?preview=1`).

## Event overview — board **Overview**

Route `/admin/events/[id]`. Default landing for an event.

**Header**
- Title: the event name.
- Subtitle: dates · venue.
- Actions:
  - "Copy registration link" (outline): copies the link, then a "Link copied" toast.
  - "Share on WhatsApp" (outline): opens `https://wa.me/?text=` with the event name and link.

**Phase card**
- A horizontal stepper of the 6 phases. Each shows a sub-line:
  - Draft: Set up
  - Registration open: Closes [date]
  - Registration closed: Meals, bus, beds still payable
  - Add-ons closed: Numbers final
  - Event day: Scanning, help desk
  - Wrapped up: Reports, archive
- Done phases show ✓, the current one a filled dot.
- On the right is the next action button ("Close registration…", "Close add-ons…", "Start event day…", "Wrap up…"), which opens **PhaseConfirm**.
- Helper line: "Each step is a deliberate switch. Closing registration keeps meal, bus and bed payments open until [add_ons_close_at]." Phases never move by themselves: after `add_ons_close_at`, add-on changes stop (`ADD_ONS_CLOSED`), but someone still closes the phase here.

**KPI row**, 5 tiles, each a link to Registrations filtered by that status:

| Tile | Value | Muted line |
|---|---|---|
| Registered | active registrations | "of {capacity} seats" |
| Awaiting payment | count | "{n} deadlines within 24h" |
| PoP to review | count | "Oldest waiting 7h"; amber number when above 0 |
| Confirmed | count | "Tickets issued" |
| Expired | count | "Seats released" |

**Seats by status**
- A single horizontal stacked bar the width of the card: Confirmed in green, PoP submitted as amber outline, Awaiting in amber, open seats in neutral.
- A legend with counts underneath.
- `role="img"` with an aria-label summarising the counts.

**Needs attention** list: each row has an icon, a bold line, a muted line and an action. Show only rows that apply:
- "{n} proofs of payment to review · Oldest: REG-0417, waiting 7 hours" → **Review**
- "{n} deadlines end in the next 24 hours · They get an automatic reminder {reminder time} before" → **View list** (Registrations, Awaiting payment, sorted by deadline). A "Send reminder now" action comes in slice 3 with Messages.
- Duplicate phone numbers: hidden until WhatsApp verification (slice 6).

When nothing needs attention: "All clear. Nothing needs you right now."

**Recent activity:** the last 10 events, each "{name} {action}" with a RelativeTime. Data from `event_overview`. "View all" goes to the audit log filtered to this event (super admins); organisers don't see the link.

Refresh: refetch on window focus and every 60s, or use Supabase Realtime on `registrations` for this event if it's simple.

## Phase change confirmation — board **PhaseConfirm**

An AlertDialog over Overview, max-width 480px. Example for closing registration:

- **Title:** "Close registration?"
- **Body:** "{Event} moves to **Registration closed**."
- **Bullets:**
  - The event page stops taking new registrations.
  - {n} people awaiting payment keep their holds until each deadline.
  - Everyone can still pay for meals, beds and the bus until add-ons close{, planned for **{add_ons_close_at}**}.
  - Proofs keep coming into the review queue.
- **Checkbox**, on by default: "Tell registered attendees by email" ("on WhatsApp" once slice 6 lands). It needs the `phase_notice` message from slice 3, so leave it out until then.
- **Buttons:** "Not yet" (outline, gets focus first) and "Close registration" (primary).
- **Footer:** "A super admin can reopen registration from Overview. Logged in the audit log." (Moving back one phase is super admin only, decision D9. Super admins see a "Move back to {previous phase}…" link under the phase card.)

Write equivalent copy for every other phase change:
- **Close add-ons:** numbers become final and no more payments are taken. **Every unpaid payment is cancelled when you confirm: {n} people who haven't paid lose their hold, and {m} unpaid add-on changes lapse.** Proofs already submitted can still be reviewed. Use a destructive confirm button when n > 0.
- **Start event day:** setup locks (only the help desk changes things now), and scanners download the event.
- **Wrap up:** scanning stops, and reports become available.

## Settings — board **Settings**

Route `/admin/events/[id]/settings`. Organisers see the payment card locked (board **OrgSettings**): fields are read-only with a lock icon and "Only an admin can change payment details."

**Header**
- Title: "Settings"
- Subtitle: the event name
- Actions: "Discard" (outline), "Save changes" (primary). Both are disabled until something changes. Once Save succeeds, show the toast "Settings saved".

**Event card:** the same fields as step 1, except the slug, which is read-only after publishing ("Changing the link would break links already shared").

**Payment card:** the same fields as step 1.
- Changing the price shows the inline note: "Applies to new registrations only. {n} existing registrations keep P{old}."

**Sabbath card:** hidden in v1. Enforcement is a later slice. Decision D4: confirm with Katlego whether v1 needs it.

**Branding and organisers card**
- Logo upload.
- The list of assigned staff, with a link to Organisers for admins.

## Done when

- An admin can create an event across steps 1, 2 and 5. Publishing makes it visible at `/[slug]`, using the bare test page from slice 3.
- Every phase change works, with its confirmation and an audit entry. A super admin can move an event back one phase; an organiser can't. Only a super admin can publish.
- An organiser can edit settings but not payment details. The database refuses it too: call `update_event_settings` with `price` directly, and try a direct `update events` as an organiser, to check.
- Overview numbers match a SQL count. Run a test with seeded data covering each status.
