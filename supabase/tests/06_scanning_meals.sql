-- 6. Gate, meal and bus scans; offline sync (earliest scan wins, re-upload
--    is harmless); scanner snapshot; kitchen headcounts and markers.
begin;
create extension if not exists pgtap with schema extensions;
select plan(27);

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
create function tests.hold(p_package uuid, p_diet text, p_bus boolean default false) returns void language sql as $$
  select public.hold_seat('06000000-eeee-4000-8000-000000000001',
    '{"whatsapp": "71000000", "date_of_birth": "2000-01-01", "gender": "female"}',
    jsonb_build_object('06000000-cccc-4000-8000-000000000001', p_diet), p_package, p_bus);
$$;
create function tests.token(p_user uuid) returns text language sql security definer as $$
  select ticket_token from public.registrations where user_id = p_user and event_id = '06000000-eeee-4000-8000-000000000001' $$;
create function tests.reg(p_user uuid) returns uuid language sql security definer as $$
  select id from public.registrations where user_id = p_user and event_id = '06000000-eeee-4000-8000-000000000001' $$;
create function tests.scan(p_kind public.scan_kind, p_user uuid, p_slot uuid default null, p_bus uuid default null) returns jsonb
language sql as $$
  select public.scan('06000000-eeee-4000-8000-000000000001', p_kind, tests.token(p_user), 'gate-1', p_slot, p_bus) $$;
grant execute on all functions in schema tests to anon, authenticated;
-- ---------------------------------------------------------------------------

-- A: full board (vegan), B: lunch only (none), C: no meals package, D: no package at all? (event requires one)
select tests.new_user('06000000-0000-4000-8000-00000000000a', 'Alice Full');
select tests.new_user('06000000-0000-4000-8000-00000000000b', 'Bontle Lunch');
select tests.new_user('06000000-0000-4000-8000-00000000000c', 'Chedza None');
select tests.new_user('06000000-0000-4000-8000-00000000000d', 'Dineo Cancelled');
select tests.new_user('06000000-0000-4000-8000-0000000000f1', 'Gate Staff', 'checkin');
select tests.new_user('06000000-0000-4000-8000-0000000000f2', 'Organiser', 'organiser');

insert into public.events (id, title, slug, starts_at, capacity, transport_enabled, phase) values
  ('06000000-eeee-4000-8000-000000000001', 'Camp', 'scan-test', now() + interval '1 day', 50, true, 'registration_open');
insert into public.event_staff (event_id, profile_id, stations) values
  ('06000000-eeee-4000-8000-000000000001', '06000000-0000-4000-8000-0000000000f1', '{gate,meal,board:*}'),
  ('06000000-eeee-4000-8000-000000000001', '06000000-0000-4000-8000-0000000000f2', '{}');
insert into public.event_questions (id, event_id, label, type, options, required, is_dietary) values
  ('06000000-cccc-4000-8000-000000000001', '06000000-eeee-4000-8000-000000000001', 'Diet', 'single_choice', '["None","Vegan"]', true, true);
insert into public.meal_slots (id, event_id, day, meal) values
  ('06000000-5555-4000-8000-000000000001', '06000000-eeee-4000-8000-000000000001', current_date + 1, 'supper'),
  ('06000000-5555-4000-8000-000000000002', '06000000-eeee-4000-8000-000000000001', current_date + 2, 'breakfast'),
  ('06000000-5555-4000-8000-000000000003', '06000000-eeee-4000-8000-000000000001', current_date + 2, 'lunch');
insert into public.meal_packages (id, event_id, name, price) values
  ('06000000-aaaa-4000-8000-000000000001', '06000000-eeee-4000-8000-000000000001', 'Full', 0),
  ('06000000-aaaa-4000-8000-000000000002', '06000000-eeee-4000-8000-000000000001', 'Lunch', 0),
  ('06000000-aaaa-4000-8000-000000000003', '06000000-eeee-4000-8000-000000000001', 'No meals', 0);
insert into public.meal_package_slots values
  ('06000000-aaaa-4000-8000-000000000001', '06000000-5555-4000-8000-000000000001'),
  ('06000000-aaaa-4000-8000-000000000001', '06000000-5555-4000-8000-000000000002'),
  ('06000000-aaaa-4000-8000-000000000001', '06000000-5555-4000-8000-000000000003'),
  ('06000000-aaaa-4000-8000-000000000002', '06000000-5555-4000-8000-000000000003');
insert into public.buses (id, event_id, name, rows, seats_left, seats_right) values
  ('06000000-bbbb-4000-8000-000000000001', '06000000-eeee-4000-8000-000000000001', 'Bus 1', 4, 2, 2),
  ('06000000-bbbb-4000-8000-000000000002', '06000000-eeee-4000-8000-000000000001', 'Bus 2', 4, 2, 2);

select tests.login('06000000-0000-4000-8000-00000000000a');
select tests.hold('06000000-aaaa-4000-8000-000000000001', 'Vegan', true);
select public.pick_seat(tests.reg('06000000-0000-4000-8000-00000000000a'), '06000000-bbbb-4000-8000-000000000001', 5);
select tests.login('06000000-0000-4000-8000-00000000000b');
select tests.hold('06000000-aaaa-4000-8000-000000000002', 'None');
select tests.login('06000000-0000-4000-8000-00000000000c');
select tests.hold('06000000-aaaa-4000-8000-000000000003', 'None');
select tests.login('06000000-0000-4000-8000-00000000000d');
select tests.hold('06000000-aaaa-4000-8000-000000000001', 'None');
select public.cancel_registration(tests.reg('06000000-0000-4000-8000-00000000000d'));

-- Scanning happens on Event Day.
reset role;
update public.events set phase = 'event_day' where id = '06000000-eeee-4000-8000-000000000001';
select tests.login('06000000-0000-4000-8000-00000000000d');

-- ---- permissions -------------------------------------------------------------
select throws_ok($$ select tests.scan('gate', '06000000-0000-4000-8000-00000000000a') $$,
  '42501', 'FORBIDDEN', 'attendees cannot scan');
select tests.login('06000000-0000-4000-8000-0000000000f1', false);
select throws_ok($$ select tests.scan('gate', '06000000-0000-4000-8000-00000000000a') $$,
  '42501', 'FORBIDDEN', 'check-in staff need MFA');

-- ---- gate --------------------------------------------------------------------
select tests.login('06000000-0000-4000-8000-0000000000f1', true);
select is(tests.scan('gate', '06000000-0000-4000-8000-00000000000a') ->> 'result', 'valid', 'first gate scan: valid');
select is(tests.scan('gate', '06000000-0000-4000-8000-00000000000a') ->> 'result', 'already_checked_in', 'second: already checked in');
select is(tests.scan('gate', '06000000-0000-4000-8000-00000000000a') ->> 'full_name', 'Alice Full', 'every result shows the name');
select is((public.scan('06000000-eeee-4000-8000-000000000001', 'gate', lower(tests.token('06000000-0000-4000-8000-00000000000b')), 'gate-2')) ->> 'result',
  'valid', 'tokens are matched case-insensitively');
select is((public.scan('06000000-eeee-4000-8000-000000000001', 'gate', 'ZZZZZZZZZZZZ', 'gate-1')) ->> 'result', 'not_found', 'unknown token');
select is(tests.scan('gate', '06000000-0000-4000-8000-00000000000d') ->> 'result', 'cancelled', 'cancelled ticket');

-- ---- meals -------------------------------------------------------------------
select is(tests.scan('meal', '06000000-0000-4000-8000-00000000000a', '06000000-5555-4000-8000-000000000001') ->> 'result',
  'included', 'full board at supper: included');
select is(tests.scan('meal', '06000000-0000-4000-8000-00000000000a', '06000000-5555-4000-8000-000000000001') ->> 'result',
  'already_served', 'second serving refused');
select is(tests.scan('meal', '06000000-0000-4000-8000-00000000000b', '06000000-5555-4000-8000-000000000001') ->> 'result',
  'not_in_package', 'lunch package at supper: not in package');
select is(tests.scan('meal', '06000000-0000-4000-8000-00000000000c', '06000000-5555-4000-8000-000000000001') ->> 'result',
  'no_meals', 'no-meals package');
select throws_ok($$ select tests.scan('meal', '06000000-0000-4000-8000-00000000000a', null) $$,
  'P0001', 'INVALID_MEAL_SLOT', 'a meal scan needs the current meal slot');

-- ---- bus ---------------------------------------------------------------------
select is(tests.scan('board', '06000000-0000-4000-8000-00000000000a', null, '06000000-bbbb-4000-8000-000000000002') ->> 'result',
  'wrong_bus', 'wrong bus');
select is(tests.scan('board', '06000000-0000-4000-8000-00000000000a', null, '06000000-bbbb-4000-8000-000000000001') ->> 'result',
  'boarded', 'boarded');
select is(tests.scan('board', '06000000-0000-4000-8000-00000000000a', null, '06000000-bbbb-4000-8000-000000000001') ->> 'result',
  'already_boarded', 'already boarded');
select is(tests.scan('board', '06000000-0000-4000-8000-00000000000b', null, '06000000-bbbb-4000-8000-000000000001') ->> 'result',
  'no_seat', 'no seat');

-- ---- offline sync --------------------------------------------------------------
-- Two laptops both served B lunch while offline; laptop 2 scanned first but syncs second.
select is((public.sync_scans('06000000-eeee-4000-8000-000000000001', jsonb_build_array(jsonb_build_object(
  'id', '06000000-9999-4000-8000-000000000001', 'kind', 'meal', 'token', tests.token('06000000-0000-4000-8000-00000000000b'),
  'scanned_at', now() - interval '10 minutes', 'scanner_id', 'meal-1', 'meal_slot_id', '06000000-5555-4000-8000-000000000003'))))
  -> 'results' -> 0 ->> 'result', 'included', 'laptop 1 sync: included');

select is(public.sync_scans('06000000-eeee-4000-8000-000000000001', jsonb_build_array(jsonb_build_object(
  'id', '06000000-9999-4000-8000-000000000002', 'kind', 'meal', 'token', tests.token('06000000-0000-4000-8000-00000000000b'),
  'scanned_at', now() - interval '20 minutes', 'scanner_id', 'meal-2', 'meal_slot_id', '06000000-5555-4000-8000-000000000003')))
  -> 'results' -> 0 ->> 'result', 'included', 'laptop 2 scanned earlier, so its serving counts');

select is(public.sync_scans('06000000-eeee-4000-8000-000000000001', jsonb_build_array(jsonb_build_object(
  'id', '06000000-9999-4000-8000-000000000001', 'kind', 'meal', 'token', tests.token('06000000-0000-4000-8000-00000000000b'),
  'scanned_at', now() - interval '10 minutes', 'scanner_id', 'meal-1', 'meal_slot_id', '06000000-5555-4000-8000-000000000003')))
  ->> 'already_uploaded', '1', 're-uploading the same scan changes nothing');

reset role;
select is((select scanner_id || ' ' || (served_at = now() - interval '20 minutes') from public.meal_servings
           where registration_id = tests.reg('06000000-0000-4000-8000-00000000000b')),
  'meal-2 true', 'the earliest serving is the one kept');
select is((select count(*)::int from public.meal_servings where registration_id = tests.reg('06000000-0000-4000-8000-00000000000b')), 1,
  'one serving per registration per meal');
select is((select count(*)::int from public.scans where event_id = '06000000-eeee-4000-8000-000000000001'), 16,
  'every scan is logged (re-upload not double counted)');

-- ---- snapshot, kitchen, staff limits --------------------------------------------
select tests.login('06000000-0000-4000-8000-0000000000f1', true);
select is(jsonb_array_length(public.scanner_snapshot('06000000-eeee-4000-8000-000000000001') -> 'registrations'), 4,
  'snapshot includes every ticketed registration (cancelled too)');
select is((select count(*)::int from public.registrations), 0, 'check-in staff cannot read registrations directly');
select throws_ok($$ select * from public.meal_headcounts('06000000-eeee-4000-8000-000000000001') $$,
  '42501', 'FORBIDDEN', 'check-in staff cannot see kitchen numbers');

select tests.login('06000000-0000-4000-8000-0000000000f2', true);
select is((select string_agg(meal || '=' || headcount || ' ' || dietary::text, '; ' order by day, meal)
           from public.meal_headcounts('06000000-eeee-4000-8000-000000000001')),
  'supper=1 {"Vegan": 1}; breakfast=1 {"Vegan": 1}; lunch=2 {"None": 1, "Vegan": 1}',
  'headcount = confirmed registrations whose package includes the meal, with diets');

select * from finish();
rollback;
