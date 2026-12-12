-- Slice 4: add-ons (catering, beds, transport, badges).
--
-- Decisions (12 Dec 2026):
--   D10 Badge roles: organisers set each confirmed person's role; colours follow it.
--   D11 No badge printed tracking.
--   D12 Badges carry name, role, church and barcode under a role-coloured event band.
--   D13 Three event seat switches that pick_seat respects (all on by default).
--   D14 Organisers may invite a conductor limited to one bus of their event.
--
-- Meal, accommodation and bus tables already exist (migrations 11 and 14) and
-- are written directly under RLS. This migration adds the badge role, the seat
-- switches, a guard on deleting buses with passengers, the conductor invite
-- and one read helper per screen.

-- ---------------------------------------------------------------------------
-- 1. Badge role (D10)
-- ---------------------------------------------------------------------------
create type public.badge_role as enum ('attendee', 'leader', 'volunteer', 'speaker');

alter table public.registrations
  add column badge_role public.badge_role not null default 'attendee';

create or replace function public.set_badge_role(p_registration_id uuid, p_role public.badge_role)
returns public.registrations
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_reg public.registrations;
begin
  perform private.require_user();
  select * into v_reg from public.registrations r where r.id = p_registration_id for update;
  if not found or not public.can_manage_event(v_reg.event_id) then
    raise exception 'REGISTRATION_NOT_FOUND' using errcode = 'P0002', detail = 'Registration not found.';
  end if;
  if p_role is null then
    raise exception 'INVALID_INPUT' using errcode = '22023', detail = 'Choose a role.';
  end if;
  if v_reg.badge_role = p_role then
    return v_reg;
  end if;

  update public.registrations set badge_role = p_role where id = v_reg.id returning * into v_reg;
  perform private.audit('registration.badge_role_changed', v_reg.event_id, 'registration', v_reg.id,
    jsonb_build_object('role', p_role));
  return v_reg;
end;
$$;

-- ---------------------------------------------------------------------------
-- 2. Seat switches (D13). Super admins write them directly (events RLS);
--    managers through update_event_settings.
-- ---------------------------------------------------------------------------
alter table public.events
  add column seat_self_pick          boolean not null default true,
  add column seat_holds_on           boolean not null default true,
  add column seat_changes_staff_only boolean not null default true;

grant insert (seat_self_pick, seat_holds_on, seat_changes_staff_only) on public.events to authenticated;
grant update (seat_self_pick, seat_holds_on, seat_changes_staff_only) on public.events to authenticated;

create or replace function public.update_event_settings(p_event_id uuid, p_changes jsonb)
returns public.events
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_allowed text[] := array['title', 'description', 'venue', 'starts_at', 'ends_at', 'capacity',
                            'registration_closes_at', 'add_ons_close_at', 'cover_path', 'logo_path',
                            'allow_walk_ins', 'reminder_hours',
                            'seat_self_pick', 'seat_holds_on', 'seat_changes_staff_only'];
  v_refused text[];
  v_event   public.events;
  v_new     public.events;
begin
  perform private.require_user();
  select * into v_event from public.events e where e.id = p_event_id for update;
  if not found or not public.can_manage_event(p_event_id) then
    raise exception 'EVENT_NOT_FOUND' using errcode = 'P0002', detail = 'Event not found.';
  end if;
  if p_changes is null or jsonb_typeof(p_changes) <> 'object' then
    raise exception 'INVALID_INPUT' using errcode = '22023', detail = 'Changes must be an object.';
  end if;

  select array_agg(k order by k) into v_refused
  from jsonb_object_keys(p_changes) k
  where not (k = any (v_allowed));
  if v_refused is not null then
    raise exception 'FORBIDDEN' using errcode = '42501',
      detail = format('Only an admin can change %s.', array_to_string(v_refused, ', '));
  end if;

  perform private.require_phase(p_event_id,
    array['draft', 'registration_open', 'registration_closed', 'add_ons_closed']::public.event_phase[],
    'Changing settings');

  v_new := jsonb_populate_record(v_event, p_changes);

  update public.events set
    title                   = v_new.title,
    description             = v_new.description,
    venue                   = v_new.venue,
    starts_at               = v_new.starts_at,
    ends_at                 = v_new.ends_at,
    capacity                = v_new.capacity,
    registration_closes_at  = v_new.registration_closes_at,
    add_ons_close_at        = v_new.add_ons_close_at,
    cover_path              = v_new.cover_path,
    logo_path               = v_new.logo_path,
    allow_walk_ins          = v_new.allow_walk_ins,
    reminder_hours          = v_new.reminder_hours,
    seat_self_pick          = coalesce(v_new.seat_self_pick, v_event.seat_self_pick),
    seat_holds_on           = coalesce(v_new.seat_holds_on, v_event.seat_holds_on),
    seat_changes_staff_only = coalesce(v_new.seat_changes_staff_only, v_event.seat_changes_staff_only)
  where id = p_event_id
  returning * into v_event;

  return v_event;
end;
$$;

-- pick_seat: same signature; now follows the event's seat switches.
create or replace function public.pick_seat(p_registration_id uuid, p_bus_id uuid, p_seat_number integer)
returns public.seat_assignments
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid   uuid := private.require_user();
  v_reg   public.registrations;
  v_event public.events;
  v_bus   public.buses;
  v_old   public.seat_assignments;
  v_sa    public.seat_assignments;
begin
  select * into v_reg from public.registrations r where r.id = p_registration_id for update;
  if not found or v_reg.user_id <> v_uid then
    raise exception 'REGISTRATION_NOT_FOUND' using errcode = 'P0002', detail = 'Registration not found.';
  end if;
  if v_reg.status <> 'confirmed' then
    raise exception 'INVALID_STATUS' using detail = 'Seats can be picked once your registration is confirmed.';
  end if;
  perform private.require_phase(v_reg.event_id,
    array['registration_open', 'registration_closed']::public.event_phase[], 'Picking a seat');
  if not v_reg.wants_bus then
    raise exception 'BUS_NOT_BOOKED' using detail = 'Add the bus to your registration first.';
  end if;

  select * into v_event from public.events e where e.id = v_reg.event_id;
  if not v_event.seat_self_pick then
    raise exception 'SEAT_PICKING_OFF' using detail = 'Your organiser will give you a seat.';
  end if;

  select * into v_old from public.seat_assignments where registration_id = v_reg.id;
  if found then
    if v_event.seat_changes_staff_only then
      raise exception 'SEAT_ALREADY_CHOSEN' using detail = 'You already have a seat. Ask an organiser to move you.';
    end if;
    if v_event.add_ons_close_at is not null and v_event.add_ons_close_at <= now() then
      raise exception 'ADD_ONS_CLOSED' using detail = 'Seat changes for this event have closed.';
    end if;
    if v_old.bus_id = p_bus_id and v_old.seat_number = p_seat_number then
      return v_old;
    end if;
  end if;

  select * into v_bus from public.buses b where b.id = p_bus_id and b.event_id = v_reg.event_id;
  if not found then
    raise exception 'BUS_NOT_FOUND' using errcode = 'P0002', detail = 'Bus not found.';
  end if;
  if p_seat_number is null or p_seat_number < 1 or p_seat_number > v_bus.seat_count then
    raise exception 'SEAT_NOT_FOUND' using errcode = 'P0002', detail = 'That seat does not exist on this bus.';
  end if;
  if v_event.seat_holds_on and exists (
       select 1 from public.bus_held_seats h where h.bus_id = p_bus_id and h.seat_number = p_seat_number) then
    raise exception 'SEAT_HELD' using detail = 'That seat is reserved. Please pick another.';
  end if;

  if v_old.registration_id is not null then
    delete from public.seat_assignments where registration_id = v_reg.id;
  end if;

  begin
    insert into public.seat_assignments (bus_id, seat_number, registration_id, assigned_by)
    values (p_bus_id, p_seat_number, v_reg.id, v_uid)
    returning * into v_sa;
  exception when unique_violation then
    raise exception 'SEAT_TAKEN' using detail = 'That seat has just been taken. Please pick another.';
  end;

  if v_old.registration_id is null then
    perform private.audit('seat.picked', v_reg.event_id, 'registration', v_reg.id,
      jsonb_build_object('bus', v_bus.name, 'seat', p_seat_number));
  else
    perform private.audit('seat.changed', v_reg.event_id, 'registration', v_reg.id,
      jsonb_build_object('from', jsonb_build_object('bus_id', v_old.bus_id, 'seat', v_old.seat_number),
                         'to', jsonb_build_object('bus', v_bus.name, 'seat', p_seat_number)));
  end if;
  return v_sa;
end;
$$;

-- bus_seat_map: same signature; with holds off, attendees see held seats as free.
create or replace function public.bus_seat_map(p_bus_id uuid)
returns table (seat_number integer, state text)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_bus   public.buses;
  v_staff boolean;
  v_holds boolean;
begin
  perform private.require_user();
  select * into v_bus from public.buses b where b.id = p_bus_id;
  if not found then
    raise exception 'BUS_NOT_FOUND' using errcode = 'P0002', detail = 'Bus not found.';
  end if;
  v_staff := public.can_scan_event(v_bus.event_id);
  if not (v_staff or exists (select 1 from public.registrations r
                             where r.event_id = v_bus.event_id and r.user_id = auth.uid()
                               and r.status = 'confirmed')) then
    raise exception 'BUS_NOT_FOUND' using errcode = 'P0002', detail = 'Bus not found.';
  end if;
  select e.seat_holds_on into v_holds from public.events e where e.id = v_bus.event_id;

  return query
  select n,
         case
           when sa.registration_id is not null and r.user_id = auth.uid() then 'mine'
           when sa.registration_id is not null then 'taken'
           when h.seat_number is not null and (v_holds or v_staff) then 'held'
           else 'free'
         end
  from generate_series(1, v_bus.seat_count) n
  left join public.seat_assignments sa on sa.bus_id = v_bus.id and sa.seat_number = n
  left join public.registrations r on r.id = sa.registration_id
  left join public.bus_held_seats h on h.bus_id = v_bus.id and h.seat_number = n
  order by n;
end;
$$;

-- ---------------------------------------------------------------------------
-- 3. A bus with passengers can't be deleted (it would drop their seats).
--    Deleting the whole event still cascades.
-- ---------------------------------------------------------------------------
create or replace function private.guard_bus_delete()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (select 1 from public.events e where e.id = old.event_id)
     and exists (select 1 from public.seat_assignments sa where sa.bus_id = old.id) then
    raise exception 'BUS_HAS_PASSENGERS' using errcode = '23503',
      detail = 'Move or unassign everyone on this bus first.';
  end if;
  return old;
end;
$$;

create trigger buses_guard_delete
  before delete on public.buses
  for each row execute function private.guard_bus_delete();

-- ---------------------------------------------------------------------------
-- 4. Conductor invite (D14). Managers of the bus's event invite a volunteer
--    whose only station is that bus. Same invite table and token scheme as
--    create_staff_invite; an existing volunteer gets the station added.
-- ---------------------------------------------------------------------------
create or replace function public.invite_conductor(p_bus_id uuid, p_email text)
returns table (invite_id uuid, email text, expires_at timestamptz, has_account boolean, token text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_email   text := lower(btrim(coalesce(p_email, '')));
  v_bus     public.buses;
  v_station text;
  v_profile public.profiles;
  v_open    public.staff_invites;
  v_invite  public.staff_invites;
  v_events  uuid[];
  v_stations text[];
  v_token   text := encode(extensions.gen_random_bytes(24), 'hex');
begin
  perform private.require_user();
  select * into v_bus from public.buses b where b.id = p_bus_id;
  if not found or not public.can_manage_event(v_bus.event_id) then
    raise exception 'BUS_NOT_FOUND' using errcode = 'P0002', detail = 'Bus not found.';
  end if;
  if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    raise exception 'INVALID_EMAIL' using errcode = '22023', detail = 'Enter a valid email address.';
  end if;
  v_station := 'board:' || v_bus.id;

  select * into v_profile from public.profiles p where p.email = v_email;
  if found and v_profile.staff_role in ('organiser', 'super_admin') then
    raise exception 'ALREADY_STAFF' using errcode = '23505',
      detail = format('%s already has a staff account. Assign them from Organisers.', v_email);
  end if;

  -- An existing volunteer: add this bus to their stations for the event.
  if found and v_profile.staff_role = 'checkin' then
    insert into public.event_staff (event_id, profile_id, stations)
    values (v_bus.event_id, v_profile.id, array[v_station])
    on conflict (event_id, profile_id) do update
      set stations = case
        when v_station = any (public.event_staff.stations) or 'board:*' = any (public.event_staff.stations)
          then public.event_staff.stations
        else public.event_staff.stations || v_station end;
    perform private.audit('staff.conductor_added', v_bus.event_id, 'profile', v_profile.id,
      jsonb_build_object('email', v_email, 'bus_id', v_bus.id, 'bus', v_bus.name));
    return query select null::uuid, v_email, null::timestamptz, true, null::text;
    return;
  end if;

  -- An open invite: a staff invite can't be widened from here; a volunteer
  -- invite is replaced by one that also covers this bus.
  select * into v_open from public.staff_invites si
  where si.email = v_email and si.accepted_at is null and si.revoked_at is null
    and si.expires_at > now()
  order by si.created_at desc limit 1;
  if found and v_open.staff_role <> 'checkin' then
    raise exception 'ALREADY_STAFF' using errcode = '23505',
      detail = format('%s already has an open staff invite. Assign them from Organisers.', v_email);
  end if;

  v_events := array[v_bus.event_id];
  v_stations := array[v_station];
  if v_open.id is not null then
    v_events := (select array_agg(distinct x) from unnest(v_open.event_ids || v_events) x);
    v_stations := (select array_agg(distinct x) from unnest(v_open.stations || v_stations) x);
  end if;

  update public.staff_invites si set revoked_at = now()
  where si.email = v_email and si.accepted_at is null and si.revoked_at is null;

  insert into public.staff_invites (email, staff_role, event_ids, stations, invited_by, token_hash)
  values (v_email, 'checkin', v_events, v_stations, auth.uid(),
          encode(extensions.digest(v_token, 'sha256'), 'hex'))
  returning * into v_invite;

  perform private.audit('staff.invited', v_bus.event_id, 'staff_invite', v_invite.id,
    jsonb_build_object('email', v_email, 'role', 'checkin', 'event_ids', to_jsonb(v_events),
                       'stations', to_jsonb(v_stations), 'bus_id', v_bus.id));

  return query select v_invite.id, v_invite.email, v_invite.expires_at,
                      exists (select 1 from auth.users u where lower(u.email) = v_email), v_token;
end;
$$;

-- ---------------------------------------------------------------------------
-- 5. Read helpers, one per screen. Managers only. Confirmed registrations
--    only, unless said otherwise.
-- ---------------------------------------------------------------------------
create or replace function private.require_manager(p_event_id uuid)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.require_user();
  if not public.can_manage_event(p_event_id) then
    raise exception 'EVENT_NOT_FOUND' using errcode = 'P0002', detail = 'Event not found.';
  end if;
end;
$$;

-- Catering: tiles, headcount per slot (with dietary split), packages sold,
-- dietary totals per person. Not audited (meal_headcounts, the export, is).
create or replace function public.catering_summary(p_event_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_result jsonb;
begin
  perform private.require_manager(p_event_id);

  with eaters as (
    select r.id, r.meal_package_id
    from public.registrations r
    where r.event_id = p_event_id and r.status = 'confirmed'
      and exists (select 1 from public.meal_package_slots ps where ps.package_id = r.meal_package_id)
  ), diet as (
    select a.registration_id, x.v as value
    from public.answers a
    join public.event_questions q on q.id = a.question_id and q.is_dietary and q.event_id = p_event_id
    cross join lateral (
      select e #>> '{}' as v
      from jsonb_array_elements(case when jsonb_typeof(a.value) = 'array' then a.value
                                     else jsonb_build_array(a.value) end) e
    ) x
  ), slots as (
    select s.id, s.day, s.meal,
           (select count(*) from eaters e
            join public.meal_package_slots ps on ps.package_id = e.meal_package_id and ps.meal_slot_id = s.id)::integer
             as headcount,
           coalesce((select jsonb_object_agg(t.value, t.n) from (
                       select d.value, count(*) n
                       from eaters e
                       join public.meal_package_slots ps on ps.package_id = e.meal_package_id and ps.meal_slot_id = s.id
                       join diet d on d.registration_id = e.id
                       group by d.value) t), '{}'::jsonb) as dietary
    from public.meal_slots s
    where s.event_id = p_event_id
  )
  select jsonb_build_object(
    'eating', (select count(*) from eaters),
    'meals_to_serve', coalesce((select sum(headcount) from slots), 0),
    'meal_income', coalesce((select sum(r.meals_paid) from public.registrations r
                             where r.event_id = p_event_id and r.status = 'confirmed'), 0),
    'upgrades_waiting', (select count(*) from public.payments p
                         join public.registrations r on r.id = p.registration_id
                         where r.event_id = p_event_id and p.kind = 'meals' and p.status = 'pop_submitted'),
    'slots', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'day', day, 'meal', meal,
                                                           'headcount', headcount, 'dietary', dietary)
                                        order by day, meal) from slots), '[]'::jsonb),
    'packages', coalesce((select jsonb_agg(jsonb_build_object(
                            'id', mp.id, 'name', mp.name, 'price', mp.price,
                            'marker', public.meal_package_marker(mp.id),
                            'meals', (select count(*) from public.meal_package_slots ps where ps.package_id = mp.id),
                            'sold', (select count(*) from public.registrations r
                                     where r.meal_package_id = mp.id and r.status = 'confirmed'))
                          order by mp.sort_order, mp.name)
                          from public.meal_packages mp where mp.event_id = p_event_id), '[]'::jsonb),
    'dietary_question', (select jsonb_build_object('id', q.id, 'label', q.label, 'options', q.options)
                         from public.event_questions q
                         where q.event_id = p_event_id and q.is_dietary
                         order by q.sort_order limit 1),
    'dietary', coalesce((select jsonb_object_agg(t.value, t.n) from (
                           select d.value, count(distinct d.registration_id) n
                           from diet d join eaters e on e.id = d.registration_id
                           group by d.value) t), '{}'::jsonb)
  ) into v_result;
  return v_result;
end;
$$;

-- Accommodation: options booked against capacity, blocks filled, beds waiting.
-- "Booked" counts active registrations and open upgrade payments, as capacity does.
create or replace function public.accommodation_summary(p_event_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_result jsonb;
begin
  perform private.require_manager(p_event_id);

  select jsonb_build_object(
    'options', coalesce((select jsonb_agg(jsonb_build_object(
                  'id', o.id, 'name', o.name, 'price', o.price, 'capacity', o.capacity,
                  'gender_rule', o.gender_rule, 'sort_order', o.sort_order,
                  'booked', private.accommodation_taken(o.id),
                  'confirmed', (select count(*) from public.registrations r
                                where r.accommodation_option_id = o.id and r.status = 'confirmed'),
                  'beds', (select coalesce(sum(b.capacity), 0) from public.accommodation_blocks b where b.option_id = o.id))
                order by o.sort_order, o.name)
                from public.accommodation_options o where o.event_id = p_event_id), '[]'::jsonb),
    'blocks', coalesce((select jsonb_agg(jsonb_build_object(
                  'id', b.id, 'option_id', b.option_id, 'name', b.name, 'capacity', b.capacity,
                  'gender', b.gender, 'sort_order', b.sort_order,
                  'assigned', (select count(*) from public.bed_assignments ba where ba.block_id = b.id))
                order by o.sort_order, b.sort_order, b.name)
                from public.accommodation_blocks b
                join public.accommodation_options o on o.id = b.option_id
                where o.event_id = p_event_id), '[]'::jsonb),
    'waiting', (select count(*) from public.registrations r
                join public.accommodation_options o on o.id = r.accommodation_option_id
                where r.event_id = p_event_id and r.status = 'confirmed'
                  and exists (select 1 from public.accommodation_blocks b where b.option_id = o.id)
                  and not exists (select 1 from public.bed_assignments ba where ba.registration_id = r.id))
  ) into v_result;
  return v_result;
end;
$$;

-- Beds in one block with who is in them (for the block sheet and Assign dialog).
create or replace function public.block_beds(p_block_id uuid)
returns table (bed_number integer, registration_id uuid, reg_number text, full_name text, gender public.gender)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_block public.accommodation_blocks;
  v_event uuid;
begin
  select b.* into v_block from public.accommodation_blocks b where b.id = p_block_id;
  if not found then
    raise exception 'BLOCK_NOT_FOUND' using errcode = 'P0002', detail = 'Room not found.';
  end if;
  select o.event_id into v_event from public.accommodation_options o where o.id = v_block.option_id;
  perform private.require_manager(v_event);

  return query
  select n, r.id, public.reg_code(r.reg_number), r.full_name, r.gender
  from generate_series(1, v_block.capacity) n
  left join public.bed_assignments ba on ba.block_id = v_block.id and ba.bed_number = n
  left join public.registrations r on r.id = ba.registration_id
  order by n;
end;
$$;

-- Transport: per bus, seats taken, held and free, plus riders without a seat.
create or replace function public.transport_summary(p_event_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_result jsonb;
begin
  perform private.require_manager(p_event_id);

  select jsonb_build_object(
    'buses', coalesce((select jsonb_agg(jsonb_build_object(
                'id', b.id, 'name', b.name, 'plate', b.plate, 'rows', b.rows,
                'seats_left', b.seats_left, 'seats_right', b.seats_right, 'seat_count', b.seat_count,
                'departs_at', b.departs_at, 'pickup_point', b.pickup_point,
                'conductor_name', b.conductor_name, 'conductor_phone', b.conductor_phone,
                'taken', t.taken, 'held', t.held,
                'free', b.seat_count - t.taken - t.held)
              order by b.name)
              from public.buses b
              cross join lateral (
                select (select count(*) from public.seat_assignments sa where sa.bus_id = b.id)::integer as taken,
                       (select count(*) from public.bus_held_seats h
                        where h.bus_id = b.id
                          and not exists (select 1 from public.seat_assignments sa
                                          where sa.bus_id = b.id and sa.seat_number = h.seat_number))::integer as held
              ) t
              where b.event_id = p_event_id), '[]'::jsonb),
    'riders', (select count(*) from public.registrations r
               where r.event_id = p_event_id and r.status = 'confirmed' and r.wants_bus),
    'without_seat', coalesce((select jsonb_agg(jsonb_build_object(
                       'registration_id', r.id, 'reg_number', public.reg_code(r.reg_number),
                       'full_name', r.full_name, 'whatsapp', r.whatsapp, 'confirmed_at', r.confirmed_at)
                     order by r.confirmed_at, r.reg_number)
                     from public.registrations r
                     where r.event_id = p_event_id and r.status = 'confirmed' and r.wants_bus
                       and not exists (select 1 from public.seat_assignments sa where sa.registration_id = r.id)),
                    '[]'::jsonb)
  ) into v_result;
  return v_result;
end;
$$;

-- Badges: confirmed registrations with what the badge shows (D12).
create or replace function public.badge_list(p_event_id uuid)
returns table (registration_id uuid, reg_number text, full_name text, home_church text,
               badge_role public.badge_role, ticket_token text)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  perform private.require_manager(p_event_id);
  return query
  select r.id, public.reg_code(r.reg_number), r.full_name, r.home_church, r.badge_role, r.ticket_token
  from public.registrations r
  where r.event_id = p_event_id and r.status = 'confirmed'
  order by r.full_name, r.reg_number;
end;
$$;

-- ---------------------------------------------------------------------------
-- 6. Grants
-- ---------------------------------------------------------------------------
revoke all on function private.guard_bus_delete() from public, anon, authenticated;
revoke all on function private.require_manager(uuid) from public, anon, authenticated;

revoke all on function public.set_badge_role(uuid, public.badge_role) from public, anon;
revoke all on function public.invite_conductor(uuid, text) from public, anon;
revoke all on function public.catering_summary(uuid) from public, anon;
revoke all on function public.accommodation_summary(uuid) from public, anon;
revoke all on function public.block_beds(uuid) from public, anon;
revoke all on function public.transport_summary(uuid) from public, anon;
revoke all on function public.badge_list(uuid) from public, anon;

grant execute on function public.set_badge_role(uuid, public.badge_role) to authenticated;
grant execute on function public.invite_conductor(uuid, text) to authenticated;
grant execute on function public.catering_summary(uuid) to authenticated;
grant execute on function public.accommodation_summary(uuid) to authenticated;
grant execute on function public.block_beds(uuid) to authenticated;
grant execute on function public.transport_summary(uuid) to authenticated;
grant execute on function public.badge_list(uuid) to authenticated;
