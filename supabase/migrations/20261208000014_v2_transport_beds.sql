-- 14: v2 — buses from layouts, held seats, seat picking, manifests; beds and room lists
--
-- Seat numbers run left to right, row by row, from the front:
-- seat n is in row ceil(n / (seats_left + seats_right)). The plan is drawn
-- front at the top, driver on the right (right-hand drive).
-- Templates (app side): commuter 2+3 x 13 rows = 65, coach 2+2 x 15 rows = 60.

create table public.buses (
  id              uuid primary key default gen_random_uuid(),
  event_id        uuid not null references public.events (id) on delete cascade,
  name            text not null,
  plate           text,
  rows            integer not null,
  seats_left      integer not null,
  seats_right     integer not null,
  seat_count      integer generated always as (rows * (seats_left + seats_right)) stored,
  departs_at      timestamptz,
  pickup_point    text,
  conductor_name  text,
  conductor_phone text,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  constraint buses_name_not_blank check (btrim(name) <> ''),
  constraint buses_rows_range check (rows between 4 and 20),
  constraint buses_seats_left_range check (seats_left between 1 and 3),
  constraint buses_seats_right_range check (seats_right between 1 and 3),
  constraint buses_unique_name unique (event_id, name)
);

create index buses_event_idx on public.buses (event_id);

create trigger buses_set_updated_at before update on public.buses
  for each row execute function private.set_updated_at();

create table public.bus_held_seats (
  bus_id      uuid not null references public.buses (id) on delete cascade,
  seat_number integer not null,
  note        text,
  created_at  timestamptz not null default now(),
  primary key (bus_id, seat_number)
);

create table public.seat_assignments (
  bus_id          uuid not null references public.buses (id) on delete cascade,
  seat_number     integer not null,
  registration_id uuid not null unique references public.registrations (id) on delete cascade,
  assigned_by     uuid references public.profiles (id) on delete set null,
  assigned_at     timestamptz not null default now(),
  boarded_at      timestamptz,
  boarded_scanner text,
  primary key (bus_id, seat_number)
);

-- A seat number must exist on the bus.
create or replace function private.check_seat_in_range()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.seat_number < 1 or new.seat_number > (select seat_count from public.buses where id = new.bus_id) then
    raise exception 'SEAT_NOT_FOUND' using errcode = 'P0002', detail = 'That seat does not exist on this bus.';
  end if;
  return new;
end;
$$;

create trigger bus_held_seats_check_range before insert or update on public.bus_held_seats
  for each row execute function private.check_seat_in_range();
create trigger seat_assignments_check_range before insert or update on public.seat_assignments
  for each row execute function private.check_seat_in_range();

-- A held seat cannot already be taken.
create or replace function private.check_hold_free()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if exists (select 1 from public.seat_assignments sa
             where sa.bus_id = new.bus_id and sa.seat_number = new.seat_number) then
    raise exception 'SEAT_TAKEN' using detail = 'That seat is already assigned; move the passenger first.';
  end if;
  return new;
end;
$$;

create trigger bus_held_seats_check_free before insert or update on public.bus_held_seats
  for each row execute function private.check_hold_free();

-- Shrinking a layout may not cut off assigned or held seats.
create or replace function private.check_bus_layout_change()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_new_count integer := new.rows * (new.seats_left + new.seats_right);
begin
  if new.event_id <> old.event_id then
    raise exception 'BUS_EVENT_FIXED' using detail = 'A bus cannot be moved to another event.';
  end if;
  if exists (select 1 from public.seat_assignments where bus_id = new.id and seat_number > v_new_count)
     or exists (select 1 from public.bus_held_seats where bus_id = new.id and seat_number > v_new_count) then
    raise exception 'LAYOUT_CUTS_SEATS' using detail = 'The new layout removes seats that are assigned or held.';
  end if;
  return new;
end;
$$;

create trigger buses_check_layout before update of rows, seats_left, seats_right, event_id on public.buses
  for each row execute function private.check_bus_layout_change();

-- ---------------------------------------------------------------------------
-- pick_seat: once per registration, once the bus add-on is paid for
-- (wants_bus is only set when that payment is accepted).
-- ---------------------------------------------------------------------------
create or replace function public.pick_seat(p_registration_id uuid, p_bus_id uuid, p_seat_number integer)
returns public.seat_assignments
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := private.require_user();
  v_reg public.registrations;
  v_bus public.buses;
  v_sa  public.seat_assignments;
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
  if exists (select 1 from public.seat_assignments where registration_id = v_reg.id) then
    raise exception 'SEAT_ALREADY_CHOSEN' using detail = 'You already have a seat. Ask an organiser to move you.';
  end if;

  select * into v_bus from public.buses b where b.id = p_bus_id and b.event_id = v_reg.event_id;
  if not found then
    raise exception 'BUS_NOT_FOUND' using errcode = 'P0002', detail = 'Bus not found.';
  end if;
  if p_seat_number is null or p_seat_number < 1 or p_seat_number > v_bus.seat_count then
    raise exception 'SEAT_NOT_FOUND' using errcode = 'P0002', detail = 'That seat does not exist on this bus.';
  end if;
  if exists (select 1 from public.bus_held_seats h where h.bus_id = p_bus_id and h.seat_number = p_seat_number) then
    raise exception 'SEAT_HELD' using detail = 'That seat is reserved. Please pick another.';
  end if;

  begin
    insert into public.seat_assignments (bus_id, seat_number, registration_id, assigned_by)
    values (p_bus_id, p_seat_number, v_reg.id, v_uid)
    returning * into v_sa;
  exception when unique_violation then
    raise exception 'SEAT_TAKEN' using detail = 'That seat has just been taken. Please pick another.';
  end;

  perform private.audit('seat.picked', v_reg.event_id, 'registration', v_reg.id,
    jsonb_build_object('bus', v_bus.name, 'seat', p_seat_number));
  return v_sa;
end;
$$;

-- ---------------------------------------------------------------------------
-- move_seat / unassign_seat: staff only. Staff may use held seats.
-- ---------------------------------------------------------------------------
create or replace function public.move_seat(p_registration_id uuid, p_bus_id uuid, p_seat_number integer)
returns public.seat_assignments
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := private.require_user();
  v_reg public.registrations;
  v_bus public.buses;
  v_old public.seat_assignments;
  v_sa  public.seat_assignments;
begin
  select * into v_reg from public.registrations r where r.id = p_registration_id for update;
  if not found then
    raise exception 'REGISTRATION_NOT_FOUND' using errcode = 'P0002', detail = 'Registration not found.';
  end if;
  if not public.can_manage_event(v_reg.event_id) then
    raise exception 'FORBIDDEN' using errcode = '42501', detail = 'You cannot assign seats for this event.';
  end if;
  perform private.require_phase(v_reg.event_id,
    array['registration_open', 'registration_closed', 'add_ons_closed']::public.event_phase[], 'Moving seats');
  if not v_reg.wants_bus then
    raise exception 'BUS_NOT_BOOKED' using detail = 'This registration does not include the bus.';
  end if;
  if v_reg.status <> 'confirmed' then
    raise exception 'INVALID_STATUS' using detail = 'Only confirmed registrations can have a seat.';
  end if;

  select * into v_bus from public.buses b where b.id = p_bus_id and b.event_id = v_reg.event_id;
  if not found then
    raise exception 'BUS_NOT_FOUND' using errcode = 'P0002', detail = 'Bus not found.';
  end if;

  select * into v_old from public.seat_assignments where registration_id = v_reg.id;
  if v_old.bus_id = p_bus_id and v_old.seat_number = p_seat_number then
    return v_old;
  end if;

  if exists (select 1 from public.seat_assignments sa
             where sa.bus_id = p_bus_id and sa.seat_number = p_seat_number) then
    raise exception 'SEAT_TAKEN' using detail = 'That seat is taken. Move that passenger first.';
  end if;

  -- Staff placing someone in a held seat releases the hold.
  delete from public.bus_held_seats h where h.bus_id = p_bus_id and h.seat_number = p_seat_number;
  delete from public.seat_assignments where registration_id = v_reg.id;

  begin
    insert into public.seat_assignments (bus_id, seat_number, registration_id, assigned_by)
    values (p_bus_id, p_seat_number, v_reg.id, v_uid)
    returning * into v_sa;
  exception when unique_violation then
    raise exception 'SEAT_TAKEN' using detail = 'That seat has just been taken.';
  end;

  perform private.audit('seat.moved', v_reg.event_id, 'registration', v_reg.id, jsonb_build_object(
    'from', case when v_old.bus_id is null then null
                 else jsonb_build_object('bus_id', v_old.bus_id, 'seat', v_old.seat_number) end,
    'to', jsonb_build_object('bus', v_bus.name, 'seat', p_seat_number)));
  return v_sa;
end;
$$;

create or replace function public.unassign_seat(p_registration_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_reg public.registrations;
begin
  perform private.require_user();
  select * into v_reg from public.registrations r where r.id = p_registration_id;
  if not found then
    raise exception 'REGISTRATION_NOT_FOUND' using errcode = 'P0002', detail = 'Registration not found.';
  end if;
  if not public.can_manage_event(v_reg.event_id) then
    raise exception 'FORBIDDEN' using errcode = '42501', detail = 'You cannot change seats for this event.';
  end if;
  perform private.require_phase(v_reg.event_id,
    array['registration_open', 'registration_closed', 'add_ons_closed']::public.event_phase[], 'Moving seats');
  delete from public.seat_assignments where registration_id = v_reg.id;
  if found then
    perform private.audit('seat.unassigned', v_reg.event_id, 'registration', v_reg.id, '{}'::jsonb);
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- bus_seat_map: seat states for drawing the plan, without names.
-- For staff of the event and attendees with a confirmed registration.
-- ---------------------------------------------------------------------------
create or replace function public.bus_seat_map(p_bus_id uuid)
returns table (seat_number integer, state text)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_bus public.buses;
begin
  perform private.require_user();
  select * into v_bus from public.buses b where b.id = p_bus_id;
  if not found or not (
    public.can_scan_event(v_bus.event_id)
    or exists (select 1 from public.registrations r
               where r.event_id = v_bus.event_id and r.user_id = auth.uid() and r.status = 'confirmed')
  ) then
    raise exception 'BUS_NOT_FOUND' using errcode = 'P0002', detail = 'Bus not found.';
  end if;

  return query
  select n,
         case
           when sa.registration_id is not null and r.user_id = auth.uid() then 'mine'
           when sa.registration_id is not null then 'taken'
           when h.seat_number is not null then 'held'
           else 'free'
         end
  from generate_series(1, v_bus.seat_count) n
  left join public.seat_assignments sa on sa.bus_id = v_bus.id and sa.seat_number = n
  left join public.registrations r on r.id = sa.registration_id
  left join public.bus_held_seats h on h.bus_id = v_bus.id and h.seat_number = n
  order by n;
end;
$$;

-- Manifest per bus (staff, exportable). Logged.
create or replace function public.bus_manifest(p_bus_id uuid)
returns table (seat_number integer, reg_number text, full_name text, whatsapp text, boarded_at timestamptz)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_bus public.buses;
begin
  perform private.require_user();
  select * into v_bus from public.buses b where b.id = p_bus_id;
  if not found or not public.can_manage_event(v_bus.event_id) then
    raise exception 'BUS_NOT_FOUND' using errcode = 'P0002', detail = 'Bus not found.';
  end if;

  perform private.audit('export.bus_manifest', v_bus.event_id, 'bus', v_bus.id, jsonb_build_object('bus', v_bus.name));

  return query
  select sa.seat_number, public.reg_code(r.reg_number), r.full_name, r.whatsapp, sa.boarded_at
  from public.seat_assignments sa
  join public.registrations r on r.id = sa.registration_id
  where sa.bus_id = v_bus.id
  order by sa.seat_number;
end;
$$;

-- ===========================================================================
-- Beds
-- ===========================================================================

-- A same_gender block forgets its gender once it is empty again.
create or replace function private.clear_empty_block_gender()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.accommodation_blocks b set gender = null
  where b.id = old.block_id and b.gender is not null
    and not exists (select 1 from public.bed_assignments ba where ba.block_id = old.block_id);
  return null;
end;
$$;

create trigger bed_assignments_clear_block_gender
  after delete or update of block_id on public.bed_assignments
  for each row execute function private.clear_empty_block_gender();

-- assign_bed: staff put a confirmed registration in a specific bed of the
-- option it booked (or move it there). Gender rules are enforced.
create or replace function public.assign_bed(p_registration_id uuid, p_block_id uuid, p_bed_number integer)
returns public.bed_assignments
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid   uuid := private.require_user();
  v_reg   public.registrations;
  v_block public.accommodation_blocks;
  v_rule  public.gender_rule;
  v_old   public.bed_assignments;
  v_ba    public.bed_assignments;
begin
  select * into v_reg from public.registrations r where r.id = p_registration_id for update;
  if not found then
    raise exception 'REGISTRATION_NOT_FOUND' using errcode = 'P0002', detail = 'Registration not found.';
  end if;
  if not public.can_manage_event(v_reg.event_id) then
    raise exception 'FORBIDDEN' using errcode = '42501', detail = 'You cannot assign beds for this event.';
  end if;
  perform private.require_phase(v_reg.event_id,
    array['registration_open', 'registration_closed', 'add_ons_closed']::public.event_phase[], 'Assigning beds');
  if v_reg.status <> 'confirmed' then
    raise exception 'INVALID_STATUS' using detail = 'Only confirmed registrations can have a bed.';
  end if;

  select * into v_block from public.accommodation_blocks b where b.id = p_block_id for update;
  if not found or v_block.option_id is distinct from v_reg.accommodation_option_id then
    raise exception 'BLOCK_NOT_FOUND' using errcode = 'P0002',
      detail = 'That block is not part of the accommodation this person booked.';
  end if;
  select gender_rule into v_rule from public.accommodation_options where id = v_block.option_id;
  if v_rule = 'same_gender' and v_block.gender is not null and v_block.gender <> v_reg.gender
     and exists (select 1 from public.bed_assignments ba
                 where ba.block_id = v_block.id and ba.registration_id <> v_reg.id) then
    raise exception 'ACCOMMODATION_GENDER' using detail = 'That room is already used by the other gender.';
  end if;

  select * into v_old from public.bed_assignments where registration_id = v_reg.id;
  if v_old.block_id = p_block_id and v_old.bed_number = p_bed_number then
    return v_old;
  end if;
  if exists (select 1 from public.bed_assignments ba where ba.block_id = p_block_id and ba.bed_number = p_bed_number) then
    raise exception 'BED_TAKEN' using detail = 'That bed is taken. Move that person first.';
  end if;

  delete from public.bed_assignments where registration_id = v_reg.id;
  insert into public.bed_assignments (registration_id, block_id, bed_number, assigned_by)
  values (v_reg.id, p_block_id, p_bed_number, v_uid)
  returning * into v_ba;

  if v_rule = 'same_gender' then
    update public.accommodation_blocks set gender = v_reg.gender where id = p_block_id;
  end if;

  perform private.audit('bed.assigned', v_reg.event_id, 'registration', v_reg.id, jsonb_build_object(
    'from', case when v_old.block_id is null then null
                 else jsonb_build_object('block_id', v_old.block_id, 'bed', v_old.bed_number) end,
    'to', jsonb_build_object('block', v_block.name, 'bed', p_bed_number)));
  return v_ba;
end;
$$;

create or replace function public.unassign_bed(p_registration_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_reg public.registrations;
begin
  perform private.require_user();
  select * into v_reg from public.registrations r where r.id = p_registration_id;
  if not found then
    raise exception 'REGISTRATION_NOT_FOUND' using errcode = 'P0002', detail = 'Registration not found.';
  end if;
  if not public.can_manage_event(v_reg.event_id) then
    raise exception 'FORBIDDEN' using errcode = '42501', detail = 'You cannot change beds for this event.';
  end if;
  perform private.require_phase(v_reg.event_id,
    array['registration_open', 'registration_closed', 'add_ons_closed']::public.event_phase[], 'Assigning beds');
  delete from public.bed_assignments where registration_id = v_reg.id;
  if found then
    perform private.audit('bed.unassigned', v_reg.event_id, 'registration', v_reg.id, '{}'::jsonb);
  end if;
end;
$$;

-- Fill every free bed it can (e.g. after adding a block). Returns beds assigned.
create or replace function public.auto_assign_beds(p_event_id uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id    uuid;
  v_count integer := 0;
begin
  perform private.require_user();
  if not public.can_manage_event(p_event_id) then
    raise exception 'FORBIDDEN' using errcode = '42501', detail = 'You cannot assign beds for this event.';
  end if;
  perform private.require_phase(p_event_id,
    array['registration_open', 'registration_closed', 'add_ons_closed']::public.event_phase[], 'Assigning beds');
  for v_id in
    select r.id from public.registrations r
    where r.event_id = p_event_id and r.status = 'confirmed' and r.accommodation_option_id is not null
      and not exists (select 1 from public.bed_assignments ba where ba.registration_id = r.id)
    order by r.confirmed_at, r.reg_number
  loop
    if private.auto_assign_bed(v_id) then
      v_count := v_count + 1;
    end if;
  end loop;
  if v_count > 0 then
    perform private.audit('bed.auto_assigned', p_event_id, 'event', p_event_id, jsonb_build_object('beds', v_count));
  end if;
  return v_count;
end;
$$;

-- "Waiting for a bed": paid bookings on an option that has blocks, with no bed yet.
create or replace function public.beds_waiting(p_event_id uuid)
returns table (registration_id uuid, reg_number text, full_name text, gender public.gender,
               accommodation text, confirmed_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  perform private.require_user();
  if not public.can_manage_event(p_event_id) then
    raise exception 'FORBIDDEN' using errcode = '42501', detail = 'You cannot view beds for this event.';
  end if;
  return query
  select r.id, public.reg_code(r.reg_number), r.full_name, r.gender, o.name, r.confirmed_at
  from public.registrations r
  join public.accommodation_options o on o.id = r.accommodation_option_id
  where r.event_id = p_event_id and r.status = 'confirmed'
    and exists (select 1 from public.accommodation_blocks b where b.option_id = o.id)
    and not exists (select 1 from public.bed_assignments ba where ba.registration_id = r.id)
  order by r.confirmed_at, r.reg_number;
end;
$$;

-- Room list (staff, exportable). Logged.
create or replace function public.room_list(p_event_id uuid)
returns table (accommodation text, block text, bed_number integer, reg_number text, full_name text,
               gender public.gender, whatsapp text)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  perform private.require_user();
  if not public.can_manage_event(p_event_id) then
    raise exception 'FORBIDDEN' using errcode = '42501', detail = 'You cannot view beds for this event.';
  end if;
  perform private.audit('export.room_list', p_event_id, 'event', p_event_id, '{}'::jsonb);
  return query
  select o.name, b.name, ba.bed_number, public.reg_code(r.reg_number), r.full_name, r.gender, r.whatsapp
  from public.bed_assignments ba
  join public.accommodation_blocks b on b.id = ba.block_id
  join public.accommodation_options o on o.id = b.option_id
  join public.registrations r on r.id = ba.registration_id
  where o.event_id = p_event_id
  order by o.sort_order, o.name, b.sort_order, b.name, ba.bed_number;
end;
$$;
