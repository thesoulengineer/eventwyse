-- Slice 3: the payment loop.
--
-- Decisions (see docs/handoff/db-contract.md):
--   D5  Under-18s give a guardian's name and phone with their details.
--   D7  Kept as built: paid registrations never wait for approval; approval
--       applies to free events only. approve_registration gains a reason.
--   D8  Payment reminders go events.reminder_hours (default 24) before the deadline.
--   Sender: pg_cron + pg_net call the app's /api/outbox route every minute; the
--   route claims messages with claim_messages and reports with finish_message.

create extension if not exists pg_net with schema extensions;

-- ---------------------------------------------------------------------------
-- 1. Columns
-- ---------------------------------------------------------------------------
alter table public.registrations
  add column guardian_name  text,
  add column guardian_phone text;

alter table public.events
  add column reminder_hours integer not null default 24
    constraint events_reminder_hours_range check (reminder_hours between 1 and 168);

grant insert (reminder_hours), update (reminder_hours) on public.events to authenticated;

alter table public.message_queue
  add column attempts integer not null default 0;

create index message_queue_due_idx on public.message_queue (send_after) where status = 'queued';

-- Age in whole years on the event's first day (Botswana time).
create or replace function private.age_on(p_dob date, p_at timestamptz)
returns integer
language sql
immutable
set search_path = ''
as $$
  select extract(year from age((p_at at time zone 'Africa/Gaborone')::date, p_dob))::integer;
$$;

-- ---------------------------------------------------------------------------
-- 2. Details and registration (D5: guardian for under-18s)
-- ---------------------------------------------------------------------------
create or replace function private.validate_details(p_details jsonb, p_default_name text)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  v_details  jsonb := coalesce(p_details, '{}'::jsonb);
  v_name     text;
  v_whatsapp text;
  v_dob      date;
  v_gender   public.gender;
begin
  v_name := nullif(btrim(coalesce(v_details ->> 'full_name', p_default_name)), '');
  if v_name is null then
    raise exception 'NAME_REQUIRED' using detail = 'Enter your full name.';
  end if;

  v_whatsapp := public.normalise_phone(v_details ->> 'whatsapp');
  if v_whatsapp is null or v_whatsapp !~ '^\+[0-9]{8,15}$' then
    raise exception 'INVALID_WHATSAPP' using detail = 'Enter a valid WhatsApp number.';
  end if;

  begin
    v_dob := (v_details ->> 'date_of_birth')::date;
  exception when others then
    v_dob := null;
  end;
  if v_dob is null or v_dob >= current_date or v_dob < date '1900-01-01' then
    raise exception 'INVALID_DATE_OF_BIRTH' using detail = 'Enter a valid date of birth.';
  end if;

  begin
    v_gender := (v_details ->> 'gender')::public.gender;
  exception when others then
    v_gender := null;
  end;
  if v_gender is null then
    raise exception 'GENDER_REQUIRED' using detail = 'Choose female or male.';
  end if;

  return jsonb_build_object(
    'full_name', v_name, 'whatsapp', v_whatsapp, 'date_of_birth', v_dob, 'gender', v_gender,
    'home_church', nullif(btrim(v_details ->> 'home_church'), ''),
    'guardian_name', nullif(btrim(v_details ->> 'guardian_name'), ''),
    'guardian_phone', public.normalise_phone(nullif(btrim(v_details ->> 'guardian_phone'), '')));
end;
$$;


create or replace function private.create_registration(
  p_event        public.events,
  p_user_id      uuid,
  p_details      jsonb,
  p_answers      jsonb,
  p_package_id   uuid,
  p_wants_bus    boolean,
  p_option_id    uuid,
  p_walk_in      boolean
)
returns public.registrations
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_details jsonb;
  v_answers jsonb;
  v_package public.meal_packages;
  v_option  public.accommodation_options;
  v_amount  numeric(10, 2);
  v_items   jsonb := '[]'::jsonb;
  v_status  public.registration_status;
  v_reg     public.registrations;
  v_due     timestamptz;
begin
  if (select count(*) from public.registrations r
      where r.event_id = p_event.id and r.status not in ('cancelled', 'expired')) >= p_event.capacity then
    raise exception 'EVENT_FULL' using detail = 'This event is full.';
  end if;

  v_details := private.validate_details(p_details,
    case when p_user_id is not null then (select full_name from public.profiles where id = p_user_id) end);
  -- Decision D5: anyone under 18 on the first day gives a guardian.
  if private.age_on((v_details ->> 'date_of_birth')::date, p_event.starts_at) < 18 then
    if v_details ->> 'guardian_name' is null then
      raise exception 'GUARDIAN_REQUIRED' using detail = 'Under-18s need a parent or guardian''s name.';
    end if;
    if coalesce(v_details ->> 'guardian_phone', '') !~ '^\+[0-9]{8,15}$' then
      raise exception 'GUARDIAN_REQUIRED' using detail = 'Enter a valid phone number for the parent or guardian.';
    end if;
  else
    v_details := v_details - 'guardian_name' - 'guardian_phone';
  end if;

  v_answers := private.validate_answers(p_event.id, p_user_id, p_answers, not p_walk_in);

  -- Step 3: add-ons
  if p_package_id is not null then
    select * into v_package from public.meal_packages mp where mp.id = p_package_id and mp.event_id = p_event.id;
    if not found then
      raise exception 'INVALID_MEAL_PACKAGE' using detail = 'That meal package is not offered for this event.';
    end if;
  elsif exists (select 1 from public.meal_packages mp where mp.event_id = p_event.id) then
    raise exception 'MEAL_PACKAGE_REQUIRED' using detail = 'Choose a meal package.';
  end if;

  if coalesce(p_wants_bus, false) and not p_event.transport_enabled then
    raise exception 'NO_TRANSPORT' using detail = 'This event has no bus.';
  end if;

  if p_option_id is not null then
    select * into v_option from public.accommodation_options o where o.id = p_option_id and o.event_id = p_event.id;
    if not found then
      raise exception 'INVALID_ACCOMMODATION' using detail = 'That accommodation is not offered for this event.';
    end if;
    perform private.check_accommodation(v_option, (v_details ->> 'gender')::public.gender);
  elsif exists (select 1 from public.accommodation_options o where o.event_id = p_event.id) then
    raise exception 'ACCOMMODATION_REQUIRED' using detail = 'Choose where you will stay.';
  end if;

  -- Amount due = ticket + every add-on chosen
  if p_event.price > 0 then
    v_items := v_items || jsonb_build_object('label', 'Ticket', 'amount', p_event.price);
  end if;
  if coalesce(v_package.price, 0) > 0 then
    v_items := v_items || jsonb_build_object('label', 'Meals: ' || v_package.name, 'amount', v_package.price);
  end if;
  if coalesce(p_wants_bus, false) and p_event.bus_price > 0 then
    v_items := v_items || jsonb_build_object('label', 'Bus · return', 'amount', p_event.bus_price);
  end if;
  if coalesce(v_option.price, 0) > 0 then
    v_items := v_items || jsonb_build_object('label', 'Accommodation: ' || v_option.name, 'amount', v_option.price);
  end if;
  select coalesce(sum((i ->> 'amount')::numeric), 0) into v_amount from jsonb_array_elements(v_items) i;

  if p_walk_in then
    v_status := 'registered';          -- confirmed below; any money is taken at the desk
  elsif v_amount > 0 then
    v_status := 'awaiting_payment';
  elsif p_event.requires_approval then
    v_status := 'pending_approval';
  else
    v_status := 'registered';          -- confirmed below
  end if;

  update public.events set next_reg_number = next_reg_number + 1 where id = p_event.id;

  insert into public.registrations (
    event_id, user_id, reg_number, status, full_name, whatsapp, date_of_birth, gender, home_church,
    meal_package_id, wants_bus, accommodation_option_id, meals_paid, bus_paid, accommodation_paid, is_walk_in,
    guardian_name, guardian_phone
  ) values (
    p_event.id, p_user_id, p_event.next_reg_number, v_status,
    v_details ->> 'full_name', v_details ->> 'whatsapp', (v_details ->> 'date_of_birth')::date,
    (v_details ->> 'gender')::public.gender, v_details ->> 'home_church',
    p_package_id, coalesce(p_wants_bus, false), p_option_id,
    coalesce(v_package.price, 0),
    case when coalesce(p_wants_bus, false) then p_event.bus_price else 0 end,
    coalesce(v_option.price, 0),
    p_walk_in,
    v_details ->> 'guardian_name', v_details ->> 'guardian_phone'
  )
  returning * into v_reg;

  insert into public.answers (registration_id, question_id, value)
  select v_reg.id, k::uuid, v from jsonb_each(v_answers) as a(k, v);

  if v_amount > 0 then
    v_due := now() + make_interval(hours => p_event.time_to_pay_hours);
    insert into public.payments (registration_id, kind, amount_due, line_items, reference, due_at)
    values (v_reg.id, 'registration', v_amount, v_items, public.reg_code(v_reg.reg_number), v_due);
  end if;

  return v_reg;
end;
$$;


-- ---------------------------------------------------------------------------
-- 3. Messages queued along the way
-- ---------------------------------------------------------------------------
create or replace function public.submit_pop(p_payment_id uuid, p_storage_path text)
returns public.proofs
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid     uuid := private.require_user();
  v_payment public.payments;
  v_reg     public.registrations;
  v_prefix  text;
  v_proof   public.proofs;
begin
  select * into v_payment from public.payments p where p.id = p_payment_id for update;
  if found then
    select * into v_reg from public.registrations r where r.id = v_payment.registration_id for update;
  end if;
  if v_payment.id is null or v_reg.user_id is distinct from v_uid then
    raise exception 'PAYMENT_NOT_FOUND' using errcode = 'P0002', detail = 'Payment not found.';
  end if;

  perform private.require_phase(v_reg.event_id, array['registration_open', 'registration_closed']::public.event_phase[], 'Paying');

  if v_payment.status <> 'awaiting_payment' then
    raise exception 'INVALID_STATUS'
      using detail = format('Proof of payment cannot be submitted while the payment is %s.', v_payment.status);
  end if;
  if v_payment.due_at <= now() then
    raise exception 'PAYMENT_DEADLINE_PASSED' using detail = 'The payment deadline has passed.';
  end if;

  v_prefix := v_reg.event_id::text || '/' || v_reg.id::text || '/';
  if p_storage_path is null
     or p_storage_path not like v_prefix || '_%'
     or p_storage_path like '%..%' then
    raise exception 'INVALID_STORAGE_PATH'
      using detail = 'Upload the file to {event_id}/{registration_id}/{filename} in the pop bucket.';
  end if;
  if not exists (select 1 from storage.objects o where o.bucket_id = 'pop' and o.name = p_storage_path) then
    raise exception 'FILE_NOT_FOUND' using detail = 'Upload the file before submitting it.';
  end if;

  insert into public.proofs (payment_id, storage_path, amount)
  values (v_payment.id, p_storage_path, v_payment.amount_due)
  returning * into v_proof;

  update public.payments
  set status = 'pop_submitted',
      remaining_seconds_at_submit = greatest(0, floor(extract(epoch from (due_at - now()))))::integer
  where id = v_payment.id;

  if v_payment.kind = 'registration' then
    update public.registrations set status = 'pop_submitted' where id = v_reg.id;
  end if;

  perform private.audit('payment.pop_submitted', v_reg.event_id, 'payment', v_payment.id,
    jsonb_build_object('reference', v_payment.reference, 'kind', v_payment.kind, 'proof_id', v_proof.id));
  perform private.enqueue_message(v_reg.id, 'pop_received', jsonb_build_object(
    'price', v_payment.amount_due, 'reference', v_payment.reference));

  return v_proof;
end;
$$;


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
  if not found or not (v_reg.user_id is not distinct from v_uid or public.can_manage_event(v_reg.event_id)) then
    raise exception 'REGISTRATION_NOT_FOUND' using errcode = 'P0002', detail = 'Registration not found.';
  end if;
  perform private.require_phase(v_reg.event_id,
    array['registration_open', 'registration_closed', 'add_ons_closed']::public.event_phase[], 'Cancelling');
  if v_reg.status in ('cancelled', 'expired') then
    raise exception 'INVALID_STATUS' using detail = format('This registration is already %s.', v_reg.status);
  end if;

  v_from := v_reg.status;

  update public.payments set status = 'cancelled', due_at = null
  where registration_id = v_reg.id and status in ('awaiting_payment', 'pop_submitted');

  delete from public.seat_assignments where registration_id = v_reg.id;
  delete from public.bed_assignments where registration_id = v_reg.id;

  update public.registrations set status = 'cancelled' where id = v_reg.id returning * into v_reg;

  perform private.audit('registration.cancelled', v_reg.event_id, 'registration', v_reg.id,
    jsonb_build_object('reg_number', public.reg_code(v_reg.reg_number), 'from', v_from,
                       'by', case when v_reg.user_id = v_uid then 'attendee' else 'staff' end));
  perform private.enqueue_message(v_reg.id, 'cancelled', '{}'::jsonb);
  return v_reg;
end;
$$;


create or replace function private.end_unpaid_payment(p_payment_id uuid, p_to public.payment_status, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_payment public.payments;
  v_event   uuid;
  v_expired boolean;
begin
  update public.payments set status = p_to, due_at = null where id = p_payment_id returning * into v_payment;
  select event_id into v_event from public.registrations where id = v_payment.registration_id;

  if v_payment.kind = 'registration' then
    update public.registrations set status = 'expired'
    where id = v_payment.registration_id and status = 'awaiting_payment';
    v_expired := found;
    delete from public.seat_assignments where registration_id = v_payment.registration_id;
    delete from public.bed_assignments where registration_id = v_payment.registration_id;
    perform private.audit('registration.hold_expired', v_event, 'registration', v_payment.registration_id,
      jsonb_build_object('reference', v_payment.reference, 'reason', p_reason));
    if v_expired then
      perform private.enqueue_message(v_payment.registration_id, 'expired',
        jsonb_build_object('reference', v_payment.reference));
    end if;
  else
    perform private.audit('add_on.change_lapsed', v_event, 'payment', v_payment.id,
      jsonb_build_object('reference', v_payment.reference, 'reason', p_reason));
  end if;
end;
$$;


-- Queues a message whatever its On/Off switch says: for things staff ask for
-- by hand (a broadcast, a direct message, resending a ticket, reminders now).
-- Walk-ins have no account, so nothing is queued for them.
create or replace function private.queue_message(
  p_registration_id uuid,
  p_key             public.message_key,
  p_variables       jsonb default '{}'::jsonb
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_reg   public.registrations;
  v_event public.events;
begin
  select * into v_reg from public.registrations where id = p_registration_id;
  if v_reg.user_id is null then
    return 0;
  end if;
  select * into v_event from public.events where id = v_reg.event_id;

  insert into public.message_queue (registration_id, template_key, channel, variables)
  values (v_reg.id, p_key, 'email', jsonb_build_object(
    'first_name', split_part(btrim(v_reg.full_name), ' ', 1),
    'event',      v_event.title,
    'reg_number', public.reg_code(v_reg.reg_number)
  ) || coalesce(p_variables, '{}'::jsonb));
  return 1;
end;
$$;

create or replace function private.require_manager(p_event_id uuid, p_what text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.require_user();
  if p_event_id is null or not public.can_manage_event(p_event_id) then
    raise exception 'FORBIDDEN' using errcode = '42501', detail = format('You cannot %s for this event.', p_what);
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- 4. approve_registration with a reason (D7: free events that require approval)
-- ---------------------------------------------------------------------------
drop function public.approve_registration(uuid, boolean);

create function public.approve_registration(p_registration_id uuid, p_approve boolean, p_reason text default null)
returns public.registrations
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_reg    public.registrations;
  v_reason text := nullif(btrim(p_reason), '');
begin
  perform private.require_user();
  select * into v_reg from public.registrations r where r.id = p_registration_id for update;
  if not found then
    raise exception 'REGISTRATION_NOT_FOUND' using errcode = 'P0002', detail = 'Registration not found.';
  end if;
  if not public.can_manage_event(v_reg.event_id) then
    raise exception 'FORBIDDEN' using errcode = '42501', detail = 'You cannot approve registrations for this event.';
  end if;
  perform private.require_phase(v_reg.event_id,
    array['registration_open', 'registration_closed', 'add_ons_closed']::public.event_phase[], 'Approving registrations');
  if v_reg.status <> 'pending_approval' then
    raise exception 'INVALID_STATUS'
      using detail = format('Only pending registrations can be approved; this one is %s.', replace(v_reg.status::text, '_', ' '));
  end if;
  if p_approve is null then
    raise exception 'DECISION_REQUIRED' using detail = 'p_approve must be true or false.';
  end if;
  if not p_approve and v_reason is null then
    raise exception 'REASON_REQUIRED' using detail = 'Give a reason; it is sent to the attendee.';
  end if;

  if p_approve then
    perform private.confirm_registration(v_reg.id);
  else
    update public.registrations set status = 'cancelled' where id = v_reg.id;
    perform private.enqueue_message(v_reg.id, 'declined', jsonb_build_object('reason', v_reason));
  end if;

  perform private.audit(case when p_approve then 'registration.approved' else 'registration.declined' end,
    v_reg.event_id, 'registration', v_reg.id,
    jsonb_strip_nulls(jsonb_build_object('reg_number', public.reg_code(v_reg.reg_number), 'reason', v_reason)));

  select * into v_reg from public.registrations where id = v_reg.id;
  return v_reg;
end;
$$;

-- ---------------------------------------------------------------------------
-- 5. set_event_phase: same rules as slice 2 (D9), plus p_notify, which queues
--    the phase_notice message for every active registration.
-- ---------------------------------------------------------------------------
drop function public.set_event_phase(uuid, public.event_phase);

create function public.set_event_phase(p_event_id uuid, p_phase public.event_phase, p_notify boolean default false)
returns public.events
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_event    public.events;
  v_phases   public.event_phase[] := enum_range(null::public.event_phase);
  v_from     integer;
  v_to       integer;
  v_id       uuid;
  v_problems text[];
  v_label    text;
begin
  perform private.require_user();
  select * into v_event from public.events e where e.id = p_event_id for update;
  if not found or not public.can_manage_event(p_event_id) then
    raise exception 'EVENT_NOT_FOUND' using errcode = 'P0002', detail = 'Event not found.';
  end if;

  v_from := array_position(v_phases, v_event.phase);
  v_to := array_position(v_phases, p_phase);

  if v_to = v_from + 1 then
    if v_event.phase = 'draft' then
      if not public.is_super_admin() then
        raise exception 'FORBIDDEN' using errcode = '42501', detail = 'Only a super admin can publish an event.';
      end if;
      v_problems := private.publish_problems(v_event);
      if cardinality(v_problems) > 0 then
        raise exception 'PUBLISH_BLOCKED' using errcode = '22023', detail = array_to_string(v_problems, ' ');
      end if;
    end if;
  elsif v_to = v_from - 1 then
    if p_phase = 'draft' and not public.is_super_admin() then
      raise exception 'FORBIDDEN' using errcode = '42501', detail = 'Only a super admin can move an event back to draft.';
    end if;
  else
    raise exception 'INVALID_PHASE_CHANGE'
      using detail = format('An event moves one phase at a time; it is in %s.', replace(v_event.phase::text, '_', ' '));
  end if;

  update public.events set phase = p_phase where id = p_event_id returning * into v_event;

  if p_phase = 'add_ons_closed' and v_to > v_from then
    for v_id in
      select p.id from public.payments p
      join public.registrations r on r.id = p.registration_id
      where r.event_id = p_event_id and p.status = 'awaiting_payment'
      for update of p
    loop
      perform private.end_unpaid_payment(v_id, 'cancelled', 'add-ons closed');
    end loop;
  end if;

  if coalesce(p_notify, false) and p_phase <> 'draft' then
    v_label := case p_phase
      when 'registration_open'   then 'open for registration'
      when 'registration_closed' then 'closed for registration'
      when 'add_ons_closed'      then 'closed for add-on changes'
      when 'event_day'           then 'happening today'
      when 'wrapped_up'          then 'wrapped up'
    end;
    for v_id in
      select r.id from public.registrations r
      where r.event_id = p_event_id and r.status not in ('cancelled', 'expired')
    loop
      perform private.enqueue_message(v_id, 'phase_notice', jsonb_build_object('phase', v_label));
    end loop;
  end if;

  -- (the events_audit trigger logs the change with old and new phase)
  return v_event;
end;
$$;

-- ---------------------------------------------------------------------------
-- 6. Payment reminders (D8): events.reminder_hours before the deadline.
-- ---------------------------------------------------------------------------
create or replace function public.enqueue_payment_reminders()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row   record;
  v_count integer := 0;
begin
  for v_row in
    select p.* from public.payments p
    join public.registrations r on r.id = p.registration_id
    join public.events e on e.id = r.event_id
    where p.status = 'awaiting_payment'
      and p.reminder_queued_at is null
      and p.due_at > now()
      and p.due_at <= now() + make_interval(hours => e.reminder_hours)
    for update of p
  loop
    perform private.enqueue_message(v_row.registration_id, 'payment_reminder', jsonb_build_object(
      'deadline', v_row.due_at, 'price', v_row.amount_due, 'reference', v_row.reference));
    update public.payments set reminder_queued_at = now() where id = v_row.id;
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;

-- Overview "Send reminder now": every open payment that has not had one.
create or replace function public.send_payment_reminders_now(p_event_id uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row   record;
  v_count integer := 0;
begin
  perform private.require_manager(p_event_id, 'send reminders');
  for v_row in
    select p.* from public.payments p
    join public.registrations r on r.id = p.registration_id
    where r.event_id = p_event_id
      and p.status = 'awaiting_payment'
      and p.reminder_queued_at is null
      and p.due_at > now()
    for update of p
  loop
    v_count := v_count + private.queue_message(v_row.registration_id, 'payment_reminder', jsonb_build_object(
      'deadline', v_row.due_at, 'price', v_row.amount_due, 'reference', v_row.reference));
    update public.payments set reminder_queued_at = now() where id = v_row.id;
  end loop;
  perform private.audit('message.reminders_sent', p_event_id, 'event', p_event_id,
    jsonb_build_object('count', v_count));
  return v_count;
end;
$$;

-- Overview: the event's own reminder time.
create or replace function public.event_overview(p_event_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_event  public.events;
  v_result jsonb;
begin
  select * into v_event from public.events e where e.id = p_event_id;
  if not found or not public.can_manage_event(p_event_id) then
    raise exception 'EVENT_NOT_FOUND' using errcode = 'P0002', detail = 'Event not found.';
  end if;

  select jsonb_build_object(
    'capacity', v_event.capacity,
    'counts', coalesce((
      select jsonb_object_agg(s.status, s.n)
      from (select r.status, count(*)::integer as n
            from public.registrations r where r.event_id = p_event_id
            group by r.status) s), '{}'::jsonb),
    'active', (select count(*)::integer from public.registrations r
               where r.event_id = p_event_id and r.status not in ('cancelled', 'expired')),
    'deadlines_24h', (
      select count(*)::integer from public.payments p
      join public.registrations r on r.id = p.registration_id
      where r.event_id = p_event_id and p.kind = 'registration' and p.status = 'awaiting_payment'
        and p.due_at >= now() and p.due_at < now() + interval '24 hours'),
    'reminder_hours', v_event.reminder_hours,
    'proofs_waiting', (
      select count(*)::integer from public.proofs pr
      join public.payments pa on pa.id = pr.payment_id
      join public.registrations r on r.id = pa.registration_id
      where r.event_id = p_event_id and pr.status = 'submitted' and pa.status = 'pop_submitted'),
    'oldest_proof', (
      select jsonb_build_object('reg_code', public.reg_code(r.reg_number), 'uploaded_at', pr.uploaded_at,
                                'registration_id', r.id)
      from public.proofs pr
      join public.payments pa on pa.id = pr.payment_id
      join public.registrations r on r.id = pa.registration_id
      where r.event_id = p_event_id and pr.status = 'submitted' and pa.status = 'pop_submitted'
      order by pr.uploaded_at
      limit 1),
    'recent', coalesce((
      select jsonb_agg(x order by x.at desc)
      from (select a.id, a.at, a.action, a.target_type, a.details,
                   case when a.actor_id is null then 'System'
                        else coalesce(nullif(btrim(p.full_name), ''), p.email, 'Someone') end as actor_name
            from public.audit_log a
            left join public.profiles p on p.id = a.actor_id
            where a.event_id = p_event_id
            order by a.at desc, a.id desc
            limit 10) x), '[]'::jsonb)
  ) into v_result;

  return v_result;
end;
$$;

-- Organisers may also set reminder_hours.
create or replace function public.update_event_settings(p_event_id uuid, p_changes jsonb)
returns public.events
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_allowed text[] := array['title', 'description', 'venue', 'starts_at', 'ends_at', 'capacity',
                            'registration_closes_at', 'add_ons_close_at', 'cover_path', 'logo_path',
                            'allow_walk_ins', 'reminder_hours'];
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
    title                  = v_new.title,
    description            = v_new.description,
    venue                  = v_new.venue,
    starts_at              = v_new.starts_at,
    ends_at                = v_new.ends_at,
    capacity               = v_new.capacity,
    registration_closes_at = v_new.registration_closes_at,
    add_ons_close_at       = v_new.add_ons_close_at,
    cover_path             = v_new.cover_path,
    logo_path              = v_new.logo_path,
    allow_walk_ins         = v_new.allow_walk_ins,
    reminder_hours         = v_new.reminder_hours
  where id = p_event_id
  returning * into v_event;

  return v_event;
end;
$$;

-- ---------------------------------------------------------------------------
-- 7. The sender. /api/outbox (service role) claims due messages, sends them
--    and reports back. A claim leases the row for 5 minutes, so a crashed run
--    is retried and two runs never send the same message.
-- ---------------------------------------------------------------------------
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
         p.email, t.subject, t.body, r.event_id, e.slug, r.ticket_token
  from claimed c
  join public.registrations r on r.id = c.registration_id
  join public.events e on e.id = r.event_id
  left join public.profiles p on p.id = r.user_id
  left join lateral (
    select mt.subject, mt.body from public.message_templates mt
    where mt.key = c.template_key and mt.channel = c.channel
      and (mt.event_id = r.event_id or mt.event_id is null)
    order by mt.event_id nulls last
    limit 1
  ) t on true;
end;
$$;

-- p_ok: sent. Otherwise retried 3 times (after 5, 10 and 15 minutes), then failed.
create or replace function public.finish_message(p_id uuid, p_ok boolean, p_error text default null)
returns public.message_status
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.message_queue;
begin
  select * into v_row from public.message_queue q where q.id = p_id for update;
  if not found then
    raise exception 'MESSAGE_NOT_FOUND' using errcode = 'P0002', detail = 'Message not found.';
  end if;
  if v_row.status <> 'queued' then
    return v_row.status;
  end if;

  if p_ok then
    update public.message_queue set status = 'sent', sent_at = now(), error = null where id = p_id
    returning * into v_row;
  elsif v_row.attempts >= 4 then
    update public.message_queue set status = 'failed', error = left(p_error, 500) where id = p_id
    returning * into v_row;
  else
    update public.message_queue
    set error = left(p_error, 500), send_after = now() + make_interval(mins => 5 * v_row.attempts)
    where id = p_id
    returning * into v_row;
  end if;
  return v_row.status;
end;
$$;

-- Every minute: if anything is due, ask the app to send it. The URL and the
-- shared secret come from Vault (outbox_url, outbox_secret); without them this
-- does nothing, so a stack without a deployed app is unaffected.
create or replace function private.kick_outbox()
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_url    text;
  v_secret text;
begin
  select s.decrypted_secret into v_url from vault.decrypted_secrets s where s.name = 'outbox_url';
  select s.decrypted_secret into v_secret from vault.decrypted_secrets s where s.name = 'outbox_secret';
  if v_url is null or v_secret is null then
    return null;
  end if;
  if not exists (select 1 from public.message_queue q where q.status = 'queued' and q.send_after <= now()) then
    return null;
  end if;
  return net.http_post(
    url := v_url,
    body := '{}'::jsonb,
    headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || v_secret),
    timeout_milliseconds := 25000
  );
end;
$$;

select cron.schedule('send-outbox', '* * * * *', $$select private.kick_outbox();$$);

-- ---------------------------------------------------------------------------
-- 8. Templates as the Messages screen sees them: the event's copy, else the
--    default. Organisers cannot read defaults directly.
-- ---------------------------------------------------------------------------
create or replace function public.effective_message_templates(p_event_id uuid)
returns table (
  key public.message_key, channel public.message_channel, subject text, body text,
  auto_send boolean, is_custom boolean, template_id uuid
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  perform private.require_manager(p_event_id, 'view messages');
  return query
  select coalesce(ev.key, d.key), coalesce(ev.channel, d.channel),
         coalesce(ev.subject, d.subject), coalesce(ev.body, d.body),
         coalesce(ev.auto_send, d.auto_send), ev.id is not null, ev.id
  from (select * from public.message_templates t where t.event_id is null) d
  full join (select * from public.message_templates t where t.event_id = p_event_id) ev
    on ev.key = d.key and ev.channel = d.channel
  order by 1, 2;
end;
$$;

-- ---------------------------------------------------------------------------
-- 9. Broadcasts and direct messages
-- ---------------------------------------------------------------------------
create or replace function public.broadcast_recipients(p_event_id uuid, p_statuses public.registration_status[])
returns integer
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.require_manager(p_event_id, 'send messages');
  return (select count(*) from public.registrations r
          where r.event_id = p_event_id and r.user_id is not null and r.status = any (p_statuses));
end;
$$;

create or replace function private.check_message(p_subject text, p_body text)
returns void
language plpgsql
immutable
set search_path = ''
as $$
begin
  if nullif(btrim(p_subject), '') is null then
    raise exception 'SUBJECT_REQUIRED' using detail = 'Add a subject.';
  end if;
  if nullif(btrim(p_body), '') is null then
    raise exception 'MESSAGE_REQUIRED' using detail = 'Write a message.';
  end if;
  if length(p_subject) > 200 or length(p_body) > 5000 then
    raise exception 'MESSAGE_TOO_LONG' using detail = 'Keep the subject under 200 characters and the message under 5,000.';
  end if;
end;
$$;

create or replace function public.send_broadcast(
  p_event_id uuid, p_statuses public.registration_status[], p_subject text, p_body text
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id    uuid;
  v_count integer := 0;
begin
  perform private.require_manager(p_event_id, 'send messages');
  perform private.check_message(p_subject, p_body);
  if coalesce(cardinality(p_statuses), 0) = 0 then
    raise exception 'RECIPIENTS_REQUIRED' using detail = 'Choose who gets this message.';
  end if;

  for v_id in
    select r.id from public.registrations r
    where r.event_id = p_event_id and r.user_id is not null and r.status = any (p_statuses)
    order by r.reg_number
  loop
    v_count := v_count + private.queue_message(v_id, 'broadcast',
      jsonb_build_object('subject', btrim(p_subject), 'body', btrim(p_body)));
  end loop;

  perform private.audit('message.broadcast', p_event_id, 'event', p_event_id,
    jsonb_build_object('count', v_count, 'statuses', to_jsonb(p_statuses), 'subject', btrim(p_subject)));
  return v_count;
end;
$$;

create or replace function public.message_attendee(p_registration_id uuid, p_subject text, p_body text)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_reg public.registrations;
begin
  select * into v_reg from public.registrations r where r.id = p_registration_id;
  perform private.require_manager(v_reg.event_id, 'message attendees');
  perform private.check_message(p_subject, p_body);
  if v_reg.user_id is null then
    raise exception 'NO_EMAIL' using detail = 'Walk-ins have no email address.';
  end if;

  perform private.queue_message(v_reg.id, 'direct',
    jsonb_build_object('subject', btrim(p_subject), 'body', btrim(p_body)));
  perform private.audit('message.direct', v_reg.event_id, 'registration', v_reg.id,
    jsonb_build_object('reg_number', public.reg_code(v_reg.reg_number), 'subject', btrim(p_subject)));
  return 1;
end;
$$;

create or replace function public.resend_ticket(p_registration_id uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_reg public.registrations;
begin
  select * into v_reg from public.registrations r where r.id = p_registration_id;
  perform private.require_manager(v_reg.event_id, 'resend tickets');
  if v_reg.status <> 'confirmed' then
    raise exception 'INVALID_STATUS' using detail = 'Only confirmed registrations have a ticket.';
  end if;
  if v_reg.user_id is null then
    raise exception 'NO_EMAIL' using detail = 'Walk-ins have no email address.';
  end if;

  perform private.queue_message(v_reg.id, 'ticket_issued', '{}'::jsonb);
  perform private.audit('registration.ticket_resent', v_reg.event_id, 'registration', v_reg.id,
    jsonb_build_object('reg_number', public.reg_code(v_reg.reg_number)));
  return 1;
end;
$$;

-- ---------------------------------------------------------------------------
-- 10. Internal notes: append-only, staff only.
-- ---------------------------------------------------------------------------
create table public.registration_notes (
  id              uuid primary key default gen_random_uuid(),
  registration_id uuid not null references public.registrations (id) on delete cascade,
  author_id       uuid references public.profiles (id) on delete set null,
  body            text not null check (length(btrim(body)) between 1 and 2000),
  created_at      timestamptz not null default now()
);
create index registration_notes_registration_idx on public.registration_notes (registration_id, created_at);

alter table public.registration_notes enable row level security;
revoke all on public.registration_notes from anon, authenticated;
grant select on public.registration_notes to authenticated;
create policy registration_notes_select on public.registration_notes for select to authenticated
  using (public.can_manage_event(private.registration_event(registration_id)));

create or replace function public.add_registration_note(p_registration_id uuid, p_body text)
returns public.registration_notes
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid  uuid := private.require_user();
  v_reg  public.registrations;
  v_note public.registration_notes;
begin
  select * into v_reg from public.registrations r where r.id = p_registration_id;
  perform private.require_manager(v_reg.event_id, 'add notes');
  if nullif(btrim(p_body), '') is null then
    raise exception 'NOTE_REQUIRED' using detail = 'Write a note first.';
  end if;
  if length(btrim(p_body)) > 2000 then
    raise exception 'MESSAGE_TOO_LONG' using detail = 'Keep notes under 2,000 characters.';
  end if;

  insert into public.registration_notes (registration_id, author_id, body)
  values (v_reg.id, v_uid, btrim(p_body))
  returning * into v_note;

  perform private.audit('registration.note_added', v_reg.event_id, 'registration', v_reg.id,
    jsonb_build_object('reg_number', public.reg_code(v_reg.reg_number), 'note_id', v_note.id));
  return v_note;
end;
$$;

-- ---------------------------------------------------------------------------
-- 11. Attendee record helpers
-- ---------------------------------------------------------------------------
-- History, newest first: audit entries for the registration and its payments,
-- notes, messages and the gate check-in. The app writes the line from
-- kind/action/details.
create or replace function public.registration_history(p_registration_id uuid)
returns table (at timestamptz, kind text, action text, details jsonb, actor_name text)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_reg public.registrations;
begin
  select * into v_reg from public.registrations r where r.id = p_registration_id;
  perform private.require_manager(v_reg.event_id, 'view registrations');

  return query
  select * from (
    select a.at, 'audit'::text, a.action, a.details, coalesce(p.full_name, p.email)
    from public.audit_log a
    left join public.profiles p on p.id = a.actor_id
    where (a.target_type = 'registration' and a.target_id = v_reg.id
           and a.action <> 'registration.note_added')
       or (a.target_type = 'payment'
           and a.target_id in (select pa.id from public.payments pa where pa.registration_id = v_reg.id))
    union all
    select n.created_at, 'note', 'note', jsonb_build_object('body', n.body), coalesce(p.full_name, p.email)
    from public.registration_notes n
    left join public.profiles p on p.id = n.author_id
    where n.registration_id = v_reg.id
    union all
    select coalesce(q.sent_at, q.created_at), 'message', q.template_key::text,
           jsonb_strip_nulls(jsonb_build_object('status', q.status, 'error', q.error,
                                                'subject', q.variables ->> 'subject')),
           null::text
    from public.message_queue q
    where q.registration_id = v_reg.id
    union all
    select g.scanned_at, 'checkin', 'checked_in', '{}'::jsonb, coalesce(p.full_name, p.email)
    from public.gate_checkins g
    left join public.profiles p on p.id = g.staff_id
    where g.registration_id = v_reg.id
  ) h
  order by 1 desc;
end;
$$;

-- The account behind a registration (organisers cannot read other profiles).
create or replace function public.registration_account(p_registration_id uuid)
returns table (email text, account_created_at timestamptz, events_count integer)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_reg public.registrations;
begin
  select * into v_reg from public.registrations r where r.id = p_registration_id;
  perform private.require_manager(v_reg.event_id, 'view registrations');
  return query
  select p.email, p.created_at,
         (select count(distinct r.event_id)::integer from public.registrations r
          where r.user_id = p.id and r.status not in ('cancelled', 'expired'))
  from public.profiles p
  where p.id = v_reg.user_id;
end;
$$;

-- Approvals board: pending registrations, oldest first.
create or replace function public.approval_queue(p_event_id uuid)
returns table (
  registration_id uuid, reg_number text, full_name text, registered_at timestamptz,
  age integer, home_church text, church_unlisted boolean, guardian_name text, guardian_phone text,
  answers_summary text, meal_package text, wants_bus boolean, accommodation text,
  under_18 boolean, first_time boolean
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  perform private.require_manager(p_event_id, 'approve registrations');
  return query
  select r.id, public.reg_code(r.reg_number), r.full_name, r.created_at,
         private.age_on(r.date_of_birth, e.starts_at),
         r.home_church,
         r.home_church is not null
           and not exists (select 1 from public.churches c where lower(c.name) = lower(btrim(r.home_church))),
         r.guardian_name, r.guardian_phone,
         (select string_agg(x.line, ' · ' order by x.sort_order)
          from (select q.sort_order,
                       q.label || ': ' || case jsonb_typeof(a.value)
                         when 'array' then (select string_agg(v #>> '{}', ', ') from jsonb_array_elements(a.value) v)
                         when 'boolean' then case when a.value = 'true'::jsonb then 'Yes' else 'No' end
                         else a.value #>> '{}' end as line
                from public.answers a
                join public.event_questions q on q.id = a.question_id
                where a.registration_id = r.id and q.type <> 'file'
                order by q.sort_order
                limit 3) x),
         mp.name, r.wants_bus, ao.name,
         private.age_on(r.date_of_birth, e.starts_at) < 18,
         r.user_id is null or not exists (
           select 1 from public.registrations o
           where o.user_id = r.user_id and o.id <> r.id and o.status = 'confirmed')
  from public.registrations r
  join public.events e on e.id = r.event_id
  left join public.meal_packages mp on mp.id = r.meal_package_id
  left join public.accommodation_options ao on ao.id = r.accommodation_option_id
  where r.event_id = p_event_id and r.status = 'pending_approval'
  order by r.created_at, r.reg_number;
end;
$$;

-- ---------------------------------------------------------------------------
-- 12. Default email text for the new keys. Broadcasts and direct messages
--     carry their own subject and body.
-- ---------------------------------------------------------------------------
insert into public.message_templates (event_id, key, channel, subject, body, auto_send) values
  (null, 'pop_received', 'email', 'We received your proof of payment for {event}',
   E'Hi {first_name},\n\nThanks, we received your proof of payment of P{price} (reference {reference}). We will check it and email you once it is confirmed. Your deadline is paused while we look.\n\n{link}', true),
  (null, 'declined', 'email', 'Your registration for {event}',
   E'Hi {first_name},\n\nThank you for registering for {event}. Unfortunately we cannot approve your registration ({reg_number}): {reason}\n\nIf you have questions, reply to this email.', true),
  (null, 'expired', 'email', 'Your seat for {event} has been released',
   E'Hi {first_name},\n\nWe did not receive payment for {reg_number} before the deadline, so your seat for {event} has been released.\n\nIf places are still available you can register again:\n\n{link}', true),
  (null, 'cancelled', 'email', 'Your registration for {event} is cancelled',
   E'Hi {first_name},\n\nYour registration {reg_number} for {event} has been cancelled and your seat released.\n\nIf this is a mistake, reply to this email.', true),
  (null, 'phase_notice', 'email', 'Update: {event}',
   E'Hi {first_name},\n\n{event} is now {phase}.\n\n{link}', true),
  (null, 'broadcast', 'email', '{subject}', E'{body}', true),
  (null, 'direct', 'email', '{subject}', E'{body}', true)
on conflict do nothing;

-- ---------------------------------------------------------------------------
-- 13. Grants
-- ---------------------------------------------------------------------------
revoke all on function private.age_on(date, timestamptz) from public, anon, authenticated;
revoke all on function private.queue_message(uuid, public.message_key, jsonb) from public, anon, authenticated;
revoke all on function private.require_manager(uuid, text) from public, anon, authenticated;
revoke all on function private.check_message(text, text) from public, anon, authenticated;
revoke all on function private.kick_outbox() from public, anon, authenticated;

revoke all on function public.claim_messages(integer) from public, anon, authenticated;
revoke all on function public.finish_message(uuid, boolean, text) from public, anon, authenticated;
grant execute on function public.claim_messages(integer) to service_role;
grant execute on function public.finish_message(uuid, boolean, text) to service_role;

revoke all on function public.approve_registration(uuid, boolean, text) from public, anon;
revoke all on function public.set_event_phase(uuid, public.event_phase, boolean) from public, anon;
revoke all on function public.send_payment_reminders_now(uuid) from public, anon;
revoke all on function public.effective_message_templates(uuid) from public, anon;
revoke all on function public.broadcast_recipients(uuid, public.registration_status[]) from public, anon;
revoke all on function public.send_broadcast(uuid, public.registration_status[], text, text) from public, anon;
revoke all on function public.message_attendee(uuid, text, text) from public, anon;
revoke all on function public.resend_ticket(uuid) from public, anon;
revoke all on function public.add_registration_note(uuid, text) from public, anon;
revoke all on function public.registration_history(uuid) from public, anon;
revoke all on function public.registration_account(uuid) from public, anon;
revoke all on function public.approval_queue(uuid) from public, anon;

grant execute on function public.approve_registration(uuid, boolean, text) to authenticated;
grant execute on function public.set_event_phase(uuid, public.event_phase, boolean) to authenticated;
grant execute on function public.send_payment_reminders_now(uuid) to authenticated;
grant execute on function public.effective_message_templates(uuid) to authenticated;
grant execute on function public.broadcast_recipients(uuid, public.registration_status[]) to authenticated;
grant execute on function public.send_broadcast(uuid, public.registration_status[], text, text) to authenticated;
grant execute on function public.message_attendee(uuid, text, text) to authenticated;
grant execute on function public.resend_ticket(uuid) to authenticated;
grant execute on function public.add_registration_note(uuid, text) to authenticated;
grant execute on function public.registration_history(uuid) to authenticated;
grant execute on function public.registration_account(uuid) to authenticated;
grant execute on function public.approval_queue(uuid) to authenticated;
