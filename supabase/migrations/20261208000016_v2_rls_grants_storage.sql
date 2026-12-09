-- 16: v2 — row level security, grants, storage, views
--
-- Same principle as v1: clients READ through RLS; workflow WRITES go through
-- security-definer RPCs. Direct writes are allowed only on setup data:
--   super admin:           events, event_staff, event_questions, meals, accommodation
--   super admin/organiser: buses, held seats, event message templates
-- Setup edits stop at Event Day (private.event_editable); phases change only
-- through set_event_phase().
-- Every staff permission needs an MFA (aal2) session (see can_manage_event).

-- ---------------------------------------------------------------------------
-- Start clean: drop every policy left on public tables, reset grants.
-- ---------------------------------------------------------------------------
do $$
declare
  r record;
begin
  for r in select policyname, tablename from pg_policies where schemaname = 'public' loop
    execute format('drop policy %I on public.%I', r.policyname, r.tablename);
  end loop;
end;
$$;

revoke all on all tables in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;
revoke execute on all functions in schema public from public, anon, authenticated;
revoke execute on all functions in schema private from public, anon, authenticated;

alter table public.profiles           enable row level security;
alter table public.events             enable row level security;
alter table public.event_staff        enable row level security;
alter table public.event_questions    enable row level security;
alter table public.answers            enable row level security;
alter table public.meal_slots         enable row level security;
alter table public.meal_packages      enable row level security;
alter table public.meal_package_slots enable row level security;
alter table public.registrations      enable row level security;
alter table public.payments           enable row level security;
alter table public.proofs             enable row level security;
alter table public.message_templates  enable row level security;
alter table public.message_queue      enable row level security;
alter table public.audit_log          enable row level security;
alter table public.buses              enable row level security;
alter table public.bus_held_seats     enable row level security;
alter table public.seat_assignments   enable row level security;
alter table public.scans              enable row level security;
alter table public.gate_checkins      enable row level security;
alter table public.meal_servings      enable row level security;
alter table public.accommodation_options enable row level security;
alter table public.accommodation_blocks  enable row level security;
alter table public.bed_assignments    enable row level security;
alter table public.scanner_devices    enable row level security;
alter table public.help_desk_cases    enable row level security;

-- ---------------------------------------------------------------------------
-- Policy helpers
-- ---------------------------------------------------------------------------
grant usage on schema private to anon, authenticated;

-- Open events, plus (signed in) events the caller staffs or registered for.
create or replace function private.event_visible(p_event_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.events e where e.id = p_event_id and e.phase <> 'draft')
      or public.can_scan_event(p_event_id)
      or exists (select 1 from public.registrations r
                 where r.event_id = p_event_id and r.user_id = auth.uid());
$$;

create or replace function private.owns_registration(p_registration_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.registrations r
                 where r.id = p_registration_id and r.user_id = auth.uid());
$$;

create or replace function private.registration_event(p_registration_id uuid)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select r.event_id from public.registrations r where r.id = p_registration_id;
$$;

create or replace function private.payment_registration(p_payment_id uuid)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select p.registration_id from public.payments p where p.id = p_payment_id;
$$;

create or replace function private.bus_event(p_bus_id uuid)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select b.event_id from public.buses b where b.id = p_bus_id;
$$;

create or replace function private.package_event(p_package_id uuid)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select mp.event_id from public.meal_packages mp where mp.id = p_package_id;
$$;

-- Setup can be edited until Event Day; from then on only the help desk changes things.
create or replace function private.event_editable(p_event_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.events e
                 where e.id = p_event_id and e.phase not in ('event_day', 'wrapped_up'));
$$;

create or replace function private.block_event(p_block_id uuid)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select o.event_id from public.accommodation_blocks b
  join public.accommodation_options o on o.id = b.option_id
  where b.id = p_block_id;
$$;

create or replace function private.option_event(p_option_id uuid)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select o.event_id from public.accommodation_options o where o.id = p_option_id;
$$;

grant execute on function private.event_visible(uuid)        to anon, authenticated;
grant execute on function private.event_editable(uuid)       to authenticated;
grant execute on function private.block_event(uuid)          to authenticated;
grant execute on function private.option_event(uuid)         to authenticated;
grant execute on function private.owns_registration(uuid)    to authenticated;
grant execute on function private.registration_event(uuid)   to authenticated;
grant execute on function private.payment_registration(uuid) to authenticated;
grant execute on function private.bus_event(uuid)            to authenticated;
grant execute on function private.package_event(uuid)        to anon, authenticated;

-- ---------------------------------------------------------------------------
-- Table grants
-- ---------------------------------------------------------------------------
grant select on public.profiles to authenticated;
grant update (full_name, date_of_birth, gender, home_church, whatsapp) on public.profiles to authenticated;

grant select (id, slug, title, description, venue, starts_at, ends_at, capacity, price,
              requires_approval, time_to_pay_hours, transport_enabled, bus_price, phase,
              registration_closes_at, add_ons_close_at, allow_walk_ins)
  on public.events to anon;
grant select, delete on public.events to authenticated;
-- phase is not writable: it changes only through set_event_phase().
grant insert (title, slug, description, venue, starts_at, ends_at, capacity, price, requires_approval,
              time_to_pay_hours, transport_enabled, bus_price, registration_closes_at, add_ons_close_at,
              allow_walk_ins)
  on public.events to authenticated;
grant update (title, slug, description, venue, starts_at, ends_at, capacity, price, requires_approval,
              time_to_pay_hours, transport_enabled, bus_price, registration_closes_at, add_ons_close_at,
              allow_walk_ins)
  on public.events to authenticated;

grant select, insert, delete on public.event_staff to authenticated;

grant select on public.event_questions, public.meal_slots, public.meal_packages, public.meal_package_slots,
                public.accommodation_options to anon;
grant select, insert, update, delete
  on public.event_questions, public.meal_slots, public.meal_packages, public.meal_package_slots,
     public.accommodation_options, public.accommodation_blocks to authenticated;

grant select, insert, update, delete on public.buses, public.bus_held_seats, public.message_templates to authenticated;

-- Read-only for clients (written by RPCs only).
grant select on public.answers, public.registrations, public.payments, public.proofs,
                public.message_queue, public.audit_log, public.seat_assignments,
                public.scans, public.gate_checkins, public.meal_servings,
                public.bed_assignments, public.scanner_devices, public.help_desk_cases
  to authenticated;

-- ---------------------------------------------------------------------------
-- Policies
-- ---------------------------------------------------------------------------

-- profiles: own row; super admins see everyone; managers see their attendees and staff.
create policy profiles_select on public.profiles for select to authenticated
  using (
    id = (select auth.uid())
    or (select public.is_super_admin())
    or exists (select 1 from public.registrations r
               where r.user_id = profiles.id and public.can_manage_event(r.event_id))
  );
create policy profiles_update_own on public.profiles for update to authenticated
  using (id = (select auth.uid())) with check (id = (select auth.uid()));

-- events
create policy events_select_anon on public.events for select to anon
  using (phase <> 'draft');
create policy events_select on public.events for select to authenticated
  using (phase <> 'draft' or (select public.is_super_admin()) or private.event_visible(id));
create policy events_insert on public.events for insert to authenticated
  with check ((select public.is_super_admin()));
create policy events_update on public.events for update to authenticated
  using ((select public.is_super_admin()) and private.event_editable(id))
  with check ((select public.is_super_admin()));
create policy events_delete on public.events for delete to authenticated
  using ((select public.is_super_admin()));

-- event_staff
create policy event_staff_select on public.event_staff for select to authenticated
  using (profile_id = (select auth.uid()) or (select public.is_super_admin()) or public.can_manage_event(event_id));
create policy event_staff_insert on public.event_staff for insert to authenticated
  with check ((select public.is_super_admin())
              and exists (select 1 from public.profiles p
                          where p.id = event_staff.profile_id and p.staff_role in ('organiser', 'checkin')));
create policy event_staff_delete on public.event_staff for delete to authenticated
  using ((select public.is_super_admin()));

-- Event setup tables: visible with the event, written by super admins.
create policy event_questions_select on public.event_questions for select to anon, authenticated
  using (private.event_visible(event_id));
create policy event_questions_write on public.event_questions for all to authenticated
  using ((select public.is_super_admin()) and private.event_editable(event_id))
  with check ((select public.is_super_admin()) and private.event_editable(event_id));

create policy meal_slots_select on public.meal_slots for select to anon, authenticated
  using (private.event_visible(event_id));
create policy meal_slots_write on public.meal_slots for all to authenticated
  using ((select public.is_super_admin()) and private.event_editable(event_id))
  with check ((select public.is_super_admin()) and private.event_editable(event_id));

create policy meal_packages_select on public.meal_packages for select to anon, authenticated
  using (private.event_visible(event_id));
create policy meal_packages_write on public.meal_packages for all to authenticated
  using ((select public.is_super_admin()) and private.event_editable(event_id))
  with check ((select public.is_super_admin()) and private.event_editable(event_id));

create policy meal_package_slots_select on public.meal_package_slots for select to anon, authenticated
  using (private.event_visible(private.package_event(package_id)));
create policy meal_package_slots_write on public.meal_package_slots for all to authenticated
  using ((select public.is_super_admin()) and private.event_editable(private.package_event(package_id)))
  with check ((select public.is_super_admin()) and private.event_editable(private.package_event(package_id)));

-- accommodation: options are public with the event; blocks are for staff, and
-- for attendees who have a bed in them (to show "Block B · bed 12").
create policy accommodation_options_select on public.accommodation_options for select to anon, authenticated
  using (private.event_visible(event_id));
create policy accommodation_options_write on public.accommodation_options for all to authenticated
  using ((select public.is_super_admin()) and private.event_editable(event_id))
  with check ((select public.is_super_admin()) and private.event_editable(event_id));

create policy accommodation_blocks_select on public.accommodation_blocks for select to authenticated
  using (public.can_scan_event(private.option_event(option_id))
         or exists (select 1 from public.bed_assignments ba
                    where ba.block_id = accommodation_blocks.id and private.owns_registration(ba.registration_id)));
create policy accommodation_blocks_write on public.accommodation_blocks for all to authenticated
  using ((select public.is_super_admin()) and private.event_editable(private.option_event(option_id)))
  with check ((select public.is_super_admin()) and private.event_editable(private.option_event(option_id)));

create policy bed_assignments_select on public.bed_assignments for select to authenticated
  using (private.owns_registration(registration_id)
         or public.can_manage_event(private.registration_event(registration_id)));

-- registrations and their children: the attendee, or managers of the event.
create policy registrations_select on public.registrations for select to authenticated
  using (user_id = (select auth.uid()) or public.can_manage_event(event_id));

create policy answers_select on public.answers for select to authenticated
  using (private.owns_registration(registration_id)
         or public.can_manage_event(private.registration_event(registration_id)));

create policy payments_select on public.payments for select to authenticated
  using (private.owns_registration(registration_id)
         or public.can_manage_event(private.registration_event(registration_id)));

create policy proofs_select on public.proofs for select to authenticated
  using (private.owns_registration(private.payment_registration(payment_id))
         or public.can_manage_event(private.registration_event(private.payment_registration(payment_id))));

-- messages
create policy message_templates_select on public.message_templates for select to authenticated
  using ((select public.is_super_admin()) or (event_id is not null and public.can_manage_event(event_id)));
create policy message_templates_write on public.message_templates for all to authenticated
  using ((select public.is_super_admin()) or (event_id is not null and public.can_manage_event(event_id)))
  with check ((select public.is_super_admin()) or (event_id is not null and public.can_manage_event(event_id)));
-- (templates stay editable on Event Day: they only change wording)

create policy message_queue_select on public.message_queue for select to authenticated
  using (public.can_manage_event(private.registration_event(registration_id)));

-- audit log: workspace level, super admins only.
create policy audit_log_select on public.audit_log for select to authenticated
  using ((select public.is_super_admin()));

-- transport
create policy buses_select on public.buses for select to authenticated
  using (public.can_scan_event(event_id)
         or exists (select 1 from public.registrations r
                    where r.event_id = buses.event_id and r.user_id = (select auth.uid())
                      and r.status = 'confirmed'));
create policy buses_write on public.buses for all to authenticated
  using (public.can_manage_event(event_id) and private.event_editable(event_id))
  with check (public.can_manage_event(event_id) and private.event_editable(event_id));

create policy bus_held_seats_select on public.bus_held_seats for select to authenticated
  using (public.can_scan_event(private.bus_event(bus_id)));
create policy bus_held_seats_write on public.bus_held_seats for all to authenticated
  using (public.can_manage_event(private.bus_event(bus_id)) and private.event_editable(private.bus_event(bus_id)))
  with check (public.can_manage_event(private.bus_event(bus_id)) and private.event_editable(private.bus_event(bus_id)));

create policy seat_assignments_select on public.seat_assignments for select to authenticated
  using (private.owns_registration(registration_id) or public.can_scan_event(private.bus_event(bus_id)));

-- scanning
create policy scans_select on public.scans for select to authenticated
  using (public.can_scan_event(event_id));
create policy gate_checkins_select on public.gate_checkins for select to authenticated
  using (public.can_scan_event(private.registration_event(registration_id)));
create policy meal_servings_select on public.meal_servings for select to authenticated
  using (public.can_scan_event(private.registration_event(registration_id)));
create policy scanner_devices_select on public.scanner_devices for select to authenticated
  using (public.can_scan_event(event_id));

-- help desk
create policy help_desk_cases_select on public.help_desk_cases for select to authenticated
  using (public.can_manage_event(event_id));

-- ---------------------------------------------------------------------------
-- Views (security_invoker: RLS of the caller applies)
-- ---------------------------------------------------------------------------
create view public.public_events
with (security_invoker = true) as
select e.id, e.slug, e.title, e.description, e.venue, e.starts_at, e.ends_at, e.capacity, e.price,
       e.requires_approval, e.time_to_pay_hours, e.transport_enabled, e.bus_price, e.phase,
       e.registration_closes_at, e.add_ons_close_at
from public.events e
where e.phase <> 'draft';

-- One queue for both payment kinds.
create view public.pop_review_queue
with (security_invoker = true) as
select pr.id                           as proof_id,
       pa.id                           as payment_id,
       pa.kind,
       pa.reference,
       pa.amount_due,
       pa.line_items,
       pr.storage_path,
       pr.uploaded_at,
       pa.remaining_seconds_at_submit,
       r.id                            as registration_id,
       public.reg_code(r.reg_number)   as reg_number,
       r.full_name,
       r.whatsapp,
       r.event_id,
       e.title                         as event_title
from public.proofs pr
join public.payments pa on pa.id = pr.payment_id
join public.registrations r on r.id = pa.registration_id
join public.events e on e.id = r.event_id
where pr.status = 'submitted' and pa.status = 'pop_submitted';

grant select on public.public_events to anon, authenticated;
grant select on public.pop_review_queue to authenticated;

-- ---------------------------------------------------------------------------
-- Function grants
-- ---------------------------------------------------------------------------
grant execute on function public.normalise_phone(text)              to anon, authenticated;
grant execute on function public.reg_code(integer)                  to anon, authenticated;
grant execute on function public.meal_package_marker(uuid)          to anon, authenticated;
grant execute on function public.event_spots_remaining(uuid)        to anon, authenticated;
grant execute on function public.accommodation_availability(uuid)   to anon, authenticated;
grant execute on function public.has_mfa()                          to anon, authenticated;
grant execute on function public.my_staff_role()                    to authenticated;
grant execute on function public.is_super_admin()                   to anon, authenticated;
grant execute on function public.can_manage_event(uuid)             to anon, authenticated;
grant execute on function public.can_scan_event(uuid)               to anon, authenticated;

grant execute on function public.set_staff_role(uuid, public.staff_role)             to authenticated;
grant execute on function public.hold_seat(uuid, jsonb, jsonb, uuid, boolean, uuid) to authenticated;
grant execute on function public.set_event_phase(uuid, public.event_phase)        to authenticated;
grant execute on function public.submit_pop(uuid, text)                            to authenticated;
grant execute on function public.review_pop(uuid, boolean, text)                   to authenticated;
grant execute on function public.approve_registration(uuid, boolean)               to authenticated;
grant execute on function public.cancel_registration(uuid)                         to authenticated;
grant execute on function public.request_add_on_change(uuid, public.payment_kind, uuid, boolean, uuid) to authenticated;
grant execute on function public.meal_headcounts(uuid)                             to authenticated;
grant execute on function public.export_registrations(uuid)                        to authenticated;
grant execute on function public.pick_seat(uuid, uuid, integer)                    to authenticated;
grant execute on function public.move_seat(uuid, uuid, integer)                    to authenticated;
grant execute on function public.unassign_seat(uuid)                               to authenticated;
grant execute on function public.bus_seat_map(uuid)                                to authenticated;
grant execute on function public.bus_manifest(uuid)                                to authenticated;
grant execute on function public.assign_bed(uuid, uuid, integer)                   to authenticated;
grant execute on function public.unassign_bed(uuid)                                to authenticated;
grant execute on function public.auto_assign_beds(uuid)                            to authenticated;
grant execute on function public.beds_waiting(uuid)                                to authenticated;
grant execute on function public.room_list(uuid)                                   to authenticated;
grant execute on function public.scan(uuid, public.scan_kind, text, text, uuid, uuid, uuid) to authenticated;
grant execute on function public.sync_scans(uuid, jsonb)                           to authenticated;
grant execute on function public.scanner_snapshot(uuid, text, public.scan_kind)  to authenticated;
grant execute on function public.scanner_heartbeat(uuid, text, public.scan_kind, integer) to authenticated;
grant execute on function public.event_day_overview(uuid)                          to authenticated;
grant execute on function public.help_desk_find(uuid, text)                        to authenticated;
grant execute on function public.help_desk_take_payment(uuid, text)                to authenticated;
grant execute on function public.help_desk_walk_in(uuid, jsonb, jsonb, uuid, boolean, uuid, text) to authenticated;
grant execute on function public.help_desk_log_case(uuid, public.help_desk_kind, uuid, text, boolean) to authenticated;
grant execute on function public.help_desk_resolve_case(uuid, text)                to authenticated;
-- Not granted: expire_overdue, enqueue_payment_reminders, enqueue_bus_details,
-- purge_audit_log (cron only).

-- ---------------------------------------------------------------------------
-- Storage
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('answers', 'answers', false, 10485760,
        array['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif', 'application/pdf'])
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- Safe path segment -> uuid (null on anything malformed).
create or replace function private.path_uuid(p_name text, p_index integer)
returns uuid
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_parts text[];
begin
  if p_name is null or p_name like '%..%' then
    return null;
  end if;
  v_parts := string_to_array(p_name, '/');
  if array_length(v_parts, 1) <> 3 or v_parts[3] = ''
     or v_parts[p_index] !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    return null;
  end if;
  return v_parts[p_index]::uuid;
end;
$$;

-- pop/{event_id}/{registration_id}/{file}: owner uploads while a payment is open.
create or replace function private.can_upload_pop(p_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.registrations r
    join public.payments p on p.registration_id = r.id and p.status = 'awaiting_payment'
    where r.id = private.path_uuid(p_name, 2)
      and r.event_id = private.path_uuid(p_name, 1)
      and r.user_id = auth.uid()
  );
$$;

create or replace function private.can_read_pop(p_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.registrations r
    where r.id = private.path_uuid(p_name, 2)
      and r.event_id = private.path_uuid(p_name, 1)
      and (r.user_id = auth.uid() or public.can_manage_event(r.event_id))
  );
$$;

-- answers/{event_id}/{user_id}/{file}: uploaded during step 2, before the
-- registration exists, so the folder is the user's own.
create or replace function private.can_upload_answer_file(p_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.path_uuid(p_name, 2) = auth.uid()
     and exists (select 1 from public.events e
                 where e.id = private.path_uuid(p_name, 1) and e.phase = 'registration_open');
$$;

create or replace function private.can_read_answer_file(p_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.path_uuid(p_name, 2) = auth.uid()
      or public.can_manage_event(private.path_uuid(p_name, 1));
$$;

grant execute on function private.path_uuid(text, integer)          to authenticated;
grant execute on function private.can_upload_pop(text)              to authenticated;
grant execute on function private.can_read_pop(text)                to authenticated;
grant execute on function private.can_upload_answer_file(text)      to authenticated;
grant execute on function private.can_read_answer_file(text)        to authenticated;

-- No update/delete on pop or answers: submissions are evidence.
create policy pop_insert_owner on storage.objects for insert to authenticated
  with check (bucket_id = 'pop' and private.can_upload_pop(name));
create policy pop_select on storage.objects for select to authenticated
  using (bucket_id = 'pop' and private.can_read_pop(name));

create policy answers_insert_owner on storage.objects for insert to authenticated
  with check (bucket_id = 'answers' and private.can_upload_answer_file(name));
create policy answers_select on storage.objects for select to authenticated
  using (bucket_id = 'answers' and private.can_read_answer_file(name));

create policy event_media_select on storage.objects for select to anon, authenticated
  using (bucket_id = 'event-media');
create policy event_media_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'event-media' and public.is_super_admin());
create policy event_media_update on storage.objects for update to authenticated
  using (bucket_id = 'event-media' and public.is_super_admin())
  with check (bucket_id = 'event-media' and public.is_super_admin());
create policy event_media_delete on storage.objects for delete to authenticated
  using (bucket_id = 'event-media' and public.is_super_admin());
