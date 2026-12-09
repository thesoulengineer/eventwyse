-- 11: v2 — add-on catalogue: meal slots and packages, accommodation options and blocks

create type public.meal_type as enum ('breakfast', 'lunch', 'supper');

create table public.meal_slots (
  id         uuid primary key default gen_random_uuid(),
  event_id   uuid not null references public.events (id) on delete cascade,
  day        date not null,
  meal       public.meal_type not null,
  created_at timestamptz not null default now(),
  constraint meal_slots_unique unique (event_id, day, meal)
);

create table public.meal_packages (
  id         uuid primary key default gen_random_uuid(),
  event_id   uuid not null references public.events (id) on delete cascade,
  name       text not null,
  price      numeric(10, 2) not null default 0,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint meal_packages_name_not_blank check (btrim(name) <> ''),
  constraint meal_packages_price_non_negative check (price >= 0),
  constraint meal_packages_unique_name unique (event_id, name)
);

create index meal_packages_event_idx on public.meal_packages (event_id, sort_order);

create trigger meal_packages_set_updated_at before update on public.meal_packages
  for each row execute function private.set_updated_at();

create table public.meal_package_slots (
  package_id   uuid not null references public.meal_packages (id) on delete cascade,
  meal_slot_id uuid not null references public.meal_slots (id) on delete cascade,
  primary key (package_id, meal_slot_id)
);

create index meal_package_slots_slot_idx on public.meal_package_slots (meal_slot_id);

-- A package may only include slots of its own event.
create or replace function private.check_package_slot_event()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if (select event_id from public.meal_packages where id = new.package_id)
     is distinct from (select event_id from public.meal_slots where id = new.meal_slot_id) then
    raise exception 'SLOT_EVENT_MISMATCH' using detail = 'A package can only include meals of its own event.';
  end if;
  return new;
end;
$$;

create trigger meal_package_slots_check_event
  before insert or update on public.meal_package_slots
  for each row execute function private.check_package_slot_event();

-- B / L / S marker for the badge, e.g. 'B L S', 'B S', 'L S', ''.
create or replace function public.meal_package_marker(p_package_id uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(string_agg(m.letter, ' ' order by m.ord), '')
  from (values ('breakfast'::public.meal_type, 'B', 1), ('lunch', 'L', 2), ('supper', 'S', 3)) m(meal, letter, ord)
  where exists (
    select 1 from public.meal_package_slots ps
    join public.meal_slots s on s.id = ps.meal_slot_id
    where ps.package_id = p_package_id and s.meal = m.meal
  );
$$;

-- ---------------------------------------------------------------------------
-- Accommodation: options (what attendees choose and pay for) → blocks/rooms
-- (where beds are). Bed assignments live in 12, next to registrations.
--   gender_rule: none         anyone
--                women / men  only that gender may book the option
--                same_gender  each block takes the gender of its first occupant
-- capacity null = no limit (e.g. camping, "not staying").
-- An option with no blocks never assigns beds (camping, not staying).
-- ---------------------------------------------------------------------------
create type public.gender_rule as enum ('none', 'women', 'men', 'same_gender');

create table public.accommodation_options (
  id          uuid primary key default gen_random_uuid(),
  event_id    uuid not null references public.events (id) on delete cascade,
  name        text not null,
  price       numeric(10, 2) not null default 0,
  capacity    integer,
  gender_rule public.gender_rule not null default 'none',
  sort_order  integer not null default 0,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  constraint accommodation_options_name_not_blank check (btrim(name) <> ''),
  constraint accommodation_options_price_non_negative check (price >= 0),
  constraint accommodation_options_capacity_positive check (capacity is null or capacity > 0),
  constraint accommodation_options_unique_name unique (event_id, name)
);

create index accommodation_options_event_idx on public.accommodation_options (event_id, sort_order);

create trigger accommodation_options_set_updated_at before update on public.accommodation_options
  for each row execute function private.set_updated_at();

create table public.accommodation_blocks (
  id         uuid primary key default gen_random_uuid(),
  option_id  uuid not null references public.accommodation_options (id) on delete cascade,
  name       text not null,
  capacity   integer not null,
  -- same_gender options: set when the first bed is assigned, cleared when empty.
  gender     public.gender,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint accommodation_blocks_name_not_blank check (btrim(name) <> ''),
  constraint accommodation_blocks_capacity_positive check (capacity > 0),
  constraint accommodation_blocks_unique_name unique (option_id, name)
);

create index accommodation_blocks_option_idx on public.accommodation_blocks (option_id, sort_order);

create trigger accommodation_blocks_set_updated_at before update on public.accommodation_blocks
  for each row execute function private.set_updated_at();
