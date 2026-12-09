-- 12: v2 — registrations, beds, payments, proofs, message templates and queue

-- ---------------------------------------------------------------------------
-- Registrations
-- ---------------------------------------------------------------------------
create table public.registrations (
  id                       uuid primary key default gen_random_uuid(),
  event_id                 uuid not null references public.events (id) on delete restrict,
  -- Null only for walk-ins registered at the help desk.
  user_id                  uuid references public.profiles (id) on delete restrict,
  reg_number               integer not null,
  status                   public.registration_status not null,
  -- Step 1 details, kept per registration.
  full_name                text not null,
  whatsapp                 text not null,
  date_of_birth            date not null,
  gender                   public.gender not null,
  home_church              text,
  -- Step 3 add-ons currently booked. A change waiting for payment is on payments.
  meal_package_id          uuid references public.meal_packages (id) on delete restrict,
  wants_bus                boolean not null default false,
  accommodation_option_id  uuid references public.accommodation_options (id) on delete restrict,
  -- What has been charged per add-on; the base for the price of an upgrade.
  -- Never lowered: moving down is not refunded, so it stays as credit.
  meals_paid               numeric(10, 2) not null default 0,
  bus_paid                 numeric(10, 2) not null default 0,
  accommodation_paid       numeric(10, 2) not null default 0,
  -- Random token encoded in the barcode/QR. Set when the registration is confirmed.
  ticket_token             text unique,
  confirmed_at             timestamptz,
  is_walk_in               boolean not null default false,
  created_at               timestamptz not null default now(),
  updated_at               timestamptz not null default now(),
  constraint registrations_reg_number_unique unique (event_id, reg_number),
  constraint registrations_whatsapp_format check (whatsapp ~ '^\+[0-9]{8,15}$'),
  constraint registrations_name_not_blank check (btrim(full_name) <> ''),
  constraint registrations_paid_non_negative check (meals_paid >= 0 and bus_paid >= 0 and accommodation_paid >= 0),
  -- 12 chars from a 32-symbol alphabet without 0, O, 1, I (60 bits).
  constraint registrations_ticket_token_format check (ticket_token is null or ticket_token ~ '^[A-HJ-NP-Z2-9]{12}$'),
  constraint registrations_confirmed_has_token check (status <> 'confirmed' or ticket_token is not null),
  constraint registrations_account_or_walk_in check (user_id is not null or is_walk_in)
);

-- One active registration per account per event.
create unique index registrations_event_user_active_uq
  on public.registrations (event_id, user_id)
  where status not in ('cancelled', 'expired') and user_id is not null;

create index registrations_event_status_idx on public.registrations (event_id, status);
create index registrations_user_idx on public.registrations (user_id);
create index registrations_meal_package_idx on public.registrations (meal_package_id);
create index registrations_accommodation_idx on public.registrations (accommodation_option_id);

create trigger registrations_set_updated_at before update on public.registrations
  for each row execute function private.set_updated_at();

alter table public.answers
  add constraint answers_registration_fk
  foreign key (registration_id) references public.registrations (id) on delete cascade;

-- Display form of the REG number: REG-0417.
create or replace function public.reg_code(p_reg_number integer)
returns text
language sql
immutable
set search_path = ''
as $$
  select 'REG-' || lpad(p_reg_number::text, 4, '0');
$$;

-- ---------------------------------------------------------------------------
-- Beds: one per registration, numbered 1..block capacity.
-- ---------------------------------------------------------------------------
create table public.bed_assignments (
  registration_id uuid primary key references public.registrations (id) on delete cascade,
  block_id        uuid not null references public.accommodation_blocks (id) on delete cascade,
  bed_number      integer not null,
  assigned_by     uuid references public.profiles (id) on delete set null,  -- null = automatic
  assigned_at     timestamptz not null default now(),
  constraint bed_assignments_unique_bed unique (block_id, bed_number),
  constraint bed_assignments_bed_positive check (bed_number > 0)
);

create index bed_assignments_block_idx on public.bed_assignments (block_id);

create or replace function private.check_bed_in_range()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.bed_number > (select capacity from public.accommodation_blocks where id = new.block_id) then
    raise exception 'BED_NOT_FOUND' using errcode = 'P0002', detail = 'That bed does not exist in this block.';
  end if;
  return new;
end;
$$;

create trigger bed_assignments_check_range before insert or update on public.bed_assignments
  for each row execute function private.check_bed_in_range();

-- A block may not shrink below a bed that is in use.
create or replace function private.check_block_capacity_change()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if exists (select 1 from public.bed_assignments where block_id = new.id and bed_number > new.capacity) then
    raise exception 'CAPACITY_CUTS_BEDS' using detail = 'The new capacity removes beds that are assigned.';
  end if;
  return new;
end;
$$;

create trigger accommodation_blocks_check_capacity before update of capacity on public.accommodation_blocks
  for each row execute function private.check_block_capacity_change();

-- ---------------------------------------------------------------------------
-- Payments: what is owed, and the reference to use on the bank transfer.
--   registration   the first payment: ticket + every add-on chosen   REG-0417
--   meals / bus / accommodation   a later add-on change              REG-0417-M / -B / -A
-- ---------------------------------------------------------------------------
create type public.payment_kind as enum ('registration', 'meals', 'bus', 'accommodation');
create type public.payment_status as enum ('awaiting_payment', 'pop_submitted', 'accepted', 'expired', 'cancelled');
create type public.payment_method as enum ('bank_transfer', 'help_desk');
create type public.proof_status as enum ('submitted', 'accepted', 'rejected');

create table public.payments (
  id                             uuid primary key default gen_random_uuid(),
  registration_id                uuid not null references public.registrations (id) on delete cascade,
  kind                           public.payment_kind not null,
  amount_due                     numeric(10, 2) not null,
  -- [{"label": "Ticket", "amount": 350.00}, {"label": "Meals: Full board", "amount": 420.00}]
  line_items                     jsonb not null,
  reference                      text not null,
  status                         public.payment_status not null default 'awaiting_payment',
  method                         public.payment_method,  -- set when accepted
  due_at                         timestamptz,
  remaining_seconds_at_submit    integer,
  -- Add-on changes: what takes effect when this payment is accepted.
  target_meal_package_id         uuid references public.meal_packages (id) on delete restrict,
  target_accommodation_option_id uuid references public.accommodation_options (id) on delete restrict,
  reminder_queued_at             timestamptz,
  created_at                     timestamptz not null default now(),
  updated_at                     timestamptz not null default now(),
  constraint payments_amount_positive check (amount_due > 0),
  constraint payments_line_items_array check (jsonb_typeof(line_items) = 'array'),
  constraint payments_reference_unique unique (registration_id, reference),
  constraint payments_targets check (
    case kind
      when 'meals'         then target_meal_package_id is not null and target_accommodation_option_id is null
      when 'accommodation' then target_accommodation_option_id is not null and target_meal_package_id is null
      else target_meal_package_id is null and target_accommodation_option_id is null
    end),
  constraint payments_remaining_non_negative check (remaining_seconds_at_submit is null or remaining_seconds_at_submit >= 0),
  constraint payments_open_has_due check (status <> 'awaiting_payment' or due_at is not null),
  constraint payments_accepted_has_method check ((status = 'accepted') = (method is not null))
);

-- At most one open payment per kind per registration.
create unique index payments_one_open_per_kind_uq
  on public.payments (registration_id, kind)
  where status in ('awaiting_payment', 'pop_submitted');

create index payments_overdue_idx on public.payments (due_at) where status = 'awaiting_payment';
create index payments_target_accommodation_idx on public.payments (target_accommodation_option_id)
  where status in ('awaiting_payment', 'pop_submitted');

create trigger payments_set_updated_at before update on public.payments
  for each row execute function private.set_updated_at();

-- ---------------------------------------------------------------------------
-- Proofs of payment: every upload is kept.
-- ---------------------------------------------------------------------------
create table public.proofs (
  id               uuid primary key default gen_random_uuid(),
  payment_id       uuid not null references public.payments (id) on delete cascade,
  storage_path     text not null,
  amount           numeric(10, 2) not null,
  uploaded_at      timestamptz not null default now(),
  status           public.proof_status not null default 'submitted',
  rejection_reason text,
  reviewed_by      uuid references public.profiles (id) on delete set null,
  reviewed_at      timestamptz,
  constraint proofs_rejection_needs_reason
    check (status <> 'rejected' or nullif(btrim(rejection_reason), '') is not null),
  constraint proofs_review_complete
    check ((status = 'submitted') = (reviewed_at is null))
);

create index proofs_payment_idx on public.proofs (payment_id, uploaded_at);
create unique index proofs_one_submitted_uq on public.proofs (payment_id) where status = 'submitted';

-- ---------------------------------------------------------------------------
-- Messages: templates and an outgoing queue. Nothing sends yet; a sender
-- (edge function + email provider) will drain message_queue later.
-- ---------------------------------------------------------------------------
create type public.message_key as enum ('seat_held', 'payment_reminder', 'pop_rejected', 'ticket_issued', 'bus_details');
create type public.message_channel as enum ('email', 'whatsapp');
create type public.message_status as enum ('queued', 'sent', 'failed', 'cancelled');

-- event_id null = workspace default; an event row overrides it.
create table public.message_templates (
  id         uuid primary key default gen_random_uuid(),
  event_id   uuid references public.events (id) on delete cascade,
  key        public.message_key not null,
  channel    public.message_channel not null,
  subject    text,
  body       text not null,
  auto_send  boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index message_templates_default_uq on public.message_templates (key, channel) where event_id is null;
create unique index message_templates_event_uq on public.message_templates (event_id, key, channel) where event_id is not null;

create trigger message_templates_set_updated_at before update on public.message_templates
  for each row execute function private.set_updated_at();

create table public.message_queue (
  id              uuid primary key default gen_random_uuid(),
  registration_id uuid not null references public.registrations (id) on delete cascade,
  template_key    public.message_key not null,
  channel         public.message_channel not null,
  -- Values for {first_name}, {event}, {deadline}, {price}, {reason}, ...
  variables       jsonb not null default '{}'::jsonb,
  status          public.message_status not null default 'queued',
  send_after      timestamptz not null default now(),
  sent_at         timestamptz,
  error           text,
  created_at      timestamptz not null default now()
);

create index message_queue_pending_idx on public.message_queue (send_after) where status = 'queued';
create index message_queue_registration_idx on public.message_queue (registration_id, created_at);

-- Queue a message on every channel whose effective template has auto_send on.
-- Only email is queued while WhatsApp is out of scope. Walk-ins (no account)
-- get no messages.
create or replace function private.enqueue_message(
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
  v_vars  jsonb;
  v_count integer;
begin
  select * into v_reg from public.registrations where id = p_registration_id;
  if v_reg.user_id is null then
    return 0;
  end if;
  select * into v_event from public.events where id = v_reg.event_id;

  v_vars := jsonb_build_object(
    'first_name', split_part(btrim(v_reg.full_name), ' ', 1),
    'event',      v_event.title,
    'reg_number', public.reg_code(v_reg.reg_number)
  ) || coalesce(p_variables, '{}'::jsonb);

  insert into public.message_queue (registration_id, template_key, channel, variables)
  select v_reg.id, p_key, c.channel, v_vars
  from (values ('email'::public.message_channel)) c(channel)
  where coalesce(
    (select t.auto_send from public.message_templates t
     where t.event_id = v_reg.event_id and t.key = p_key and t.channel = c.channel),
    (select t.auto_send from public.message_templates t
     where t.event_id is null and t.key = p_key and t.channel = c.channel),
    false);
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;
