-- 13: v2 — registration, payment, add-on and phase RPCs
--
-- Error convention (unchanged from v1): MESSAGE is a stable code, DETAIL is
-- readable text. 42501 = not allowed, P0002 = not found, P0001 = rule violation.
-- EVENT_PHASE = the action is not allowed in the event's current phase.

-- ---------------------------------------------------------------------------
-- Ticket tokens and confirmation
-- ---------------------------------------------------------------------------
create or replace function private.generate_ticket_token()
returns text
language plpgsql
volatile
set search_path = ''
as $$
declare
  c_alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  v_bytes bytea := extensions.gen_random_bytes(12);
  v_token text := '';
begin
  for i in 0..11 loop
    v_token := v_token || substr(c_alphabet, (get_byte(v_bytes, i) % 32) + 1, 1);
  end loop;
  return v_token;
end;
$$;

-- Confirms a registration, gives it a ticket token and (if it booked a bedded
-- accommodation option) a bed. Idempotent.
create or replace function private.confirm_registration(p_registration_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  loop
    begin
      update public.registrations
      set status = 'confirmed',
          confirmed_at = coalesce(confirmed_at, now()),
          ticket_token = coalesce(ticket_token, private.generate_ticket_token())
      where id = p_registration_id;
      exit;
    exception when unique_violation then
      -- token collision (very unlikely): try another
    end;
  end loop;

  perform private.auto_assign_bed(p_registration_id);
  perform private.enqueue_message(p_registration_id, 'ticket_issued', '{}'::jsonb);
end;
$$;

-- ---------------------------------------------------------------------------
-- Step 1: details. Returns the cleaned values or raises.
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
    'home_church', nullif(btrim(v_details ->> 'home_church'), ''));
end;
$$;

-- ---------------------------------------------------------------------------
-- Step 2: answers. Returns the cleaned {question_id: value} map of visible,
-- answered questions; answers to hidden questions are dropped. show_if is
-- evaluated against answers to questions earlier in sort order.
-- ---------------------------------------------------------------------------
create or replace function private.is_blank_answer(p_value jsonb)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select p_value is null
      or jsonb_typeof(p_value) = 'null'
      or (jsonb_typeof(p_value) = 'string' and btrim(p_value #>> '{}') = '')
      or (jsonb_typeof(p_value) = 'array' and jsonb_array_length(p_value) = 0);
$$;

create or replace function private.validate_answers(
  p_event_id uuid, p_user_id uuid, p_answers jsonb, p_enforce_required boolean default true)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_answers jsonb := coalesce(p_answers, '{}'::jsonb);
  v_clean   jsonb := '{}'::jsonb;
  v_q       public.event_questions;
  v_value   jsonb;
  v_ref     jsonb;
  v_key     text;
  v_bad     boolean;
begin
  if jsonb_typeof(v_answers) <> 'object' then
    raise exception 'INVALID_ANSWERS' using detail = 'Answers must be a JSON object keyed by question id.';
  end if;

  for v_key in select jsonb_object_keys(v_answers) loop
    if v_key !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
       or not exists (select 1 from public.event_questions q where q.id = v_key::uuid and q.event_id = p_event_id) then
      raise exception 'UNKNOWN_QUESTION' using detail = format('%s is not a question of this event.', v_key);
    end if;
  end loop;

  for v_q in
    select * from public.event_questions q where q.event_id = p_event_id order by q.sort_order, q.created_at, q.id
  loop
    if v_q.show_if is not null then
      v_ref := v_clean -> (v_q.show_if ->> 'question_id');
      if v_ref is null then
        continue;
      end if;
      if v_q.show_if ? 'equals' then
        if v_ref is distinct from v_q.show_if -> 'equals'
           and not (jsonb_typeof(v_ref) = 'array' and v_ref @> jsonb_build_array(v_q.show_if -> 'equals')) then
          continue;
        end if;
      elsif not exists (select 1 from jsonb_array_elements(v_q.show_if -> 'in') x where x = v_ref) then
        continue;
      end if;
    end if;

    v_value := v_answers -> v_q.id::text;

    if private.is_blank_answer(v_value) then
      if v_q.required and p_enforce_required then
        raise exception 'ANSWER_REQUIRED' using detail = format('"%s" is required.', v_q.label);
      end if;
      continue;
    end if;

    v_bad := case v_q.type
      when 'short_text' then jsonb_typeof(v_value) <> 'string' or length(v_value #>> '{}') > 500
      when 'long_text'  then jsonb_typeof(v_value) <> 'string' or length(v_value #>> '{}') > 5000
      when 'yes_no'     then jsonb_typeof(v_value) <> 'boolean'
      when 'number'     then jsonb_typeof(v_value) <> 'number'
      when 'date'       then jsonb_typeof(v_value) <> 'string' or (v_value #>> '{}') !~ '^\d{4}-\d{2}-\d{2}$'
      when 'single_choice' then jsonb_typeof(v_value) <> 'string' or not (v_q.options @> jsonb_build_array(v_value))
      when 'multiple_choice' then
        jsonb_typeof(v_value) <> 'array'
        or exists (select 1 from jsonb_array_elements(v_value) x
                   where jsonb_typeof(x) <> 'string' or not (v_q.options @> jsonb_build_array(x)))
        or (select count(*) <> count(distinct x) from jsonb_array_elements(v_value) x)
      when 'file' then
        p_user_id is null
        or jsonb_typeof(v_value) <> 'string'
        or (v_value #>> '{}') not like p_event_id::text || '/' || p_user_id::text || '/_%'
        or (v_value #>> '{}') like '%..%'
        or not exists (select 1 from storage.objects o where o.bucket_id = 'answers' and o.name = v_value #>> '{}')
      else true
    end;

    if not v_bad and v_q.type = 'date' then
      begin
        perform (v_value #>> '{}')::date;
      exception when others then
        v_bad := true;
      end;
    end if;

    if v_bad then
      raise exception 'INVALID_ANSWER' using detail = format('The answer to "%s" is not valid.', v_q.label);
    end if;

    v_clean := v_clean || jsonb_build_object(v_q.id::text, v_value);
  end loop;

  return v_clean;
end;
$$;

-- ---------------------------------------------------------------------------
-- Accommodation helpers
-- ---------------------------------------------------------------------------
-- Places taken on an option: active registrations booked on it, plus open
-- accommodation change payments that would move someone onto it.
create or replace function private.accommodation_taken(p_option_id uuid)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select (
    (select count(*) from public.registrations r
     where r.accommodation_option_id = p_option_id and r.status not in ('cancelled', 'expired'))
    +
    (select count(*) from public.payments p
     where p.target_accommodation_option_id = p_option_id and p.status in ('awaiting_payment', 'pop_submitted'))
  )::integer;
$$;

-- Raises unless this person may book the option now.
create or replace function private.check_accommodation(p_option public.accommodation_options, p_gender public.gender)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (p_option.gender_rule = 'women' and p_gender <> 'female')
     or (p_option.gender_rule = 'men' and p_gender <> 'male') then
    raise exception 'ACCOMMODATION_GENDER' using detail = format('%s is for %s only.', p_option.name, p_option.gender_rule);
  end if;
  -- Serialise bookings per option so the capacity check is race-free.
  perform 1 from public.accommodation_options o where o.id = p_option.id for update;
  if p_option.capacity is not null and private.accommodation_taken(p_option.id) >= p_option.capacity then
    raise exception 'ACCOMMODATION_FULL' using detail = format('%s is full.', p_option.name);
  end if;
end;
$$;

-- Gives a confirmed registration a bed in its option, if the option has blocks.
-- Prefers blocks already holding the same gender, then sort order. No free bed
-- = the booking shows on the "waiting for a bed" list.
create or replace function private.auto_assign_bed(p_registration_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_reg    public.registrations;
  v_rule   public.gender_rule;
  v_block  public.accommodation_blocks;
  v_bed    integer;
begin
  select * into v_reg from public.registrations where id = p_registration_id;
  if v_reg.status <> 'confirmed' or v_reg.accommodation_option_id is null
     or exists (select 1 from public.bed_assignments where registration_id = v_reg.id) then
    return false;
  end if;
  select gender_rule into v_rule from public.accommodation_options where id = v_reg.accommodation_option_id;

  for v_block in
    select b.* from public.accommodation_blocks b
    where b.option_id = v_reg.accommodation_option_id
      and (v_rule <> 'same_gender' or b.gender is null or b.gender = v_reg.gender)
    order by (b.gender is null), b.sort_order, b.name
    for update
  loop
    select min(n) into v_bed
    from generate_series(1, v_block.capacity) n
    where not exists (select 1 from public.bed_assignments ba where ba.block_id = v_block.id and ba.bed_number = n);

    if v_bed is not null then
      insert into public.bed_assignments (registration_id, block_id, bed_number) values (v_reg.id, v_block.id, v_bed);
      if v_rule = 'same_gender' and v_block.gender is null then
        update public.accommodation_blocks set gender = v_reg.gender where id = v_block.id;
      end if;
      return true;
    end if;
  end loop;
  return false;
end;
$$;

-- ---------------------------------------------------------------------------
-- Shared by hold_seat and help-desk walk-ins: validate and create a
-- registration (+ answers, + payment when something is owed).
-- The caller must hold the event row lock.
-- ---------------------------------------------------------------------------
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
    meal_package_id, wants_bus, accommodation_option_id, meals_paid, bus_paid, accommodation_paid, is_walk_in
  ) values (
    p_event.id, p_user_id, p_event.next_reg_number, v_status,
    v_details ->> 'full_name', v_details ->> 'whatsapp', (v_details ->> 'date_of_birth')::date,
    (v_details ->> 'gender')::public.gender, v_details ->> 'home_church',
    p_package_id, coalesce(p_wants_bus, false), p_option_id,
    coalesce(v_package.price, 0),
    case when coalesce(p_wants_bus, false) then p_event.bus_price else 0 end,
    coalesce(v_option.price, 0),
    p_walk_in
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
-- hold_seat: step 4 "Review and hold seat". Steps 1-3 live in the app.
-- p_details: {"full_name", "whatsapp", "date_of_birth", "gender": "female"|"male", "home_church"}
-- p_answers: {"<question_id>": <value>, ...}
-- ---------------------------------------------------------------------------
create or replace function public.hold_seat(
  p_event_id                uuid,
  p_details                 jsonb,
  p_answers                 jsonb default '{}'::jsonb,
  p_meal_package_id         uuid default null,
  p_wants_bus               boolean default false,
  p_accommodation_option_id uuid default null
)
returns public.registrations
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid     uuid := private.require_user();
  v_event   public.events;
  v_reg     public.registrations;
  v_payment public.payments;
begin
  if not exists (select 1 from auth.users u where u.id = v_uid and u.email_confirmed_at is not null) then
    raise exception 'EMAIL_NOT_VERIFIED' using detail = 'Verify your email address before registering.';
  end if;

  -- Serialises holds per event: the capacity check and REG numbers are race-free.
  select * into v_event from public.events e where e.id = p_event_id for update;
  if not found or v_event.phase = 'draft' then
    raise exception 'EVENT_NOT_FOUND' using errcode = 'P0002', detail = 'Event not found.';
  end if;
  if v_event.phase <> 'registration_open'
     or (v_event.registration_closes_at is not null and v_event.registration_closes_at <= now())
     or v_event.starts_at <= now() then
    raise exception 'REGISTRATION_CLOSED' using detail = 'Registration for this event has closed.';
  end if;

  if exists (select 1 from public.registrations r
             where r.event_id = p_event_id and r.user_id = v_uid and r.status not in ('cancelled', 'expired')) then
    raise exception 'ALREADY_REGISTERED' using detail = 'You are already registered for this event.';
  end if;

  v_reg := private.create_registration(v_event, v_uid, p_details, p_answers,
                                       p_meal_package_id, p_wants_bus, p_accommodation_option_id, false);

  -- Pre-fill for next time.
  update public.profiles
  set full_name = coalesce(full_name, v_reg.full_name),
      whatsapp = v_reg.whatsapp,
      date_of_birth = v_reg.date_of_birth,
      gender = v_reg.gender,
      home_church = coalesce(v_reg.home_church, home_church)
  where id = v_uid;

  select * into v_payment from public.payments where registration_id = v_reg.id and kind = 'registration';

  perform private.audit('registration.created', p_event_id, 'registration', v_reg.id,
    jsonb_build_object('reg_number', public.reg_code(v_reg.reg_number), 'status', v_reg.status,
                       'amount_due', coalesce(v_payment.amount_due, 0)));
  perform private.enqueue_message(v_reg.id, 'seat_held', jsonb_build_object(
    'price', coalesce(v_payment.amount_due, 0), 'deadline', v_payment.due_at,
    'reference', public.reg_code(v_reg.reg_number)));

  if v_reg.status = 'registered' then
    perform private.confirm_registration(v_reg.id);
  end if;

  select * into v_reg from public.registrations where id = v_reg.id;
  return v_reg;
end;
$$;

-- ---------------------------------------------------------------------------
-- Applying an add-on change (after payment, or at once when nothing is owed).
-- Paid amounts only ever go up: moving down is not refunded.
-- ---------------------------------------------------------------------------
create or replace function private.apply_add_on(
  p_registration_id uuid,
  p_kind            public.payment_kind,
  p_package_id      uuid,
  p_wants_bus       boolean,
  p_option_id       uuid,
  p_paid            numeric
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_kind = 'meals' then
    update public.registrations
    set meal_package_id = p_package_id, meals_paid = meals_paid + coalesce(p_paid, 0)
    where id = p_registration_id;
  elsif p_kind = 'bus' then
    update public.registrations
    set wants_bus = p_wants_bus, bus_paid = bus_paid + coalesce(p_paid, 0)
    where id = p_registration_id;
    if not p_wants_bus then
      delete from public.seat_assignments where registration_id = p_registration_id;
    end if;
  elsif p_kind = 'accommodation' then
    update public.registrations
    set accommodation_option_id = p_option_id, accommodation_paid = accommodation_paid + coalesce(p_paid, 0)
    where id = p_registration_id;
    delete from public.bed_assignments where registration_id = p_registration_id;
    perform private.auto_assign_bed(p_registration_id);
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- request_add_on_change: add, upgrade, move down or remove one add-on.
-- Pass the new choice for p_kind: p_meal_package_id (meals), p_wants_bus
-- (bus) or p_accommodation_option_id (accommodation).
-- Costs more than what was already paid for that add-on -> a new payment
-- for the difference (REG-0417-M / -B / -A, numbered after the first).
-- Costs the same or less -> applied at once, no refund.
-- Returns {"applied": bool, "payment_id", "amount_due", "reference"}.
-- ---------------------------------------------------------------------------
create or replace function public.request_add_on_change(
  p_registration_id         uuid,
  p_kind                    public.payment_kind,
  p_meal_package_id         uuid default null,
  p_wants_bus               boolean default null,
  p_accommodation_option_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid       uuid := private.require_user();
  v_reg       public.registrations;
  v_event     public.events;
  v_package   public.meal_packages;
  v_option    public.accommodation_options;
  v_old_label text;
  v_new_label text;
  v_new_price numeric(10, 2);
  v_paid      numeric(10, 2);
  v_amount    numeric(10, 2);
  v_suffix    text;
  v_n         integer;
  v_payment   public.payments;
begin
  select * into v_reg from public.registrations r where r.id = p_registration_id for update;
  if not found or v_reg.user_id is distinct from v_uid then
    raise exception 'REGISTRATION_NOT_FOUND' using errcode = 'P0002', detail = 'Registration not found.';
  end if;
  select * into v_event from public.events where id = v_reg.event_id;

  perform private.require_phase(v_event.id, array['registration_open', 'registration_closed']::public.event_phase[], 'Changing add-ons');
  if v_event.add_ons_close_at is not null and v_event.add_ons_close_at <= now() then
    raise exception 'ADD_ONS_CLOSED' using detail = 'Add-on changes for this event have closed.';
  end if;
  if v_reg.status <> 'confirmed' then
    raise exception 'INVALID_STATUS' using detail = 'Add-ons can be changed once your registration is confirmed.';
  end if;
  if p_kind = 'registration' then
    raise exception 'INVALID_ADD_ON' using detail = 'Choose meals, bus or accommodation.';
  end if;
  if exists (select 1 from public.payments p where p.registration_id = v_reg.id and p.kind = p_kind
             and p.status in ('awaiting_payment', 'pop_submitted')) then
    raise exception 'PAYMENT_PENDING' using detail = 'Finish the payment for your last change first.';
  end if;

  if p_kind = 'meals' then
    if p_meal_package_id is not distinct from v_reg.meal_package_id then
      raise exception 'NO_CHANGE' using detail = 'That is your current choice.';
    end if;
    if p_meal_package_id is not null then
      select * into v_package from public.meal_packages mp where mp.id = p_meal_package_id and mp.event_id = v_event.id;
      if not found then
        raise exception 'INVALID_MEAL_PACKAGE' using detail = 'That meal package is not offered for this event.';
      end if;
    elsif exists (select 1 from public.meal_packages mp where mp.event_id = v_event.id) then
      raise exception 'MEAL_PACKAGE_REQUIRED' using detail = 'Choose a meal package.';
    end if;
    v_new_price := coalesce(v_package.price, 0);
    v_paid := v_reg.meals_paid;
    v_old_label := coalesce((select name from public.meal_packages where id = v_reg.meal_package_id), 'No meals');
    v_new_label := 'Meals: ' || v_old_label || ' → ' || coalesce(v_package.name, 'No meals');
    v_suffix := 'M';

  elsif p_kind = 'bus' then
    if p_wants_bus is null or p_wants_bus = v_reg.wants_bus then
      raise exception 'NO_CHANGE' using detail = 'That is your current choice.';
    end if;
    if p_wants_bus and not v_event.transport_enabled then
      raise exception 'NO_TRANSPORT' using detail = 'This event has no bus.';
    end if;
    v_new_price := case when p_wants_bus then v_event.bus_price else 0 end;
    v_paid := v_reg.bus_paid;
    v_new_label := case when p_wants_bus then 'Bus · return' else 'No bus' end;
    v_suffix := 'B';

  else -- accommodation
    if p_accommodation_option_id is not distinct from v_reg.accommodation_option_id then
      raise exception 'NO_CHANGE' using detail = 'That is your current choice.';
    end if;
    if p_accommodation_option_id is not null then
      select * into v_option from public.accommodation_options o
      where o.id = p_accommodation_option_id and o.event_id = v_event.id;
      if not found then
        raise exception 'INVALID_ACCOMMODATION' using detail = 'That accommodation is not offered for this event.';
      end if;
      perform private.check_accommodation(v_option, v_reg.gender);
    elsif exists (select 1 from public.accommodation_options o where o.event_id = v_event.id) then
      raise exception 'ACCOMMODATION_REQUIRED' using detail = 'Choose where you will stay.';
    end if;
    v_new_price := coalesce(v_option.price, 0);
    v_paid := v_reg.accommodation_paid;
    v_old_label := coalesce((select name from public.accommodation_options where id = v_reg.accommodation_option_id), 'Not staying');
    v_new_label := 'Accommodation: ' || v_old_label || ' → ' || coalesce(v_option.name, 'Not staying');
    v_suffix := 'A';
  end if;

  v_amount := v_new_price - v_paid;

  -- Same price or cheaper: applied straight away, nothing refunded.
  if v_amount <= 0 then
    perform private.apply_add_on(v_reg.id, p_kind, p_meal_package_id, p_wants_bus, p_accommodation_option_id, 0);
    perform private.audit('add_on.changed', v_event.id, 'registration', v_reg.id,
      jsonb_build_object('kind', p_kind, 'change', v_new_label, 'charged', 0));
    return jsonb_build_object('applied', true, 'payment_id', null, 'amount_due', 0, 'reference', null);
  end if;

  select count(*) + 1 into v_n from public.payments where registration_id = v_reg.id and kind = p_kind;

  insert into public.payments (registration_id, kind, amount_due, line_items, reference, due_at,
                               target_meal_package_id, target_accommodation_option_id)
  values (
    v_reg.id, p_kind, v_amount,
    jsonb_build_array(jsonb_build_object('label', v_new_label, 'amount', v_amount)),
    public.reg_code(v_reg.reg_number) || '-' || v_suffix || case when v_n > 1 then v_n::text else '' end,
    now() + make_interval(hours => v_event.time_to_pay_hours),
    case when p_kind = 'meals' then p_meal_package_id end,
    case when p_kind = 'accommodation' then p_accommodation_option_id end
  )
  returning * into v_payment;

  perform private.audit('add_on.change_requested', v_event.id, 'payment', v_payment.id,
    jsonb_build_object('kind', p_kind, 'change', v_new_label, 'amount', v_amount, 'reference', v_payment.reference));
  return jsonb_build_object('applied', false, 'payment_id', v_payment.id,
                            'amount_due', v_amount, 'reference', v_payment.reference);
end;
$$;

-- ---------------------------------------------------------------------------
-- submit_pop(p_payment_id, p_storage_path)
-- The file goes to pop/{event_id}/{registration_id}/{filename} first.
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

  return v_proof;
end;
$$;

-- Marks a payment accepted and applies what it paid for.
create or replace function private.accept_payment(p_payment_id uuid, p_method public.payment_method)
returns public.payments
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_payment public.payments;
begin
  update public.payments set status = 'accepted', method = p_method, due_at = null
  where id = p_payment_id
  returning * into v_payment;

  if v_payment.kind = 'registration' then
    perform private.confirm_registration(v_payment.registration_id);
  else
    perform private.apply_add_on(v_payment.registration_id, v_payment.kind,
      v_payment.target_meal_package_id, v_payment.kind = 'bus', v_payment.target_accommodation_option_id,
      v_payment.amount_due);
  end if;
  return v_payment;
end;
$$;

-- ---------------------------------------------------------------------------
-- review_pop(p_proof_id, p_accept, p_reason)
-- Accept: registration payment -> confirmed + ticket (+ bed); add-on -> applied.
-- Reject: payment back to awaiting_payment with exactly the time it had left.
-- ---------------------------------------------------------------------------
create or replace function public.review_pop(p_proof_id uuid, p_accept boolean, p_reason text default null)
returns public.payments
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid     uuid := private.require_user();
  v_proof   public.proofs;
  v_payment public.payments;
  v_reg     public.registrations;
  v_due     timestamptz;
begin
  select * into v_proof from public.proofs pr where pr.id = p_proof_id for update;
  if not found then
    raise exception 'PROOF_NOT_FOUND' using errcode = 'P0002', detail = 'Proof of payment not found.';
  end if;
  select * into v_payment from public.payments p where p.id = v_proof.payment_id for update;
  select * into v_reg from public.registrations r where r.id = v_payment.registration_id for update;

  if not public.can_manage_event(v_reg.event_id) then
    raise exception 'FORBIDDEN' using errcode = '42501', detail = 'You cannot review payments for this event.';
  end if;
  perform private.require_phase(v_reg.event_id,
    array['registration_open', 'registration_closed', 'add_ons_closed']::public.event_phase[], 'Reviewing payments');
  if v_proof.status <> 'submitted' then
    raise exception 'PROOF_ALREADY_REVIEWED' using detail = 'This proof of payment has already been reviewed.';
  end if;
  if v_payment.status <> 'pop_submitted' then
    raise exception 'INVALID_STATUS' using detail = format('Cannot review a payment that is %s.', v_payment.status);
  end if;
  if p_accept is null then
    raise exception 'DECISION_REQUIRED' using detail = 'p_accept must be true or false.';
  end if;

  if p_accept then
    update public.proofs set status = 'accepted', reviewed_by = v_uid, reviewed_at = now() where id = v_proof.id;
    v_payment := private.accept_payment(v_payment.id, 'bank_transfer');
    perform private.audit('payment.accepted', v_reg.event_id, 'payment', v_payment.id,
      jsonb_build_object('reference', v_payment.reference, 'kind', v_payment.kind,
                         'amount', v_payment.amount_due, 'proof_id', v_proof.id));
  else
    if nullif(btrim(p_reason), '') is null then
      raise exception 'REASON_REQUIRED' using detail = 'A reason is required when rejecting a proof of payment.';
    end if;

    update public.proofs
    set status = 'rejected', reviewed_by = v_uid, reviewed_at = now(), rejection_reason = btrim(p_reason)
    where id = v_proof.id;

    -- Restore exactly the time that was left at submission; never extend it.
    v_due := now() + make_interval(secs => coalesce(v_payment.remaining_seconds_at_submit, 0));
    update public.payments
    set status = 'awaiting_payment', due_at = v_due, remaining_seconds_at_submit = null, reminder_queued_at = null
    where id = v_payment.id
    returning * into v_payment;

    if v_payment.kind = 'registration' then
      update public.registrations set status = 'awaiting_payment' where id = v_reg.id;
    end if;

    perform private.audit('payment.rejected', v_reg.event_id, 'payment', v_payment.id,
      jsonb_build_object('reference', v_payment.reference, 'kind', v_payment.kind,
                         'reason', btrim(p_reason), 'proof_id', v_proof.id));
    perform private.enqueue_message(v_reg.id, 'pop_rejected', jsonb_build_object(
      'reason', btrim(p_reason), 'deadline', v_due, 'price', v_payment.amount_due,
      'reference', v_payment.reference));
  end if;

  return v_payment;
end;
$$;

-- ---------------------------------------------------------------------------
-- approve_registration (free events that require approval)
-- ---------------------------------------------------------------------------
create or replace function public.approve_registration(p_registration_id uuid, p_approve boolean)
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
      using detail = format('Only pending registrations can be approved; this one is %s.', v_reg.status);
  end if;
  if p_approve is null then
    raise exception 'DECISION_REQUIRED' using detail = 'p_approve must be true or false.';
  end if;

  if p_approve then
    perform private.confirm_registration(v_reg.id);
  else
    update public.registrations set status = 'cancelled' where id = v_reg.id;
  end if;

  perform private.audit(case when p_approve then 'registration.approved' else 'registration.declined' end,
    v_reg.event_id, 'registration', v_reg.id, jsonb_build_object('reg_number', public.reg_code(v_reg.reg_number)));

  select * into v_reg from public.registrations where id = v_reg.id;
  return v_reg;
end;
$$;

-- ---------------------------------------------------------------------------
-- cancel_registration: the attendee, or staff who manage the event.
-- Cancels open payments and frees the bus seat and bed.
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
  return v_reg;
end;
$$;

-- ---------------------------------------------------------------------------
-- Expiring unpaid payments (shared by the cron job and closing add-ons).
-- An unpaid registration hold expires and frees its place; an unpaid add-on
-- change just lapses and the registration keeps what it had.
-- ---------------------------------------------------------------------------
create or replace function private.end_unpaid_payment(p_payment_id uuid, p_to public.payment_status, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_payment public.payments;
  v_event   uuid;
begin
  update public.payments set status = p_to, due_at = null where id = p_payment_id returning * into v_payment;
  select event_id into v_event from public.registrations where id = v_payment.registration_id;

  if v_payment.kind = 'registration' then
    update public.registrations set status = 'expired'
    where id = v_payment.registration_id and status = 'awaiting_payment';
    delete from public.seat_assignments where registration_id = v_payment.registration_id;
    delete from public.bed_assignments where registration_id = v_payment.registration_id;
    perform private.audit('registration.hold_expired', v_event, 'registration', v_payment.registration_id,
      jsonb_build_object('reference', v_payment.reference, 'reason', p_reason));
  else
    perform private.audit('add_on.change_lapsed', v_event, 'payment', v_payment.id,
      jsonb_build_object('reference', v_payment.reference, 'reason', p_reason));
  end if;
end;
$$;

-- Cron, every 5 minutes. pop_submitted never expires.
create or replace function public.expire_overdue()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id    uuid;
  v_count integer := 0;
begin
  for v_id in
    select p.id from public.payments p
    where p.status = 'awaiting_payment' and p.due_at < now()
    order by p.due_at
    for update
  loop
    perform private.end_unpaid_payment(v_id, 'expired', 'payment deadline passed');
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;

-- Payment reminders, 6 hours before the deadline (cron).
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
    where p.status = 'awaiting_payment'
      and p.reminder_queued_at is null
      and p.due_at > now()
      and p.due_at <= now() + interval '6 hours'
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

-- ---------------------------------------------------------------------------
-- set_event_phase: one step forward (assigned organiser or super admin) or
-- one step back (super admin only). The app asks for confirmation first.
-- Entering add_ons_closed ends every unpaid payment; proofs already submitted
-- can still be reviewed.
-- ---------------------------------------------------------------------------
create or replace function public.set_event_phase(p_event_id uuid, p_phase public.event_phase)
returns public.events
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_event  public.events;
  v_phases public.event_phase[] := enum_range(null::public.event_phase);
  v_from   integer;
  v_to     integer;
  v_id     uuid;
begin
  perform private.require_user();
  select * into v_event from public.events e where e.id = p_event_id for update;
  if not found or not public.can_manage_event(p_event_id) then
    raise exception 'EVENT_NOT_FOUND' using errcode = 'P0002', detail = 'Event not found.';
  end if;

  v_from := array_position(v_phases, v_event.phase);
  v_to := array_position(v_phases, p_phase);

  if v_to = v_from + 1 then
    null;  -- forward: organisers and super admins
  elsif v_to = v_from - 1 then
    if not public.is_super_admin() then
      raise exception 'FORBIDDEN' using errcode = '42501', detail = 'Only a super admin can move an event back a phase.';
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

  -- (the events_audit trigger logs the change with old and new phase)
  return v_event;
end;
$$;

-- ---------------------------------------------------------------------------
-- Read helpers
-- ---------------------------------------------------------------------------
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
    and (e.phase <> 'draft' or public.can_manage_event(e.id));
$$;

-- Places left per accommodation option (null = no limit). Public, for step 3.
create or replace function public.accommodation_availability(p_event_id uuid)
returns table (option_id uuid, name text, price numeric, gender_rule public.gender_rule, places_left integer)
language sql
stable
security definer
set search_path = ''
as $$
  select o.id, o.name, o.price, o.gender_rule,
         case when o.capacity is null then null
              else greatest(0, o.capacity - private.accommodation_taken(o.id)) end
  from public.accommodation_options o
  join public.events e on e.id = o.event_id
  where o.event_id = p_event_id
    and (e.phase <> 'draft' or public.can_manage_event(e.id))
  order by o.sort_order, o.name;
$$;

-- Kitchen headcount per meal slot: confirmed registrations whose current
-- package includes the slot, with dietary answers totalled.
create or replace function public.meal_headcounts(p_event_id uuid)
returns table (meal_slot_id uuid, day date, meal public.meal_type, headcount integer, dietary jsonb)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  perform private.require_user();
  if not public.can_manage_event(p_event_id) then
    raise exception 'FORBIDDEN' using errcode = '42501', detail = 'You cannot view kitchen numbers for this event.';
  end if;

  perform private.audit('export.meal_headcounts', p_event_id, 'event', p_event_id, '{}'::jsonb);

  return query
  with diners as (
    select s.id as slot_id, r.id as reg_id
    from public.meal_slots s
    join public.meal_package_slots ps on ps.meal_slot_id = s.id
    join public.registrations r on r.meal_package_id = ps.package_id and r.status = 'confirmed'
    where s.event_id = p_event_id
  ), diet as (
    select d.slot_id, x.v as value
    from diners d
    join public.answers a on a.registration_id = d.reg_id
    join public.event_questions q on q.id = a.question_id and q.is_dietary
    cross join lateral (
      select e #>> '{}' as v
      from jsonb_array_elements(case when jsonb_typeof(a.value) = 'array' then a.value else jsonb_build_array(a.value) end) e
    ) x
  )
  select s.id, s.day, s.meal,
         (select count(*) from diners d where d.slot_id = s.id)::integer,
         coalesce((select jsonb_object_agg(t.value, t.n)
                   from (select value, count(*) n from diet where diet.slot_id = s.id group by value) t),
                  '{}'::jsonb)
  from public.meal_slots s
  where s.event_id = p_event_id
  order by s.day, s.meal;
end;
$$;

-- Registrations export (staff). Logged in the audit log.
create or replace function public.export_registrations(p_event_id uuid)
returns table (
  reg_number text, status public.registration_status, full_name text, email text, whatsapp text,
  date_of_birth date, gender public.gender, home_church text, meal_package text, bus boolean,
  accommodation text, bed text, amount_paid numeric, walk_in boolean, answers jsonb, registered_at timestamptz
)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  perform private.require_user();
  if not public.can_manage_event(p_event_id) then
    raise exception 'FORBIDDEN' using errcode = '42501', detail = 'You cannot export registrations for this event.';
  end if;

  perform private.audit('export.registrations', p_event_id, 'event', p_event_id, '{}'::jsonb);

  return query
  select public.reg_code(r.reg_number), r.status, r.full_name, p.email, r.whatsapp,
         r.date_of_birth, r.gender, r.home_church, mp.name, r.wants_bus, ao.name,
         case when ba.registration_id is not null then ab.name || ' · bed ' || ba.bed_number end,
         coalesce((select sum(pa.amount_due) from public.payments pa
                   where pa.registration_id = r.id and pa.status = 'accepted'), 0),
         r.is_walk_in,
         coalesce((select jsonb_object_agg(q.label, a.value) from public.answers a
                   join public.event_questions q on q.id = a.question_id
                   where a.registration_id = r.id), '{}'::jsonb),
         r.created_at
  from public.registrations r
  left join public.profiles p on p.id = r.user_id
  left join public.meal_packages mp on mp.id = r.meal_package_id
  left join public.accommodation_options ao on ao.id = r.accommodation_option_id
  left join public.bed_assignments ba on ba.registration_id = r.id
  left join public.accommodation_blocks ab on ab.id = ba.block_id
  where r.event_id = p_event_id
  order by r.reg_number;
end;
$$;
