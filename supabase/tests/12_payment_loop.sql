-- 12. Slice 3, the payment loop: guardians (D5), approve/decline with a reason,
--     messages queued along the way, reminders (D8), the outbox claim/finish
--     cycle, broadcasts, direct messages, notes, history and the approval queue.
begin;
create extension if not exists pgtap with schema extensions;
select plan(64);

-- The seed has registrations, payments and audit entries of its own; these
-- tests count across all events, so start from none (rolled back at the end).
truncate public.registrations, public.audit_log cascade;

-- ---- helpers --------------------------------------------------------------
create schema tests;
grant usage on schema tests to anon, authenticated, service_role;
create function tests.new_user(p_id uuid, p_name text, p_staff public.staff_role default null)
returns uuid language plpgsql as $$
begin
  insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data, email_confirmed_at)
  values (p_id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
          p_id || '@test.local', jsonb_build_object('full_name', p_name), now());
  if p_staff is not null then
    update public.profiles set staff_role = p_staff where id = p_id;
  end if;
  return p_id;
end $$;
create function tests.login(p_id uuid, p_mfa boolean default false) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object(
    'sub', p_id, 'role', 'authenticated', 'aal', case when p_mfa then 'aal2' else 'aal1' end)::text, true);
  execute 'set local role authenticated';
end $$;
create function tests.adult() returns jsonb language sql as $$
  select '{"whatsapp": "71 234 567", "date_of_birth": "2000-01-05", "gender": "female",
           "guardian_name": "Ignored", "guardian_phone": "72 000 000"}'::jsonb $$;
create function tests.minor(p_guardian boolean) returns jsonb language sql as $$
  select jsonb_build_object('whatsapp', '71 999 888', 'gender', 'male', 'home_church', 'Somewhere Fellowship',
    'date_of_birth', (current_date - interval '16 years')::date)
    || case when p_guardian then '{"guardian_name": "Mma Dikeledi", "guardian_phone": "72 111 222"}'::jsonb
            else '{}'::jsonb end $$;
create function tests.reg(p_user uuid, p_event uuid) returns public.registrations language sql security definer as $$
  select * from public.registrations where user_id = p_user and event_id = p_event $$;
create function tests.msgs(p_reg uuid, p_key public.message_key) returns integer language sql security definer as $$
  select count(*)::integer from public.message_queue where registration_id = p_reg and template_key = p_key $$;
create function tests.upload(p_reg uuid, p_file text) returns text language sql security definer as $$
  insert into storage.objects (bucket_id, name, owner)
  select 'pop', r.event_id || '/' || r.id || '/' || p_file, r.user_id from public.registrations r where r.id = p_reg
  returning name $$;
create function tests.open_payment(p_reg uuid) returns uuid language sql security definer as $$
  select id from public.payments where registration_id = p_reg and status in ('awaiting_payment', 'pop_submitted') $$;
create function tests.pending_proof(p_reg uuid) returns uuid language sql security definer as $$
  select pr.id from public.proofs pr join public.payments p on p.id = pr.payment_id
  where p.registration_id = p_reg and pr.status = 'submitted' $$;
create function tests.audit(p_action text) returns jsonb language sql security definer as $$
  select details from public.audit_log where action = p_action order by id desc limit 1 $$;
grant execute on all functions in schema tests to anon, authenticated, service_role;
-- ---------------------------------------------------------------------------

-- Users: 1 adult payer, 2 minor, 3 approval A, 4 approval B, 5 organiser, 6 other organiser
select tests.new_user('12000000-0000-4000-8000-000000000001', 'Naledi Payer');
select tests.new_user('12000000-0000-4000-8000-000000000002', 'Young Mpho');
select tests.new_user('12000000-0000-4000-8000-000000000003', 'Approve Me');
select tests.new_user('12000000-0000-4000-8000-000000000004', 'Decline Me');
select tests.new_user('12000000-0000-4000-8000-000000000005', 'Assigned Org', 'organiser');
select tests.new_user('12000000-0000-4000-8000-000000000006', 'Other Org', 'organiser');

insert into public.events (id, title, slug, starts_at, capacity, price, time_to_pay_hours, phase, requires_approval) values
  ('12000000-eeee-4000-8000-000000000001', 'Paid loop', 'loop-paid', now() + interval '30 days', 20, 200, 48, 'registration_open', false),
  ('12000000-eeee-4000-8000-000000000002', 'Free approval', 'loop-free', now() + interval '30 days', 20, 0, 48, 'registration_open', true);
insert into public.event_staff values
  ('12000000-eeee-4000-8000-000000000001', '12000000-0000-4000-8000-000000000005'),
  ('12000000-eeee-4000-8000-000000000002', '12000000-0000-4000-8000-000000000005');
insert into public.churches (name) values ('Loop Test Church');

-- ---- D5: guardians ------------------------------------------------------------
select tests.login('12000000-0000-4000-8000-000000000002');
select throws_ok($$ select public.hold_seat('12000000-eeee-4000-8000-000000000001', tests.minor(false)) $$,
  'P0001', 'GUARDIAN_REQUIRED', 'an under-18 must give a guardian');
select throws_ok($$ select public.hold_seat('12000000-eeee-4000-8000-000000000001',
    tests.minor(false) || '{"guardian_name": "Mma D", "guardian_phone": "12"}') $$,
  'P0001', 'GUARDIAN_REQUIRED', 'the guardian phone must be valid');
select lives_ok($$ select public.hold_seat('12000000-eeee-4000-8000-000000000002', tests.minor(true)) $$,
  'an under-18 with a guardian can register');
select is((select guardian_phone from tests.reg('12000000-0000-4000-8000-000000000002', '12000000-eeee-4000-8000-000000000002')),
  '+26772111222', 'guardian phone is normalised');

select tests.login('12000000-0000-4000-8000-000000000001');
select public.hold_seat('12000000-eeee-4000-8000-000000000001', tests.adult());
select is((select guardian_name from tests.reg('12000000-0000-4000-8000-000000000001', '12000000-eeee-4000-8000-000000000001')),
  null, 'adults have no guardian stored');

-- ---- messages along the payment loop ------------------------------------------
reset role;
create temp table r1 as select * from tests.reg('12000000-0000-4000-8000-000000000001', '12000000-eeee-4000-8000-000000000001');
grant select on r1 to authenticated, service_role;
select tests.upload((select id from r1), 'a.png');
select tests.upload((select id from r1), 'b.png');

select is(tests.msgs((select id from r1), 'seat_held'), 1, 'holding a seat queues seat_held');

select tests.login('12000000-0000-4000-8000-000000000001');
select public.submit_pop(tests.open_payment((select id from r1)), (select event_id || '/' || id || '/a.png' from r1));
select is(tests.msgs((select id from r1), 'pop_received'), 1, 'submitting a proof queues pop_received');

select tests.login('12000000-0000-4000-8000-000000000005', true);
select public.review_pop(tests.pending_proof((select id from r1)), false, 'Amount does not match');
select is(tests.msgs((select id from r1), 'pop_rejected'), 1, 'rejecting queues pop_rejected');

select tests.login('12000000-0000-4000-8000-000000000001');
select public.submit_pop(tests.open_payment((select id from r1)), (select event_id || '/' || id || '/b.png' from r1));
select tests.login('12000000-0000-4000-8000-000000000005', true);
select public.review_pop(tests.pending_proof((select id from r1)), true);
select is(tests.msgs((select id from r1), 'ticket_issued'), 1, 'accepting queues ticket_issued');

-- ---- approve / decline (D7: free events only) ------------------------------------
select tests.login('12000000-0000-4000-8000-000000000003');
select public.hold_seat('12000000-eeee-4000-8000-000000000002', tests.adult());
select tests.login('12000000-0000-4000-8000-000000000004');
select public.hold_seat('12000000-eeee-4000-8000-000000000002', tests.adult() || '{"home_church": "Loop Test Church"}');
reset role;
create temp table ra as select * from tests.reg('12000000-0000-4000-8000-000000000003', '12000000-eeee-4000-8000-000000000002');
create temp table rb as select * from tests.reg('12000000-0000-4000-8000-000000000004', '12000000-eeee-4000-8000-000000000002');
create temp table rm as select * from tests.reg('12000000-0000-4000-8000-000000000002', '12000000-eeee-4000-8000-000000000002');
grant select on ra, rb, rm to authenticated;

select hasnt_function('public', 'approve_registration', array['uuid', 'boolean'], 'the 2-argument approve_registration is gone');
select is((select status from ra), 'pending_approval'::public.registration_status, 'free approval event: pending first');

select tests.login('12000000-0000-4000-8000-000000000005', true);
select is((select count(*)::integer from public.approval_queue('12000000-eeee-4000-8000-000000000002')), 3,
  'approval_queue lists the three pending registrations');
select is((select array[under_18, church_unlisted, first_time]
           from public.approval_queue('12000000-eeee-4000-8000-000000000002') where registration_id = (select id from rm)),
  array[true, true, true], 'minor typed an unlisted church and is attending for the first time');
select is((select guardian_name from public.approval_queue('12000000-eeee-4000-8000-000000000002')
           where registration_id = (select id from rm)), 'Mma Dikeledi', 'approval_queue shows the guardian');
select is((select church_unlisted from public.approval_queue('12000000-eeee-4000-8000-000000000002')
           where registration_id = (select id from rb)), false, 'a listed church is not flagged');
select is((select first_time from public.approval_queue('12000000-eeee-4000-8000-000000000002')
           where registration_id = (select id from ra)), true, 'no earlier confirmed registration: first time');

select throws_ok($$ select public.approve_registration((select id from rb), false) $$,
  'P0001', 'REASON_REQUIRED', 'declining needs a reason');
select throws_ok($$ select public.approve_registration((select id from rb), false, '   ') $$,
  'P0001', 'REASON_REQUIRED', 'a blank reason is not a reason');
select is((public.approve_registration((select id from rb), false, 'Event is full for this group')).status,
  'cancelled'::public.registration_status, 'declined registrations are cancelled');
select is((public.approve_registration((select id from ra), true)).status,
  'confirmed'::public.registration_status, 'approved free registrations are confirmed');
select is((select variables ->> 'reason' from public.message_queue where registration_id = (select id from rb) and template_key = 'declined'),
  'Event is full for this group', 'decline queues the declined message with the reason');
select is(tests.audit('registration.declined') ->> 'reason',
  'Event is full for this group', 'the reason is in the audit log');
select is(tests.msgs((select id from ra), 'ticket_issued'), 1, 'approval queues ticket_issued');

select tests.login('12000000-0000-4000-8000-000000000006', true);
select throws_ok($$ select public.approval_queue('12000000-eeee-4000-8000-000000000002') $$,
  '42501', 'FORBIDDEN', 'organisers of other events cannot read the approval queue');
select throws_ok($$ select public.approve_registration((select id from rm), true) $$,
  '42501', 'FORBIDDEN', 'organisers of other events cannot approve');

-- ---- cancellation and expiry ---------------------------------------------------
select tests.login('12000000-0000-4000-8000-000000000004');
select public.hold_seat('12000000-eeee-4000-8000-000000000001', tests.adult());
select tests.login('12000000-0000-4000-8000-000000000003');
select public.hold_seat('12000000-eeee-4000-8000-000000000001', tests.adult());
reset role;
create temp table p4 as select * from tests.reg('12000000-0000-4000-8000-000000000004', '12000000-eeee-4000-8000-000000000001');
create temp table p3 as select * from tests.reg('12000000-0000-4000-8000-000000000003', '12000000-eeee-4000-8000-000000000001');
grant select on p4, p3 to authenticated, service_role;

select tests.login('12000000-0000-4000-8000-000000000005', true);
select public.cancel_registration((select id from p4));
select is(tests.msgs((select id from p4), 'cancelled'), 1, 'cancelling queues cancelled');

reset role;
update public.payments set due_at = now() - interval '1 minute' where registration_id = (select id from p3);
select public.expire_overdue();
select is(tests.msgs((select id from p3), 'expired'), 1, 'an expired hold queues expired');

-- ---- reminders (D8) --------------------------------------------------------------
select tests.login('12000000-0000-4000-8000-000000000002');
select public.hold_seat('12000000-eeee-4000-8000-000000000001', tests.minor(true));
reset role;
create temp table p2 as select * from tests.reg('12000000-0000-4000-8000-000000000002', '12000000-eeee-4000-8000-000000000001');
grant select on p2 to authenticated;
update public.payments set due_at = now() + interval '20 hours' where registration_id = (select id from p2);
update public.events set reminder_hours = 6 where id = '12000000-eeee-4000-8000-000000000001';
select is(public.enqueue_payment_reminders(), 0, 'no reminder 20h out when reminder_hours is 6');
update public.events set reminder_hours = 24 where id = '12000000-eeee-4000-8000-000000000001';
select is(public.enqueue_payment_reminders(), 1, 'reminder queued 20h out when reminder_hours is 24');
select is(public.enqueue_payment_reminders(), 0, 'only one reminder per payment');
select throws_ok($$ update public.events set reminder_hours = 0 where id = '12000000-eeee-4000-8000-000000000001' $$,
  '23514', null, 'reminder_hours must be at least 1');

update public.payments set reminder_queued_at = null where registration_id = (select id from p2);
select tests.login('12000000-0000-4000-8000-000000000005', true);
select is(public.send_payment_reminders_now('12000000-eeee-4000-8000-000000000001'), 1, 'send now queues for open payments');
select is(public.send_payment_reminders_now('12000000-eeee-4000-8000-000000000001'), 0, 'nobody gets two');
select is((public.update_event_settings('12000000-eeee-4000-8000-000000000001', '{"reminder_hours": 12}')).reminder_hours,
  12, 'organisers can set reminder_hours');

-- ---- phase notices -----------------------------------------------------------------
select public.set_event_phase('12000000-eeee-4000-8000-000000000002', 'registration_closed');
select is((select count(*)::integer from public.message_queue q join public.registrations r on r.id = q.registration_id
           where r.event_id = '12000000-eeee-4000-8000-000000000002' and q.template_key = 'phase_notice'),
  0, 'no phase notice unless asked');
select public.set_event_phase('12000000-eeee-4000-8000-000000000002', 'registration_open', true);
select is((select count(*)::integer from public.message_queue q join public.registrations r on r.id = q.registration_id
           where r.event_id = '12000000-eeee-4000-8000-000000000002' and q.template_key = 'phase_notice'),
  2, 'p_notify queues a phase notice for each active registration');
select hasnt_function('public', 'set_event_phase', array['uuid', 'event_phase'], 'no 2-argument set_event_phase overload');

-- ---- broadcasts, direct messages, tickets -----------------------------------------
select is(public.broadcast_recipients('12000000-eeee-4000-8000-000000000001', array['confirmed', 'awaiting_payment']::public.registration_status[]),
  2, 'broadcast_recipients counts matching registrations');
select throws_ok($$ select public.send_broadcast('12000000-eeee-4000-8000-000000000001', array['confirmed']::public.registration_status[], ' ', 'x') $$,
  'P0001', 'SUBJECT_REQUIRED', 'a broadcast needs a subject');
select is(public.send_broadcast('12000000-eeee-4000-8000-000000000001', array['confirmed', 'awaiting_payment']::public.registration_status[],
  'Bring a jacket', 'Hi {first_name}, it gets cold.'), 2, 'send_broadcast returns the count queued');
select is((tests.audit('message.broadcast') ->> 'count')::integer, 2, 'broadcast is audited');
select is(public.message_attendee((select id from r1), 'Your bus', 'Gate B'), 1, 'message_attendee queues a direct message');
select is(public.resend_ticket((select id from r1)), 1, 'resend_ticket queues ticket_issued');
select throws_ok($$ select public.resend_ticket((select id from p2)) $$,
  'P0001', 'INVALID_STATUS', 'only confirmed registrations have a ticket');

select tests.login('12000000-0000-4000-8000-000000000006', true);
select throws_ok($$ select public.send_broadcast('12000000-eeee-4000-8000-000000000001', array['confirmed']::public.registration_status[], 'x', 'y') $$,
  '42501', 'FORBIDDEN', 'organisers of other events cannot broadcast');

-- ---- notes, history, account -----------------------------------------------------------
select tests.login('12000000-0000-4000-8000-000000000005', true);
select throws_ok($$ select public.add_registration_note((select id from r1), '  ') $$,
  'P0001', 'NOTE_REQUIRED', 'empty notes are refused');
select lives_ok($$ select public.add_registration_note((select id from r1), 'Paid at the office, receipt 44') $$, 'managers add notes');
select throws_ok($$ insert into public.registration_notes (registration_id, body) values ((select id from r1), 'x') $$,
  '42501', null, 'notes are written only through add_registration_note');
select is((select count(*)::integer from public.registration_history((select id from r1)) where kind = 'note'), 1,
  'history includes the note');
select ok((select count(*) from public.registration_history((select id from r1))
           where action in ('payment.rejected', 'payment.accepted', 'registration.created')) = 3,
  'history includes the registration and its payments from the audit log');
select ok((select count(*) from public.registration_history((select id from r1)) where kind = 'message') >= 4,
  'history includes queued messages');
select is((select email from public.registration_account((select id from r1))), '12000000-0000-4000-8000-000000000001@test.local',
  'registration_account gives the email');

select tests.login('12000000-0000-4000-8000-000000000001');
select is((select count(*)::integer from public.registration_notes), 0, 'attendees cannot read notes');
select throws_ok($$ select public.registration_history((select id from r1)) $$,
  '42501', 'FORBIDDEN', 'attendees cannot read the history');

-- ---- templates ----------------------------------------------------------------------------
select tests.login('12000000-0000-4000-8000-000000000005', true);
select is((select count(*)::integer from public.effective_message_templates('12000000-eeee-4000-8000-000000000001')), 13,
  'organisers see every default template');
insert into public.message_templates (event_id, key, channel, subject, body, auto_send)
values ('12000000-eeee-4000-8000-000000000001', 'seat_held', 'email', 'Custom', 'Body', false);
select is((select array[is_custom::text, subject] from public.effective_message_templates('12000000-eeee-4000-8000-000000000001')
           where key = 'seat_held'), array['true', 'Custom'], 'an event copy overrides the default');

-- ---- the outbox ----------------------------------------------------------------------------
select tests.login('12000000-0000-4000-8000-000000000005', true);
select throws_ok($$ select * from public.claim_messages(5) $$, '42501', null, 'staff cannot claim messages');

reset role;
set local role service_role;
create temp table claimed as select * from public.claim_messages(100);
select ok((select count(*) from claimed) > 10, 'claim_messages returns due messages');
select ok((select bool_and(attempts = 1 and subject is not null and body is not null) from claimed),
  'claimed messages carry the rendered template and count the attempt');
select is((select email from claimed where registration_id = (select id from r1) limit 1),
  '12000000-0000-4000-8000-000000000001@test.local', 'claimed messages carry the email');
select is((select count(*)::integer from public.claim_messages(100)), 0, 'claimed messages are leased, not claimed twice');

select is(public.finish_message((select id from claimed order by id limit 1), true), 'sent'::public.message_status, 'ok marks sent');
reset role;
update public.message_queue set attempts = 4 where id = (select id from claimed order by id offset 1 limit 1);
update public.message_queue set attempts = 1 where id = (select id from claimed order by id offset 2 limit 1);
set local role service_role;
select is(public.finish_message((select id from claimed order by id offset 1 limit 1), false, 'boom'),
  'failed'::public.message_status, 'the fourth failed attempt marks failed');
select is(public.finish_message((select id from claimed order by id offset 2 limit 1), false, 'boom'),
  'queued'::public.message_status, 'an earlier failure is retried later');

select * from finish();
rollback;
