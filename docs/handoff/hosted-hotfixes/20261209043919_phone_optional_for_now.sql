-- Registration works with email + password and an unverified phone number.
-- The phone is still required and normalised, but it is only used to block
-- duplicates once it has been verified (WhatsApp step, built later).
-- Checking unverified numbers would let anyone type someone else's number
-- to block them or find out whether they are registered.

drop index public.registrations_event_phone_active_uq;
-- One active registration per number per event is now enforced in register()
-- for verified numbers only. register() locks the event row, so the check is race-free.

create or replace function public.register(p_event_id uuid)
returns public.registrations language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := private.require_user();
  v_event public.events; v_profile public.profiles; v_status public.registration_status;
  v_active integer; v_reg public.registrations;
begin
  select * into v_event from public.events e where e.id = p_event_id for update;
  if not found then raise exception 'EVENT_NOT_FOUND' using errcode = 'P0002', detail = 'Event not found.'; end if;
  if v_event.status <> 'open' then raise exception 'EVENT_CLOSED' using detail = 'This event is not open for registration.'; end if;
  select * into v_profile from public.profiles p where p.id = v_uid;
  if nullif(btrim(v_profile.full_name), '') is null then
    raise exception 'NAME_REQUIRED' using detail = 'Add your full name to your profile before registering.'; end if;
  if v_profile.date_of_birth is null or v_profile.date_of_birth > current_date then
    raise exception 'DOB_REQUIRED' using detail = 'Add your date of birth to your profile before registering.'; end if;
  if v_profile.phone is null then
    raise exception 'PHONE_REQUIRED' using detail = 'Add your WhatsApp number to your profile before registering.'; end if;
  if exists (select 1 from public.registrations r where r.event_id = p_event_id and r.user_id = v_uid
      and r.status not in ('cancelled', 'expired')) then
    raise exception 'ALREADY_REGISTERED' using detail = 'You are already registered for this event.'; end if;
  -- Only a verified number can block a duplicate (see note at the top).
  if v_profile.phone_verified_at is not null and exists (
      select 1 from public.registrations r
      join public.profiles p on p.id = r.user_id
      where r.event_id = p_event_id and r.phone = v_profile.phone
        and p.phone_verified_at is not null
        and r.status not in ('cancelled', 'expired')) then
    raise exception 'DUPLICATE_PHONE' using detail = 'This number is already registered for this event.'; end if;
  select count(*) into v_active from public.registrations r
  where r.event_id = p_event_id and r.status not in ('cancelled', 'expired');
  if v_active >= v_event.capacity then raise exception 'EVENT_FULL' using detail = 'This event is full.'; end if;
  if v_event.requires_approval then v_status := 'pending_approval';
  elsif v_event.price > 0 then v_status := 'awaiting_payment';
  else v_status := 'confirmed'; end if;
  insert into public.registrations (event_id, user_id, phone, status, payment_deadline)
  values (p_event_id, v_uid, v_profile.phone, v_status,
    case when v_status = 'awaiting_payment' then now() + make_interval(hours => v_event.payment_window_hours) end)
  returning * into v_reg;
  perform private.log_transition(v_reg.id, null, v_status, 'registered');
  if v_status = 'awaiting_payment' then perform private.open_payment(v_reg.id);
  elsif v_status = 'confirmed' then perform private.issue_ticket(v_reg.id); end if;
  return v_reg;
end;
$$;
