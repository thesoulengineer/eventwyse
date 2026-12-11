# Slice 0 — Bring the hosted project up to v2 (done)

Done on 9 Dec 2026 (commit `172d5bd`). The hosted project (`vsnrvvjyapbkkojcxdam`) was on v1 plus two hotfixes applied straight to it (`20261209043150_schema_fixes`, `20261209043919_phone_optional_for_now`), with no events or registrations.

- Migration 09 now starts by dropping the hotfixes' objects with `if exists`, so it does nothing extra on a fresh database.
- The two hotfixes were marked reverted in the migration history, and 09–17 were pushed.
- Verified before the push by replaying the hosted state locally: the schema matched a clean v2 build and all 215 tests passed.

State after the push: migrations 01–17; Katlego is `super_admin` with a verified authenticator; cron jobs `expire-overdue-registrations`, `payment-reminders`, `bus-details` and `purge-audit-log`; buckets `pop`, `answers` and `event-media`; no events.

The hotfixes' behaviour lives on in v2 in another form: MFA-only staff rights, payments with line items, gate/meal/bus scans, and phone numbers that never block anyone. v2 has no phone verification at all; WhatsApp verification comes back in slice 6. The hotfix files are in `hosted-hotfixes/` for reference.

# Slice 1 — Foundation: sign-in, invites, workspace

**Status (9 Dec 2026): built and tested; migration pushed to the hosted project.** Migration `20261209000001_slice1_staff_access.sql`, pgTAP `10_staff_access.sql`, the Next.js app (`src/`), and Playwright `e2e/staff-invite.spec.ts`. Decisions D1 (b) and D2 (drop the checkbox) were taken. The migration went to the hosted project on 9 Dec 2026 after `supabase db reset` and `supabase test db` passed (255 tests). Vercel project `eventwyse` created on 11 Dec 2026 (https://eventwyse.vercel.app, functions in dub1); its first build passed. `SUPABASE_SECRET_KEY` is added by hand in Vercel. On hold ([thesoulengineer/eventwyse#1](https://github.com/thesoulengineer/eventwyse/issues/1)): Resend needs a domain we control (`vercel.app` can't be verified), then `RESEND_API_KEY`, `EMAIL_FROM` and Supabase Auth SMTP.

**Changed from the plan below while building:**
- Invite links don't use `inviteUserByEmail`. Supabase email links expire after `otp_expiry` (1 hour), but invites last 7 days. Instead `create_staff_invite` returns a random secret; the app emails `/admin/invite?token=…` through Resend (Mailpit locally). That route looks the invite up by the secret's hash with the service role, then signs the invitee in with `auth.admin.generateLink` (`invite` for a new email, `magiclink` for an existing attendee) verified on the server, and sends them to `/admin/accept-invite`. One email template for both cases.
- `stations` is `text[] not null default '{}'` (empty for organisers) rather than null.
- The THIS EVENT sidebar group and event switcher wait for slice 2, when there are event pages to link to. Event links already point at `/admin/events/{id}`.

Canvas row **Admin 1** (AdminLogin, AcceptInvite, AdminEvents, Organisers, AuditLog) and **OrgHome** in row Admin 7.

## Database work

**Already built (v2):**
- Roles: `profiles.staff_role` (`super_admin`, `organiser`, `checkin`; null = attendee) and `set_staff_role(p_user_id, p_role)`, which refuses your own role (`CANNOT_DEMOTE_SELF`) and removes every assignment when the role is set to null.
- Assignments: `event_staff (event_id, profile_id)`, written directly by super admins. A trigger writes `staff.assigned` / `staff.unassigned` to the audit log.
- Audit log: `audit_log`, `private.audit(...)`, already called from every v2 RPC and from triggers on `events` and `event_staff`. Super admins read it. `purge_audit_log()` keeps 12 months.
- MFA: `has_mfa()`, `is_super_admin()`, `can_manage_event()`, `can_scan_event()`, `my_staff_role()`.

**To build:**
1. **Stations for volunteers.** Add `event_staff.stations text[]`: null for organisers; for `checkin`, any of `gate`, `meal`, `board:<bus_id>`, `board:*`. Add `set_event_staff(p_profile_id, p_event_ids uuid[], p_stations text[])` (super admin): it replaces that person's assignments in one call, so the Edit sheet doesn't do row-by-row writes. Enforcing stations in `scan` / `sync_scans` / `scanner_snapshot` waits for slice 5, but store them now.
2. **Invites.**
   - Table `staff_invites (id, email (lower case), staff_role, event_ids uuid[], stations text[], invited_by, created_at, expires_at default now() + 7 days, accepted_at, revoked_at)`. RLS: super admins read; no direct writes.
   - `create_staff_invite(p_email, p_role, p_event_ids, p_stations)` (super admin). It refuses an email that already has a staff role (`ALREADY_STAFF`), and organiser or checkin invites with no event (`EVENT_REQUIRED`) or, for checkin, no station (`STATION_REQUIRED`). It writes the row and an audit entry `staff.invited`.
   - A server action (service role key, server only) then calls `supabase.auth.admin.inviteUserByEmail(email, { redirectTo: '/admin/accept-invite' })`. If the email already has an **attendee** account, that call fails: send a plain email with a link to `/admin/accept-invite` instead, and the person signs in with their existing password.
   - `accept_staff_invite()`: runs as the signed-in invitee, matches `lower(auth email)`, and refuses an invite that is expired, accepted or revoked (`INVITE_INVALID`). It sets `staff_role`, inserts the `event_staff` rows with stations, sets `accepted_at` and writes `staff.invite_accepted`.
   - `revoke_staff_invite(p_invite_id)` (super admin), for "Resend" (revoke, then create a new one) and for cancelling.
3. **Authenticator reset (decision D1b).** `log_authenticator_reset(p_user_id)` (super admin, aal2) writes `staff.mfa_reset`. The server action calls it first, **with the caller's own session**, so only a real super admin gets past it, then deletes the factor with `auth.admin.mfa.deleteFactor` using the service role.
4. **Workspace stats.** `admin_event_summaries()` returns, for each event the caller can see (super admin: all; organiser: assigned): id, title, starts_at, ends_at, venue, phase, capacity, active registrations (not cancelled or expired), proofs waiting (from `pop_review_queue`), oldest proof waiting, and staff initials.
5. **Staff directory.** `staff_directory()` (super admin): each staff profile with name, email, staff_role, events with stations, `last_sign_in_at` and whether an authenticator is enrolled (from `auth.users` and `auth.mfa_factors`, which the app can't read directly), plus pending invites.

Add each new code to `db-contract.md` and `errors.ts`: `ALREADY_STAFF` → "{email} already has a staff account. Use Edit to change their access.", `EVENT_REQUIRED` → "Choose at least one event.", `STATION_REQUIRED` → "Choose at least one station.", `INVITE_INVALID` → "This invite has expired or was already used. Ask {inviter} to send a new one."

## Screen: Admin sign-in — board **AdminLogin**

Route `/admin/login`. No sidebar. Centred column, max-width 420px, Sabbath strip on the right.

Step 1 — password:
- Logo tile (40px, neutral-900, white "S"), "Sedibeng Events", "Organiser sign-in".
- Card: h1 "Sign in", helper "Use the email your invite was sent to."
- Fields: Email (`type=email`, `autocomplete=username`), Password (`autocomplete=current-password`) with a Show/Hide text button inside the field, and a "Forgot password?" link to Supabase reset.
- Primary button "Sign in", full width, 44px.
- Below the card: "Got an invite? Open the link in your email to set up your account." and "Attendees sign in on the event page, not here."

Step 2 — code (shown when `aal1` and a verified TOTP factor exists):
- h1 "Enter your code", helper "Open your authenticator app and type the 6-digit code for Sedibeng Events."
- Six single-digit boxes (use shadcn InputOTP). `inputmode=numeric`, `autocomplete=one-time-code`. Pasting 6 digits fills all; submits automatically when complete.
- "Verify and continue" (primary), "← Back" (ghost), "Use a backup code" (link; see decision D1).
- After success, go to the last visited admin page, or All events / My events.

States and errors:
| Case | Behaviour |
|---|---|
| Wrong email or password | One message for both: "Email or password is incorrect." Never say which. |
| Attendee account (`my_staff_role()` is null) | After the password step, show "This account isn't a staff account. Attendees sign in on the event page." and sign out. |
| Staff without a TOTP factor | Send them to authenticator setup (the same as AcceptInvite step 2). |
| Wrong code | Clear the boxes, refocus the first, "That code didn't work. Codes change every 30 seconds." |
| Too many attempts (Supabase rate limit) | "Too many tries. Wait a minute and try again." |
| Loading | Button shows a spinner and is disabled; fields stay visible. |

Decision D1, **backup codes:** Supabase MFA has no built-in recovery codes. The mockup shows them, but there are only two ways to make them real:
- (a) Build them: hashed codes in a private table, plus a server action that, given a valid code, removes the user's TOTP factor with the admin API so they can enrol again.
- (b) For v1, drop backup codes. A super admin resets a staff member's authenticator from the Organisers screen, which the audit log records.

**Recommend (b) for v1.** Replace "Use a backup code" with "Lost your phone? Ask your admin to reset your authenticator." **Confirm with Katlego.**

Decision D2, **"Keep me signed in for 7 days":** Supabase session length is project-wide. Drop the checkbox in v1 and set the session lifetime in the dashboard.

## Screen: Accept invite — board **AcceptInvite**

Route `/admin/accept-invite`, reached from the Supabase invite email. Same centred layout. A three-segment progress bar at the top (filled segments neutral-900, others neutral-200).

1. **Set up your account:**
   - Email is read-only (from the invite).
   - Fields: "Your name" and "Password", with help text "At least 12 characters for staff accounts". Validate length with zod, and set Supabase's minimum password length to 12 if staff and attendees can differ; if they can't, enforce it in the form.
   - Button: "Continue".
2. **Add an authenticator app:**
   - `mfa.enroll({ factorType: 'totp' })`. Show the QR (140px), then "Can't scan? Key: XXXX", which is the secret in monospace with a copy button.
   - A 6-digit field, then "Verify", which runs `challenge` + `verify`.
3. **Done:**
   - Show the backup codes, or under decision D1(b), "If you lose your phone, ask your admin to reset your authenticator."
   - Call `accept_staff_invite()`, then "Go to my events".

Header text: "You're invited to Sedibeng Events", then "{inviter} added you as **{Role}** for {event names}".
Footer: "This invite link works once and expires 7 days after it was sent."

Errors:
- Expired or used link: "This invite has expired or was already used. Ask {inviter} to send a new one."
- Signed in as someone else: "You're signed in as {email}. Sign out to accept this invite." with a "Sign out" button.

## Screen: All events (super admin) — board **AdminEvents**

Route `/admin` (super admin home).

- Header: "Events", "Everything you run, in one list.", primary "+ New event" (goes to slice 2).
- Data: `admin_event_summaries()` for the table and the first three tiles; `staff_directory()` for Organisers.
- **Four KPI tiles** in one row, wrapping to 2×2 under 900px. Agreed with Katlego; don't change them without asking.
  - Open events: count; "Taking registrations"
  - Registrations: total across open events; "Across open events"
  - PoPs waiting: count; "Oldest 7h". Links to the oldest event's PoP review.
  - Organisers: count; "1 invite pending". Links to Organisers.
- FilterTabs: All · Open · Draft · Closed · Past, with counts. Open = `registration_open`; Draft = `draft`; Closed = `registration_closed`, `add_ons_closed` and `event_day`; Past = `wrapped_up`.
- Search: filters by event name, client-side.
- Table:
  - Event: name in 500 weight; dates · venue in 12px muted.
  - Status: phase badge.
  - Registrations: "186 / 220" with tabular numbers.
  - PoP: "4 to review" as an amber text link, or "—".
  - Organisers: avatar stack, first initial + "+N".
  - Actions: "Open" (outline, compact), goes to the event Overview.
- Row click is the same as Open.
- Sort: open events first, then by start date.
- Empty, no events: "No events yet. Create your first event to start taking registrations." plus "+ New event".
- Empty filter: "No {filter} events."

## Screen: My events (organiser) — board **OrgHome**

The organiser's home at `/admin`. The same table without the Organisers column and without the "+ New event" button, showing only assigned events.

Empty: "You haven't been added to an event yet. Ask your admin to assign you."

## Screen: Organisers — board **Organisers**

Route `/admin/people`, super admin only. Two columns: table (2/3) and a side panel (1/3), which stacks under 1024px.

Data: `staff_directory()`.

Table columns:
- Person: avatar initial, name, email in 12px muted.
- Role: badge. Super admin is neutral-900 with white text; others are neutral-100.
- Events: names; for volunteers add " · Gate, Meals".
- Last active (`last_sign_in_at` from `staff_directory()`).
- Status: "Active" (green) or "Invite sent" (amber).
- "Edit".

Edit opens a Sheet:
- Change role (calls `set_staff_role`).
- Events and stations (calls `set_event_staff`).
- Resend invite (`revoke_staff_invite`, then a new invite).
- **Reset authenticator** (decision D1b; ConfirmDialog; `log_authenticator_reset` then the server action).
- Remove from event (delete the `event_staff` row; super admins may write it directly).
- An admin can't remove their own admin role. The database raises `CANNOT_DEMOTE_SELF`; show it as "You can't remove your own admin role."

Side panel, "Invite someone":
- Email.
- Role select: Organiser (`organiser`) / Volunteer (`checkin`) / Super admin (`super_admin`).
- **Stations** fieldset, shown only for Volunteer: Gate check-in, Meal service, "Bus boarding for [Bus 1 ▾ / All buses]". Help text: "They only see the stations you tick. A conductor with one bus goes straight to its roll call."
- Events checklist.
- "Send invite".
- Validation:
  - At least one event, except for Super admin.
  - At least one station for Volunteer.
  - Email already staff: `ALREADY_STAFF`, "{email} already has a staff account. Use Edit to change their access."

Below that, a "What each role can do" table, as on the board. It's static copy.

## Screen: Audit log — board **AuditLog**

Route `/admin/audit`, super admin only.

- Header: "Audit log", "Every change, who made it and when. Kept for 12 months.", "Export" (CSV of the current filter).
- Filters, as four Selects: Person (Everyone / each staff member / System = `actor_id` null), Action (All; Payments = `payment.*`; Registrations = `registration.*`, `add_on.*`, `seat.*`, `bed.*`; Settings = `event.*`; People = `staff.*`; Exports = `export.*`), Event, When (Last 7 days, Last 30 days, All time).
- Read `audit_log` directly with the actor's profile embedded (`actor:profiles(full_name)`); it's super-admin only by RLS.
- Table: When (RelativeTime) · Who · Action · On (from `details`: `reg_number`, `reference` or `title`) · Details (muted). Write one formatter per action name; settings changes show "field: old → new" from `details`.
- Pagination: newest first, 50 per page.
- Empty: "Nothing matches these filters."

## Done when

- A super admin can sign in with password and code. A session without the code can't load any admin data; check in the browser network tab that the RPCs return empty or FORBIDDEN.
- Inviting an organiser and a volunteer sends real emails through Resend. Accepting sets the password and authenticator and lands on My events, showing only the assigned event.
- The Organisers and Audit log screens work. Every invite, acceptance, role change, assignment and authenticator reset appears in the audit log.
- Playwright: invite → accept → sign in with code → see only assigned events.
