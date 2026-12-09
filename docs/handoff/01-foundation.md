# Slice 0 — Bring the hosted project up to v2

Do this once, before slice 1, **only with Katlego's go-ahead**. Until then, every slice runs against the local stack.

What the hosted project (`vsnrvvjyapbkkojcxdam`) holds, checked on 9 Dec 2026:
- Migrations 01–08 (v1) plus two hotfixes that aren't in this repo: `20261209043150_schema_fixes` and `20261209043919_phone_optional_for_now`.
- One user: Katlego, `role = admin`, with a verified TOTP factor. Their id matches the one migration 09 promotes to `super_admin`.
- No events, registrations, payments or scans. Moving to v2 loses no data.

Migration 09 can't run as it stands, because the hotfixes created objects that v2 creates again in a different shape: `payments`, `payment_items`, the `payment_totals` view, `scans` (the renamed `check_ins`), the enums `payment_status` (`pending/paid/void`) and `scan_kind` (`gate/meal/bus`), a 3-argument `approve_registration`, `import_scans`, `mark_phone_verified`, `profiles.phone_verified_at` and its trigger, `registrations.ref` with its sequence and function, `private.open_payment` and `private.has_mfa`.

Steps:
1. Add these drops to the **top of migration 09**, before its own teardown. On a fresh local database they do nothing, because v1 never created these objects.
   ```sql
   -- Objects from the hosted-only hotfixes (20261209043150, 20261209043919).
   drop view if exists public.payment_totals;
   drop table if exists public.payment_items;
   drop table if exists public.payment_proofs;
   drop table if exists public.payments;
   drop table if exists public.scans;
   drop type if exists public.scan_kind;
   drop type if exists public.payment_status;
   drop function if exists public.approve_registration(uuid, boolean, text);
   drop function if exists public.import_scans(uuid, jsonb);
   drop function if exists public.mark_phone_verified(uuid, text);
   drop trigger if exists profiles_reset_phone_verification on public.profiles;
   drop function if exists private.reset_phone_verification();
   alter table public.profiles drop column if exists phone_verified_at;
   alter table public.registrations drop column if exists ref;
   drop function if exists private.open_payment(uuid);
   drop function if exists private.next_registration_ref();
   drop sequence if exists public.registration_ref_seq;
   drop function if exists private.has_mfa();
   ```
2. Locally: `supabase db reset` and `supabase test db`. Everything must still pass.
3. Re-check the hosted objects against the list above (`supabase db diff --linked`, or the Supabase MCP `execute_sql` with read-only queries). If anything else has appeared, stop and ask.
4. Take a backup, or rehearse on a Supabase branch first.
5. Mark the two hotfixes as not applied in the migration history: `supabase migration repair --status reverted 20261209043150 20261209043919`. This changes only the history table, not the schema.
6. `supabase db push --include-all` applies 09–17.
7. Check: Katlego's profile has `staff_role = 'super_admin'`; `select public.is_super_admin()` is true in an aal2 session; `cron.job` lists the four v2 jobs; the `pop`, `answers` and `event-media` buckets exist.

The hotfixes' behaviour is already in v2 in another form: MFA-only staff rights, payments with line items, gate/meal/bus scans, and phone numbers that never block anyone. v2 has no phone verification at all; WhatsApp verification comes back in slice 6.

# Slice 1 — Foundation: sign-in, invites, workspace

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
