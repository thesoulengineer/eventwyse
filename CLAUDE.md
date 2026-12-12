# Sedibeng Events — event registration and ticketing

One operator (Sedibeng Studios) runs events for organisers. Attendees register, pay by bank transfer and upload a proof of payment (PoP). Staff review proofs, confirm registrations and issue tickets with a barcode. Add-ons (meals, beds, bus seats) are paid extras. On event day, volunteers scan tickets at the gate, meals and buses.

**We are building the admin side first.** Read `docs/handoff/00-overview.md`, then `docs/handoff/db-contract.md`, then the spec for the slice you are on.

## Where things stand

- The database (v2) is built and tested in this repo: `supabase/migrations/20261208000001`–`…017`, pgTAP tests in `supabase/tests/`, seed in `supabase/seed.sql`. It already covers phases, the audit log, staff assignments, event questions, add-ons, payments, transport, beds, scanning and the help desk.
- Slice 1 (sign-in, invites, Organisers, Audit log) is built: Next.js app in `src/`, migration `20261209000001`, Playwright in `e2e/`. That migration is on the hosted project since 9 Dec 2026. The app is on Vercel (project `eventwyse`, https://eventwyse.vercel.app, region dub1). Resend is on hold until there's a domain to send from (issue #1); until then invite emails can't be sent from the hosted app.
- Slice 2 (event setup wizard steps 1, 2 and 5, Overview with phase changes, event Settings, Churches) is built: migration `20261212000001`, pgTAP `11_event_setup.sql`, Playwright `e2e/event-setup.spec.ts`. That migration is on the hosted project since 12 Dec 2026. Decisions D3, D4 and D9 are settled (see `db-contract.md`).
- Slice 3 (payment loop: PoP review, Approvals, Registrations, attendee record, Messages, the email outbox) is built: migrations `20261213000001`–`…002`, pgTAP `12_payment_loop.sql`, Playwright `e2e/payment-loop.spec.ts`. Those migrations are on the hosted project since 12 Dec 2026. Decisions D5, D7 and D8 are settled. Email is sent by `/api/outbox`, which pg_cron calls through pg_net once the Vault secrets `outbox_url` and `outbox_secret` exist (see "Outbox" in `db-contract.md`); set `OUTBOX_SECRET` in Vercel to the same value. `/dev` is a bare attendee test form, on only when `NEXT_PUBLIC_DEV_PAGES=1` (never in production).
- Slice 4 (add-ons: wizard steps 3–4, Add/Edit bus, Transport, Catering, Accommodation, Badges and print) is built per `docs/handoff/04-add-ons.md`: migration `20261214000001`, pgTAP `13_add_ons.sql`, Playwright `e2e/add-ons.spec.ts`. Decisions D10–D14 are settled and built. That migration is on the hosted project since 12 Dec 2026. Slice 5 (event day: live view, help desk, gate/meal/bus scanning, offline) is built per `docs/handoff/05-event-day.md`: migrations `20261215000001`–`…002`, pgTAP `14_event_day.sql`, unit tests for the offline scan rules (`src/lib/scanning/*.test.ts`, `npm run test:unit`), Playwright `e2e/event-day.spec.ts`. Decisions D15–D18 are settled and built. Those migrations are on the hosted project since 12 Dec 2026. Volunteers use `/scan` (station pages work offline from a copy kept in IndexedDB and upload when back online). Slice 6 and the Event Day Hub are outlined in `06-later-slices.md`.
- The hosted project is on v2 (migrations 01–17, slice 0) plus `20261209000001` (slice 1), since 9 Dec 2026, `20261212000001` (slice 2), since 12 Dec 2026, `20261213000001`–`…002` (slice 3), since 12 Dec 2026, `20261214000001` (slice 4), since 12 Dec 2026, and `20261215000001`–`…002` (slice 5), since 12 Dec 2026. It has one draft event (End of Year Youth Camp). The Vault secrets for the outbox are not set there yet, so it sends no email. Build and test against the local stack; push new migrations to the hosted project only after `supabase db reset` and `supabase test db` pass locally, and only with Katlego's go-ahead.

## Stack

- Next.js (App Router) + TypeScript, one app:
  - `/` attendee pages (built later; a bare test form is enough until then)
  - `/admin` staff (super admin, organiser)
  - `/scan` volunteer stations (later slice)
- Supabase (project ref `vsnrvvjyapbkkojcxdam`, "EventWyse", eu-west-1): Postgres, Auth (email + password, TOTP MFA for staff), Storage, pg_cron
- `@supabase/ssr` for auth cookies; generated types: `supabase gen types typescript --local > src/types/supabase.ts`
- UI: shadcn/ui, preset **buFywKm** (Lyra style, neutral base, Inter, radius 0.375rem, Lucide icons, Radix), Tailwind
- Forms: react-hook-form + zod. Tables: TanStack Table.
- Email: Resend + React Email. Also set Supabase Auth's SMTP to Resend.
- Hosting: Vercel

## Rules that matter

1. **Workflow changes go through database functions (RPCs).** Registrations, answers, payments, proofs, seats, beds, scans, help-desk cases, the message queue and the audit log are read-only for the app: change them with `hold_seat`, `submit_pop`, `review_pop`, `approve_registration`, `cancel_registration`, `request_add_on_change`, `set_event_phase`, `set_staff_role`, `pick_seat`, `scan`, etc.
   **Setup tables may be written directly** where RLS allows it: `events`, `event_staff`, `event_questions`, meal and accommodation tables (super admins), `buses`, `bus_held_seats` and `message_templates` (managers). The full list is in `db-contract.md`.
   If a screen needs a write that neither allows, add a migration with a new `security definer` function that checks permissions itself (pattern in `db-contract.md`).
2. **Schema changes go through migration files** in `supabase/migrations/`, never the dashboard. Name them `YYYYMMDDHHMMSS_snake_case.sql`, later than the last file in the folder. Every new table: enable RLS, `revoke all ... from anon, authenticated`, grant only what's needed. Every new function: `set search_path = ''`, revoke from `public, anon`, and grant to `authenticated` only if the app calls it. Adding an enum value (`alter type … add value`) goes in a migration of its own.
3. **Staff rights need an MFA session.** `is_super_admin()`, `can_manage_event()` and `can_scan_event()` return false unless the JWT has `aal = 'aal2'`. After password sign-in, a staff user must complete the TOTP challenge before any admin data loads. Admin routes must check `supabase.auth.mfa.getAuthenticatorAssuranceLevel()` and send `aal1` sessions to the code step. Use `my_staff_role()` (works without MFA) to tell staff from attendees at sign-in.
4. **Database errors are codes.** Functions raise exceptions whose message is a code (`REASON_REQUIRED`, `EVENT_FULL`, …) with a human `detail`. Map codes to UI copy in one place (`src/lib/errors.ts`). The table is in `db-contract.md`.
5. **The design canvas is the visual spec.** Link: https://claude.ai/artifact/9UiJGD571Uya1aRK7SKGgb. Each screen in these specs names its board. Match layout, copy and states; use shadcn components rather than copying the mockup's inline styles. Where a board and the database disagree, the specs say which wins.
6. **Placeholders** in the mockups (`[DATES]`, `[VENUE]`, `P[PRICE]`, `[CHURCH]`) are real data fields, not copy.
7. **Admin is plain and functional.** The expressive neo-brutalist style belongs to the attendee pages only. Never mix them.
8. **Names differ between the UI and the database.** Volunteer = `checkin`. Super admin = `super_admin`. Ticket barcode = `registrations.ticket_token`. "Time to pay" = `time_to_pay_hours`. Bus scanning = scan kind `board`. A REG code (`REG-0417`) is unique only within its event.

## Running it locally

```bash
supabase start            # local stack; copy keys into .env.local (see .env.example)
supabase db reset && supabase test db
node scripts/seed-proofs.mjs  # after each reset: receipt images for the seeded proofs
npm run dev               # http://127.0.0.1:3000/admin/login (seed users admin@, organiser@, gate@sedibeng.test: password1234; seeded authenticator secret in seed.sql; gate@ is a volunteer and lands on /scan)
npm run test:e2e          # Playwright against the local stack; emails land in Mailpit (:54324)
npm run test:unit         # offline scan rules (node --test)
```

CI (`.github/workflows/ci.yml`) runs the same on every PR and push to `main`: lint, types and build; then a local Supabase stack for `supabase test db`, a check that `src/types/supabase.ts` matches the migrations, and Playwright. It never touches the hosted project. Vercel deploys on its own: previews per branch, production from `main`.

This Next.js version has Cache Components on: read session data inside a `<Suspense>` boundary (see `src/app/admin/(app)/page.tsx`), and check `node_modules/next/dist/docs/` before using an API from memory. Middleware is `src/proxy.ts`.

## Working style

- One slice at a time. Each slice spec ends with "Done when". Don't start the next slice until those pass.
- Before each slice, list the migrations it needs (each spec has a "Database work" section, split into "already built" and "to build"), write them, run `supabase db reset` and `supabase test db` locally, then build the screens.
- Write pgTAP tests for new functions (`supabase/tests/*.sql`) and a Playwright test for each slice's main flow.
- Ask before changing an existing database function's signature: other screens call it. The specs name the changes already agreed.
- Money is BWP, shown as `P1,250.00`. Dates are shown in Africa/Gaborone time.
