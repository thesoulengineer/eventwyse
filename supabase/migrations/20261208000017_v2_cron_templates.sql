-- 17: v2 — scheduled jobs and default message templates

-- Bus details, 2 days before the event (template is off by default).
create or replace function public.enqueue_bus_details()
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
    select r.id as registration_id, b.name, b.plate, b.departs_at, b.pickup_point,
           b.conductor_name, b.conductor_phone, sa.seat_number
    from public.seat_assignments sa
    join public.buses b on b.id = sa.bus_id
    join public.registrations r on r.id = sa.registration_id and r.status = 'confirmed'
    join public.events e on e.id = r.event_id
    where e.starts_at > now()
      and e.starts_at <= now() + interval '2 days'
      and not exists (select 1 from public.message_queue q
                      where q.registration_id = r.id and q.template_key = 'bus_details')
  loop
    v_count := v_count + private.enqueue_message(v_row.registration_id, 'bus_details', jsonb_build_object(
      'bus', v_row.name, 'plate', v_row.plate, 'departs_at', v_row.departs_at,
      'pickup_point', v_row.pickup_point, 'conductor_name', v_row.conductor_name,
      'conductor_phone', v_row.conductor_phone, 'seat', v_row.seat_number));
  end loop;
  return v_count;
end;
$$;

-- Audit entries are kept for 12 months.
create or replace function public.purge_audit_log()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  delete from public.audit_log where at < now() - interval '12 months';
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke execute on function public.enqueue_bus_details() from public, anon, authenticated;
revoke execute on function public.purge_audit_log() from public, anon, authenticated;

-- cron.schedule with an existing job name replaces it.
select cron.schedule('expire-overdue-registrations', '*/5 * * * *', $$select public.expire_overdue();$$);
select cron.schedule('payment-reminders',            '*/5 * * * *', $$select public.enqueue_payment_reminders();$$);
select cron.schedule('bus-details',                  '15 * * * *',  $$select public.enqueue_bus_details();$$);
select cron.schedule('purge-audit-log',              '30 3 * * *',  $$select public.purge_audit_log();$$);

-- ---------------------------------------------------------------------------
-- Workspace default templates (email). Events can override them.
-- Fields: {first_name} {event} {reg_number} {reference} {price} {deadline}
--         {reason} {link} {bus} {plate} {departs_at} {pickup_point}
--         {conductor_name} {conductor_phone} {seat}
-- ---------------------------------------------------------------------------
insert into public.message_templates (event_id, key, channel, subject, body, auto_send) values
  (null, 'seat_held', 'email', 'Your seat for {event} is held',
   E'Hi {first_name},\n\nYour seat for {event} is held ({reg_number}).\n\nPlease pay P{price} by bank transfer using the reference {reference}, and upload your proof of payment before {deadline}.\n\n{link}', true),
  (null, 'payment_reminder', 'email', 'Reminder: payment for {event} is due soon',
   E'Hi {first_name},\n\nYour payment of P{price} (reference {reference}) for {event} is due by {deadline}. Upload your proof of payment before then to keep your seat.\n\n{link}', true),
  (null, 'pop_rejected', 'email', 'Your proof of payment for {event} needs another look',
   E'Hi {first_name},\n\nWe could not accept your proof of payment for {event}: {reason}\n\nPlease upload a new one before {deadline}.\n\n{link}', true),
  (null, 'ticket_issued', 'email', 'Your ticket for {event}',
   E'Hi {first_name},\n\nYou are confirmed for {event} ({reg_number}). Your ticket is ready:\n\n{link}', true),
  (null, 'bus_details', 'email', 'Your bus for {event}',
   E'Hi {first_name},\n\nYou are on {bus} ({plate}), seat {seat}. It leaves {pickup_point} at {departs_at}.\nConductor: {conductor_name}, {conductor_phone}.', false)
on conflict do nothing;
