-- Slice 5: event day (docs/handoff/05-event-day.md).
--
--   1. Stations are enforced: a volunteer scans only at the stations in
--      event_staff.stations (scan, sync_scans, scanner_heartbeat, snapshot).
--   2. The offline copy follows the station; a bus copy (p_bus_id) carries the
--      passengers' phones for the roll call.
--   3. "Bus is leaving" (D17): bus_departed marks who wasn't on board as
--      missed and emails the organisers (message_queue rows for staff).
--   4. A proof is required at the help desk (D18): help_desk_take_payment and
--      help_desk_walk_in take the path of a photo under pop/desk/{event_id}/.
--   5. Read helpers: event_day_overview additions, still_to_arrive,
--      my_scan_stations, transport_summary additions.

-- ---------------------------------------------------------------------------
-- 1. Stations
-- ---------------------------------------------------------------------------

-- Super admins and the event's organisers may scan anything. A volunteer
-- needs the station: 'gate', 'meal', 'board:*' or 'board:<bus_id>'. A board
-- check without a bus (heartbeat) passes with any board station.
create or replace function private.can_scan_station(p_event_id uuid, p_kind public.scan_kind, p_bus_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.can_manage_event(p_event_id)
      or (public.can_scan_event(p_event_id) and exists (
            select 1 from public.event_staff es
            where es.event_id = p_event_id and es.profile_id = auth.uid()
              and case p_kind
                    when 'gate' then 'gate' = any (es.stations)
                    when 'meal' then 'meal' = any (es.stations)
                    when 'board' then
                      'board:*' = any (es.stations)
                      or (p_bus_id is not null and ('board:' || p_bus_id::text) = any (es.stations))
                      or (p_bus_id is null and exists (select 1 from unnest(es.stations) s where s like 'board:%'))
                    else false
                  end));
$$;

create or replace function private.require_station(p_event_id uuid, p_kind public.scan_kind, p_bus_id uuid)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not private.can_scan_station(p_event_id, p_kind, p_bus_id) then
    raise exception 'STATION_NOT_ALLOWED' using errcode = '42501',
      detail = 'You aren''t set up for this station. Ask an organiser.';
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- 3a. Bus departure columns (used by apply_scan below)
-- ---------------------------------------------------------------------------
alter table public.buses
  add column departed_at timestamptz,
  add column departed_by uuid references public.profiles (id) on delete set null;

alter table public.seat_assignments
  add column missed_at timestamptz;

-- apply_scan: unchanged, except that boarding clears missed_at (someone
-- picked up on the way after the bus left).
create or replace function private.apply_scan(
  p_scan_id      uuid,
  p_event_id     uuid,
  p_kind         public.scan_kind,
  p_token        text,
  p_scanned_at   timestamptz,
  p_scanner_id   text,
  p_meal_slot_id uuid,
  p_bus_id       uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_token   text := upper(btrim(coalesce(p_token, '')));
  v_reg     public.registrations;
  v_result  text;
  v_extra   jsonb := '{}'::jsonb;
  v_prev_at timestamptz;
  v_prev_by text;
  v_sa      public.seat_assignments;
  v_resp    jsonb;
begin
  -- Same scan uploaded again: return what it got the first time.
  select s.response into v_resp from public.scans s where s.id = p_scan_id and s.event_id = p_event_id;
  if found then
    return v_resp || jsonb_build_object('duplicate_upload', true);
  end if;
  if exists (select 1 from public.scans s where s.id = p_scan_id) then
    raise exception 'INVALID_PAYLOAD' using detail = 'That scan id belongs to another event.';
  end if;

  if nullif(btrim(p_scanner_id), '') is null then
    raise exception 'SCANNER_ID_REQUIRED' using detail = 'Each scan needs the scanning device''s id.';
  end if;
  if p_kind = 'meal' and not exists (
    select 1 from public.meal_slots s where s.id = p_meal_slot_id and s.event_id = p_event_id) then
    raise exception 'INVALID_MEAL_SLOT' using detail = 'Pick a meal of this event before scanning.';
  end if;
  if p_kind = 'board' and not exists (
    select 1 from public.buses b where b.id = p_bus_id and b.event_id = p_event_id) then
    raise exception 'INVALID_BUS' using detail = 'Pick a bus of this event before scanning.';
  end if;

  select * into v_reg from public.registrations r
  where r.event_id = p_event_id and r.ticket_token = v_token
  for update;

  if not found then
    v_result := 'not_found';
  elsif v_reg.status = 'cancelled' then
    v_result := 'cancelled';
  elsif v_reg.status <> 'confirmed' then
    v_result := 'not_paid';

  elsif p_kind = 'gate' then
    select g.scanned_at, g.scanner_id into v_prev_at, v_prev_by
    from public.gate_checkins g where g.registration_id = v_reg.id;
    if v_prev_at is not null and v_prev_at <= p_scanned_at then
      v_result := 'already_checked_in';
      v_extra := jsonb_build_object('first_scanned_at', v_prev_at, 'first_scanner_id', v_prev_by);
    else
      insert into public.gate_checkins (registration_id, scanned_at, scanner_id, staff_id)
      values (v_reg.id, p_scanned_at, p_scanner_id, auth.uid())
      on conflict (registration_id) do update
        set scanned_at = excluded.scanned_at, scanner_id = excluded.scanner_id, staff_id = excluded.staff_id;
      v_result := 'valid';
    end if;

  elsif p_kind = 'meal' then
    if v_reg.meal_package_id is null
       or not exists (select 1 from public.meal_package_slots ps where ps.package_id = v_reg.meal_package_id) then
      v_result := 'no_meals';
    elsif not exists (select 1 from public.meal_package_slots ps
                      where ps.package_id = v_reg.meal_package_id and ps.meal_slot_id = p_meal_slot_id) then
      v_result := 'not_in_package';
    else
      select m.served_at, m.scanner_id into v_prev_at, v_prev_by
      from public.meal_servings m where m.registration_id = v_reg.id and m.meal_slot_id = p_meal_slot_id;
      if v_prev_at is not null and v_prev_at <= p_scanned_at then
        v_result := 'already_served';
        v_extra := jsonb_build_object('first_scanned_at', v_prev_at, 'first_scanner_id', v_prev_by);
      else
        insert into public.meal_servings (registration_id, meal_slot_id, served_at, scanner_id, staff_id)
        values (v_reg.id, p_meal_slot_id, p_scanned_at, p_scanner_id, auth.uid())
        on conflict (registration_id, meal_slot_id) do update
          set served_at = excluded.served_at, scanner_id = excluded.scanner_id, staff_id = excluded.staff_id;
        v_result := 'included';
      end if;
    end if;

  else -- board
    select * into v_sa from public.seat_assignments sa where sa.registration_id = v_reg.id;
    if v_sa.bus_id is null then
      v_result := 'no_seat';
    elsif v_sa.bus_id <> p_bus_id then
      v_result := 'wrong_bus';
      v_extra := jsonb_build_object('bus', (select name from public.buses where id = v_sa.bus_id),
                                    'seat', v_sa.seat_number);
    elsif v_sa.boarded_at is not null and v_sa.boarded_at <= p_scanned_at then
      v_result := 'already_boarded';
      v_extra := jsonb_build_object('first_scanned_at', v_sa.boarded_at, 'first_scanner_id', v_sa.boarded_scanner,
                                    'seat', v_sa.seat_number);
    else
      update public.seat_assignments
      set boarded_at = p_scanned_at, boarded_scanner = p_scanner_id, missed_at = null
      where registration_id = v_reg.id;
      v_result := 'boarded';
      v_extra := jsonb_build_object('seat', v_sa.seat_number);
    end if;
  end if;

  -- Every response shows the name so staff can compare it with the badge.
  v_resp := jsonb_build_object(
    'scan_id', p_scan_id,
    'result', v_result,
    'kind', p_kind,
    'scanned_at', p_scanned_at,
    'reg_number', case when v_reg.id is not null then public.reg_code(v_reg.reg_number) end,
    'full_name', v_reg.full_name,
    'meal_marker', case when v_reg.meal_package_id is not null then public.meal_package_marker(v_reg.meal_package_id) end
  ) || v_extra;

  insert into public.scans (id, event_id, kind, token, registration_id, meal_slot_id, bus_id,
                            result, response, scanned_at, scanner_id, staff_id)
  values (p_scan_id, p_event_id, p_kind, v_token, v_reg.id,
          case when p_kind = 'meal' then p_meal_slot_id end,
          case when p_kind = 'board' then p_bus_id end,
          v_result, v_resp, p_scanned_at, p_scanner_id, auth.uid());

  return v_resp;
end;
$$;

-- Online scan: now checks the station.
create or replace function public.scan(
  p_event_id     uuid,
  p_kind         public.scan_kind,
  p_token        text,
  p_scanner_id   text,
  p_meal_slot_id uuid default null,
  p_bus_id       uuid default null,
  p_scan_id      uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.require_user();
  if not public.can_scan_event(p_event_id) then
    raise exception 'FORBIDDEN' using errcode = '42501', detail = 'You cannot scan for this event.';
  end if;
  perform private.require_station(p_event_id, p_kind, p_bus_id);
  perform private.require_phase(p_event_id, array['event_day']::public.event_phase[], 'Scanning');
  perform private.touch_scanner(p_event_id, p_scanner_id, p_kind);
  return private.apply_scan(coalesce(p_scan_id, gen_random_uuid()), p_event_id, p_kind, p_token, now(),
                            p_scanner_id, p_meal_slot_id, p_bus_id);
end;
$$;

-- Offline sync: a row for a station the person doesn't have comes back as
-- 'station_not_allowed' and is not stored; the rest of the batch goes on.
create or replace function public.sync_scans(p_event_id uuid, p_rows jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row      record;
  v_resp     jsonb;
  v_results  jsonb := '[]'::jsonb;
  v_applied  integer := 0;
  v_repeats  integer := 0;
  v_refused  integer := 0;
begin
  perform private.require_user();
  if not public.can_scan_event(p_event_id) then
    raise exception 'FORBIDDEN' using errcode = '42501', detail = 'You cannot sync scans for this event.';
  end if;
  -- Scans taken on the day may still be uploaded after the event is wrapped up.
  perform private.require_phase(p_event_id, array['event_day', 'wrapped_up']::public.event_phase[], 'Syncing scans');
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' then
    raise exception 'INVALID_PAYLOAD' using detail = 'p_rows must be a JSON array.';
  end if;

  for v_row in
    select (x ->> 'id')::uuid                         as id,
           (x ->> 'kind')::public.scan_kind           as kind,
           x ->> 'token'                              as token,
           -- A device clock in the future is clamped to now.
           least(coalesce((x ->> 'scanned_at')::timestamptz, now()), now()) as scanned_at,
           x ->> 'scanner_id'                         as scanner_id,
           nullif(x ->> 'meal_slot_id', '')::uuid     as meal_slot_id,
           nullif(x ->> 'bus_id', '')::uuid           as bus_id
    from jsonb_array_elements(p_rows) x
    order by 4, 1
  loop
    if v_row.id is null then
      raise exception 'INVALID_PAYLOAD' using detail = 'Every scan needs an id generated on the device.';
    end if;
    if not private.can_scan_station(p_event_id, v_row.kind, v_row.bus_id) then
      v_refused := v_refused + 1;
      v_results := v_results || jsonb_build_object('scan_id', v_row.id, 'result', 'station_not_allowed',
                                                    'kind', v_row.kind, 'scanned_at', v_row.scanned_at);
      continue;
    end if;
    v_resp := private.apply_scan(v_row.id, p_event_id, v_row.kind, v_row.token, v_row.scanned_at,
                                 v_row.scanner_id, v_row.meal_slot_id, v_row.bus_id);
    if coalesce((v_resp ->> 'duplicate_upload')::boolean, false) then
      v_repeats := v_repeats + 1;
    else
      v_applied := v_applied + 1;
    end if;
    v_results := v_results || v_resp;
  end loop;

  perform private.touch_scanner(p_event_id, d.scanner_id, null, 0, true)
  from (select distinct x ->> 'scanner_id' as scanner_id from jsonb_array_elements(p_rows) x) d;

  return jsonb_build_object('applied', v_applied, 'already_uploaded', v_repeats, 'refused', v_refused,
                            'results', v_results);
end;
$$;

create or replace function public.scanner_heartbeat(
  p_event_id uuid, p_scanner_id text, p_station public.scan_kind, p_pending_scans integer default 0)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.require_user();
  if not public.can_scan_event(p_event_id) then
    raise exception 'FORBIDDEN' using errcode = '42501', detail = 'You cannot scan for this event.';
  end if;
  if p_station is not null then
    perform private.require_station(p_event_id, p_station, null);
  end if;
  if nullif(btrim(p_scanner_id), '') is null then
    raise exception 'SCANNER_ID_REQUIRED' using detail = 'Each scanner needs a device id.';
  end if;
  perform private.touch_scanner(p_event_id, p_scanner_id, p_station, greatest(coalesce(p_pending_scans, 0), 0));
end;
$$;

-- ---------------------------------------------------------------------------
-- 2. The offline copy follows the station
-- ---------------------------------------------------------------------------
drop function public.scanner_snapshot(uuid, text, public.scan_kind);

create function public.scanner_snapshot(
  p_event_id   uuid,
  p_scanner_id text default null,
  p_station    public.scan_kind default null,
  p_bus_id     uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_snapshot jsonb;
  v_bus      public.buses;
begin
  perform private.require_user();
  if not public.can_scan_event(p_event_id) then
    raise exception 'FORBIDDEN' using errcode = '42501', detail = 'You cannot download scan data for this event.';
  end if;

  if p_station = 'board' then
    select * into v_bus from public.buses b where b.id = p_bus_id and b.event_id = p_event_id;
    if not found then
      raise exception 'INVALID_BUS' using detail = 'Pick a bus of this event.';
    end if;
    perform private.require_station(p_event_id, 'board', p_bus_id);
  elsif p_station is not null then
    perform private.require_station(p_event_id, p_station, null);
  elsif not (private.can_scan_station(p_event_id, 'gate', null)
             or private.can_scan_station(p_event_id, 'meal', null)) then
    raise exception 'STATION_NOT_ALLOWED' using errcode = '42501',
      detail = 'You aren''t set up for this station. Ask an organiser.';
  end if;

  perform private.require_phase(p_event_id, array['add_ons_closed', 'event_day']::public.event_phase[],
                                'Downloading the offline copy');
  perform private.touch_scanner(p_event_id, p_scanner_id, p_station, null, false, true);

  if p_station = 'board' then
    -- A bus copy: every ticket (so "wrong bus" and "not paid" work offline),
    -- with phones and boarding times for this bus's passengers only.
    select jsonb_build_object(
      'generated_at', now(),
      'station', 'board',
      'event', (select jsonb_build_object('id', e.id, 'title', e.title, 'starts_at', e.starts_at,
                                          'ends_at', e.ends_at, 'phase', e.phase)
                from public.events e where e.id = p_event_id),
      'bus', jsonb_build_object(
        'id', v_bus.id, 'name', v_bus.name, 'plate', v_bus.plate, 'rows', v_bus.rows,
        'seats_left', v_bus.seats_left, 'seats_right', v_bus.seats_right, 'seat_count', v_bus.seat_count,
        'departs_at', v_bus.departs_at, 'pickup_point', v_bus.pickup_point,
        'conductor_name', v_bus.conductor_name, 'departed_at', v_bus.departed_at),
      'registrations', coalesce((
        select jsonb_agg(jsonb_build_object(
          'token', r.ticket_token, 'reg_number', public.reg_code(r.reg_number), 'full_name', r.full_name,
          'status', r.status, 'bus_id', sa.bus_id, 'seat_number', sa.seat_number,
          'bus_name', b.name) order by r.reg_number)
        from public.registrations r
        left join public.seat_assignments sa on sa.registration_id = r.id
        left join public.buses b on b.id = sa.bus_id
        where r.event_id = p_event_id and r.ticket_token is not null), '[]'::jsonb),
      -- People without a ticket (unpaid, expired, cancelled before paying), so a
      -- typed REG code says "Not paid" rather than "Not found".
      'unticketed', coalesce((
        select jsonb_agg(jsonb_build_object('reg_number', public.reg_code(r.reg_number), 'full_name', r.full_name,
                                            'status', r.status) order by r.reg_number)
        from public.registrations r
        where r.event_id = p_event_id and r.ticket_token is null), '[]'::jsonb),
      'passengers', coalesce((
        select jsonb_agg(jsonb_build_object(
          'token', r.ticket_token, 'reg_number', public.reg_code(r.reg_number), 'full_name', r.full_name,
          'status', r.status, 'seat_number', sa.seat_number, 'whatsapp', r.whatsapp,
          'boarded_at', sa.boarded_at, 'boarded_scanner', sa.boarded_scanner, 'missed_at', sa.missed_at)
          order by sa.seat_number)
        from public.seat_assignments sa
        join public.registrations r on r.id = sa.registration_id
        where sa.bus_id = v_bus.id and r.status = 'confirmed'), '[]'::jsonb),
      'buses', coalesce((
        select jsonb_agg(jsonb_build_object('id', b.id, 'name', b.name) order by b.name)
        from public.buses b where b.event_id = p_event_id), '[]'::jsonb)
    ) into v_snapshot;
  else
    select jsonb_build_object(
      'generated_at', now(),
      'station', p_station,
      'event', (select jsonb_build_object('id', e.id, 'title', e.title, 'starts_at', e.starts_at,
                                          'ends_at', e.ends_at, 'phase', e.phase)
                from public.events e where e.id = p_event_id),
      -- Every registration that has (or had) a token, so cancelled tickets scan as cancelled.
      'registrations', coalesce((
        select jsonb_agg(jsonb_build_object(
          'token', r.ticket_token, 'reg_number', public.reg_code(r.reg_number), 'full_name', r.full_name,
          'status', r.status, 'meal_package_id', r.meal_package_id,
          'meal_package', mp.name,
          'meal_marker', case when r.meal_package_id is not null then public.meal_package_marker(r.meal_package_id) end,
          'bus_id', sa.bus_id, 'seat_number', sa.seat_number) order by r.reg_number)
        from public.registrations r
        left join public.seat_assignments sa on sa.registration_id = r.id
        left join public.meal_packages mp on mp.id = r.meal_package_id
        where r.event_id = p_event_id and r.ticket_token is not null), '[]'::jsonb),
      -- People without a ticket (unpaid, expired, cancelled before paying), so a
      -- typed REG code says "Not paid" rather than "Not found".
      'unticketed', coalesce((
        select jsonb_agg(jsonb_build_object('reg_number', public.reg_code(r.reg_number), 'full_name', r.full_name,
                                            'status', r.status) order by r.reg_number)
        from public.registrations r
        where r.event_id = p_event_id and r.ticket_token is null), '[]'::jsonb),
      'meal_slots', coalesce((
        select jsonb_agg(jsonb_build_object('id', s.id, 'day', s.day, 'meal', s.meal) order by s.day, s.meal)
        from public.meal_slots s where s.event_id = p_event_id), '[]'::jsonb),
      'meal_package_slots', coalesce((
        select jsonb_agg(jsonb_build_object('package_id', ps.package_id, 'meal_slot_id', ps.meal_slot_id))
        from public.meal_package_slots ps join public.meal_packages mp on mp.id = ps.package_id
        where mp.event_id = p_event_id), '[]'::jsonb),
      'buses', coalesce((
        select jsonb_agg(jsonb_build_object('id', b.id, 'name', b.name) order by b.name)
        from public.buses b where b.event_id = p_event_id), '[]'::jsonb),
      'gate_checkins', coalesce((
        select jsonb_agg(jsonb_build_object('token', r.ticket_token, 'scanned_at', g.scanned_at, 'scanner_id', g.scanner_id))
        from public.gate_checkins g join public.registrations r on r.id = g.registration_id
        where r.event_id = p_event_id), '[]'::jsonb),
      'meal_servings', coalesce((
        select jsonb_agg(jsonb_build_object('token', r.ticket_token, 'meal_slot_id', m.meal_slot_id,
                                            'served_at', m.served_at, 'scanner_id', m.scanner_id))
        from public.meal_servings m join public.registrations r on r.id = m.registration_id
        where r.event_id = p_event_id), '[]'::jsonb)
    ) into v_snapshot;
  end if;

  perform private.audit('export.scanner_snapshot', p_event_id, 'event', p_event_id,
                        jsonb_strip_nulls(jsonb_build_object('station', p_station, 'bus_id', p_bus_id,
                                                             'scanner_id', p_scanner_id)));
  return v_snapshot;
end;
$$;

-- ---------------------------------------------------------------------------
-- 3b. Messages to staff
-- ---------------------------------------------------------------------------
alter table public.message_queue
  alter column registration_id drop not null,
  add column profile_id uuid references public.profiles (id) on delete cascade,
  add column event_id   uuid references public.events (id) on delete cascade,
  add constraint message_queue_one_recipient
    check ((registration_id is null) <> (profile_id is null));

create index message_queue_profile_idx on public.message_queue (profile_id, created_at) where profile_id is not null;

drop policy message_queue_select on public.message_queue;
create policy message_queue_select on public.message_queue for select to authenticated
  using (public.can_manage_event(coalesce(private.registration_event(registration_id), event_id)));

-- Queue an email to a staff member about an event. Always sent (not an
-- attendee message with an On/Off switch).
create or replace function private.queue_staff_message(
  p_profile_id uuid,
  p_event_id   uuid,
  p_key        public.message_key,
  p_variables  jsonb default '{}'::jsonb
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_profile public.profiles;
  v_event   public.events;
begin
  select * into v_profile from public.profiles where id = p_profile_id;
  if v_profile.id is null or v_profile.email is null then
    return 0;
  end if;
  select * into v_event from public.events where id = p_event_id;

  insert into public.message_queue (profile_id, event_id, template_key, channel, variables)
  values (v_profile.id, p_event_id, p_key, 'email', jsonb_build_object(
    'first_name', split_part(btrim(coalesce(v_profile.full_name, '')), ' ', 1),
    'event',      v_event.title
  ) || coalesce(p_variables, '{}'::jsonb));
  return 1;
end;
$$;

-- The sender: staff rows take the address from their profile and the event
-- from the row. Same columns as before.
create or replace function public.claim_messages(p_limit integer default 20)
returns table (
  id uuid, registration_id uuid, template_key public.message_key, channel public.message_channel,
  variables jsonb, attempts integer, email text, subject text, body text,
  event_id uuid, event_slug text, ticket_token text
)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  return query
  with due as (
    select q.id from public.message_queue q
    where q.status = 'queued' and q.send_after <= now()
    order by q.send_after, q.created_at
    limit greatest(1, least(coalesce(p_limit, 20), 100))
    for update skip locked
  ), claimed as (
    update public.message_queue q
    set attempts = q.attempts + 1, send_after = now() + interval '5 minutes'
    from due where q.id = due.id
    returning q.*
  )
  select c.id, c.registration_id, c.template_key, c.channel, c.variables, c.attempts,
         coalesce(ap.email, sp.email), t.subject, t.body, e.id, e.slug, r.ticket_token
  from claimed c
  left join public.registrations r on r.id = c.registration_id
  join public.events e on e.id = coalesce(r.event_id, c.event_id)
  left join public.profiles ap on ap.id = r.user_id
  left join public.profiles sp on sp.id = c.profile_id
  left join lateral (
    select mt.subject, mt.body from public.message_templates mt
    where mt.key = c.template_key and mt.channel = c.channel
      and (mt.event_id = e.id or mt.event_id is null)
    order by mt.event_id nulls last
    limit 1
  ) t on true;
end;
$$;

insert into public.message_templates (event_id, key, channel, subject, body, auto_send) values
  (null, 'missed_bus', 'email', '{count} missed {bus} · {event}',
   E'Hi {first_name},\n\n{bus} has left for {event}. {count} people with a seat on it weren''t on board:\n\n{names}\n\nTheir seats stay theirs for the return trip. The list is on the Transport page, under "Missed the bus".\n\n{link}', true)
on conflict do nothing;

-- ---------------------------------------------------------------------------
-- 3c. "Bus is leaving"
-- ---------------------------------------------------------------------------
create or replace function public.bus_departed(p_bus_id uuid, p_departed_at timestamptz default now())
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_bus    public.buses;
  v_at     timestamptz := least(coalesce(p_departed_at, now()), now());
  v_missed jsonb;
  v_count  integer;
  v_names  text;
  v_staff  uuid;
  v_any    boolean := false;
begin
  perform private.require_user();
  select * into v_bus from public.buses b where b.id = p_bus_id for update;
  if not found then
    raise exception 'INVALID_BUS' using errcode = 'P0002', detail = 'Bus not found.';
  end if;
  if not public.can_scan_event(v_bus.event_id) then
    raise exception 'FORBIDDEN' using errcode = '42501', detail = 'You cannot scan for this event.';
  end if;
  perform private.require_station(v_bus.event_id, 'board', v_bus.id);
  -- A phone that was offline may send it after the event is wrapped up.
  perform private.require_phase(v_bus.event_id, array['event_day', 'wrapped_up']::public.event_phase[],
                                'Marking a bus as left');
  if v_bus.departed_at is not null then
    raise exception 'BUS_ALREADY_DEPARTED' using detail = 'This bus has already left.';
  end if;

  update public.buses set departed_at = v_at, departed_by = auth.uid() where id = v_bus.id;

  with missed as (
    update public.seat_assignments sa set missed_at = v_at
    from public.registrations r
    where sa.bus_id = v_bus.id and r.id = sa.registration_id
      and r.status = 'confirmed' and sa.boarded_at is null
    returning r.id, r.reg_number, r.full_name, r.whatsapp, sa.seat_number
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'registration_id', m.id, 'reg_number', public.reg_code(m.reg_number), 'full_name', m.full_name,
           'whatsapp', m.whatsapp, 'seat_number', m.seat_number) order by m.seat_number), '[]'::jsonb),
         count(*)::integer,
         string_agg(m.full_name || ' (' || public.reg_code(m.reg_number) || ', seat ' || m.seat_number || ')',
                    E'\n' order by m.seat_number)
  into v_missed, v_count, v_names
  from missed m;

  perform private.audit('bus.departed', v_bus.event_id, 'bus', v_bus.id,
    jsonb_build_object('bus', v_bus.name, 'departed_at', v_at, 'missed', v_count));

  if v_count > 0 then
    for v_staff in
      select p.id from public.event_staff es join public.profiles p on p.id = es.profile_id
      where es.event_id = v_bus.event_id and p.staff_role = 'organiser'
    loop
      v_any := true;
      perform private.queue_staff_message(v_staff, v_bus.event_id, 'missed_bus',
        jsonb_build_object('bus', v_bus.name, 'count', v_count, 'names', v_names));
    end loop;
    if not v_any then
      perform private.queue_staff_message(p.id, v_bus.event_id, 'missed_bus',
        jsonb_build_object('bus', v_bus.name, 'count', v_count, 'names', v_names))
      from public.profiles p where p.staff_role = 'super_admin';
    end if;
  end if;

  return jsonb_build_object('bus_id', v_bus.id, 'departed_at', v_at, 'missed_count', v_count, 'missed', v_missed);
end;
$$;

-- ---------------------------------------------------------------------------
-- 4. A proof is required at the help desk (D18)
-- ---------------------------------------------------------------------------

-- pop/desk/{event_id}/{file}: managers upload during event_day.
create or replace function private.desk_proof_event(p_name text)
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
  if array_length(v_parts, 1) <> 3 or v_parts[1] <> 'desk' or v_parts[3] = ''
     or v_parts[2] !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    return null;
  end if;
  return v_parts[2]::uuid;
end;
$$;

create or replace function private.can_upload_desk_proof(p_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.events e
    where e.id = private.desk_proof_event(p_name)
      and e.phase = 'event_day'
      and public.can_manage_event(e.id)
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
  ) or coalesce(public.can_manage_event(private.desk_proof_event(p_name)), false);
$$;

create policy pop_insert_desk on storage.objects for insert to authenticated
  with check (bucket_id = 'pop' and private.can_upload_desk_proof(name));

-- Raises PROOF_REQUIRED unless the path is an uploaded desk proof of this event.
create or replace function private.require_desk_proof(p_event_id uuid, p_storage_path text)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if p_storage_path is null
     or private.desk_proof_event(p_storage_path) is distinct from p_event_id
     or not exists (select 1 from storage.objects o where o.bucket_id = 'pop' and o.name = p_storage_path) then
    raise exception 'PROOF_REQUIRED' using detail = 'Add a photo of their proof of payment first.';
  end if;
end;
$$;

drop function public.help_desk_take_payment(uuid, text);

create function public.help_desk_take_payment(p_registration_id uuid, p_storage_path text, p_notes text default null)
returns public.registrations
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_reg     public.registrations;
  v_event   public.events;
  v_payment public.payments;
  v_option  public.accommodation_options;
begin
  select * into v_reg from public.registrations r where r.id = p_registration_id for update;
  if not found then
    raise exception 'REGISTRATION_NOT_FOUND' using errcode = 'P0002', detail = 'Registration not found.';
  end if;
  perform private.require_help_desk(v_reg.event_id);
  select * into v_event from public.events where id = v_reg.event_id for update;

  if v_reg.status not in ('awaiting_payment', 'pop_submitted', 'expired') then
    raise exception 'INVALID_STATUS' using detail = format('Nothing to pay: this registration is %s.', v_reg.status);
  end if;

  select * into v_payment from public.payments p
  where p.registration_id = v_reg.id and p.kind = 'registration'
  order by p.created_at desc limit 1
  for update;
  if not found then
    raise exception 'PAYMENT_NOT_FOUND' using errcode = 'P0002', detail = 'This registration has no payment to take.';
  end if;
  if v_payment.amount_due > 0 then
    perform private.require_desk_proof(v_reg.event_id, p_storage_path);
  end if;

  -- An expired hold gave its place back: check there is still room.
  if v_reg.status = 'expired' then
    if (select count(*) from public.registrations r
        where r.event_id = v_event.id and r.status not in ('cancelled', 'expired')) >= v_event.capacity then
      raise exception 'EVENT_FULL' using detail = 'The event is full.';
    end if;
    if v_reg.accommodation_option_id is not null then
      select * into v_option from public.accommodation_options where id = v_reg.accommodation_option_id;
      perform private.check_accommodation(v_option, v_reg.gender);
    end if;
  end if;

  update public.proofs set status = 'accepted', reviewed_by = auth.uid(), reviewed_at = now()
  where payment_id = v_payment.id and status = 'submitted';

  if p_storage_path is not null and v_payment.amount_due > 0 then
    insert into public.proofs (payment_id, storage_path, amount, status, reviewed_by, reviewed_at)
    values (v_payment.id, p_storage_path, v_payment.amount_due, 'accepted', auth.uid(), now());
  end if;

  v_payment := private.accept_payment(v_payment.id, 'help_desk');

  perform private.open_case(v_reg.event_id, v_reg.id, 'late_payment', p_notes,
    jsonb_build_object('reference', v_payment.reference, 'amount', v_payment.amount_due, 'was', v_reg.status,
                       'proof', p_storage_path), true);

  select * into v_reg from public.registrations where id = v_reg.id;
  return v_reg;
end;
$$;

drop function public.help_desk_walk_in(uuid, jsonb, jsonb, uuid, boolean, uuid, text);

create function public.help_desk_walk_in(
  p_event_id                uuid,
  p_details                 jsonb,
  p_answers                 jsonb default '{}'::jsonb,
  p_meal_package_id         uuid default null,
  p_wants_bus               boolean default false,
  p_accommodation_option_id uuid default null,
  p_storage_path            text default null,
  p_notes                   text default null
)
returns public.registrations
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_event   public.events;
  v_reg     public.registrations;
  v_payment public.payments;
begin
  perform private.require_help_desk(p_event_id);
  select * into v_event from public.events e where e.id = p_event_id for update;
  if not v_event.allow_walk_ins then
    raise exception 'WALK_INS_NOT_ALLOWED' using detail = 'This event does not take walk-in registrations.';
  end if;

  v_reg := private.create_registration(v_event, null, p_details, p_answers,
                                       p_meal_package_id, p_wants_bus, p_accommodation_option_id, true);

  select * into v_payment from public.payments where registration_id = v_reg.id and kind = 'registration';
  if found and v_payment.amount_due > 0 then
    perform private.require_desk_proof(p_event_id, p_storage_path);
    insert into public.proofs (payment_id, storage_path, amount, status, reviewed_by, reviewed_at)
    values (v_payment.id, p_storage_path, v_payment.amount_due, 'accepted', auth.uid(), now());
  end if;
  if found then
    v_payment := private.accept_payment(v_payment.id, 'help_desk');
  else
    perform private.confirm_registration(v_reg.id);
  end if;

  perform private.open_case(p_event_id, v_reg.id, 'walk_in', p_notes,
    jsonb_build_object('reg_number', public.reg_code(v_reg.reg_number), 'amount', coalesce(v_payment.amount_due, 0),
                       'proof', p_storage_path), true);

  select * into v_reg from public.registrations where id = v_reg.id;
  return v_reg;
end;
$$;

-- ---------------------------------------------------------------------------
-- 5. Read helpers
-- ---------------------------------------------------------------------------
create or replace function public.event_day_overview(p_event_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_today date := (now() at time zone 'Africa/Gaborone')::date;
begin
  perform private.require_user();
  if not public.can_manage_event(p_event_id) then
    raise exception 'FORBIDDEN' using errcode = '42501', detail = 'You cannot view this event''s live overview.';
  end if;

  return jsonb_build_object(
    'generated_at', now(),
    'phase', (select e.phase from public.events e where e.id = p_event_id),
    'confirmed', (select count(*) from public.registrations r
                  where r.event_id = p_event_id and r.status = 'confirmed'),
    'checked_in', (select count(*) from public.gate_checkins g
                   join public.registrations r on r.id = g.registration_id
                   where r.event_id = p_event_id and r.status = 'confirmed'),
    -- Today's meals: who should eat and who has been served.
    'meals_today', coalesce((
      select jsonb_agg(jsonb_build_object(
        'meal_slot_id', s.id, 'meal', s.meal,
        'headcount', (select count(*) from public.registrations r
                      join public.meal_package_slots ps on ps.package_id = r.meal_package_id and ps.meal_slot_id = s.id
                      where r.status = 'confirmed'),
        'served', (select count(*) from public.meal_servings m where m.meal_slot_id = s.id))
        order by s.meal)
      from public.meal_slots s where s.event_id = p_event_id and s.day = v_today), '[]'::jsonb),
    'beds', jsonb_build_object(
      'assigned', (select count(*) from public.bed_assignments ba
                   join public.accommodation_blocks b on b.id = ba.block_id
                   join public.accommodation_options o on o.id = b.option_id
                   where o.event_id = p_event_id),
      'occupied', (select count(*) from public.bed_assignments ba
                   join public.accommodation_blocks b on b.id = ba.block_id
                   join public.accommodation_options o on o.id = b.option_id
                   join public.gate_checkins g on g.registration_id = ba.registration_id
                   where o.event_id = p_event_id),
      'total', (select coalesce(sum(b.capacity), 0) from public.accommodation_blocks b
                join public.accommodation_options o on o.id = b.option_id
                where o.event_id = p_event_id)),
    'help_desk_open', (select count(*) from public.help_desk_cases c
                       where c.event_id = p_event_id and c.status = 'open'),
    'help_desk_resolved_today', (select count(*) from public.help_desk_cases c
                                 where c.event_id = p_event_id and c.status = 'resolved'
                                   and (c.resolved_at at time zone 'Africa/Gaborone')::date = v_today),
    'missed_bus', (select count(*) from public.seat_assignments sa
                   join public.buses b on b.id = sa.bus_id
                   where b.event_id = p_event_id and sa.missed_at is not null),
    'buses', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', b.id, 'name', b.name, 'seat_count', b.seat_count,
        'departs_at', b.departs_at, 'departed_at', b.departed_at,
        'taken', (select count(*) from public.seat_assignments sa where sa.bus_id = b.id),
        'boarded', (select count(*) from public.seat_assignments sa where sa.bus_id = b.id and sa.boarded_at is not null),
        'missed', (select count(*) from public.seat_assignments sa where sa.bus_id = b.id and sa.missed_at is not null))
        order by b.name)
      from public.buses b where b.event_id = p_event_id), '[]'::jsonb),
    -- A scanner counts as online if it was heard from in the last minute.
    'scanners', coalesce((
      select jsonb_agg(jsonb_build_object(
        'scanner_id', d.scanner_id, 'station', d.station,
        'staff', (select full_name from public.profiles p where p.id = d.staff_id),
        'online', d.last_seen_at > now() - interval '60 seconds',
        'last_seen_at', d.last_seen_at, 'last_sync_at', d.last_sync_at,
        'snapshot_at', d.snapshot_at, 'pending_scans', d.pending_scans)
        order by d.station, d.scanner_id)
      from public.scanner_devices d where d.event_id = p_event_id), '[]'::jsonb)
  );
end;
$$;

-- Active registrations not checked in yet, with how they are arriving.
create or replace function public.still_to_arrive(p_event_id uuid)
returns table (
  registration_id uuid, reg_number text, full_name text, status public.registration_status,
  whatsapp text, bus_id uuid, bus_name text, seat_number integer, boarded_at timestamptz,
  departs_at timestamptz, departed_at timestamptz, missed_at timestamptz, wants_bus boolean
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  perform private.require_manager(p_event_id, 'view the event day');
  return query
  select r.id, public.reg_code(r.reg_number), r.full_name, r.status, r.whatsapp,
         b.id, b.name, sa.seat_number, sa.boarded_at, b.departs_at, b.departed_at, sa.missed_at, r.wants_bus
  from public.registrations r
  left join public.seat_assignments sa on sa.registration_id = r.id
  left join public.buses b on b.id = sa.bus_id
  where r.event_id = p_event_id
    and r.status in ('confirmed', 'awaiting_payment', 'pop_submitted')
    and not exists (select 1 from public.gate_checkins g where g.registration_id = r.id)
  order by (r.status = 'confirmed') desc, r.full_name, r.reg_number;
end;
$$;

-- For /scan: the events the user can scan (being prepared or running) and
-- the stations they may use there.
create or replace function public.my_scan_stations()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := private.require_user();
begin
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'event_id', e.id, 'title', e.title, 'starts_at', e.starts_at, 'ends_at', e.ends_at, 'phase', e.phase,
      'manager', public.can_manage_event(e.id),
      'stations', (
        select coalesce(jsonb_agg(x.st order by x.ord, x.name), '[]'::jsonb)
        from (
          select 1 as ord, null::text as name, jsonb_build_object('station', 'gate') as st
          where private.can_scan_station(e.id, 'gate', null)
          union all
          select 2, null, jsonb_build_object('station', 'meal')
          where private.can_scan_station(e.id, 'meal', null)
          union all
          select 3, b.name, jsonb_build_object('station', 'board', 'bus_id', b.id, 'name', b.name,
                                               'departs_at', b.departs_at, 'departed_at', b.departed_at)
          from public.buses b
          where b.event_id = e.id and private.can_scan_station(e.id, 'board', b.id)
        ) x))
      order by e.starts_at)
    from public.events e
    where e.phase in ('add_ons_closed', 'event_day')
      and public.can_scan_event(e.id)), '[]'::jsonb);
end;
$$;

-- Transport during event day: boarding and departures, and who missed a bus.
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
                'free', b.seat_count - t.taken - t.held,
                'boarded', t.boarded, 'departed_at', b.departed_at)
              order by b.name)
              from public.buses b
              cross join lateral (
                select (select count(*) from public.seat_assignments sa where sa.bus_id = b.id)::integer as taken,
                       (select count(*) from public.bus_held_seats h
                        where h.bus_id = b.id
                          and not exists (select 1 from public.seat_assignments sa
                                          where sa.bus_id = b.id and sa.seat_number = h.seat_number))::integer as held,
                       (select count(*) from public.seat_assignments sa
                        where sa.bus_id = b.id and sa.boarded_at is not null)::integer as boarded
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
                    '[]'::jsonb),
    'missed', coalesce((select jsonb_agg(jsonb_build_object(
                  'registration_id', r.id, 'reg_number', public.reg_code(r.reg_number),
                  'full_name', r.full_name, 'whatsapp', r.whatsapp,
                  'bus_id', b.id, 'bus', b.name, 'seat_number', sa.seat_number, 'missed_at', sa.missed_at)
                order by b.name, sa.seat_number)
                from public.seat_assignments sa
                join public.buses b on b.id = sa.bus_id
                join public.registrations r on r.id = sa.registration_id
                where b.event_id = p_event_id and sa.missed_at is not null), '[]'::jsonb)
  ) into v_result;
  return v_result;
end;
$$;

-- ---------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------
revoke all on function private.can_scan_station(uuid, public.scan_kind, uuid) from public, anon, authenticated;
revoke all on function private.require_station(uuid, public.scan_kind, uuid) from public, anon, authenticated;
revoke all on function private.queue_staff_message(uuid, uuid, public.message_key, jsonb) from public, anon, authenticated;
revoke all on function private.desk_proof_event(text) from public, anon;
revoke all on function private.can_upload_desk_proof(text) from public, anon;
revoke all on function private.require_desk_proof(uuid, text) from public, anon, authenticated;
-- The storage policies call these as the signed-in user.
grant execute on function private.desk_proof_event(text) to authenticated;
grant execute on function private.can_upload_desk_proof(text) to authenticated;

revoke all on function public.scanner_snapshot(uuid, text, public.scan_kind, uuid) from public, anon;
revoke all on function public.bus_departed(uuid, timestamptz) from public, anon;
revoke all on function public.help_desk_take_payment(uuid, text, text) from public, anon;
revoke all on function public.help_desk_walk_in(uuid, jsonb, jsonb, uuid, boolean, uuid, text, text) from public, anon;
revoke all on function public.still_to_arrive(uuid) from public, anon;
revoke all on function public.my_scan_stations() from public, anon;

grant execute on function public.scanner_snapshot(uuid, text, public.scan_kind, uuid) to authenticated;
grant execute on function public.bus_departed(uuid, timestamptz) to authenticated;
grant execute on function public.help_desk_take_payment(uuid, text, text) to authenticated;
grant execute on function public.help_desk_walk_in(uuid, jsonb, jsonb, uuid, boolean, uuid, text, text) to authenticated;
grant execute on function public.still_to_arrive(uuid) to authenticated;
grant execute on function public.my_scan_stations() to authenticated;
