-- 05: offline check-in boundary

-- Confirmed tickets for an event, for the offline check-in app.
create or replace function public.export_roster(p_event_id uuid)
returns table (
  ticket_code     text,
  attendee_name   text,
  phone           text,
  bus_label       text,
  seat_no         integer,
  registration_id uuid
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  perform private.require_user();
  if not public.can_manage_event(p_event_id) then
    raise exception 'FORBIDDEN' using errcode = '42501', detail = 'You cannot export the roster for this event.';
  end if;

  return query
    select t.code, p.full_name, r.phone, s.bus_label, s.seat_no, r.id
    from public.registrations r
    join public.tickets t on t.registration_id = r.id
    join public.profiles p on p.id = r.user_id
    left join public.bus_seats s on s.registration_id = r.id
    where r.event_id = p_event_id
      and r.status = 'confirmed'
    order by p.full_name nulls last, t.code;
end;
$$;

-- Bulk import of scans from the offline app.
-- p_rows: [{"code": "ABCD234567", "scanned_at": "2026-12-20T09:15:00+02:00", "device_id": "gate-1"}, ...]
-- First scan wins: within a batch the earliest scanned_at per ticket is kept,
-- and a ticket already checked in is never overwritten.
-- A code that doesn't belong to a confirmed registration of this event counts as unknown.
create or replace function public.import_check_ins(p_event_id uuid, p_rows jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_total    integer;
  v_unknown  integer;
  v_inserted integer;
begin
  perform private.require_user();
  if not public.can_manage_event(p_event_id) then
    raise exception 'FORBIDDEN' using errcode = '42501', detail = 'You cannot import check-ins for this event.';
  end if;

  if p_rows is null or jsonb_typeof(p_rows) <> 'array' then
    raise exception 'INVALID_PAYLOAD' using detail = 'p_rows must be a JSON array.';
  end if;

  create temporary table _scan on commit drop as
  select
    upper(btrim(x ->> 'code'))                                   as code,
    coalesce(nullif(x ->> 'scanned_at', '')::timestamptz, now()) as scanned_at,
    nullif(btrim(x ->> 'device_id'), '')                          as device_id,
    t.id                                                          as ticket_id
  from jsonb_array_elements(p_rows) x
  left join (
    public.tickets t
    join public.registrations r
      on r.id = t.registration_id and r.event_id = p_event_id and r.status = 'confirmed'
  ) on t.code = upper(btrim(x ->> 'code'));

  select count(*), count(*) filter (where ticket_id is null)
  into v_total, v_unknown
  from _scan;

  insert into public.check_ins (ticket_id, scanned_at, device_id)
  select distinct on (ticket_id) ticket_id, scanned_at, device_id
  from _scan
  where ticket_id is not null
  order by ticket_id, scanned_at
  on conflict (ticket_id) do nothing;
  get diagnostics v_inserted = row_count;

  drop table _scan;

  return jsonb_build_object(
    'inserted',  v_inserted,
    'duplicate', v_total - v_unknown - v_inserted,
    'unknown',   v_unknown
  );
end;
$$;
