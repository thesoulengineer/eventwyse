-- 09: v2 — tear down the v1 workflow objects, then roles, staff, MFA helpers, audit log.
--
-- The hosted database held no workflow data when v2 was written, so the v1
-- tables that change shape are dropped and recreated in later migrations.

-- ---------------------------------------------------------------------------
-- Teardown of v1 objects
-- ---------------------------------------------------------------------------
drop view if exists public.public_events;

-- Every public policy is recreated in 16.
do $$
declare
  r record;
begin
  for r in select policyname, tablename from pg_policies where schemaname = 'public' loop
    execute format('drop policy %I on public.%I', r.policyname, r.tablename);
  end loop;
end;
$$;

drop policy if exists pop_insert_owner on storage.objects;
drop policy if exists pop_select on storage.objects;
drop policy if exists event_media_select on storage.objects;
drop policy if exists event_media_insert_admin on storage.objects;
drop policy if exists event_media_update_admin on storage.objects;
drop policy if exists event_media_delete_admin on storage.objects;

drop function if exists public.register(uuid);
drop function if exists public.submit_pop(uuid, text);
drop function if exists public.review_pop(uuid, boolean, text);
drop function if exists public.approve_registration(uuid, boolean);
drop function if exists public.cancel_registration(uuid);
drop function if exists public.expire_overdue();
drop function if exists public.assign_bus_seat(uuid, text, integer);
drop function if exists public.available_bus_seats(uuid);
drop function if exists public.create_bus_seats(uuid, text, integer);
drop function if exists public.set_user_role(uuid, public.user_role);
drop function if exists public.event_spots_remaining(uuid);
drop function if exists public.export_roster(uuid);
drop function if exists public.import_check_ins(uuid, jsonb);
drop function if exists private.log_transition(uuid, public.registration_status, public.registration_status, text);
drop function if exists private.issue_ticket(uuid);
drop function if exists private.generate_ticket_code();
drop function if exists private.can_upload_pop(text);
drop function if exists private.can_read_pop(text);
drop function if exists private.pop_path_registration(text);

-- Objects from two migrations applied straight to the hosted project on
-- 2026-12-09 (20261209043150 schema_fixes, 20261209043919 phone_optional_for_now),
-- built on v1 and superseded by v2. They never existed locally, hence "if exists".
drop function if exists public.approve_registration(uuid, boolean, text);
drop function if exists public.import_scans(uuid, jsonb);
drop function if exists public.mark_phone_verified(uuid, text);
drop function if exists private.open_payment(uuid);
drop function if exists private.has_mfa();
drop view if exists public.payment_totals;
drop table if exists public.scans;
drop table if exists public.payment_items;
alter table if exists public.payment_proofs drop column if exists payment_id;
drop table if exists public.payments;
drop type if exists public.payment_status;
drop type if exists public.scan_kind;
drop trigger if exists profiles_reset_phone_verification on public.profiles;
drop function if exists private.reset_phone_verification();
alter table public.profiles
  drop constraint if exists profiles_dob_sane,
  drop column if exists phone_verified_at;

drop table if exists public.check_ins;
drop table if exists public.tickets;
drop table if exists public.payment_proofs;
drop table if exists public.bus_seats;
drop table if exists public.registration_events;
drop table if exists public.registrations;
drop function if exists private.next_registration_ref();
drop sequence if exists public.registration_ref_seq;

-- event_organisers is replaced by event_staff; the v1 role helpers go with it
-- (their policies on events/profiles are dropped by cascade and recreated in 16).
drop table if exists public.event_organisers;
drop function if exists public.is_event_organiser(uuid) cascade;
drop function if exists public.can_manage_event(uuid) cascade;
drop function if exists public.owns_registration(uuid) cascade;
drop function if exists public.is_admin() cascade;
drop function if exists private.block_history_changes();

drop trigger if exists profiles_guard_role on public.profiles;
drop function if exists private.guard_profile_role();
drop trigger if exists profiles_normalise_phone on public.profiles;
drop function if exists private.profiles_normalise_phone();

drop type if exists public.pop_decision;

-- ---------------------------------------------------------------------------
-- Profiles: one account per person. Staff have a staff_role; attendees null.
-- The personal fields are only "last used" values for pre-filling step 1;
-- each registration keeps its own copy.
-- ---------------------------------------------------------------------------
create type public.staff_role as enum ('super_admin', 'organiser', 'checkin');
-- Needed for accommodation gender rules.
create type public.gender as enum ('female', 'male');

alter table public.profiles drop constraint if exists profiles_phone_format;
drop index if exists public.profiles_phone_idx;
alter table public.profiles
  drop column role,
  drop column phone,
  add column email       text,
  add column staff_role  public.staff_role,
  add column gender      public.gender,
  add column home_church text,
  add column whatsapp    text,
  add constraint profiles_whatsapp_format check (whatsapp is null or whatsapp ~ '^\+[0-9]{8,15}$');

drop type public.user_role;

create index profiles_staff_role_idx on public.profiles (staff_role) where staff_role is not null;

-- Normalise the pre-fill WhatsApp number on every write.
create or replace function private.profiles_normalise_whatsapp()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.whatsapp := public.normalise_phone(new.whatsapp);
  return new;
end;
$$;

create trigger profiles_normalise_whatsapp
  before insert or update of whatsapp on public.profiles
  for each row execute function private.profiles_normalise_whatsapp();

-- Signup: profile with name + email. Staff role is never taken from metadata.
create or replace function private.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, full_name, email)
  values (
    new.id,
    nullif(btrim(coalesce(new.raw_user_meta_data, '{}'::jsonb) ->> 'full_name'), ''),
    lower(new.email)
  );
  return new;
end;
$$;

-- Keep profiles.email in step with auth.users.email.
create or replace function private.handle_user_email_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.profiles set email = lower(new.email) where id = new.id;
  return new;
end;
$$;

create trigger on_auth_user_email_changed
  after update of email on auth.users
  for each row when (old.email is distinct from new.email)
  execute function private.handle_user_email_change();

-- Clients can never change staff_role directly (column grants also block it).
create or replace function private.guard_staff_role()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.staff_role is distinct from old.staff_role
     and current_user in ('anon', 'authenticated') then
    raise exception 'ROLE_CHANGE_FORBIDDEN'
      using errcode = '42501', detail = 'Roles can only be changed with set_staff_role().';
  end if;
  return new;
end;
$$;

create trigger profiles_guard_staff_role
  before update of staff_role on public.profiles
  for each row execute function private.guard_staff_role();

-- ---------------------------------------------------------------------------
-- event_staff: organisers and check-in staff are assigned to events.
-- Their role comes from profiles.staff_role.
-- ---------------------------------------------------------------------------
create table public.event_staff (
  event_id   uuid not null references public.events (id) on delete cascade,
  profile_id uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (event_id, profile_id)
);

create index event_staff_profile_idx on public.event_staff (profile_id);

-- ---------------------------------------------------------------------------
-- Role helpers. Every staff permission requires an MFA (aal2) session:
-- a staff member signed in with only a password is treated as an attendee.
-- ---------------------------------------------------------------------------
create or replace function public.has_mfa()
returns boolean
language sql
stable
set search_path = ''
as $$
  select coalesce(auth.jwt() ->> 'aal', '') = 'aal2';
$$;

create or replace function public.my_staff_role()
returns public.staff_role
language sql
stable
security definer
set search_path = ''
as $$
  select p.staff_role from public.profiles p where p.id = auth.uid();
$$;

create or replace function public.is_super_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.has_mfa() and exists (
    select 1 from public.profiles p
    where p.id = auth.uid() and p.staff_role = 'super_admin'
  );
$$;

-- Review PoPs, confirm, cancel, export, message: super admin or assigned organiser.
create or replace function public.can_manage_event(p_event_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.has_mfa() and exists (
    select 1 from public.profiles p
    where p.id = auth.uid()
      and (p.staff_role = 'super_admin'
           or (p.staff_role = 'organiser' and exists (
                 select 1 from public.event_staff es
                 where es.event_id = p_event_id and es.profile_id = p.id)))
  );
$$;

-- Scan at the gate, meal line and bus: the above plus assigned check-in staff.
create or replace function public.can_scan_event(p_event_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.has_mfa() and exists (
    select 1 from public.profiles p
    where p.id = auth.uid()
      and (p.staff_role = 'super_admin'
           or (p.staff_role in ('organiser', 'checkin') and exists (
                 select 1 from public.event_staff es
                 where es.event_id = p_event_id and es.profile_id = p.id)))
  );
$$;

-- ---------------------------------------------------------------------------
-- Audit log: one row per action. actor_id null = "System".
-- Clients get SELECT (super admins) only, so it is append-only for them;
-- the 12-month purge runs as postgres from cron.
-- ---------------------------------------------------------------------------
create table public.audit_log (
  id          bigint generated always as identity primary key,
  at          timestamptz not null default now(),
  actor_id    uuid references public.profiles (id) on delete set null,
  action      text not null,
  event_id    uuid references public.events (id) on delete set null,
  target_type text,
  target_id   uuid,
  details     jsonb not null default '{}'::jsonb
);

create index audit_log_at_idx on public.audit_log (at desc);
create index audit_log_event_idx on public.audit_log (event_id, at desc);
create index audit_log_actor_idx on public.audit_log (actor_id, at desc);
create index audit_log_action_idx on public.audit_log (action, at desc);

create or replace function private.audit(
  p_action      text,
  p_event_id    uuid,
  p_target_type text,
  p_target_id   uuid,
  p_details     jsonb default '{}'::jsonb
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.audit_log (actor_id, action, event_id, target_type, target_id, details)
  values (auth.uid(), p_action, p_event_id, p_target_type, p_target_id, coalesce(p_details, '{}'::jsonb));
end;
$$;

-- Settings changes on events are logged with old and new values.
create or replace function private.audit_event_changes()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_old jsonb := to_jsonb(old) - 'updated_at' - 'next_reg_number';
  v_new jsonb := to_jsonb(new) - 'updated_at' - 'next_reg_number';
  v_changes jsonb;
begin
  if tg_op = 'INSERT' then
    perform private.audit('event.created', new.id, 'event', new.id, jsonb_build_object('title', new.title));
    return new;
  end if;

  select jsonb_object_agg(k, jsonb_build_object('old', v_old -> k, 'new', v_new -> k))
  into v_changes
  from jsonb_object_keys(v_new) k
  where v_old -> k is distinct from v_new -> k;

  if v_changes is not null then
    perform private.audit('event.settings_changed', new.id, 'event', new.id, v_changes);
  end if;
  return new;
end;
$$;

-- (trigger is created in 10, after the events columns are final)

create or replace function private.audit_event_staff()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    perform private.audit('staff.assigned', new.event_id, 'profile', new.profile_id, '{}'::jsonb);
    return new;
  else
    perform private.audit('staff.unassigned', old.event_id, 'profile', old.profile_id, '{}'::jsonb);
    return old;
  end if;
end;
$$;

create trigger event_staff_audit
  after insert or delete on public.event_staff
  for each row execute function private.audit_event_staff();

-- ---------------------------------------------------------------------------
-- set_staff_role: super admins only. null removes staff access.
-- ---------------------------------------------------------------------------
create or replace function public.set_staff_role(p_user_id uuid, p_role public.staff_role)
returns public.profiles
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_old     public.staff_role;
  v_profile public.profiles;
begin
  perform private.require_user();
  if not public.is_super_admin() then
    raise exception 'FORBIDDEN' using errcode = '42501', detail = 'Only super admins can change roles.';
  end if;
  if p_user_id = auth.uid() and p_role is distinct from 'super_admin' then
    raise exception 'CANNOT_DEMOTE_SELF' using detail = 'Super admins cannot remove their own role.';
  end if;

  select staff_role into v_old from public.profiles where id = p_user_id for update;
  if not found then
    raise exception 'PROFILE_NOT_FOUND' using errcode = 'P0002', detail = 'User not found.';
  end if;

  update public.profiles set staff_role = p_role where id = p_user_id returning * into v_profile;

  -- Removing staff access also removes event assignments.
  if p_role is null then
    delete from public.event_staff where profile_id = p_user_id;
  end if;

  perform private.audit('staff.role_changed', null, 'profile', p_user_id,
    jsonb_build_object('old', v_old, 'new', p_role));
  return v_profile;
end;
$$;

-- The existing super admin (Katlego) keeps their access.
update public.profiles set staff_role = 'super_admin'
where id = '8ac837ac-4d90-4da4-a4e1-dc85fda43b7e';

-- Backfill email for any existing profiles.
update public.profiles p set email = lower(u.email) from auth.users u where u.id = p.id;
