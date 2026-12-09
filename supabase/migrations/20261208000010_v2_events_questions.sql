-- 10: v2 — event phases and settings, event questions, answers

-- ---------------------------------------------------------------------------
-- Phases replace the v1 status (draft / open / closed).
--   draft                 setup only; nothing public
--   registration_open     register, pay, upload proofs, choose add-ons
--   registration_closed   no new registrations; payments, proofs, add-on changes go on
--   add_ons_closed        no payments of any kind; lists are final; proofs already
--                         submitted can still be reviewed
--   event_day             scanning; edits only through the help desk
--   wrapped_up            scans synced back; read-only
-- Phases change only through set_event_phase() (13).
-- ---------------------------------------------------------------------------
create type public.event_phase as enum (
  'draft', 'registration_open', 'registration_closed', 'add_ons_closed', 'event_day', 'wrapped_up'
);

alter table public.events drop column status;   -- also drops events_status_starts_idx
drop type public.event_status;

alter table public.events rename column payment_window_hours to time_to_pay_hours;
alter table public.events rename column has_bus_seating to transport_enabled;
alter table public.events rename constraint events_payment_window_positive to events_time_to_pay_positive;

alter table public.events
  add column phase                  public.event_phase not null default 'draft',
  -- Automatic cutoffs inside a phase; phases themselves never move on their own.
  add column registration_closes_at timestamptz,
  add column add_ons_close_at       timestamptz,
  -- Price of the "Bus · return" add-on.
  add column bus_price              numeric(10, 2) not null default 0,
  add column allow_walk_ins         boolean not null default false,
  -- Next REG number for this event. Taken under the event row lock.
  add column next_reg_number        integer not null default 1,
  add constraint events_next_reg_number_positive check (next_reg_number > 0),
  add constraint events_bus_price_non_negative check (bus_price >= 0);

create index events_phase_starts_idx on public.events (phase, starts_at);

create trigger events_audit
  after insert or update on public.events
  for each row execute function private.audit_event_changes();

-- Raise unless the event is in one of the given phases.
create or replace function private.require_phase(p_event_id uuid, p_phases public.event_phase[], p_action text)
returns public.event_phase
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_phase public.event_phase;
begin
  select phase into v_phase from public.events where id = p_event_id;
  if v_phase is null then
    raise exception 'EVENT_NOT_FOUND' using errcode = 'P0002', detail = 'Event not found.';
  end if;
  if not (v_phase = any (p_phases)) then
    raise exception 'EVENT_PHASE'
      using detail = format('%s is not possible while the event is in the %s phase.', p_action, replace(v_phase::text, '_', ' '));
  end if;
  return v_phase;
end;
$$;

-- ---------------------------------------------------------------------------
-- Event questions (step 2)
-- ---------------------------------------------------------------------------
create type public.question_type as enum (
  'short_text', 'long_text', 'single_choice', 'multiple_choice',
  'yes_no', 'date', 'number', 'file'
);

create table public.event_questions (
  id           uuid primary key default gen_random_uuid(),
  event_id     uuid not null references public.events (id) on delete cascade,
  label        text not null,
  help_text    text,
  type         public.question_type not null,
  -- Choice questions: a JSON array of option strings.
  options      jsonb,
  required     boolean not null default false,
  -- Conditional display: {"question_id": "<uuid>", "equals": <json value>}
  -- or {"question_id": "<uuid>", "in": [<json values>]}. Null = always shown.
  -- Should refer to an earlier question (sort order).
  show_if      jsonb,
  sort_order   integer not null default 0,
  -- The dietary question; its answers are totalled per meal slot for the kitchen.
  is_dietary   boolean not null default false,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  constraint event_questions_label_not_blank check (btrim(label) <> ''),
  constraint event_questions_options_for_choices check (
    case when type in ('single_choice', 'multiple_choice')
         then jsonb_typeof(options) = 'array' and jsonb_array_length(options) > 0
         else options is null end),
  constraint event_questions_show_if_shape check (
    show_if is null
    or (jsonb_typeof(show_if) = 'object'
        and show_if ? 'question_id'
        and (show_if ? 'equals' or (show_if ? 'in' and jsonb_typeof(show_if -> 'in') = 'array')))),
  constraint event_questions_dietary_type check (
    not is_dietary or type in ('single_choice', 'multiple_choice', 'short_text'))
);

create index event_questions_event_idx on public.event_questions (event_id, sort_order);
create unique index event_questions_one_dietary_uq on public.event_questions (event_id) where is_dietary;

create trigger event_questions_set_updated_at before update on public.event_questions
  for each row execute function private.set_updated_at();

-- show_if must point at another question of the same event.
create or replace function private.check_question_show_if()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_ref uuid;
begin
  if new.show_if is null then
    return new;
  end if;
  begin
    v_ref := (new.show_if ->> 'question_id')::uuid;
  exception when others then
    raise exception 'INVALID_SHOW_IF' using detail = 'show_if.question_id must be a question id.';
  end;
  if v_ref = new.id or not exists (
    select 1 from public.event_questions q where q.id = v_ref and q.event_id = new.event_id
  ) then
    raise exception 'INVALID_SHOW_IF' using detail = 'show_if must refer to another question of the same event.';
  end if;
  return new;
end;
$$;

create trigger event_questions_check_show_if
  before insert or update of show_if, event_id on public.event_questions
  for each row execute function private.check_question_show_if();

-- ---------------------------------------------------------------------------
-- Answers (written only by hold_seat / the help desk)
-- ---------------------------------------------------------------------------
create table public.answers (
  registration_id uuid not null,   -- FK added in 12, once registrations exists
  question_id     uuid not null references public.event_questions (id) on delete restrict,
  value           jsonb not null,
  primary key (registration_id, question_id)
);

create index answers_question_idx on public.answers (question_id);
