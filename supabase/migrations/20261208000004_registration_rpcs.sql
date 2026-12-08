-- 04: registration status machine
--
-- Error convention: the exception MESSAGE is a stable machine code
-- (e.g. EVENT_FULL); DETAIL is human-readable text.
--   42501 -> not allowed / not logged in   (PostgREST: 401/403)
--   P0002 -> not found                     (PostgREST: 404)
--   P0001 -> business rule violation       (PostgREST: 400)

-- ---------------------------------------------------------------------------
-- Internal helpers
-- ---------------------------------------------------------------------------
create or replace function private.require_user()
returns uuid
language plpgsql
stable
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'NOT_AUTHENTICATED'
      using errcode = '42501', detail = 'You must be logged in.';
  end if;
  return v_uid;
end;
$$;

create or replace function private.log_transition(
  p_registration_id uuid,
  p_from public.registration_status,
  p_to public.registration_status,
  p_note text default null
)
returns void
language sql
set search_path = ''
as $$
  insert into public.registration_events (registration_id, from_status, to_status, actor_id, note)
  values (p_registration_id, p_from, p_to, auth.uid(), p_note);
$$;

-- 10 characters from a 32-symbol alphabet (no 0, O, 1, I): 50 bits of entropy.
-- 256 is a multiple of 32, so byte % 32 is unbiased.
create or replace function private.generate_ticket_code()
returns text
language plpgsql
volatile
set search_path = ''
as $$
declare
  c_alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  v_bytes bytea := extensions.gen_random_bytes(10);
  v_code  text := '';
begin
  for i in 0..9 loop
    v_code := v_code || substr(c_alphabet, (get_byte(v_bytes, i) % 32) + 1, 1);
  end loop;
  return v_code;
end;
$$;

-- Issues a ticket for a registration (idempotent per registration).
create or replace function private.issue_ticket(p_registration_id uuid)
returns text
language plpgsql
set search_path = ''
as $$
declare
  v_code text;
begin
  select t.code into v_code from public.tickets t where t.registration_id = p_registration_id;
  if found then
    return v_code;
  end if;

  loop
    insert into public.tickets (registration_id, code)
    values (p_registration_id, private.generate_ticket_code())
    on conflict (code) do nothing
    returning code into v_code;
    exit when v_code is not null;  -- retry on the (very unlikely) code collision
  end loop;

  return v_code;
end;
$$;

-- ---------------------------------------------------------------------------
-- register(p_event_id)
-- ---------------------------------------------------------------------------
create or replace function public.register(p_event_id uuid)
returns public.registrations
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid    uuid := private.require_user();
  v_event  public.events;
  v_phone  text;
  v_active integer;
  v_status public.registration_status;
  v_reg    public.registrations;
begin
  -- Serialise registrations per event: the capacity check below is race-free.
  select * into v_event from public.events e where e.id = p_event_id for update;
  if not found then
    raise exception 'EVENT_NOT_FOUND' using errcode = 'P0002', detail = 'Event not found.';
  end if;

  if v_event.status <> 'open' then
    raise exception 'EVENT_CLOSED' using detail = 'This event is not open for registration.';
  end if;

  select p.phone into v_phone from public.profiles p where p.id = v_uid;
  if v_phone is null then
    raise exception 'PHONE_REQUIRED'
      using detail = 'Add a phone number to your profile before registering.';
  end if;

  if exists (
    select 1 from public.registrations r
    where r.event_id = p_event_id and r.phone = v_phone
      and r.status not in ('cancelled', 'expired')
  ) then
    raise exception 'DUPLICATE_PHONE'
      using detail = 'This phone number is already registered for this event.';
  end if;

  if exists (
    select 1 from public.registrations r
    where r.event_id = p_event_id and r.user_id = v_uid
      and r.status not in ('cancelled', 'expired')
  ) then
    raise exception 'ALREADY_REGISTERED'
      using detail = 'You are already registered for this event.';
  end if;

  select count(*) into v_active
  from public.registrations r
  where r.event_id = p_event_id and r.status not in ('cancelled', 'expired');

  if v_active >= v_event.capacity then
    raise exception 'EVENT_FULL' using detail = 'This event is full.';
  end if;

  if v_event.price > 0 then
    v_status := 'awaiting_payment';
  elsif v_event.requires_approval then
    v_status := 'pending_approval';
  else
    v_status := 'confirmed';
  end if;

  insert into public.registrations (event_id, user_id, phone, status, payment_deadline)
  values (
    p_event_id, v_uid, v_phone, v_status,
    case when v_status = 'awaiting_payment'
         then now() + make_interval(hours => v_event.payment_window_hours) end
  )
  returning * into v_reg;

  perform private.log_transition(v_reg.id, null, v_status, 'registered');

  if v_status = 'confirmed' then
    perform private.issue_ticket(v_reg.id);
  end if;

  return v_reg;
end;
$$;

-- ---------------------------------------------------------------------------
-- submit_pop(p_registration_id, p_storage_path)
-- ---------------------------------------------------------------------------
create or replace function public.submit_pop(p_registration_id uuid, p_storage_path text)
returns public.payment_proofs
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid       uuid := private.require_user();
  v_reg       public.registrations;
  v_remaining integer;
  v_proof     public.payment_proofs;
begin
  select * into v_reg from public.registrations r where r.id = p_registration_id for update;
  if not found or v_reg.user_id <> v_uid then
    raise exception 'REGISTRATION_NOT_FOUND' using errcode = 'P0002', detail = 'Registration not found.';
  end if;

  if v_reg.status <> 'awaiting_payment' then
    raise exception 'INVALID_STATUS'
      using detail = format('Proof of payment cannot be submitted while the registration is %s.', v_reg.status);
  end if;

  if v_reg.payment_deadline <= now() then
    raise exception 'PAYMENT_DEADLINE_PASSED' using detail = 'The payment deadline has passed.';
  end if;

  if p_storage_path is null
     or p_storage_path not like v_reg.event_id::text || '/' || v_reg.id::text || '/%'
     or p_storage_path like '%..%'
     or length(p_storage_path) = length(v_reg.event_id::text || '/' || v_reg.id::text || '/') then
    raise exception 'INVALID_STORAGE_PATH'
      using detail = 'The file must be uploaded to {event_id}/{registration_id}/{filename} in the pop bucket.';
  end if;

  if not exists (
    select 1 from storage.objects o where o.bucket_id = 'pop' and o.name = p_storage_path
  ) then
    raise exception 'FILE_NOT_FOUND' using detail = 'Upload the file before submitting it.';
  end if;

  v_remaining := greatest(0, floor(extract(epoch from (v_reg.payment_deadline - now()))))::integer;

  insert into public.payment_proofs (registration_id, storage_path)
  values (v_reg.id, p_storage_path)
  returning * into v_proof;

  update public.registrations
  set status = 'pop_submitted',
      remaining_seconds_at_submit = v_remaining
  where id = v_reg.id;

  perform private.log_transition(v_reg.id, v_reg.status, 'pop_submitted', null);

  return v_proof;
end;
$$;

-- ---------------------------------------------------------------------------
-- review_pop(p_proof_id, p_approve, p_reason)
-- ---------------------------------------------------------------------------
create or replace function public.review_pop(p_proof_id uuid, p_approve boolean, p_reason text default null)
returns public.registrations
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid   uuid := private.require_user();
  v_proof public.payment_proofs;
  v_reg   public.registrations;
  v_to    public.registration_status;
begin
  select * into v_proof from public.payment_proofs pp where pp.id = p_proof_id for update;
  if not found then
    raise exception 'PROOF_NOT_FOUND' using errcode = 'P0002', detail = 'Proof of payment not found.';
  end if;

  select * into v_reg from public.registrations r where r.id = v_proof.registration_id for update;

  if not public.can_manage_event(v_reg.event_id) then
    raise exception 'FORBIDDEN' using errcode = '42501', detail = 'You cannot review payments for this event.';
  end if;

  if v_proof.decision is not null then
    raise exception 'PROOF_ALREADY_REVIEWED' using detail = 'This proof of payment has already been reviewed.';
  end if;

  if v_reg.status <> 'pop_submitted' then
    raise exception 'INVALID_STATUS'
      using detail = format('Cannot review payment while the registration is %s.', v_reg.status);
  end if;

  if p_approve is null then
    raise exception 'DECISION_REQUIRED' using detail = 'p_approve must be true or false.';
  end if;

  if p_approve then
    update public.payment_proofs
    set decision = 'approved', reviewed_by = v_uid, reviewed_at = now()
    where id = v_proof.id;

    v_to := 'confirmed';
    update public.registrations
    set status = v_to, payment_deadline = null
    where id = v_reg.id
    returning * into v_reg;

    perform private.log_transition(v_reg.id, 'pop_submitted', v_to, 'payment approved');
    perform private.issue_ticket(v_reg.id);
  else
    if nullif(btrim(p_reason), '') is null then
      raise exception 'REASON_REQUIRED' using detail = 'A reason is required when rejecting a proof of payment.';
    end if;

    update public.payment_proofs
    set decision = 'rejected', reviewed_by = v_uid, reviewed_at = now(),
        rejection_reason = btrim(p_reason)
    where id = v_proof.id;

    -- Restore exactly the time that was left at submission; never extend it.
    v_to := 'awaiting_payment';
    update public.registrations
    set status = v_to,
        payment_deadline = now() + make_interval(secs => coalesce(v_reg.remaining_seconds_at_submit, 0)),
        remaining_seconds_at_submit = null
    where id = v_reg.id
    returning * into v_reg;

    perform private.log_transition(v_reg.id, 'pop_submitted', v_to, 'payment rejected: ' || btrim(p_reason));
  end if;

  return v_reg;
end;
$$;

-- ---------------------------------------------------------------------------
-- approve_registration(p_registration_id, p_approve)   (free + requires_approval)
-- ---------------------------------------------------------------------------
create or replace function public.approve_registration(p_registration_id uuid, p_approve boolean)
returns public.registrations
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := private.require_user();
  v_reg public.registrations;
  v_to  public.registration_status;
begin
  select * into v_reg from public.registrations r where r.id = p_registration_id for update;
  if not found then
    raise exception 'REGISTRATION_NOT_FOUND' using errcode = 'P0002', detail = 'Registration not found.';
  end if;

  if not public.can_manage_event(v_reg.event_id) then
    raise exception 'FORBIDDEN' using errcode = '42501', detail = 'You cannot approve registrations for this event.';
  end if;

  if v_reg.status <> 'pending_approval' then
    raise exception 'INVALID_STATUS'
      using detail = format('Only pending registrations can be approved; this one is %s.', v_reg.status);
  end if;

  if p_approve is null then
    raise exception 'DECISION_REQUIRED' using detail = 'p_approve must be true or false.';
  end if;

  v_to := case when p_approve then 'confirmed' else 'cancelled' end;

  update public.registrations set status = v_to where id = v_reg.id returning * into v_reg;

  perform private.log_transition(v_reg.id, 'pending_approval', v_to,
    case when p_approve then 'approved' else 'rejected by organiser' end);

  if p_approve then
    perform private.issue_ticket(v_reg.id);
  end if;

  return v_reg;
end;
$$;

-- ---------------------------------------------------------------------------
-- cancel_registration(p_registration_id)
-- ---------------------------------------------------------------------------
create or replace function public.cancel_registration(p_registration_id uuid)
returns public.registrations
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid  uuid := private.require_user();
  v_reg  public.registrations;
  v_from public.registration_status;
begin
  select * into v_reg from public.registrations r where r.id = p_registration_id for update;
  if not found
     or not (v_reg.user_id = v_uid or public.can_manage_event(v_reg.event_id)) then
    raise exception 'REGISTRATION_NOT_FOUND' using errcode = 'P0002', detail = 'Registration not found.';
  end if;

  if v_reg.status in ('cancelled', 'expired') then
    raise exception 'INVALID_STATUS'
      using detail = format('This registration is already %s.', v_reg.status);
  end if;

  v_from := v_reg.status;

  update public.bus_seats set registration_id = null where registration_id = v_reg.id;

  update public.registrations
  set status = 'cancelled', payment_deadline = null
  where id = v_reg.id
  returning * into v_reg;

  perform private.log_transition(v_reg.id, v_from, 'cancelled',
    case when v_reg.user_id = v_uid then 'cancelled by attendee' else 'cancelled by staff' end);

  return v_reg;
end;
$$;

-- ---------------------------------------------------------------------------
-- expire_overdue()   (pg_cron, every 5 minutes)
-- pop_submitted never expires.
-- ---------------------------------------------------------------------------
create or replace function public.expire_overdue()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  with expired as (
    update public.registrations r
    set status = 'expired'
    where r.status = 'awaiting_payment'
      and r.payment_deadline < now()
    returning r.id
  ), _seats as (
    update public.bus_seats s set registration_id = null
    where s.registration_id in (select id from expired)
  ), logged as (
    insert into public.registration_events (registration_id, from_status, to_status, actor_id, note)
    select id, 'awaiting_payment', 'expired', null, 'payment deadline passed'
    from expired
    returning 1
  )
  select count(*) into v_count from logged;

  return v_count;
end;
$$;

-- ---------------------------------------------------------------------------
-- assign_bus_seat(p_registration_id, p_bus_label, p_seat_no)
-- Seats are pre-created rows; claiming is an atomic UPDATE ... WHERE free.
-- Picking a new seat releases the old one (same transaction).
-- ---------------------------------------------------------------------------
create or replace function public.assign_bus_seat(p_registration_id uuid, p_bus_label text, p_seat_no integer)
returns public.bus_seats
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid   uuid := private.require_user();
  v_reg   public.registrations;
  v_seat  public.bus_seats;
begin
  select * into v_reg from public.registrations r where r.id = p_registration_id for update;
  if not found or v_reg.user_id <> v_uid then
    raise exception 'REGISTRATION_NOT_FOUND' using errcode = 'P0002', detail = 'Registration not found.';
  end if;

  if v_reg.status <> 'confirmed' then
    raise exception 'INVALID_STATUS' using detail = 'Only confirmed registrations can pick a bus seat.';
  end if;

  if not exists (select 1 from public.events e where e.id = v_reg.event_id and e.has_bus_seating) then
    raise exception 'BUS_SEATING_DISABLED' using detail = 'This event does not have bus seating.';
  end if;

  -- Already holding this exact seat: nothing to do.
  select * into v_seat from public.bus_seats s
  where s.event_id = v_reg.event_id and s.bus_label = p_bus_label and s.seat_no = p_seat_no
    and s.registration_id = v_reg.id;
  if found then
    return v_seat;
  end if;

  -- Release any current seat first (keeps the one-seat-per-registration index happy).
  update public.bus_seats set registration_id = null where registration_id = v_reg.id;

  -- Atomic claim. A concurrent claimer blocks on the row lock, then re-checks
  -- "registration_id is null" after we commit and gets zero rows.
  update public.bus_seats s
  set registration_id = v_reg.id
  where s.event_id = v_reg.event_id
    and s.bus_label = p_bus_label
    and s.seat_no = p_seat_no
    and s.registration_id is null
  returning * into v_seat;

  if not found then
    if exists (
      select 1 from public.bus_seats s
      where s.event_id = v_reg.event_id and s.bus_label = p_bus_label and s.seat_no = p_seat_no
    ) then
      raise exception 'SEAT_TAKEN' using detail = 'That seat has just been taken. Please pick another.';
    else
      raise exception 'SEAT_NOT_FOUND' using errcode = 'P0002', detail = 'That seat does not exist.';
    end if;
    -- Raising rolls back the release above, so the attendee keeps their old seat.
  end if;

  return v_seat;
end;
$$;

-- Free seats for an event the caller holds a confirmed registration for.
create or replace function public.available_bus_seats(p_event_id uuid)
returns table (bus_label text, seat_no integer)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.require_user();

  if not (
    public.can_manage_event(p_event_id)
    or exists (
      select 1 from public.registrations r
      where r.event_id = p_event_id and r.user_id = auth.uid() and r.status = 'confirmed'
    )
  ) then
    raise exception 'FORBIDDEN' using errcode = '42501',
      detail = 'You need a confirmed registration to view bus seats.';
  end if;

  return query
    select s.bus_label, s.seat_no
    from public.bus_seats s
    where s.event_id = p_event_id and s.registration_id is null
    order by s.bus_label, s.seat_no;
end;
$$;

-- ---------------------------------------------------------------------------
-- Admin helpers
-- ---------------------------------------------------------------------------
create or replace function public.create_bus_seats(p_event_id uuid, p_bus_label text, p_seat_count integer)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  perform private.require_user();
  if not public.is_admin() then
    raise exception 'FORBIDDEN' using errcode = '42501', detail = 'Only admins can create bus seats.';
  end if;
  if not exists (select 1 from public.events e where e.id = p_event_id and e.has_bus_seating) then
    raise exception 'BUS_SEATING_DISABLED' using detail = 'This event does not have bus seating.';
  end if;
  if p_seat_count is null or p_seat_count < 1 then
    raise exception 'INVALID_SEAT_COUNT' using detail = 'Seat count must be at least 1.';
  end if;

  insert into public.bus_seats (event_id, bus_label, seat_no)
  select p_event_id, btrim(p_bus_label), n from generate_series(1, p_seat_count) n
  on conflict (event_id, bus_label, seat_no) do nothing;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

create or replace function public.set_user_role(p_user_id uuid, p_role public.user_role)
returns public.profiles
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_profile public.profiles;
begin
  perform private.require_user();
  if not public.is_admin() then
    raise exception 'FORBIDDEN' using errcode = '42501', detail = 'Only admins can change roles.';
  end if;
  if p_user_id = auth.uid() and p_role <> 'admin' then
    raise exception 'CANNOT_DEMOTE_SELF' using detail = 'Admins cannot remove their own admin role.';
  end if;

  update public.profiles set role = p_role where id = p_user_id returning * into v_profile;
  if not found then
    raise exception 'PROFILE_NOT_FOUND' using errcode = 'P0002', detail = 'User not found.';
  end if;
  return v_profile;
end;
$$;

-- Spots left for an open event (public, used by the event page).
create or replace function public.event_spots_remaining(p_event_id uuid)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select greatest(0, e.capacity - (
    select count(*) from public.registrations r
    where r.event_id = e.id and r.status not in ('cancelled', 'expired')
  ))::integer
  from public.events e
  where e.id = p_event_id
    and (e.status = 'open' or public.can_manage_event(e.id));
$$;
