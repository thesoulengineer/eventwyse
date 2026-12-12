-- 2. hold_seat: verification, phases, capacity, one per account, details,
--    questions, add-ons (meals, bus, accommodation), amounts, REG numbers.
begin;
create extension if not exists pgtap with schema extensions;
select plan(35);

-- The seed has registrations, payments and audit entries of its own; these
-- tests count across all events, so start from none (rolled back at the end).
truncate public.registrations, public.audit_log cascade;

-- ---- helpers --------------------------------------------------------------
create schema tests;
grant usage on schema tests to anon, authenticated;
create function tests.new_user(p_id uuid, p_name text, p_staff public.staff_role default null, p_confirmed boolean default true)
returns uuid language plpgsql as $$
begin
  insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data, email_confirmed_at)
  values (p_id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
          p_id || '@test.local', jsonb_build_object('full_name', p_name), case when p_confirmed then now() end);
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
create function tests.d(p_gender text default 'female') returns jsonb language sql as $$
  select jsonb_build_object('whatsapp', '71 234 567', 'date_of_birth', '2001-03-04',
                            'gender', p_gender, 'home_church', 'Tlokweng') $$;
-- Camp answers: diet, allergies (yes/no), which allergies (shown only on yes).
create function tests.a(p_diet text, p_allergies jsonb, p_which text default null) returns jsonb language sql as $$
  select jsonb_strip_nulls(jsonb_build_object(
    '02000000-cccc-4000-8000-000000000001', p_diet,
    '02000000-cccc-4000-8000-000000000002', p_allergies,
    '02000000-cccc-4000-8000-000000000003', p_which)) $$;
create function tests.camp_payment() returns public.payments language sql security definer as $$
  select p.* from public.payments p join public.registrations r on r.id = p.registration_id
  where r.event_id = '02000000-eeee-4000-8000-000000000004' and r.user_id = '02000000-0000-4000-8000-000000000001' $$;
grant execute on all functions in schema tests to anon, authenticated;
-- ---------------------------------------------------------------------------

select tests.new_user('02000000-0000-4000-8000-000000000001', 'Neo One');
select tests.new_user('02000000-0000-4000-8000-000000000002', 'Two Person');
select tests.new_user('02000000-0000-4000-8000-000000000003', 'Three Person');
select tests.new_user('02000000-0000-4000-8000-000000000009', 'Not Verified', null, false);

insert into public.events (id, title, slug, starts_at, capacity, price, requires_approval, phase, transport_enabled, bus_price) values
  ('02000000-eeee-4000-8000-000000000001', 'Free',       'hold-free',     now() + interval '7 days', 2, 0,   false, 'registration_open',   false, 0),
  ('02000000-eeee-4000-8000-000000000002', 'Approval',   'hold-approval', now() + interval '7 days', 9, 0,   true,  'registration_open',   false, 0),
  ('02000000-eeee-4000-8000-000000000003', 'Closed',     'hold-closed',   now() + interval '7 days', 9, 0,   false, 'registration_closed', false, 0),
  ('02000000-eeee-4000-8000-000000000004', 'Camp',       'hold-camp',     now() + interval '7 days', 9, 350, false, 'registration_open',   true,  120),
  ('02000000-eeee-4000-8000-000000000005', 'Meals only', 'hold-meals',    now() + interval '7 days', 9, 0,   false, 'registration_open',   false, 0),
  ('02000000-eeee-4000-8000-000000000006', 'Draft',      'hold-draft',    now() + interval '7 days', 9, 0,   false, 'draft',               false, 0);

insert into public.meal_packages (id, event_id, name, price) values
  ('02000000-aaaa-4000-8000-000000000001', '02000000-eeee-4000-8000-000000000004', 'Full board', 420),
  ('02000000-aaaa-4000-8000-000000000002', '02000000-eeee-4000-8000-000000000004', 'No meals', 0),
  ('02000000-aaaa-4000-8000-000000000003', '02000000-eeee-4000-8000-000000000005', 'Lunch', 100);

-- Women's dorm with ONE place, so the capacity rule is easy to hit.
insert into public.accommodation_options (id, event_id, name, price, capacity, gender_rule) values
  ('02000000-0ac0-4000-8000-000000000001', '02000000-eeee-4000-8000-000000000004', 'Dorm (women)', 150, 1, 'women'),
  ('02000000-0ac0-4000-8000-000000000002', '02000000-eeee-4000-8000-000000000004', 'Not staying', 0, null, 'none');
insert into public.accommodation_blocks (option_id, name, capacity) values
  ('02000000-0ac0-4000-8000-000000000001', 'Block A', 10);

insert into public.event_questions (id, event_id, label, type, options, required, sort_order) values
  ('02000000-cccc-4000-8000-000000000001', '02000000-eeee-4000-8000-000000000004', 'Diet', 'single_choice', '["None","Vegan"]', true, 1),
  ('02000000-cccc-4000-8000-000000000002', '02000000-eeee-4000-8000-000000000004', 'Allergies?', 'yes_no', null, true, 2);
insert into public.event_questions (id, event_id, label, type, required, sort_order, show_if) values
  ('02000000-cccc-4000-8000-000000000003', '02000000-eeee-4000-8000-000000000004', 'Which?', 'short_text', true, 3,
   '{"question_id": "02000000-cccc-4000-8000-000000000002", "equals": true}');

-- ---- verification, details and free events ----------------------------------
select tests.login('02000000-0000-4000-8000-000000000009');
select throws_ok($$ select public.hold_seat('02000000-eeee-4000-8000-000000000001', tests.d()) $$,
  'P0001', 'EMAIL_NOT_VERIFIED', 'unverified email cannot hold a seat');

select tests.login('02000000-0000-4000-8000-000000000001');
select throws_ok($$ select public.hold_seat('02000000-eeee-4000-8000-000000000001', tests.d() || '{"whatsapp": "12"}') $$,
  'P0001', 'INVALID_WHATSAPP', 'bad WhatsApp number rejected');
select throws_ok($$ select public.hold_seat('02000000-eeee-4000-8000-000000000001', tests.d() || '{"date_of_birth": "2999-01-01"}') $$,
  'P0001', 'INVALID_DATE_OF_BIRTH', 'future date of birth rejected');
select throws_ok($$ select public.hold_seat('02000000-eeee-4000-8000-000000000001', tests.d() - 'gender') $$,
  'P0001', 'GENDER_REQUIRED', 'gender is required');

select is((public.hold_seat('02000000-eeee-4000-8000-000000000001', tests.d())).status,
  'confirmed'::public.registration_status, 'free event without approval: confirmed at once');
select ok((select ticket_token ~ '^[A-HJ-NP-Z2-9]{12}$' from public.registrations
           where event_id = '02000000-eeee-4000-8000-000000000001'), 'ticket token issued (12 chars, no 0/O/1/I)');
select is((select public.reg_code(reg_number) from public.registrations
           where event_id = '02000000-eeee-4000-8000-000000000001'), 'REG-0001', 'first REG number is REG-0001');
select is((select whatsapp from public.registrations where event_id = '02000000-eeee-4000-8000-000000000001'),
  '+26771234567', 'WhatsApp number normalised');
select throws_ok($$ select public.hold_seat('02000000-eeee-4000-8000-000000000001', tests.d()) $$,
  'P0001', 'ALREADY_REGISTERED', 'one active registration per account per event');

select tests.login('02000000-0000-4000-8000-000000000002');
select is(public.reg_code((public.hold_seat('02000000-eeee-4000-8000-000000000001', tests.d())).reg_number),
  'REG-0002', 'REG numbers count up per event');

select tests.login('02000000-0000-4000-8000-000000000003');
select throws_ok($$ select public.hold_seat('02000000-eeee-4000-8000-000000000001', tests.d()) $$,
  'P0001', 'EVENT_FULL', 'capacity cannot be exceeded');
select throws_ok($$ select public.hold_seat('02000000-eeee-4000-8000-000000000003', tests.d()) $$,
  'P0001', 'REGISTRATION_CLOSED', 'no new registrations once registration is closed');
select throws_ok($$ select public.hold_seat('02000000-eeee-4000-8000-000000000006', tests.d()) $$,
  'P0002', 'EVENT_NOT_FOUND', 'draft events do not exist for attendees');
select is((public.hold_seat('02000000-eeee-4000-8000-000000000002', tests.d())).status,
  'pending_approval'::public.registration_status, 'free event with approval: pending_approval');
select is((select ticket_token from public.registrations
           where event_id = '02000000-eeee-4000-8000-000000000002'), null, 'no ticket before approval');

-- ---- add-ons and questions -----------------------------------------------------
select tests.login('02000000-0000-4000-8000-000000000001');
select throws_ok($$ select public.hold_seat('02000000-eeee-4000-8000-000000000004', tests.d(), tests.a('Vegan', 'false'),
                    null, false, '02000000-0ac0-4000-8000-000000000002') $$,
  'P0001', 'MEAL_PACKAGE_REQUIRED', 'a meal package must be chosen when the event sells meals');
select throws_ok($$ select public.hold_seat('02000000-eeee-4000-8000-000000000004', tests.d(), tests.a('Vegan', 'false'),
                    '02000000-aaaa-4000-8000-000000000003', false, '02000000-0ac0-4000-8000-000000000002') $$,
  'P0001', 'INVALID_MEAL_PACKAGE', 'a package of another event is rejected');
select throws_ok($$ select public.hold_seat('02000000-eeee-4000-8000-000000000004', tests.d(), tests.a('Vegan', 'false'),
                    '02000000-aaaa-4000-8000-000000000001', false, null) $$,
  'P0001', 'ACCOMMODATION_REQUIRED', 'accommodation must be chosen when the event offers it');
select throws_ok($$ select public.hold_seat('02000000-eeee-4000-8000-000000000004', tests.d('male'), tests.a('Vegan', 'false'),
                    '02000000-aaaa-4000-8000-000000000001', false, '02000000-0ac0-4000-8000-000000000001') $$,
  'P0001', 'ACCOMMODATION_GENDER', 'gender rule enforced');
select throws_ok($$ select public.hold_seat('02000000-eeee-4000-8000-000000000004', tests.d(), tests.a(null, 'false'),
                    '02000000-aaaa-4000-8000-000000000001', false, '02000000-0ac0-4000-8000-000000000002') $$,
  'P0001', 'ANSWER_REQUIRED', 'required question must be answered');
select throws_ok($$ select public.hold_seat('02000000-eeee-4000-8000-000000000004', tests.d(), tests.a('Pizza', 'false'),
                    '02000000-aaaa-4000-8000-000000000001', false, '02000000-0ac0-4000-8000-000000000002') $$,
  'P0001', 'INVALID_ANSWER', 'choice must be one of the options');
select throws_ok($$ select public.hold_seat('02000000-eeee-4000-8000-000000000004', tests.d(), tests.a('None', 'true'),
                    '02000000-aaaa-4000-8000-000000000001', false, '02000000-0ac0-4000-8000-000000000002') $$,
  'P0001', 'ANSWER_REQUIRED', 'a conditional question becomes required when shown');
select throws_ok($$ select public.hold_seat('02000000-eeee-4000-8000-000000000004', tests.d(),
                    '{"02000000-0000-4000-8000-000000000001": "x"}', '02000000-aaaa-4000-8000-000000000001') $$,
  'P0001', 'UNKNOWN_QUESTION', 'answers to unknown questions are rejected');

-- Hidden question answered anyway: ignored. Full board + bus + women's dorm.
select is((public.hold_seat('02000000-eeee-4000-8000-000000000004', tests.d(), tests.a('Vegan', 'false', 'peanuts'),
            '02000000-aaaa-4000-8000-000000000001', true, '02000000-0ac0-4000-8000-000000000001')).status,
  'awaiting_payment'::public.registration_status, 'paid event: awaiting_payment');

reset role;
select is((select count(*)::int from public.answers a join public.registrations r on r.id = a.registration_id
           where r.event_id = '02000000-eeee-4000-8000-000000000004'), 2, 'answers to hidden questions are not stored');
select is((tests.camp_payment()).amount_due, 1040.00::numeric, 'amount due = ticket 350 + meals 420 + bus 120 + bed 150');
select is((tests.camp_payment()).line_items,
  '[{"label": "Ticket", "amount": 350}, {"label": "Meals: Full board", "amount": 420},
    {"label": "Bus · return", "amount": 120}, {"label": "Accommodation: Dorm (women)", "amount": 150}]'::jsonb,
  'line items itemise every part of the amount');
select is((tests.camp_payment()).reference || ' ' || ((tests.camp_payment()).due_at = now() + interval '48 hours'),
  'REG-0001 true', 'reference is the REG number; due in time_to_pay_hours');
select is((select wants_bus::text || ' ' || bus_paid || ' ' || accommodation_paid from public.registrations
           where event_id = '02000000-eeee-4000-8000-000000000004'), 'true 120.00 150.00', 'add-ons recorded with their prices');
select is((select count(*)::int from public.bed_assignments), 0, 'no bed until the payment is accepted');

-- The single dorm place is held by the unpaid booking.
select tests.login('02000000-0000-4000-8000-000000000002');
select throws_ok($$ select public.hold_seat('02000000-eeee-4000-8000-000000000004', tests.d(), tests.a('None', 'false'),
                    '02000000-aaaa-4000-8000-000000000002', false, '02000000-0ac0-4000-8000-000000000001') $$,
  'P0001', 'ACCOMMODATION_FULL', 'a full accommodation option cannot be chosen');
select is((select places_left from public.accommodation_availability('02000000-eeee-4000-8000-000000000004')
           where name = 'Dorm (women)'), 0, 'availability shows the option as full');
select is((public.hold_seat('02000000-eeee-4000-8000-000000000005', tests.d(), '{}', '02000000-aaaa-4000-8000-000000000003')).status,
  'awaiting_payment'::public.registration_status, 'free ticket with a paid meal package still needs payment');

reset role;
select is((select gender::text || ' ' || home_church from public.profiles where id = '02000000-0000-4000-8000-000000000001'),
  'female Tlokweng', 'step 1 details are saved for pre-filling');
select is((select count(*)::int from public.message_queue q join public.registrations r on r.id = q.registration_id
           where r.user_id = '02000000-0000-4000-8000-000000000001' and q.template_key = 'seat_held'),
  2, 'a seat_held email is queued for each hold');

select * from finish();
rollback;
