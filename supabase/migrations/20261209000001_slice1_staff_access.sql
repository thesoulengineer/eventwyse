-- Slice 1: staff access. Stations on assignments, invites, authenticator
-- resets, and the read functions behind All events / My events and Organisers.

-- ---------------------------------------------------------------------------
-- event_staff.stations: which scan stations a volunteer (checkin) may use.
--   'gate', 'meal', 'board:*' (every bus) or 'board:<bus_id>'.
-- Organisers keep an empty list: they can scan everywhere at their events.
-- ---------------------------------------------------------------------------
alter table public.event_staff
  add column stations text[] not null default '{}',
  add constraint event_staff_stations_valid check (
    stations <@ array['gate', 'meal', 'board:*']::text[]
    or array_to_string(stations, ',') ~
       '^((gate|meal|board:\*|board:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(,|$))+$'
  );

-- Station changes are logged like assignments.
create or replace function private.audit_event_staff()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    perform private.audit('staff.assigned', new.event_id, 'profile', new.profile_id,
      jsonb_build_object('stations', to_jsonb(new.stations)));
    return new;
  elsif tg_op = 'UPDATE' then
    if new.stations is distinct from old.stations then
      perform private.audit('staff.stations_changed', new.event_id, 'profile', new.profile_id,
        jsonb_build_object('old', to_jsonb(old.stations), 'new', to_jsonb(new.stations)));
    end if;
    return new;
  else
    perform private.audit('staff.unassigned', old.event_id, 'profile', old.profile_id, '{}'::jsonb);
    return old;
  end if;
end;
$$;

drop trigger event_staff_audit on public.event_staff;
create trigger event_staff_audit
  after insert or update or delete on public.event_staff
  for each row execute function private.audit_event_staff();

-- Checks a station list and keeps, for one event, the stations that apply to
-- it (a 'board:<bus_id>' only applies to the event that bus belongs to).
create or replace function private.stations_for_event(p_event_id uuid, p_stations text[])
returns text[]
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  s text;
  v_out text[] := '{}';
  v_bus uuid;
begin
  foreach s in array coalesce(p_stations, '{}') loop
    if s in ('gate', 'meal', 'board:*') then
      if not s = any (v_out) then v_out := v_out || s; end if;
    elsif s ~ '^board:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      v_bus := substr(s, 7)::uuid;
      if exists (select 1 from public.buses b where b.id = v_bus and b.event_id = p_event_id)
         and not s = any (v_out) then
        v_out := v_out || s;
      end if;
    else
      raise exception 'INVALID_STATION' using errcode = '22023', detail = format('Unknown station "%s".', s);
    end if;
  end loop;
  return v_out;
end;
$$;

-- Raises unless every station is known and every named bus belongs to one of the events.
create or replace function private.check_stations(p_event_ids uuid[], p_stations text[])
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  s text;
begin
  foreach s in array coalesce(p_stations, '{}') loop
    if s in ('gate', 'meal', 'board:*') then
      continue;
    elsif s ~ '^board:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      if not exists (select 1 from public.buses b
                     where b.id = substr(s, 7)::uuid and b.event_id = any (p_event_ids)) then
        raise exception 'INVALID_STATION' using errcode = '22023',
          detail = 'That bus is not part of the chosen events.';
      end if;
    else
      raise exception 'INVALID_STATION' using errcode = '22023', detail = format('Unknown station "%s".', s);
    end if;
  end loop;
end;
$$;

-- Raises unless every id is an event.
create or replace function private.check_events(p_event_ids uuid[])
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if exists (select 1 from unnest(p_event_ids) x(id)
             where not exists (select 1 from public.events e where e.id = x.id)) then
    raise exception 'EVENT_NOT_FOUND' using errcode = 'P0002', detail = 'One of the chosen events no longer exists.';
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- set_event_staff: replace a person's event assignments and stations.
-- Super admins only. Super admins themselves are never assigned (they see
-- every event), so for them it only clears old rows.
-- ---------------------------------------------------------------------------
create or replace function public.set_event_staff(p_profile_id uuid, p_event_ids uuid[], p_stations text[] default '{}')
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_role public.staff_role;
  v_events uuid[] := coalesce((select array_agg(distinct x) from unnest(p_event_ids) x where x is not null), '{}');
  v_event uuid;
  v_stations text[];
begin
  perform private.require_user();
  if not public.is_super_admin() then
    raise exception 'FORBIDDEN' using errcode = '42501', detail = 'Only super admins can change assignments.';
  end if;

  select staff_role into v_role from public.profiles where id = p_profile_id;
  if not found then
    raise exception 'PROFILE_NOT_FOUND' using errcode = 'P0002', detail = 'User not found.';
  end if;
  if v_role is null then
    raise exception 'NOT_STAFF' using errcode = '22023', detail = 'This person has no staff role.';
  end if;

  if v_role = 'super_admin' then
    delete from public.event_staff where profile_id = p_profile_id;
    return;
  end if;

  if cardinality(v_events) = 0 then
    raise exception 'EVENT_REQUIRED' using errcode = '22023', detail = 'Choose at least one event.';
  end if;
  perform private.check_events(v_events);
  if v_role = 'checkin' then
    if cardinality(coalesce(p_stations, '{}')) = 0 then
      raise exception 'STATION_REQUIRED' using errcode = '22023', detail = 'Choose at least one station.';
    end if;
    perform private.check_stations(v_events, p_stations);
  end if;

  delete from public.event_staff where profile_id = p_profile_id and not (event_id = any (v_events));

  foreach v_event in array v_events loop
    v_stations := case when v_role = 'checkin' then private.stations_for_event(v_event, p_stations) else '{}' end;
    insert into public.event_staff (event_id, profile_id, stations)
    values (v_event, p_profile_id, v_stations)
    on conflict (event_id, profile_id) do update set stations = excluded.stations
      where public.event_staff.stations is distinct from excluded.stations;
  end loop;
end;
$$;

-- ---------------------------------------------------------------------------
-- Staff invites. Read through staff_directory() and my_staff_invite();
-- changed only through the functions below.
-- ---------------------------------------------------------------------------
create table public.staff_invites (
  id          uuid primary key default gen_random_uuid(),
  email       text not null,
  staff_role  public.staff_role not null,
  event_ids   uuid[] not null default '{}',
  stations    text[] not null default '{}',
  invited_by  uuid references public.profiles (id) on delete set null,
  created_at  timestamptz not null default now(),
  expires_at  timestamptz not null default now() + interval '7 days',
  accepted_at timestamptz,
  accepted_by uuid references public.profiles (id) on delete set null,
  revoked_at  timestamptz,
  -- sha256 (hex) of the secret in the email link. The server (service role)
  -- looks invites up by it and signs the invitee in; the secret is never stored.
  token_hash  text not null unique,
  constraint staff_invites_email_lower check (email = lower(btrim(email))),
  constraint staff_invites_email_format check (email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$')
);

create index staff_invites_email_idx on public.staff_invites (email)
  where accepted_at is null and revoked_at is null;

alter table public.staff_invites enable row level security;
revoke all on public.staff_invites from anon, authenticated;

-- create_staff_invite: super admins. Supersedes any open invite for the same
-- email. Returns whether the email already has an account, so the server can
-- word the email, and the one-time secret for the link (returned only here).
create or replace function public.create_staff_invite(
  p_email     text,
  p_role      public.staff_role,
  p_event_ids uuid[] default '{}',
  p_stations  text[] default '{}'
)
returns table (invite_id uuid, email text, expires_at timestamptz, has_account boolean, token text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_email  text := lower(btrim(coalesce(p_email, '')));
  v_events uuid[] := coalesce((select array_agg(distinct x) from unnest(p_event_ids) x where x is not null), '{}');
  v_stations text[] := coalesce(p_stations, '{}');
  v_invite public.staff_invites;
  v_has_account boolean;
  v_token text := encode(extensions.gen_random_bytes(24), 'hex');
begin
  perform private.require_user();
  if not public.is_super_admin() then
    raise exception 'FORBIDDEN' using errcode = '42501', detail = 'Only super admins can invite people.';
  end if;
  if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    raise exception 'INVALID_EMAIL' using errcode = '22023', detail = 'Enter a valid email address.';
  end if;
  if p_role is null then
    raise exception 'ROLE_REQUIRED' using errcode = '22023', detail = 'Choose a role.';
  end if;
  if exists (select 1 from public.profiles p where p.email = v_email and p.staff_role is not null) then
    raise exception 'ALREADY_STAFF' using errcode = '23505',
      detail = format('%s already has a staff account. Use Edit to change their access.', v_email);
  end if;

  if p_role = 'super_admin' then
    v_events := '{}';
    v_stations := '{}';
  else
    if cardinality(v_events) = 0 then
      raise exception 'EVENT_REQUIRED' using errcode = '22023', detail = 'Choose at least one event.';
    end if;
    perform private.check_events(v_events);
    if p_role = 'checkin' then
      if cardinality(v_stations) = 0 then
        raise exception 'STATION_REQUIRED' using errcode = '22023', detail = 'Choose at least one station.';
      end if;
      perform private.check_stations(v_events, v_stations);
    else
      v_stations := '{}';
    end if;
  end if;

  -- One open invite per email: the newest wins.
  update public.staff_invites si set revoked_at = now()
  where si.email = v_email and si.accepted_at is null and si.revoked_at is null;

  insert into public.staff_invites (email, staff_role, event_ids, stations, invited_by, token_hash)
  values (v_email, p_role, v_events, v_stations, auth.uid(),
          encode(extensions.digest(v_token, 'sha256'), 'hex'))
  returning * into v_invite;

  v_has_account := exists (select 1 from auth.users u where lower(u.email) = v_email);

  perform private.audit('staff.invited', null, 'staff_invite', v_invite.id,
    jsonb_build_object('email', v_email, 'role', p_role, 'event_ids', to_jsonb(v_events),
                       'stations', to_jsonb(v_stations)));

  return query select v_invite.id, v_invite.email, v_invite.expires_at, v_has_account, v_token;
end;
$$;

-- revoke_staff_invite: super admins.
create or replace function public.revoke_staff_invite(p_invite_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_invite public.staff_invites;
begin
  perform private.require_user();
  if not public.is_super_admin() then
    raise exception 'FORBIDDEN' using errcode = '42501', detail = 'Only super admins can revoke invites.';
  end if;

  update public.staff_invites set revoked_at = now()
  where id = p_invite_id and accepted_at is null and revoked_at is null
  returning * into v_invite;
  if not found then
    raise exception 'INVITE_INVALID' using errcode = 'P0002', detail = 'This invite was already used or revoked.';
  end if;

  perform private.audit('staff.invite_revoked', null, 'staff_invite', p_invite_id,
    jsonb_build_object('email', v_invite.email));
end;
$$;

-- The open invite for the signed-in user's email, if any.
create or replace function private.open_invite_for_me()
returns public.staff_invites
language sql
stable
security definer
set search_path = ''
as $$
  select si.*
  from public.staff_invites si
  join auth.users u on lower(u.email) = si.email
  where u.id = auth.uid()
    and si.accepted_at is null and si.revoked_at is null
  order by si.created_at desc
  limit 1;
$$;

-- my_staff_invite: what the accept page shows. Works without MFA.
-- status: 'open', 'expired' or null (no invite for this email).
create or replace function public.my_staff_invite()
returns table (
  invite_id    uuid,
  email        text,
  staff_role   public.staff_role,
  inviter_name text,
  event_titles text[],
  expires_at   timestamptz,
  status       text
)
language sql
stable
security definer
set search_path = ''
as $$
  select si.id,
         si.email,
         si.staff_role,
         coalesce(nullif(split_part(btrim(ip.full_name), ' ', 1), ''), 'Your admin'),
         coalesce((select array_agg(e.title order by e.starts_at)
                   from public.events e where e.id = any (si.event_ids)), '{}'),
         si.expires_at,
         case when si.expires_at > now() then 'open' else 'expired' end
  from private.open_invite_for_me() si
  left join public.profiles ip on ip.id = si.invited_by
  where si.id is not null;
$$;

-- accept_staff_invite: the invitee, once their authenticator is set up.
-- Grants the role and the event assignments from the invite.
create or replace function public.accept_staff_invite()
returns public.staff_role
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_invite public.staff_invites;
  v_uid uuid := auth.uid();
  v_old public.staff_role;
  v_event uuid;
begin
  perform private.require_user();

  v_invite := private.open_invite_for_me();
  if v_invite.id is null or v_invite.expires_at <= now() then
    raise exception 'INVITE_INVALID' using errcode = 'P0002',
      detail = 'This invite has expired or was already used.';
  end if;

  select staff_role into v_old from public.profiles where id = v_uid for update;

  update public.staff_invites set accepted_at = now(), accepted_by = v_uid where id = v_invite.id;
  update public.profiles set staff_role = v_invite.staff_role where id = v_uid;

  delete from public.event_staff where profile_id = v_uid;
  if v_invite.staff_role <> 'super_admin' then
    foreach v_event in array v_invite.event_ids loop
      if exists (select 1 from public.events e where e.id = v_event) then
        insert into public.event_staff (event_id, profile_id, stations)
        values (v_event, v_uid,
                case when v_invite.staff_role = 'checkin'
                     then private.stations_for_event(v_event, v_invite.stations) else '{}' end);
      end if;
    end loop;
  end if;

  perform private.audit('staff.invite_accepted', null, 'profile', v_uid,
    jsonb_build_object('invite_id', v_invite.id, 'email', v_invite.email,
                       'old_role', v_old, 'role', v_invite.staff_role));
  return v_invite.staff_role;
end;
$$;

-- ---------------------------------------------------------------------------
-- log_authenticator_reset: super admins, for someone else. The server then
-- deletes the person's TOTP factors with the service role; they set up a new
-- authenticator at their next sign-in.
-- ---------------------------------------------------------------------------
create or replace function public.log_authenticator_reset(p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_role public.staff_role;
begin
  perform private.require_user();
  if not public.is_super_admin() then
    raise exception 'FORBIDDEN' using errcode = '42501', detail = 'Only super admins can reset authenticators.';
  end if;
  if p_user_id = auth.uid() then
    raise exception 'CANNOT_RESET_SELF' using errcode = '42501',
      detail = 'Ask another super admin to reset your authenticator.';
  end if;
  select staff_role into v_role from public.profiles where id = p_user_id;
  if not found or v_role is null then
    raise exception 'NOT_STAFF' using errcode = '22023', detail = 'This person has no staff role.';
  end if;

  perform private.audit('staff.mfa_reset', null, 'profile', p_user_id, jsonb_build_object('role', v_role));
end;
$$;

-- ---------------------------------------------------------------------------
-- admin_event_summaries: rows for All events (super admin, every event) and
-- My events (organisers and volunteers, assigned events only).
-- ---------------------------------------------------------------------------
create or replace function public.admin_event_summaries()
returns table (
  id                   uuid,
  title                text,
  slug                 text,
  starts_at            timestamptz,
  ends_at              timestamptz,
  venue                text,
  phase                public.event_phase,
  capacity             integer,
  active_registrations integer,
  proofs_waiting       integer,
  oldest_proof_at      timestamptz,
  staff                jsonb
)
language sql
stable
security definer
set search_path = ''
as $$
  select e.id, e.title, e.slug, e.starts_at, e.ends_at, e.venue, e.phase, e.capacity,
         (select count(*) from public.registrations r
          where r.event_id = e.id and r.status not in ('cancelled', 'expired'))::integer,
         (select count(*) from public.proofs pr
          join public.payments pa on pa.id = pr.payment_id
          join public.registrations r on r.id = pa.registration_id
          where r.event_id = e.id and pr.status = 'submitted' and pa.status = 'pop_submitted')::integer,
         (select min(pr.uploaded_at) from public.proofs pr
          join public.payments pa on pa.id = pr.payment_id
          join public.registrations r on r.id = pa.registration_id
          where r.event_id = e.id and pr.status = 'submitted' and pa.status = 'pop_submitted'),
         coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name', coalesce(p.full_name, p.email))
                                    order by p.full_name)
                   from public.event_staff es
                   join public.profiles p on p.id = es.profile_id
                   where es.event_id = e.id and p.staff_role = 'organiser'), '[]'::jsonb)
  from public.events e
  where public.is_super_admin() or public.can_scan_event(e.id)
  order by e.starts_at;
$$;

-- ---------------------------------------------------------------------------
-- staff_directory: the Organisers table. Super admins only. One row per staff
-- member (kind 'person') and per open invite (kind 'invite').
-- ---------------------------------------------------------------------------
create or replace function public.staff_directory()
returns table (
  kind            text,
  profile_id      uuid,
  invite_id       uuid,
  full_name       text,
  email           text,
  staff_role      public.staff_role,
  last_sign_in_at timestamptz,
  mfa_enrolled    boolean,
  assignments     jsonb,
  invited_at      timestamptz,
  expires_at      timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_super_admin() then
    raise exception 'FORBIDDEN' using errcode = '42501', detail = 'Only super admins can see staff.';
  end if;

  return query
  select 'person'::text, p.id, null::uuid, p.full_name, p.email, p.staff_role,
         u.last_sign_in_at,
         exists (select 1 from auth.mfa_factors f
                 where f.user_id = p.id and f.factor_type = 'totp' and f.status = 'verified'),
         coalesce((select jsonb_agg(jsonb_build_object('event_id', e.id, 'title', e.title,
                                                       'stations', to_jsonb(es.stations))
                                    order by e.starts_at)
                   from public.event_staff es join public.events e on e.id = es.event_id
                   where es.profile_id = p.id), '[]'::jsonb),
         null::timestamptz, null::timestamptz
  from public.profiles p
  left join auth.users u on u.id = p.id
  where p.staff_role is not null
  union all
  select 'invite'::text, null::uuid, si.id, null::text, si.email, si.staff_role,
         null::timestamptz, false,
         coalesce((select jsonb_agg(jsonb_build_object('event_id', e.id, 'title', e.title,
                                                       'stations', to_jsonb(private.stations_for_event(e.id, si.stations)))
                                    order by e.starts_at)
                   from public.events e where e.id = any (si.event_ids)), '[]'::jsonb),
         si.created_at, si.expires_at
  from public.staff_invites si
  where si.accepted_at is null and si.revoked_at is null
    and not exists (select 1 from public.profiles p where p.email = si.email and p.staff_role is not null);
end;
$$;

-- ---------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------
revoke all on function private.stations_for_event(uuid, text[]) from public, anon, authenticated;
revoke all on function private.check_stations(uuid[], text[]) from public, anon, authenticated;
revoke all on function private.check_events(uuid[]) from public, anon, authenticated;
revoke all on function private.open_invite_for_me() from public, anon, authenticated;

revoke all on function public.set_event_staff(uuid, uuid[], text[]) from public, anon;
revoke all on function public.create_staff_invite(text, public.staff_role, uuid[], text[]) from public, anon;
revoke all on function public.revoke_staff_invite(uuid) from public, anon;
revoke all on function public.my_staff_invite() from public, anon;
revoke all on function public.accept_staff_invite() from public, anon;
revoke all on function public.log_authenticator_reset(uuid) from public, anon;
revoke all on function public.admin_event_summaries() from public, anon;
revoke all on function public.staff_directory() from public, anon;

grant execute on function public.set_event_staff(uuid, uuid[], text[]) to authenticated;
grant execute on function public.create_staff_invite(text, public.staff_role, uuid[], text[]) to authenticated;
grant execute on function public.revoke_staff_invite(uuid) to authenticated;
grant execute on function public.my_staff_invite() to authenticated;
grant execute on function public.accept_staff_invite() to authenticated;
grant execute on function public.log_authenticator_reset(uuid) to authenticated;
grant execute on function public.admin_event_summaries() to authenticated;
grant execute on function public.staff_directory() to authenticated;

-- Event staff may now update stations (super admins, through RLS).
grant update (stations) on public.event_staff to authenticated;
create policy event_staff_update on public.event_staff for update to authenticated
  using ((select public.is_super_admin())) with check ((select public.is_super_admin()));
