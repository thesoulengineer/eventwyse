-- 06: row level security, grants
--
-- Principle: clients READ tables through RLS; every workflow WRITE goes through
-- the security-definer RPCs. Only admin-owned reference data (events,
-- event_organisers, bus_seats) is directly writable, and only by admins.

-- ---------------------------------------------------------------------------
-- Reset Supabase's default broad grants, then grant explicitly.
-- ---------------------------------------------------------------------------
revoke all on all tables in schema public from anon, authenticated;
revoke execute on all functions in schema public from public, anon, authenticated;
revoke execute on all functions in schema private from public, anon, authenticated;

-- Enable RLS everywhere.
alter table public.profiles            enable row level security;
alter table public.events              enable row level security;
alter table public.event_organisers    enable row level security;
alter table public.registrations       enable row level security;
alter table public.payment_proofs      enable row level security;
alter table public.tickets             enable row level security;
alter table public.check_ins           enable row level security;
alter table public.bus_seats           enable row level security;
alter table public.registration_events enable row level security;

-- ---------------------------------------------------------------------------
-- Table grants
-- ---------------------------------------------------------------------------
-- profiles: read; update only name/phone/DOB (never role). Rows are created by the signup trigger.
grant select on public.profiles to authenticated;
grant update (full_name, phone, date_of_birth) on public.profiles to authenticated;

-- events: public columns for anon; full read for logged-in users (RLS-filtered); admin writes.
grant select (id, slug, title, description, venue, starts_at, ends_at, capacity, price,
              requires_approval, payment_window_hours, has_bus_seating, status)
  on public.events to anon;
grant select, insert, update, delete on public.events to authenticated;

grant select, insert, delete on public.event_organisers to authenticated;
grant select, insert, update, delete on public.bus_seats to authenticated;

-- Workflow tables: read-only for clients. No INSERT/UPDATE/DELETE grants,
-- so a direct "update registrations set status = ..." fails with 42501.
grant select on public.registrations       to authenticated;
grant select on public.payment_proofs      to authenticated;
grant select on public.tickets             to authenticated;
grant select on public.check_ins           to authenticated;
grant select on public.registration_events to authenticated;

-- ---------------------------------------------------------------------------
-- Function grants
-- ---------------------------------------------------------------------------
grant execute on function public.is_admin()                        to authenticated;
grant execute on function public.is_event_organiser(uuid)          to authenticated;
grant execute on function public.can_manage_event(uuid)            to authenticated;
grant execute on function public.owns_registration(uuid)           to authenticated;
grant execute on function public.normalise_phone(text)             to anon, authenticated;
grant execute on function public.event_spots_remaining(uuid)       to anon, authenticated;

grant execute on function public.register(uuid)                             to authenticated;
grant execute on function public.submit_pop(uuid, text)                     to authenticated;
grant execute on function public.review_pop(uuid, boolean, text)            to authenticated;
grant execute on function public.approve_registration(uuid, boolean)        to authenticated;
grant execute on function public.cancel_registration(uuid)                  to authenticated;
grant execute on function public.assign_bus_seat(uuid, text, integer)       to authenticated;
grant execute on function public.available_bus_seats(uuid)                 to authenticated;
grant execute on function public.create_bus_seats(uuid, text, integer)      to authenticated;
grant execute on function public.set_user_role(uuid, public.user_role)      to authenticated;
grant execute on function public.export_roster(uuid)                        to authenticated;
grant execute on function public.import_check_ins(uuid, jsonb)              to authenticated;
-- expire_overdue(): intentionally NOT granted to clients; pg_cron runs it as postgres.

-- ---------------------------------------------------------------------------
-- Policies
-- ---------------------------------------------------------------------------

-- profiles ------------------------------------------------------------------
create policy profiles_select_own on public.profiles
  for select to authenticated
  using (id = (select auth.uid()));

create policy profiles_select_admin on public.profiles
  for select to authenticated
  using ((select public.is_admin()));

-- Organisers see profiles of attendees registered for their events.
create policy profiles_select_organiser on public.profiles
  for select to authenticated
  using (exists (
    select 1
    from public.registrations r
    join public.event_organisers eo on eo.event_id = r.event_id
    where r.user_id = profiles.id
      and eo.profile_id = (select auth.uid())
  ));

create policy profiles_update_own on public.profiles
  for update to authenticated
  using (id = (select auth.uid()))
  with check (id = (select auth.uid()));

create policy profiles_update_admin on public.profiles
  for update to authenticated
  using ((select public.is_admin()))
  with check ((select public.is_admin()));

-- events --------------------------------------------------------------------
create policy events_select_open_anon on public.events
  for select to anon
  using (status = 'open');

create policy events_select_authenticated on public.events
  for select to authenticated
  using (
    status = 'open'
    or (select public.is_admin())
    or public.is_event_organiser(id)
    or exists (
      select 1 from public.registrations r
      where r.event_id = events.id and r.user_id = (select auth.uid())
    )
  );

create policy events_insert_admin on public.events
  for insert to authenticated
  with check ((select public.is_admin()));

create policy events_update_admin on public.events
  for update to authenticated
  using ((select public.is_admin()))
  with check ((select public.is_admin()));

create policy events_delete_admin on public.events
  for delete to authenticated
  using ((select public.is_admin()));

-- event_organisers ----------------------------------------------------------
create policy event_organisers_select on public.event_organisers
  for select to authenticated
  using (profile_id = (select auth.uid()) or (select public.is_admin()));

create policy event_organisers_insert_admin on public.event_organisers
  for insert to authenticated
  with check ((select public.is_admin()));

create policy event_organisers_delete_admin on public.event_organisers
  for delete to authenticated
  using ((select public.is_admin()));

-- registrations -------------------------------------------------------------
create policy registrations_select on public.registrations
  for select to authenticated
  using (
    user_id = (select auth.uid())
    or public.can_manage_event(event_id)
  );

-- payment_proofs ------------------------------------------------------------
create policy payment_proofs_select on public.payment_proofs
  for select to authenticated
  using (exists (
    select 1 from public.registrations r
    where r.id = payment_proofs.registration_id
      and (r.user_id = (select auth.uid()) or public.can_manage_event(r.event_id))
  ));

-- tickets -------------------------------------------------------------------
create policy tickets_select on public.tickets
  for select to authenticated
  using (exists (
    select 1 from public.registrations r
    where r.id = tickets.registration_id
      and (r.user_id = (select auth.uid()) or public.can_manage_event(r.event_id))
  ));

-- check_ins -----------------------------------------------------------------
create policy check_ins_select on public.check_ins
  for select to authenticated
  using (exists (
    select 1
    from public.tickets t
    join public.registrations r on r.id = t.registration_id
    where t.id = check_ins.ticket_id
      and public.can_manage_event(r.event_id)
  ));

-- bus_seats -----------------------------------------------------------------
-- Attendees see their own seat (free seats come from available_bus_seats()).
create policy bus_seats_select on public.bus_seats
  for select to authenticated
  using (
    public.can_manage_event(event_id)
    or exists (
      select 1 from public.registrations r
      where r.id = bus_seats.registration_id and r.user_id = (select auth.uid())
    )
  );

create policy bus_seats_insert_admin on public.bus_seats
  for insert to authenticated
  with check ((select public.is_admin()));

create policy bus_seats_update_admin on public.bus_seats
  for update to authenticated
  using ((select public.is_admin()))
  with check ((select public.is_admin()));

create policy bus_seats_delete_admin on public.bus_seats
  for delete to authenticated
  using ((select public.is_admin()));

-- registration_events -------------------------------------------------------
create policy registration_events_select on public.registration_events
  for select to authenticated
  using (exists (
    select 1 from public.registrations r
    where r.id = registration_events.registration_id
      and (r.user_id = (select auth.uid()) or public.can_manage_event(r.event_id))
  ));

-- ---------------------------------------------------------------------------
-- public_events: the logged-out-friendly view (select * works for anon).
-- security_invoker = true, so the events RLS + column grants still apply.
-- ---------------------------------------------------------------------------
create view public.public_events
with (security_invoker = true) as
select
  e.id, e.slug, e.title, e.description, e.venue, e.starts_at, e.ends_at,
  e.capacity, e.price, e.requires_approval, e.payment_window_hours,
  e.has_bus_seating, e.status
from public.events e
where e.status = 'open';

grant select on public.public_events to anon, authenticated;
