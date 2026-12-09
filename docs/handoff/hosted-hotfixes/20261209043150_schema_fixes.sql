-- Schema fixes: staff 2FA, phone verification, approval before payment,
-- DOB required, scans (gate/meal/bus), payments + line items, read-only public_events.

-- =====================================================================
-- 20261209000001_schema_fixes.sql
-- EventWyse / Sedibeng event platform
--
-- 1. Staff two-factor: admin and organiser rights need an aal2 session
-- 2. Phone verification: number must be verified before registering
-- 3. Approval before payment: approve -> awaiting payment (paid events)
-- 4. Date of birth (and name) required to register
-- 5. Scans: gate / meal / bus, one scan per ticket per kind per slot
-- 6. Payments: a payment record with line items, linked to each proof
-- 7. Tidy-up: remove write grants on the public_events view
--
-- Leaked-password protection is a dashboard switch, not SQL:
-- Authentication -> Settings -> Password security.
-- =====================================================================


-- ---------------------------------------------------------------------
-- 1. Staff two-factor
-- ---------------------------------------------------------------------
create or replace function private.has_mfa()
returns boolean
language sql
stable
set search_path = ''
as $$
  select coalesce(auth.jwt() ->> 'aal', 'aal1') = 'aal2';
$$;
revoke all on function private.has_mfa() from public, anon, authenticated;

create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.has_mfa() and exists (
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
  select private.has_mfa() and exists (
    select 1
    from public.event_organisers eo
    join public.profiles p on p.id = eo.profile_id
    where eo.event_id = p_event_id
      and eo.profile_id = auth.uid()
      and p.role = 'organiser'
  );
$$;


-- ---------------------------------------------------------------------
-- 2. Phone verification
-- ---------------------------------------------------------------------
alter table public.profiles add column phone_verified_at timestamptz;
-- Users have no column grant on phone_verified_at, so only
-- mark_phone_verified() (service role) can set it.

-- Changing the number clears the verification, unless the same update
-- sets a new verification time (that is mark_phone_verified itself).
create or replace function private.reset_phone_verification()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.phone is distinct from old.phone
     and new.phone_verified_at is not distinct from old.phone_verified_at then
    new.phone_verified_at := null;
  end if;
  return new;
end;
$$;
revoke all on function private.reset_phone_verification() from public, anon, authenticated;

-- Name sorts after profiles_normalise_phone, so it compares normalised numbers.
create trigger profiles_reset_phone_verification
  before update on public.profiles
  for each row execute function private.reset_phone_verification();

-- Called by the server (edge function / API route with the service role key)
-- after the WhatsApp code has been checked. Never callable from the browser.
create or replace function public.mark_phone_verified(p_user_id uuid, p_phone text)
returns public.profiles
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_phone   text := public.normalise_phone(p_phone);
  v_profile public.profiles;
begin
  if v_phone is null or v_phone !~ '^\+[0-9]{8,15}$' then
    raise exception 'INVALID_PHONE' using detail = 'Phone must be in international format, e.g. +26771234567.';
  end if;

  update public.profiles
  set phone = v_phone, phone_verified_at = now()
  where id = p_user_id
  returning * into v_profile;

  if not found then
    raise exception 'PROFILE_NOT_FOUND' using errcode = 'P0002', detail = 'User not found.';
  end if;
  return v_profile;
end;
$$;
revoke all on function public.mark_phone_verified(uuid, text) from public, anon, authenticated;
grant execute on function public.mark_phone_verified(uuid, text) to service_role;


-- ---------------------------------------------------------------------
-- 4. Date of birth sanity (the register() check comes further down)
-- ---------------------------------------------------------------------
alter table public.profiles
  add constraint profiles_dob_sane check (date_of_birth is null or date_of_birth >= date '1900-01-01');


-- ---------------------------------------------------------------------
-- 6a. Registration reference (REG-0001) and payments
-- ---------------------------------------------------------------------
create sequence public.registration_ref_seq;
revoke all on sequence public.registration_ref_seq from public, anon, authenticated;

create or replace function private.next_registration_ref()
returns text
language sql
volatile
set search_path = ''
as $$
  select 'REG-' || lpad(n::text, greatest(4, length(n::text)), '0')
  from (select nextval('public.registration_ref_seq') as n) s;
$$;
revoke all on function private.next_registration_ref() from public, anon, authenticated;

alter table public.registrations
  add column ref text not null default private.next_registration_ref();
alter table public.registrations
  add constraint registrations_ref_key unique (ref);

create type public.payment_status as enum ('pending', 'paid', 'void');

create table public.payments (
  id              uuid primary key default gen_random_uuid(),
  registration_id uuid not null references public.registrations(id),
  reference       text not null unique,
  status          public.payment_status not null default 'pending',
  created_at      timestamptz not null default now(),
  paid_at         timestamptz,
  constraint payments_paid_at_chk check ((status = 'paid') = (paid_at is not null))
);
create unique index payments_one_pending_uq on public.payments (registration_id) where status = 'pending';
create index payments_registration_idx on public.payments (registration_id, created_at);

create table public.payment_items (
  id         uuid primary key default gen_random_uuid(),
  payment_id uuid not null references public.payments(id) on delete cascade,
  kind       text not null check (kind in ('ticket', 'meals', 'bed', 'bus', 'adjustment')),
  label      text not null,
  amount     numeric(10,2) not null check (amount >= 0)
);
create index payment_items_payment_idx on public.payment_items (payment_id);

-- What the review screen shows as "should match".
create view public.payment_totals with (security_invoker = true) as
  select p.id as payment_id, p.registration_id, p.reference, p.status,
         coalesce(sum(i.amount), 0)::numeric(10,2) as total
  from public.payments p
  left join public.payment_items i on i.payment_id = p.id
  group by p.id;

alter table public.payments enable row level security;
alter table public.payment_items enable row level security;

create policy payments_select on public.payments
  for select to authenticated
  using (exists (
    select 1 from public.registrations r
    where r.id = payments.registration_id
      and (r.user_id = (select auth.uid()) or public.can_manage_event(r.event_id))
  ));

create policy payment_items_select on public.payment_items
  for select to authenticated
  using (exists (
    select 1 from public.payments p
    join public.registrations r on r.id = p.registration_id
    where p.id = payment_items.payment_id
      and (r.user_id = (select auth.uid()) or public.can_manage_event(r.event_id))
  ));

revoke all on public.payments, public.payment_items, public.payment_totals from anon, authenticated;
grant select on public.payments, public.payment_items, public.payment_totals to authenticated;

alter table public.payment_proofs
  add column payment_id uuid not null references public.payments(id);
create index payment_proofs_payment_idx on public.payment_proofs (payment_id);

-- Opens the ticket payment for a registration (idempotent).
create or replace function private.open_payment(p_registration_id uuid)
returns public.payments
language plpgsql
set search_path = ''
as $$
declare
  v_reg   public.registrations;
  v_price numeric;
  v_pay   public.payments;
begin
  select * into v_pay from public.payments p
  where p.registration_id = p_registration_id and p.status = 'pending';
  if found then
    return v_pay;
  end if;

  select r.* into v_reg from public.registrations r where r.id = p_registration_id;
  select e.price into v_price from public.events e where e.id = v_reg.event_id;

  insert into public.payments (registration_id, reference)
  values (v_reg.id, v_reg.ref)
  returning * into v_pay;

  insert into public.payment_items (payment_id, kind, label, amount)
  values (v_pay.id, 'ticket', 'Ticket', v_price);

  return v_pay;
end;
$$;
revoke all on function private.open_payment(uuid) from public, anon, authenticated;


-- ---------------------------------------------------------------------
-- 2 + 3 + 4 + 6. register(): checks, approval first, payment record
-- ---------------------------------------------------------------------
create or replace function public.register(p_event_id uuid)
returns public.registrations
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid     uuid := private.require_user();
  v_event   public.events;
  v_profile public.profiles;
  v_status  public.registration_status;
  v_active  integer;
  v_reg     public.registrations;
begin
  select * into v_event from public.events e where e.id = p_event_id for update;
  if not found then
    raise exception 'EVENT_NOT_FOUND' using errcode = 'P0002', detail = 'Event not found.';
  end if;

  if v_event.status <> 'open' then
    raise exception 'EVENT_CLOSED' using detail = 'This event is not open for registration.';
  end if;

  select * into v_profile from public.profiles p where p.id = v_uid;

  if nullif(btrim(v_profile.full_name), '') is null then
    raise exception 'NAME_REQUIRED' using detail = 'Add your full name to your profile before registering.';
  end if;

  if v_profile.date_of_birth is null or v_profile.date_of_birth > current_date then
    raise exception 'DOB_REQUIRED' using detail = 'Add your date of birth to your profile before registering.';
  end if;

  if v_profile.phone is null or v_profile.phone_verified_at is null then
    raise exception 'PHONE_NOT_VERIFIED' using detail = 'Verify your WhatsApp number before registering.';
  end if;

  if exists (
    select 1 from public.registrations r
    where r.event_id = p_event_id and r.user_id = v_uid
      and r.status not in ('cancelled', 'expired')
  ) then
    raise exception 'ALREADY_REGISTERED' using detail = 'You are already registered for this event.';
  end if;

  -- The number is verified as this user's, so telling them it is taken
  -- reveals nothing about anyone else.
  if exists (
    select 1 from public.registrations r
    where r.event_id = p_event_id and r.phone = v_profile.phone
      and r.status not in ('cancelled', 'expired')
  ) then
    raise exception 'DUPLICATE_PHONE' using detail = 'This number is already registered for this event.';
  end if;

  select count(*) into v_active
  from public.registrations r
  where r.event_id = p_event_id and r.status not in ('cancelled', 'expired');

  if v_active >= v_event.capacity then
    raise exception 'EVENT_FULL' using detail = 'This event is full.';
  end if;

  -- Approval comes before payment; the seat is held while waiting.
  if v_event.requires_approval then
    v_status := 'pending_approval';
  elsif v_event.price > 0 then
    v_status := 'awaiting_payment';
  else
    v_status := 'confirmed';
  end if;

  insert into public.registrations (event_id, user_id, phone, status, payment_deadline)
  values (
    p_event_id, v_uid, v_profile.phone, v_status,
    case when v_status = 'awaiting_payment'
         then now() + make_interval(hours => v_event.payment_window_hours) end
  )
  returning * into v_reg;

  perform private.log_transition(v_reg.id, null, v_status, 'registered');

  if v_status = 'awaiting_payment' then
    perform private.open_payment(v_reg.id);
  elsif v_status = 'confirmed' then
    perform private.issue_ticket(v_reg.id);
  end if;

  return v_reg;
end;
$$;


-- ---------------------------------------------------------------------
-- 3. approve_registration(): approve starts the payment clock;
--    declining needs a reason (it is sent to the attendee)
-- ---------------------------------------------------------------------
drop function public.approve_registration(uuid, boolean);

create function public.approve_registration(p_registration_id uuid, p_approve boolean, p_reason text default null)
returns public.registrations
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid   uuid := private.require_user();
  v_reg   public.registrations;
  v_event public.events;
  v_to    public.registration_status;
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

  if not p_approve then
    if nullif(btrim(p_reason), '') is null then
      raise exception 'REASON_REQUIRED' using detail = 'A reason is required when declining.';
    end if;

    update public.registrations set status = 'cancelled' where id = v_reg.id returning * into v_reg;
    perform private.log_transition(v_reg.id, 'pending_approval', 'cancelled', 'declined: ' || btrim(p_reason));
    return v_reg;
  end if;

  select * into v_event from public.events e where e.id = v_reg.event_id;

  if v_event.price > 0 then
    v_to := 'awaiting_payment';
    update public.registrations
    set status = v_to,
        payment_deadline = now() + make_interval(hours => v_event.payment_window_hours)
    where id = v_reg.id
    returning * into v_reg;
    perform private.log_transition(v_reg.id, 'pending_approval', v_to, 'approved');
    perform private.open_payment(v_reg.id);
  else
    v_to := 'confirmed';
    update public.registrations set status = v_to where id = v_reg.id returning * into v_reg;
    perform private.log_transition(v_reg.id, 'pending_approval', v_to, 'approved');
    perform private.issue_ticket(v_reg.id);
  end if;

  return v_reg;
end;
$$;
revoke all on function public.approve_registration(uuid, boolean, text) from public, anon;
grant execute on function public.approve_registration(uuid, boolean, text) to authenticated;


-- ---------------------------------------------------------------------
-- 6. submit_pop(): the proof is attached to the pending payment
-- ---------------------------------------------------------------------
create or replace function public.submit_pop(p_registration_id uuid, p_storage_path text)
returns public.payment_proofs
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid       uuid := private.require_user();
  v_reg       public.registrations;
  v_pay       public.payments;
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

  select * into v_pay from public.payments p
  where p.registration_id = v_reg.id and p.status = 'pending';
  if not found then
    raise exception 'NO_PAYMENT_DUE' using detail = 'There is no payment due for this registration.';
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

  insert into public.payment_proofs (registration_id, payment_id, storage_path)
  values (v_reg.id, v_pay.id, p_storage_path)
  returning * into v_proof;

  update public.registrations
  set status = 'pop_submitted', remaining_seconds_at_submit = v_remaining
  where id = v_reg.id;

  perform private.log_transition(v_reg.id, v_reg.status, 'pop_submitted', null);

  return v_proof;
end;
$$;


-- ---------------------------------------------------------------------
-- 6. review_pop(): approving marks the payment paid
-- ---------------------------------------------------------------------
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

    update public.payments
    set status = 'paid', paid_at = now()
    where id = v_proof.payment_id and status = 'pending';

    v_to := 'confirmed';
    update public.registrations
    set status = v_to, payment_deadline = null, remaining_seconds_at_submit = null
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


-- ---------------------------------------------------------------------
-- 6. cancel_registration() and expire_overdue() void unpaid payments
-- ---------------------------------------------------------------------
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
  update public.payments set status = 'void' where registration_id = v_reg.id and status = 'pending';

  update public.registrations
  set status = 'cancelled', payment_deadline = null
  where id = v_reg.id
  returning * into v_reg;

  perform private.log_transition(v_reg.id, v_from, 'cancelled',
    case when v_reg.user_id = v_uid then 'cancelled by attendee' else 'cancelled by staff' end);

  return v_reg;
end;
$$;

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
  ), _payments as (
    update public.payments p set status = 'void'
    where p.registration_id in (select id from expired) and p.status = 'pending'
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


-- ---------------------------------------------------------------------
-- 5. Scans: gate / meal / bus
--    slot: '' for gate; e.g. 'sat-lunch' for meals; 'bus-1-out' for buses
-- ---------------------------------------------------------------------
create type public.scan_kind as enum ('gate', 'meal', 'bus');

alter table public.check_ins rename to scans;
alter table public.scans rename constraint check_ins_pkey to scans_pkey;
alter table public.scans rename constraint check_ins_ticket_id_fkey to scans_ticket_id_fkey;
alter table public.scans drop constraint check_ins_ticket_id_key;
alter policy check_ins_select on public.scans rename to scans_select;

alter table public.scans
  add column kind public.scan_kind not null default 'gate',
  add column slot text not null default '';

alter table public.scans
  add constraint scans_slot_chk check (
    (kind = 'gate' and slot = '')
    or (kind <> 'gate' and slot ~ '^[a-z0-9]+(-[a-z0-9]+)*$')
  ),
  add constraint scans_once_uq unique (ticket_id, kind, slot);

drop function public.import_check_ins(uuid, jsonb);

-- Rows: [{ "code": "...", "kind": "gate|meal|bus", "slot": "sat-lunch",
--          "scanned_at": "...", "device_id": "scanner-2" }, ...]
-- The earliest scan wins; repeats are counted as duplicates.
create function public.import_scans(p_event_id uuid, p_rows jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_total    integer;
  v_invalid  integer;
  v_unknown  integer;
  v_inserted integer;
begin
  perform private.require_user();
  if not public.can_manage_event(p_event_id) then
    raise exception 'FORBIDDEN' using errcode = '42501', detail = 'You cannot import scans for this event.';
  end if;

  if p_rows is null or jsonb_typeof(p_rows) <> 'array' then
    raise exception 'INVALID_PAYLOAD' using detail = 'p_rows must be a JSON array.';
  end if;

  create temporary table _scan on commit drop as
  select
    upper(btrim(x ->> 'code')) as code,
    case when x ->> 'kind' in ('gate', 'meal', 'bus') then (x ->> 'kind')::public.scan_kind end as kind,
    case when x ->> 'kind' = 'gate' then '' else lower(btrim(coalesce(x ->> 'slot', ''))) end as slot,
    coalesce(nullif(x ->> 'scanned_at', '')::timestamptz, now()) as scanned_at,
    nullif(btrim(x ->> 'device_id'), '') as device_id,
    t.id as ticket_id
  from jsonb_array_elements(p_rows) x
  left join (
    public.tickets t
    join public.registrations r
      on r.id = t.registration_id and r.event_id = p_event_id and r.status = 'confirmed'
  ) on t.code = upper(btrim(x ->> 'code'));

  -- Rows that would break the slot rule are invalid, not errors.
  update _scan set kind = null
  where kind is not null and kind <> 'gate' and slot !~ '^[a-z0-9]+(-[a-z0-9]+)*$';

  select count(*),
         count(*) filter (where kind is null),
         count(*) filter (where kind is not null and ticket_id is null)
  into v_total, v_invalid, v_unknown
  from _scan;

  insert into public.scans (ticket_id, kind, slot, scanned_at, device_id)
  select distinct on (ticket_id, kind, slot) ticket_id, kind, slot, scanned_at, device_id
  from _scan
  where ticket_id is not null and kind is not null
  order by ticket_id, kind, slot, scanned_at
  on conflict (ticket_id, kind, slot) do nothing;
  get diagnostics v_inserted = row_count;

  drop table _scan;

  return jsonb_build_object(
    'inserted',  v_inserted,
    'duplicate', v_total - v_invalid - v_unknown - v_inserted,
    'unknown',   v_unknown,
    'invalid',   v_invalid
  );
end;
$$;
revoke all on function public.import_scans(uuid, jsonb) from public, anon;
grant execute on function public.import_scans(uuid, jsonb) to authenticated;


-- ---------------------------------------------------------------------
-- 7. The public_events view is read-only for clients
-- ---------------------------------------------------------------------
revoke all on public.public_events from anon, authenticated;
grant select on public.public_events to anon, authenticated;

