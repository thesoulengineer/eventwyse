-- 03: phone normalisation, signup trigger, role helpers, role guard

-- Strips spaces/dashes/brackets. 8-digit local numbers get +267.
-- '00…' international prefix becomes '+'. '267XXXXXXXX' becomes '+267XXXXXXXX'.
-- Returns null for empty input; otherwise the cleaned value (which the
-- profiles_phone_format check then validates).
create or replace function public.normalise_phone(p_phone text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  v text;
begin
  if p_phone is null then
    return null;
  end if;

  v := regexp_replace(btrim(p_phone), '[^0-9+]', '', 'g');
  if v = '' then
    return null;
  end if;

  if v ~ '^00[0-9]+$' then
    v := '+' || substr(v, 3);
  elsif v ~ '^[0-9]{8}$' then
    v := '+267' || v;
  elsif v ~ '^267[0-9]{8}$' then
    v := '+' || v;
  end if;

  return v;
end;
$$;

-- Normalise phone on every profile write.
create or replace function private.profiles_normalise_phone()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.phone := public.normalise_phone(new.phone);
  return new;
end;
$$;

create trigger profiles_normalise_phone
  before insert or update of phone on public.profiles
  for each row execute function private.profiles_normalise_phone();

-- ---------------------------------------------------------------------------
-- Signup: create the profile from raw_user_meta_data.
-- Role always starts as 'attendee'; metadata cannot set it.
-- Bad phone / DOB values are stored as null rather than failing signup.
-- ---------------------------------------------------------------------------
create or replace function private.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_meta  jsonb := coalesce(new.raw_user_meta_data, '{}'::jsonb);
  v_phone text  := public.normalise_phone(v_meta ->> 'phone');
  v_dob   date;
begin
  if v_phone is not null and v_phone !~ '^\+[0-9]{8,15}$' then
    v_phone := null;
  end if;

  begin
    v_dob := nullif(btrim(v_meta ->> 'date_of_birth'), '')::date;
  exception when others then
    v_dob := null;
  end;

  insert into public.profiles (id, full_name, phone, date_of_birth)
  values (new.id, nullif(btrim(v_meta ->> 'full_name'), ''), v_phone, v_dob);

  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function private.handle_new_user();

-- ---------------------------------------------------------------------------
-- Role helpers (used by RLS and RPCs). security definer avoids RLS recursion.
-- ---------------------------------------------------------------------------
create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.profiles p
    where p.id = auth.uid() and p.role = 'admin'
  );
$$;

create or replace function public.is_event_organiser(p_event_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.event_organisers eo
    join public.profiles p on p.id = eo.profile_id
    where eo.event_id = p_event_id
      and eo.profile_id = auth.uid()
      and p.role = 'organiser'
  );
$$;

-- Admin, or organiser assigned to the event.
create or replace function public.can_manage_event(p_event_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.is_admin() or public.is_event_organiser(p_event_id);
$$;

create or replace function public.owns_registration(p_registration_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.registrations r
    where r.id = p_registration_id and r.user_id = auth.uid()
  );
$$;

-- ---------------------------------------------------------------------------
-- Role guard: API users can never change a role by direct update.
-- (Column grants already block it; this is defence in depth.)
-- Admins change roles through set_user_role(), which runs as the owner.
-- ---------------------------------------------------------------------------
create or replace function private.guard_profile_role()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.role is distinct from old.role
     and current_user in ('anon', 'authenticated') then
    raise exception 'ROLE_CHANGE_FORBIDDEN'
      using errcode = '42501',
            detail = 'Roles can only be changed by an admin via set_user_role().';
  end if;
  return new;
end;
$$;

create trigger profiles_guard_role
  before update of role on public.profiles
  for each row execute function private.guard_profile_role();
