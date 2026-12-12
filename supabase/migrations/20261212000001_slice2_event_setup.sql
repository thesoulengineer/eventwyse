-- Slice 2: event setup, publishing, scheduled opening, organiser settings,
-- slug and question locks, the event overview, and the churches list (D3).
--
-- Decisions:
--   D9  Leaving draft (publishing) is super admin only, with publish checks.
--       Organisers may move an event back one phase too, except into draft:
--       unpublishing stays super admin only.
--   D3  Home church: a managed list (churches) plus "not listed". Registrations
--       keep free text, so the list only feeds the picker and the Approvals flag.

-- ---------------------------------------------------------------------------
-- 1. New event columns. Not in the anon grant or public_events: attendees see
--    the bank details on their own payment screen.
-- ---------------------------------------------------------------------------
alter table public.events
  add column registration_opens_at timestamptz,
  add column bank_name             text,
  add column bank_account          text,
  add column cover_path            text,
  add column logo_path             text;

grant insert (registration_opens_at, bank_name, bank_account, cover_path, logo_path)
  on public.events to authenticated;
grant update (registration_opens_at, bank_name, bank_account, cover_path, logo_path)
  on public.events to authenticated;

-- ---------------------------------------------------------------------------
-- 2. Date rules. The app maps each constraint name to a field error.
-- ---------------------------------------------------------------------------
alter table public.events
  add constraint events_opens_before_closes check (
    registration_opens_at is null or registration_closes_at is null
    or registration_opens_at < registration_closes_at),
  add constraint events_closes_before_start check (
    registration_closes_at is null or registration_closes_at <= starts_at),
  add constraint events_add_ons_close_before_start check (
    add_ons_close_at is null or add_ons_close_at <= starts_at);

-- ---------------------------------------------------------------------------
-- 3. Publishing. What stops an event leaving draft; empty = ready.
-- ---------------------------------------------------------------------------
create or replace function private.publish_problems(p_event public.events)
returns text[]
language sql
stable
set search_path = ''
as $$
  select array_remove(array[
    case when p_event.price > 0
              and (nullif(btrim(coalesce(p_event.bank_name, '')), '') is null
                   or nullif(btrim(coalesce(p_event.bank_account, '')), '') is null)
         then 'Paid events need a bank name and account number.' end,
    case when p_event.registration_closes_at is not null
              and p_event.registration_closes_at >= p_event.starts_at
         then 'Registration must close before the event starts.' end
  ], null);
$$;

-- set_event_phase: same signature; new rules (D9).
--   forward  from draft: super admin only, after the publish checks
--            otherwise: managers (assigned organisers, super admins)
--   back     into draft: super admin only
--            otherwise: managers
create or replace function public.set_event_phase(p_event_id uuid, p_phase public.event_phase)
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

  -- (the events_audit trigger logs the change with old and new phase)
  return v_event;
end;
$$;

-- ---------------------------------------------------------------------------
-- 4. Scheduled opening, every 5 minutes (pg_cron, actor null = System).
-- A draft whose registration_opens_at has passed opens if it passes the
-- publish checks; otherwise it stays draft and the failure is logged once
-- per opening time.
-- ---------------------------------------------------------------------------
create or replace function public.open_scheduled_events()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_event    public.events;
  v_problems text[];
  v_opened   integer := 0;
begin
  for v_event in
    select * from public.events e
    where e.phase = 'draft' and e.registration_opens_at is not null and e.registration_opens_at <= now()
    for update skip locked
  loop
    v_problems := private.publish_problems(v_event);
    if cardinality(v_problems) = 0 then
      update public.events set phase = 'registration_open' where id = v_event.id;
      v_opened := v_opened + 1;
    elsif not exists (
      select 1 from public.audit_log a
      where a.event_id = v_event.id and a.action = 'event.scheduled_open_failed'
        and a.details ->> 'opens_at' = to_jsonb(v_event.registration_opens_at) #>> '{}'
    ) then
      perform private.audit('event.scheduled_open_failed', v_event.id, 'event', v_event.id,
        jsonb_build_object('opens_at', v_event.registration_opens_at, 'problems', to_jsonb(v_problems)));
    end if;
  end loop;
  return v_opened;
end;
$$;

select cron.schedule('open-scheduled-events', '*/5 * * * *', $$select public.open_scheduled_events();$$);

-- ---------------------------------------------------------------------------
-- 5. Organiser settings. Managers, until Event Day. Payment details, approval
--    and the slug stay with super admins (who keep writing events directly).
-- ---------------------------------------------------------------------------
create or replace function public.update_event_settings(p_event_id uuid, p_changes jsonb)
returns public.events
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_allowed text[] := array['title', 'description', 'venue', 'starts_at', 'ends_at', 'capacity',
                            'registration_closes_at', 'add_ons_close_at', 'cover_path', 'logo_path',
                            'allow_walk_ins'];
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
    allow_walk_ins         = v_new.allow_walk_ins
  where id = p_event_id
  returning * into v_event;

  return v_event;
end;
$$;

-- ---------------------------------------------------------------------------
-- 6. Slug: locked once the event has left draft; live availability check.
-- ---------------------------------------------------------------------------
create or replace function private.lock_event_slug()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.slug is distinct from old.slug and old.phase <> 'draft' then
    raise exception 'SLUG_LOCKED' using errcode = '22023',
      detail = 'The link can''t change after publishing: links already shared would break.';
  end if;
  return new;
end;
$$;

create trigger events_lock_slug
  before update of slug on public.events
  for each row execute function private.lock_event_slug();

-- True when no other event uses the slug. Super admins only (RLS hides other drafts).
create or replace function public.slug_available(p_slug text, p_event_id uuid default null)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_super_admin() then
    raise exception 'FORBIDDEN' using errcode = '42501', detail = 'Only super admins can check links.';
  end if;
  return not exists (
    select 1 from public.events e
    where e.slug = lower(btrim(p_slug)) and (p_event_id is null or e.id <> p_event_id)
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- 7. Questions: the type is locked once people have answered; reorder in one call.
-- (Answers reference questions with on delete restrict, so answered questions
--  can't be deleted: foreign key answers_question_id_fkey.)
-- ---------------------------------------------------------------------------
create or replace function private.lock_question_type()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.type is distinct from old.type
     and exists (select 1 from public.answers a where a.question_id = old.id) then
    raise exception 'QUESTION_LOCKED' using errcode = '22023',
      detail = 'People have already answered this question, so its type can''t change.';
  end if;
  return new;
end;
$$;

create trigger event_questions_lock_type
  before update of type on public.event_questions
  for each row execute function private.lock_question_type();

create or replace function public.reorder_event_questions(p_event_id uuid, p_ids uuid[])
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.require_user();
  if not public.is_super_admin() then
    raise exception 'FORBIDDEN' using errcode = '42501', detail = 'Only super admins can change the form.';
  end if;
  if not private.event_editable(p_event_id) then
    raise exception 'EVENT_PHASE' using detail = 'The form can''t change from Event day on.';
  end if;
  if coalesce(cardinality(p_ids), 0) <> (select count(*) from public.event_questions q where q.event_id = p_event_id)
     or (select count(distinct x) from unnest(p_ids) x) <> cardinality(p_ids)
     or exists (select 1 from unnest(p_ids) x
                where not exists (select 1 from public.event_questions q where q.id = x and q.event_id = p_event_id)) then
    raise exception 'INVALID_INPUT' using errcode = '22023',
      detail = 'List every question of this event exactly once.';
  end if;

  update public.event_questions q set sort_order = o.pos
  from unnest(p_ids) with ordinality as o(id, pos)
  where q.id = o.id and q.sort_order is distinct from o.pos::integer;
end;
$$;

-- ---------------------------------------------------------------------------
-- 8. event_overview: everything the Overview screen needs, in one call.
-- ---------------------------------------------------------------------------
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
    'reminder_hours', 6,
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

-- ---------------------------------------------------------------------------
-- 9. Churches (D3): the managed list behind the home-church picker.
-- ---------------------------------------------------------------------------
create table public.churches (
  id         uuid primary key default gen_random_uuid(),
  name       text not null,
  created_at timestamptz not null default now(),
  constraint churches_name_not_blank check (btrim(name) <> ''),
  constraint churches_name_length check (char_length(name) <= 120)
);

create unique index churches_name_uq on public.churches (lower(btrim(name)));

alter table public.churches enable row level security;
revoke all on public.churches from anon, authenticated;
grant select on public.churches to anon, authenticated;
grant insert (name), update (name), delete on public.churches to authenticated;

create policy churches_select on public.churches for select to anon, authenticated using (true);
create policy churches_insert on public.churches for insert to authenticated
  with check ((select public.is_super_admin()));
create policy churches_update on public.churches for update to authenticated
  using ((select public.is_super_admin())) with check ((select public.is_super_admin()));
create policy churches_delete on public.churches for delete to authenticated
  using ((select public.is_super_admin()));

create or replace function private.audit_churches()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    perform private.audit('church.added', null, 'church', new.id, jsonb_build_object('name', new.name));
    return new;
  elsif tg_op = 'UPDATE' then
    if new.name is distinct from old.name then
      perform private.audit('church.renamed', null, 'church', new.id,
        jsonb_build_object('old', old.name, 'new', new.name));
    end if;
    return new;
  else
    perform private.audit('church.removed', null, 'church', old.id, jsonb_build_object('name', old.name));
    return old;
  end if;
end;
$$;

create trigger churches_audit
  after insert or update or delete on public.churches
  for each row execute function private.audit_churches();

-- ---------------------------------------------------------------------------
-- 10. Event media: organisers may upload a cover and logo for their events,
--     under {event_id}/... (super admins can already write anywhere).
-- ---------------------------------------------------------------------------
create or replace function private.can_manage_event_media(p_name text)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_folder text := split_part(p_name, '/', 1);
begin
  if v_folder !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    return false;
  end if;
  return public.can_manage_event(v_folder::uuid) and private.event_editable(v_folder::uuid);
end;
$$;

create policy event_media_insert_manager on storage.objects for insert to authenticated
  with check (bucket_id = 'event-media' and private.can_manage_event_media(name));
create policy event_media_update_manager on storage.objects for update to authenticated
  using (bucket_id = 'event-media' and private.can_manage_event_media(name))
  with check (bucket_id = 'event-media' and private.can_manage_event_media(name));
create policy event_media_delete_manager on storage.objects for delete to authenticated
  using (bucket_id = 'event-media' and private.can_manage_event_media(name));

-- ---------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------
revoke all on function private.publish_problems(public.events) from public, anon, authenticated;
revoke all on function private.lock_event_slug() from public, anon, authenticated;
revoke all on function private.lock_question_type() from public, anon, authenticated;
revoke all on function private.audit_churches() from public, anon, authenticated;
revoke all on function private.can_manage_event_media(text) from public, anon;
grant execute on function private.can_manage_event_media(text) to authenticated;

revoke all on function public.open_scheduled_events() from public, anon, authenticated;
revoke all on function public.update_event_settings(uuid, jsonb) from public, anon;
revoke all on function public.slug_available(text, uuid) from public, anon;
revoke all on function public.reorder_event_questions(uuid, uuid[]) from public, anon;
revoke all on function public.event_overview(uuid) from public, anon;

grant execute on function public.update_event_settings(uuid, jsonb) to authenticated;
grant execute on function public.slug_available(text, uuid) to authenticated;
grant execute on function public.reorder_event_questions(uuid, uuid[]) to authenticated;
grant execute on function public.event_overview(uuid) to authenticated;
