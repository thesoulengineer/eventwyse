-- 02: tables, constraints, indexes, updated_at triggers

create or replace function private.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- profiles
-- ---------------------------------------------------------------------------
create table public.profiles (
  id            uuid primary key references auth.users (id) on delete cascade,
  full_name     text,
  phone         text,
  date_of_birth date,
  role          public.user_role not null default 'attendee',
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  -- Normalised E.164-ish: '+' followed by 8-15 digits (e.g. +26771234567).
  constraint profiles_phone_format check (phone is null or phone ~ '^\+[0-9]{8,15}$')
);

create index profiles_phone_idx on public.profiles (phone);

-- ---------------------------------------------------------------------------
-- events
-- ---------------------------------------------------------------------------
create table public.events (
  id                   uuid primary key default gen_random_uuid(),
  title                text not null,
  slug                 text not null unique,
  description          text,
  venue                text,
  starts_at            timestamptz not null,
  ends_at              timestamptz,
  capacity             integer not null,
  price                numeric(10, 2) not null default 0,
  requires_approval    boolean not null default false,
  payment_window_hours integer not null default 48,
  has_bus_seating      boolean not null default false,
  status               public.event_status not null default 'draft',
  created_by           uuid references public.profiles (id) on delete set null default auth.uid(),
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),
  constraint events_slug_format check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  constraint events_capacity_positive check (capacity > 0),
  constraint events_price_non_negative check (price >= 0),
  constraint events_payment_window_positive check (payment_window_hours > 0),
  constraint events_ends_after_starts check (ends_at is null or ends_at > starts_at)
);

create index events_status_starts_idx on public.events (status, starts_at);

-- ---------------------------------------------------------------------------
-- event_organisers
-- ---------------------------------------------------------------------------
create table public.event_organisers (
  event_id   uuid not null references public.events (id) on delete cascade,
  profile_id uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (event_id, profile_id)
);

create index event_organisers_profile_idx on public.event_organisers (profile_id);

-- ---------------------------------------------------------------------------
-- registrations
-- ---------------------------------------------------------------------------
create table public.registrations (
  id                          uuid primary key default gen_random_uuid(),
  event_id                    uuid not null references public.events (id) on delete restrict,
  user_id                     uuid not null references public.profiles (id) on delete restrict,
  phone                       text not null,
  status                      public.registration_status not null,
  payment_deadline            timestamptz,
  remaining_seconds_at_submit integer,
  created_at                  timestamptz not null default now(),
  updated_at                  timestamptz not null default now(),
  constraint registrations_remaining_non_negative
    check (remaining_seconds_at_submit is null or remaining_seconds_at_submit >= 0)
);

-- The duplicate check: one active registration per phone per event.
create unique index registrations_event_phone_active_uq
  on public.registrations (event_id, phone)
  where status not in ('cancelled', 'expired');

-- Also one active registration per account per event (covers a changed phone).
create unique index registrations_event_user_active_uq
  on public.registrations (event_id, user_id)
  where status not in ('cancelled', 'expired');

create index registrations_event_status_idx on public.registrations (event_id, status);
create index registrations_user_idx on public.registrations (user_id);
create index registrations_overdue_idx on public.registrations (payment_deadline)
  where status = 'awaiting_payment';

-- ---------------------------------------------------------------------------
-- payment_proofs (every submission kept)
-- ---------------------------------------------------------------------------
create table public.payment_proofs (
  id               uuid primary key default gen_random_uuid(),
  registration_id  uuid not null references public.registrations (id) on delete cascade,
  storage_path     text not null,
  submitted_at     timestamptz not null default now(),
  reviewed_by      uuid references public.profiles (id) on delete set null,
  reviewed_at      timestamptz,
  decision         public.pop_decision,
  rejection_reason text,
  constraint payment_proofs_rejection_needs_reason
    check (decision is distinct from 'rejected' or nullif(btrim(rejection_reason), '') is not null),
  constraint payment_proofs_review_complete
    check ((decision is null) = (reviewed_at is null))
);

create index payment_proofs_registration_idx on public.payment_proofs (registration_id, submitted_at);

-- At most one proof awaiting review per registration.
create unique index payment_proofs_one_pending_uq
  on public.payment_proofs (registration_id)
  where decision is null;

-- ---------------------------------------------------------------------------
-- tickets
-- ---------------------------------------------------------------------------
create table public.tickets (
  id              uuid primary key default gen_random_uuid(),
  registration_id uuid not null unique references public.registrations (id) on delete cascade,
  -- 10 chars from an alphabet without 0, O, 1, I.
  code            text not null unique,
  issued_at       timestamptz not null default now(),
  constraint tickets_code_format check (code ~ '^[A-HJ-NP-Z2-9]{10}$')
);

-- ---------------------------------------------------------------------------
-- check_ins (first scan wins on import)
-- ---------------------------------------------------------------------------
create table public.check_ins (
  id          uuid primary key default gen_random_uuid(),
  ticket_id   uuid not null unique references public.tickets (id) on delete cascade,
  scanned_at  timestamptz not null,
  device_id   text,
  imported_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- bus_seats
-- ---------------------------------------------------------------------------
create table public.bus_seats (
  id              uuid primary key default gen_random_uuid(),
  event_id        uuid not null references public.events (id) on delete cascade,
  bus_label       text not null,
  seat_no         integer not null,
  registration_id uuid references public.registrations (id) on delete set null,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  constraint bus_seats_seat_no_positive check (seat_no > 0),
  constraint bus_seats_unique_seat unique (event_id, bus_label, seat_no)
);

create unique index bus_seats_registration_uq
  on public.bus_seats (registration_id)
  where registration_id is not null;

-- ---------------------------------------------------------------------------
-- registration_events (append-only status history)
-- ---------------------------------------------------------------------------
create table public.registration_events (
  id              uuid primary key default gen_random_uuid(),
  registration_id uuid not null references public.registrations (id) on delete cascade,
  from_status     public.registration_status,
  to_status       public.registration_status not null,
  actor_id        uuid references public.profiles (id) on delete set null,
  note            text,
  created_at      timestamptz not null default now()
);

create index registration_events_registration_idx
  on public.registration_events (registration_id, created_at);

create or replace function private.block_history_changes()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'HISTORY_APPEND_ONLY'
    using detail = 'registration_events rows cannot be updated or deleted.';
end;
$$;

create trigger registration_events_append_only
  before update or delete on public.registration_events
  for each row execute function private.block_history_changes();

-- ---------------------------------------------------------------------------
-- updated_at triggers
-- ---------------------------------------------------------------------------
create trigger profiles_set_updated_at before update on public.profiles
  for each row execute function private.set_updated_at();
create trigger events_set_updated_at before update on public.events
  for each row execute function private.set_updated_at();
create trigger registrations_set_updated_at before update on public.registrations
  for each row execute function private.set_updated_at();
create trigger bus_seats_set_updated_at before update on public.bus_seats
  for each row execute function private.set_updated_at();
