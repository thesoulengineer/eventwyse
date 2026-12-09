-- 15: v2 — gate check-in, meal service, bus boarding; online scans and offline sync;
--     scanner status, Event Day overview, help desk
--
-- One token (registrations.ticket_token) serves the gate, the meal line and
-- the bus. Every scan is logged with its result. The "marks" (gate_checkins,
-- meal_servings, seat_assignments.boarded_at) keep the EARLIEST scan, so an
-- offline scan that syncs late still wins if it happened first.

create type public.scan_kind as enum ('gate', 'meal', 'board');

create table public.scans (
  -- Generated on the scanning device, so re-uploading a batch is harmless.
  id              uuid primary key,
  event_id        uuid not null references public.events (id) on delete cascade,
  kind            public.scan_kind not null,
  token           text not null,
  registration_id uuid references public.registrations (id) on delete set null,
  meal_slot_id    uuid references public.meal_slots (id) on delete set null,
  bus_id          uuid references public.buses (id) on delete set null,
  -- gate:  valid | already_checked_in | not_paid | cancelled | not_found
  -- meal:  included | already_served | not_in_package | no_meals | not_paid | cancelled | not_found
  -- board: boarded | already_boarded | wrong_bus | no_seat | not_paid | cancelled | not_found
  result          text not null,
  response        jsonb not null,
  scanned_at      timestamptz not null,
  scanner_id      text not null,
  staff_id        uuid references public.profiles (id) on delete set null,
  synced_at       timestamptz not null default now()
);

create index scans_event_idx on public.scans (event_id, scanned_at desc);
create index scans_registration_idx on public.scans (registration_id, scanned_at);

create table public.gate_checkins (
  registration_id uuid primary key references public.registrations (id) on delete cascade,
  scanned_at      timestamptz not null,
  scanner_id      text not null,
  staff_id        uuid references public.profiles (id) on delete set null
);

create table public.meal_servings (
  registration_id uuid not null references public.registrations (id) on delete cascade,
  meal_slot_id    uuid not null references public.meal_slots (id) on delete cascade,
  served_at       timestamptz not null,
  scanner_id      text not null,
  staff_id        uuid references public.profiles (id) on delete set null,
  primary key (registration_id, meal_slot_id)
);

create index meal_servings_slot_idx on public.meal_servings (meal_slot_id);

-- Scanning laptops, for the Event Day live view and readiness check.
create table public.scanner_devices (
  event_id      uuid not null references public.events (id) on delete cascade,
  scanner_id    text not null,
  station       public.scan_kind,
  staff_id      uuid references public.profiles (id) on delete set null,
  last_seen_at  timestamptz,
  last_sync_at  timestamptz,
  snapshot_at   timestamptz,
  pending_scans integer not null default 0,
  primary key (event_id, scanner_id),
  constraint scanner_devices_id_not_blank check (btrim(scanner_id) <> ''),
  constraint scanner_devices_pending_non_negative check (pending_scans >= 0)
);

create or replace function private.touch_scanner(
  p_event_id uuid, p_scanner_id text, p_station public.scan_kind,
  p_pending integer default null, p_synced boolean default false, p_snapshot boolean default false)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if nullif(btrim(p_scanner_id), '') is null then
    return;
  end if;
  insert into public.scanner_devices as d (event_id, scanner_id, station, staff_id, last_seen_at,
                                           last_sync_at, snapshot_at, pending_scans)
  values (p_event_id, btrim(p_scanner_id), p_station, auth.uid(), now(),
          case when p_synced then now() end, case when p_snapshot then now() end, coalesce(p_pending, 0))
  on conflict (event_id, scanner_id) do update set
    station       = coalesce(excluded.station, d.station),
    staff_id      = coalesce(excluded.staff_id, d.staff_id),
    last_seen_at  = now(),
    last_sync_at  = case when p_synced then now() else d.last_sync_at end,
    snapshot_at   = case when p_snapshot then now() else d.snapshot_at end,
    pending_scans = coalesce(p_pending, case when p_synced then 0 else d.pending_scans end);
end;
$$;

-- ---------------------------------------------------------------------------
-- Core: evaluate one scan, update the marks, log it. Caller checks permission.
-- ---------------------------------------------------------------------------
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
      update public.seat_assignments set boarded_at = p_scanned_at, boarded_scanner = p_scanner_id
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

-- Online scan (device connected).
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
  perform private.require_phase(p_event_id, array['event_day']::public.event_phase[], 'Scanning');
  perform private.touch_scanner(p_event_id, p_scanner_id, p_kind);
  return private.apply_scan(coalesce(p_scan_id, gen_random_uuid()), p_event_id, p_kind, p_token, now(),
                            p_scanner_id, p_meal_slot_id, p_bus_id);
end;
$$;

-- Offline sync: upload a device's scan log.
-- p_rows: [{"id": "<uuid>", "kind": "gate", "token": "...", "scanned_at": "...",
--           "scanner_id": "gate-1", "meal_slot_id": null, "bus_id": null}, ...]
-- Applied in scanned_at order. Returns per-scan results plus counts.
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

  return jsonb_build_object('applied', v_applied, 'already_uploaded', v_repeats, 'results', v_results);
end;
$$;

-- Everything a scanning laptop needs to work offline for one event.
create or replace function public.scanner_snapshot(
  p_event_id   uuid,
  p_scanner_id text default null,
  p_station    public.scan_kind default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_snapshot jsonb;
begin
  perform private.require_user();
  if not public.can_scan_event(p_event_id) then
    raise exception 'FORBIDDEN' using errcode = '42501', detail = 'You cannot download scan data for this event.';
  end if;
  perform private.require_phase(p_event_id, array['add_ons_closed', 'event_day']::public.event_phase[],
                                'Downloading the offline copy');
  perform private.touch_scanner(p_event_id, p_scanner_id, p_station, null, false, true);

  select jsonb_build_object(
    'generated_at', now(),
    'event', (select jsonb_build_object('id', e.id, 'title', e.title, 'starts_at', e.starts_at)
              from public.events e where e.id = p_event_id),
    -- Every registration that has (or had) a token, so cancelled tickets scan as cancelled.
    'registrations', coalesce((
      select jsonb_agg(jsonb_build_object(
        'token', r.ticket_token, 'reg_number', public.reg_code(r.reg_number), 'full_name', r.full_name,
        'status', r.status, 'meal_package_id', r.meal_package_id,
        'meal_marker', case when r.meal_package_id is not null then public.meal_package_marker(r.meal_package_id) end,
        'bus_id', sa.bus_id, 'seat_number', sa.seat_number) order by r.reg_number)
      from public.registrations r
      left join public.seat_assignments sa on sa.registration_id = r.id
      where r.event_id = p_event_id and r.ticket_token is not null), '[]'::jsonb),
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
      where r.event_id = p_event_id), '[]'::jsonb),
    'boardings', coalesce((
      select jsonb_agg(jsonb_build_object('token', r.ticket_token, 'bus_id', sa.bus_id, 'boarded_at', sa.boarded_at))
      from public.seat_assignments sa join public.registrations r on r.id = sa.registration_id
      where r.event_id = p_event_id and sa.boarded_at is not null), '[]'::jsonb)
  ) into v_snapshot;

  perform private.audit('export.scanner_snapshot', p_event_id, 'event', p_event_id, '{}'::jsonb);
  return v_snapshot;
end;
$$;

-- Scanner heartbeat: every few seconds from each laptop, online or not yet synced.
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
  if nullif(btrim(p_scanner_id), '') is null then
    raise exception 'SCANNER_ID_REQUIRED' using detail = 'Each scanner needs a device id.';
  end if;
  perform private.touch_scanner(p_event_id, p_scanner_id, p_station, greatest(coalesce(p_pending_scans, 0), 0));
end;
$$;

-- ===========================================================================
-- Help desk: the only place changes happen on Event Day. Every case is kept.
-- ===========================================================================
create type public.help_desk_kind as enum ('late_payment', 'walk_in', 'badge_reprint', 'scan_problem', 'other');
create type public.help_desk_status as enum ('open', 'resolved');

create table public.help_desk_cases (
  id              uuid primary key default gen_random_uuid(),
  event_id        uuid not null references public.events (id) on delete cascade,
  registration_id uuid references public.registrations (id) on delete set null,
  kind            public.help_desk_kind not null,
  status          public.help_desk_status not null default 'open',
  notes           text,
  details         jsonb not null default '{}'::jsonb,
  opened_by       uuid references public.profiles (id) on delete set null,
  opened_at       timestamptz not null default now(),
  resolved_by     uuid references public.profiles (id) on delete set null,
  resolved_at     timestamptz,
  constraint help_desk_cases_resolved check ((status = 'resolved') = (resolved_at is not null))
);

create index help_desk_cases_event_idx on public.help_desk_cases (event_id, status, opened_at desc);

create or replace function private.require_help_desk(p_event_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.require_user();
  if not public.can_manage_event(p_event_id) then
    raise exception 'FORBIDDEN' using errcode = '42501', detail = 'Only organisers can use the help desk.';
  end if;
  perform private.require_phase(p_event_id, array['event_day']::public.event_phase[], 'The help desk');
end;
$$;

create or replace function private.open_case(
  p_event_id uuid, p_registration_id uuid, p_kind public.help_desk_kind,
  p_notes text, p_details jsonb, p_resolved boolean)
returns public.help_desk_cases
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_case public.help_desk_cases;
begin
  insert into public.help_desk_cases (event_id, registration_id, kind, status, notes, details, opened_by,
                                      resolved_by, resolved_at)
  values (p_event_id, p_registration_id, p_kind,
          case when p_resolved then 'resolved'::public.help_desk_status else 'open' end,
          nullif(btrim(p_notes), ''), coalesce(p_details, '{}'::jsonb), auth.uid(),
          case when p_resolved then auth.uid() end, case when p_resolved then now() end)
  returning * into v_case;

  perform private.audit('help_desk.' || p_kind::text, p_event_id, 'help_desk_case', v_case.id,
    coalesce(p_details, '{}'::jsonb) || jsonb_build_object('registration_id', p_registration_id, 'notes', v_case.notes));
  return v_case;
end;
$$;

-- Find a person: REG number (REG-0417 or 417), ticket token, name or WhatsApp.
create or replace function public.help_desk_find(p_event_id uuid, p_query text)
returns table (registration_id uuid, reg_number text, full_name text, whatsapp text, status public.registration_status,
               amount_open numeric, meal_package text, bus text, bed text, checked_in_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_q     text := btrim(coalesce(p_query, ''));
  v_num   integer;
  v_phone text := public.normalise_phone(p_query);
begin
  perform private.require_user();
  if not public.can_manage_event(p_event_id) then
    raise exception 'FORBIDDEN' using errcode = '42501', detail = 'Only organisers can use the help desk.';
  end if;
  if length(v_q) < 2 then
    return;
  end if;
  if v_q ~* '^(reg-?)?[0-9]{1,6}$' then
    v_num := regexp_replace(v_q, '[^0-9]', '', 'g')::integer;
  end if;

  return query
  select r.id, public.reg_code(r.reg_number), r.full_name, r.whatsapp, r.status,
         (select sum(p.amount_due) from public.payments p
          where p.registration_id = r.id and p.status in ('awaiting_payment', 'pop_submitted')),
         mp.name,
         case when sa.bus_id is not null then b.name || ' · seat ' || sa.seat_number
              when r.wants_bus then 'no seat yet' end,
         case when ba.registration_id is not null then ab.name || ' · bed ' || ba.bed_number end,
         g.scanned_at
  from public.registrations r
  left join public.meal_packages mp on mp.id = r.meal_package_id
  left join public.seat_assignments sa on sa.registration_id = r.id
  left join public.buses b on b.id = sa.bus_id
  left join public.bed_assignments ba on ba.registration_id = r.id
  left join public.accommodation_blocks ab on ab.id = ba.block_id
  left join public.gate_checkins g on g.registration_id = r.id
  where r.event_id = p_event_id
    and (r.reg_number = v_num
         or r.ticket_token = upper(v_q)
         or r.full_name ilike '%' || v_q || '%'
         or (v_phone is not null and r.whatsapp = v_phone))
  order by r.reg_number
  limit 25;
end;
$$;

-- Take a late payment at the desk and issue the ticket. Works for holds still
-- awaiting payment, proofs not yet reviewed, and holds that already expired
-- (if there is still room).
create or replace function public.help_desk_take_payment(p_registration_id uuid, p_notes text default null)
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

  v_payment := private.accept_payment(v_payment.id, 'help_desk');

  perform private.open_case(v_reg.event_id, v_reg.id, 'late_payment', p_notes,
    jsonb_build_object('reference', v_payment.reference, 'amount', v_payment.amount_due, 'was', v_reg.status), true);

  select * into v_reg from public.registrations where id = v_reg.id;
  return v_reg;
end;
$$;

-- Walk-in (only if the event allows them): registered, paid at the desk and
-- ticketed in one step. No account; event questions are optional.
create or replace function public.help_desk_walk_in(
  p_event_id                uuid,
  p_details                 jsonb,
  p_answers                 jsonb default '{}'::jsonb,
  p_meal_package_id         uuid default null,
  p_wants_bus               boolean default false,
  p_accommodation_option_id uuid default null,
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
  if found then
    v_payment := private.accept_payment(v_payment.id, 'help_desk');
  else
    perform private.confirm_registration(v_reg.id);
  end if;

  perform private.open_case(p_event_id, v_reg.id, 'walk_in', p_notes,
    jsonb_build_object('reg_number', public.reg_code(v_reg.reg_number), 'amount', coalesce(v_payment.amount_due, 0)), true);

  select * into v_reg from public.registrations where id = v_reg.id;
  return v_reg;
end;
$$;

-- Any other case: badge reprint, a "not found" scan, something to follow up.
create or replace function public.help_desk_log_case(
  p_event_id        uuid,
  p_kind            public.help_desk_kind,
  p_registration_id uuid default null,
  p_notes           text default null,
  p_resolved        boolean default true
)
returns public.help_desk_cases
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.require_help_desk(p_event_id);
  if p_kind in ('late_payment', 'walk_in') then
    raise exception 'USE_DEDICATED_ACTION' using detail = 'Use help_desk_take_payment or help_desk_walk_in.';
  end if;
  if p_registration_id is not null and not exists (
    select 1 from public.registrations r where r.id = p_registration_id and r.event_id = p_event_id) then
    raise exception 'REGISTRATION_NOT_FOUND' using errcode = 'P0002', detail = 'Registration not found.';
  end if;
  return private.open_case(p_event_id, p_registration_id, p_kind, p_notes, '{}'::jsonb, coalesce(p_resolved, true));
end;
$$;

create or replace function public.help_desk_resolve_case(p_case_id uuid, p_notes text default null)
returns public.help_desk_cases
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_case public.help_desk_cases;
begin
  select * into v_case from public.help_desk_cases c where c.id = p_case_id for update;
  if not found then
    raise exception 'CASE_NOT_FOUND' using errcode = 'P0002', detail = 'Case not found.';
  end if;
  perform private.require_help_desk(v_case.event_id);
  if v_case.status = 'resolved' then
    raise exception 'CASE_ALREADY_RESOLVED' using detail = 'This case is already resolved.';
  end if;

  update public.help_desk_cases
  set status = 'resolved', resolved_by = auth.uid(), resolved_at = now(),
      notes = concat_ws(E'\n', notes, nullif(btrim(p_notes), ''))
  where id = v_case.id
  returning * into v_case;

  perform private.audit('help_desk.resolved', v_case.event_id, 'help_desk_case', v_case.id,
    jsonb_build_object('kind', v_case.kind, 'notes', p_notes));
  return v_case;
end;
$$;

-- ===========================================================================
-- Event Day live view
-- ===========================================================================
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
      'total', (select coalesce(sum(b.capacity), 0) from public.accommodation_blocks b
                join public.accommodation_options o on o.id = b.option_id
                where o.event_id = p_event_id)),
    'help_desk_open', (select count(*) from public.help_desk_cases c
                       where c.event_id = p_event_id and c.status = 'open'),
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
