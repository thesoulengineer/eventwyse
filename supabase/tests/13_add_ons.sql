-- 13. Slice 4, add-ons: badge roles (D10), seat switches (D13), the bus
--     delete guard, conductor invites (D14) and the screen read helpers.
begin;
create extension if not exists pgtap with schema extensions;
select plan(46);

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
create function tests.logout() returns void language plpgsql as $$
begin
  execute 'reset role';
  perform set_config('request.jwt.claims', '', true);
end $$;
create function tests.details(p_gender text) returns jsonb language sql as $$
  select jsonb_build_object('whatsapp', '71 234 567', 'date_of_birth', '2000-01-05', 'gender', p_gender) $$;
create function tests.reg(p_user uuid) returns uuid language sql security definer as $$
  select id from public.registrations where user_id = p_user and event_id = '13000000-eeee-4000-8000-000000000001' $$;
create function tests.seat(p_user uuid) returns integer language sql security definer as $$
  select sa.seat_number from public.seat_assignments sa
  join public.registrations r on r.id = sa.registration_id
  where r.user_id = p_user and r.event_id = '13000000-eeee-4000-8000-000000000001' $$;
create function tests.audit(p_action text) returns jsonb language sql security definer as $$
  select details from public.audit_log where action = p_action order by id desc limit 1 $$;
grant execute on all functions in schema tests to anon, authenticated, service_role;
-- ---------------------------------------------------------------------------

-- Users: 1, 2 attendees; 3 organiser; 4 other organiser; 5 volunteer; 6 attendee-only account
select tests.new_user('13000000-0000-4000-8000-000000000001', 'Rider One');
select tests.new_user('13000000-0000-4000-8000-000000000002', 'Rider Two');
select tests.new_user('13000000-0000-4000-8000-000000000003', 'Assigned Org', 'organiser');
select tests.new_user('13000000-0000-4000-8000-000000000004', 'Other Org', 'organiser');
select tests.new_user('13000000-0000-4000-8000-000000000005', 'Gate Volunteer', 'checkin');

-- A free event (everything confirms at once) with meals, a bus and beds.
insert into public.events (id, title, slug, starts_at, capacity, price, phase, transport_enabled, bus_price)
values ('13000000-eeee-4000-8000-000000000001', 'Add-on camp', 'addon-camp',
        now() + interval '30 days', 50, 0, 'registration_open', true, 0);
insert into public.event_staff (event_id, profile_id) values
  ('13000000-eeee-4000-8000-000000000001', '13000000-0000-4000-8000-000000000003');
insert into public.event_staff (event_id, profile_id, stations) values
  ('13000000-eeee-4000-8000-000000000001', '13000000-0000-4000-8000-000000000005', '{gate}');

insert into public.meal_slots (id, event_id, day, meal) values
  ('13000000-5105-4000-8000-000000000001', '13000000-eeee-4000-8000-000000000001', current_date + 30, 'lunch'),
  ('13000000-5105-4000-8000-000000000002', '13000000-eeee-4000-8000-000000000001', current_date + 30, 'supper');
insert into public.meal_packages (id, event_id, name, price, sort_order) values
  ('13000000-9ac0-4000-8000-000000000001', '13000000-eeee-4000-8000-000000000001', 'Full board', 0, 1),
  ('13000000-9ac0-4000-8000-000000000002', '13000000-eeee-4000-8000-000000000001', 'No meals', 0, 2);
insert into public.meal_package_slots (package_id, meal_slot_id) values
  ('13000000-9ac0-4000-8000-000000000001', '13000000-5105-4000-8000-000000000001'),
  ('13000000-9ac0-4000-8000-000000000001', '13000000-5105-4000-8000-000000000002');

insert into public.accommodation_options (id, event_id, name, price, capacity, gender_rule) values
  ('13000000-acc0-4000-8000-000000000001', '13000000-eeee-4000-8000-000000000001', 'Dorm (women)', 0, 10, 'women'),
  ('13000000-acc0-4000-8000-000000000002', '13000000-eeee-4000-8000-000000000001', 'Not staying', 0, null, 'none');
insert into public.accommodation_blocks (id, option_id, name, capacity) values
  ('13000000-b10c-4000-8000-000000000001', '13000000-acc0-4000-8000-000000000001', 'Block A', 4);

insert into public.buses (id, event_id, name, rows, seats_left, seats_right) values
  ('13000000-b005-4000-8000-000000000001', '13000000-eeee-4000-8000-000000000001', 'Bus 1', 4, 2, 2),
  ('13000000-b005-4000-8000-000000000002', '13000000-eeee-4000-8000-000000000001', 'Bus 2', 4, 2, 2);
insert into public.bus_held_seats (bus_id, seat_number) values
  ('13000000-b005-4000-8000-000000000001', 1),
  ('13000000-b005-4000-8000-000000000001', 2);

-- Both riders register: rider 1 with full board, the bus and a dorm bed.
select tests.login('13000000-0000-4000-8000-000000000001');
select public.hold_seat('13000000-eeee-4000-8000-000000000001', tests.details('female'), '{}',
  '13000000-9ac0-4000-8000-000000000001', true, '13000000-acc0-4000-8000-000000000001');
select tests.login('13000000-0000-4000-8000-000000000002');
select public.hold_seat('13000000-eeee-4000-8000-000000000001', tests.details('male'), '{}',
  '13000000-9ac0-4000-8000-000000000002', true, '13000000-acc0-4000-8000-000000000002');
select tests.logout();
select is((select count(*)::integer from public.registrations
           where event_id = '13000000-eeee-4000-8000-000000000001' and status = 'confirmed'),
  2, 'both riders are confirmed at once');

-- ---- D10: badge roles ---------------------------------------------------------
select is((select badge_role from public.registrations where id = tests.reg('13000000-0000-4000-8000-000000000001')),
  'attendee'::public.badge_role, 'everyone starts as an attendee');
select tests.login('13000000-0000-4000-8000-000000000003', true);
select is((public.set_badge_role(tests.reg('13000000-0000-4000-8000-000000000001'), 'leader')).badge_role,
  'leader'::public.badge_role, 'an organiser sets a role');
select is(tests.audit('registration.badge_role_changed') ->> 'role', 'leader', 'the change is audited');
select is((select badge_role::text from public.badge_list('13000000-eeee-4000-8000-000000000001')
           where full_name = 'Rider One'), 'leader', 'badge_list shows the role');
select is((select count(*)::integer from public.badge_list('13000000-eeee-4000-8000-000000000001')),
  2, 'badge_list lists confirmed registrations');
select tests.login('13000000-0000-4000-8000-000000000004', true);
select throws_ok($$ select public.set_badge_role(tests.reg('13000000-0000-4000-8000-000000000001'), 'speaker') $$,
  'P0002', 'REGISTRATION_NOT_FOUND', 'another event''s organiser cannot set a role');
select throws_ok($$ select * from public.badge_list('13000000-eeee-4000-8000-000000000001') $$,
  'P0002', 'EVENT_NOT_FOUND', 'nor list badges');
select tests.login('13000000-0000-4000-8000-000000000001');
select throws_ok($$ select public.set_badge_role(tests.reg('13000000-0000-4000-8000-000000000001'), 'speaker') $$,
  'P0002', 'REGISTRATION_NOT_FOUND', 'an attendee cannot set their own role');

-- ---- D13: seat switches -------------------------------------------------------
-- Defaults: self-pick on, holds on, changes staff only.
select throws_ok($$ select public.pick_seat(tests.reg('13000000-0000-4000-8000-000000000001'),
    '13000000-b005-4000-8000-000000000001', 1) $$,
  'P0001', 'SEAT_HELD', 'a held seat cannot be picked while holds are on');
select is((public.pick_seat(tests.reg('13000000-0000-4000-8000-000000000001'),
    '13000000-b005-4000-8000-000000000001', 5)).seat_number, 5, 'a free seat can be picked');
select throws_ok($$ select public.pick_seat(tests.reg('13000000-0000-4000-8000-000000000001'),
    '13000000-b005-4000-8000-000000000001', 6) $$,
  'P0001', 'SEAT_ALREADY_CHOSEN', 'changes are staff only by default');
select is((select state from public.bus_seat_map('13000000-b005-4000-8000-000000000001') where seat_number = 2),
  'held', 'attendees see held seats while holds are on');

-- Organisers turn the switches through update_event_settings.
select tests.login('13000000-0000-4000-8000-000000000003', true);
select is((public.update_event_settings('13000000-eeee-4000-8000-000000000001',
    '{"seat_changes_staff_only": false, "seat_holds_on": false}')).seat_holds_on,
  false, 'an organiser can switch holds off');
select is((select seat_self_pick from public.events where id = '13000000-eeee-4000-8000-000000000001'),
  true, 'switches not named are left alone');

select tests.login('13000000-0000-4000-8000-000000000001');
select is((public.pick_seat(tests.reg('13000000-0000-4000-8000-000000000001'),
    '13000000-b005-4000-8000-000000000001', 6)).seat_number, 6, 'with changes open, an attendee re-picks');
select is(tests.seat('13000000-0000-4000-8000-000000000001'), 6, 'they hold only the new seat');
select is(tests.audit('seat.changed') -> 'from' ->> 'seat', '5', 'the change is audited with the old seat');
select is((select state from public.bus_seat_map('13000000-b005-4000-8000-000000000001') where seat_number = 2),
  'free', 'with holds off, attendees see held seats as free');
select tests.login('13000000-0000-4000-8000-000000000003', true);
select is((select state from public.bus_seat_map('13000000-b005-4000-8000-000000000001') where seat_number = 2),
  'held', 'staff still see the hold');

select tests.login('13000000-0000-4000-8000-000000000002');
select is((public.pick_seat(tests.reg('13000000-0000-4000-8000-000000000002'),
    '13000000-b005-4000-8000-000000000001', 2)).seat_number, 2, 'with holds off, a held seat can be picked');

-- Add-ons closed stops changes.
select tests.logout();
update public.events set add_ons_close_at = now() - interval '1 minute'
where id = '13000000-eeee-4000-8000-000000000001';
select tests.login('13000000-0000-4000-8000-000000000001');
select throws_ok($$ select public.pick_seat(tests.reg('13000000-0000-4000-8000-000000000001'),
    '13000000-b005-4000-8000-000000000001', 7) $$,
  'P0001', 'ADD_ONS_CLOSED', 'seat changes stop when add-ons close');
select tests.logout();
update public.events set add_ons_close_at = null where id = '13000000-eeee-4000-8000-000000000001';

-- Self-pick off.
select tests.login('13000000-0000-4000-8000-000000000003', true);
select public.update_event_settings('13000000-eeee-4000-8000-000000000001', '{"seat_self_pick": false}');
select tests.login('13000000-0000-4000-8000-000000000001');
select throws_ok($$ select public.pick_seat(tests.reg('13000000-0000-4000-8000-000000000001'),
    '13000000-b005-4000-8000-000000000001', 8) $$,
  'P0001', 'SEAT_PICKING_OFF', 'with self-pick off, attendees cannot pick');
select tests.login('13000000-0000-4000-8000-000000000004', true);
select throws_ok($$ select public.update_event_settings('13000000-eeee-4000-8000-000000000001', '{"seat_self_pick": true}') $$,
  'P0002', 'EVENT_NOT_FOUND', 'another event''s organiser cannot change the switches');

-- ---- Bus delete guard -------------------------------------------------------------
select tests.login('13000000-0000-4000-8000-000000000003', true);
select throws_ok($$ delete from public.buses where id = '13000000-b005-4000-8000-000000000001' $$,
  '23503', 'BUS_HAS_PASSENGERS', 'a bus with passengers cannot be deleted');
select lives_ok($$ delete from public.buses where id = '13000000-b005-4000-8000-000000000002' $$,
  'an empty bus can be deleted');
select is((select count(*)::integer from public.buses where event_id = '13000000-eeee-4000-8000-000000000001'),
  1, 'only the empty bus went');
insert into public.buses (id, event_id, name, rows, seats_left, seats_right) values
  ('13000000-b005-4000-8000-000000000002', '13000000-eeee-4000-8000-000000000001', 'Bus 2', 4, 2, 2);

-- ---- D14: conductor invites -----------------------------------------------------
select tests.login('13000000-0000-4000-8000-000000000003', true);
select ok((select token is not null and not has_account
           from public.invite_conductor('13000000-b005-4000-8000-000000000001', ' Conductor@Example.com ')),
  'an organiser invites a new conductor and gets a token');
select tests.logout();
select is((select staff_role::text || ' ' || array_to_string(stations, ',') from public.staff_invites
           where email = 'conductor@example.com' and revoked_at is null),
  'checkin board:13000000-b005-4000-8000-000000000001', 'the invite is a volunteer for that bus only');
select tests.login('13000000-0000-4000-8000-000000000003', true);
select ok((select token is not null
           from public.invite_conductor('13000000-b005-4000-8000-000000000002', 'conductor@example.com')),
  'inviting the same person to a second bus replaces the invite');
select tests.logout();
select is((select array_length(stations, 1) from public.staff_invites
           where email = 'conductor@example.com' and revoked_at is null),
  2, 'the new invite covers both buses');
select is((select count(*)::integer from public.staff_invites
           where email = 'conductor@example.com' and revoked_at is null),
  1, 'only one invite is open');

select tests.login('13000000-0000-4000-8000-000000000003', true);
select ok((select invite_id is null and has_account and token is null
           from public.invite_conductor('13000000-b005-4000-8000-000000000001',
                                        '13000000-0000-4000-8000-000000000005@test.local')),
  'an existing volunteer is added to the bus, no invite');
select tests.logout();
select is((select stations from public.event_staff
           where profile_id = '13000000-0000-4000-8000-000000000005'
             and event_id = '13000000-eeee-4000-8000-000000000001'),
  array['gate', 'board:13000000-b005-4000-8000-000000000001'], 'the bus is added to their stations');
select tests.login('13000000-0000-4000-8000-000000000003', true);
select throws_ok($$ select * from public.invite_conductor('13000000-b005-4000-8000-000000000001',
    '13000000-0000-4000-8000-000000000004@test.local') $$,
  '23505', 'ALREADY_STAFF', 'an organiser cannot be invited as a conductor');
select throws_ok($$ select * from public.invite_conductor('13000000-b005-4000-8000-000000000001', 'not-an-email') $$,
  '22023', 'INVALID_EMAIL', 'the email is checked');
select tests.login('13000000-0000-4000-8000-000000000004', true);
select throws_ok($$ select * from public.invite_conductor('13000000-b005-4000-8000-000000000001', 'x@example.com') $$,
  'P0002', 'BUS_NOT_FOUND', 'another event''s organiser cannot invite for this bus');

-- ---- Read helpers -----------------------------------------------------------------
select tests.login('13000000-0000-4000-8000-000000000003', true);
select is((public.catering_summary('13000000-eeee-4000-8000-000000000001') ->> 'eating')::integer,
  1, 'catering: one person eats (the other has no meals)');
select is((public.catering_summary('13000000-eeee-4000-8000-000000000001') ->> 'meals_to_serve')::integer,
  2, 'catering: two meals to serve');
select is((select (p ->> 'sold')::integer
           from jsonb_array_elements(public.catering_summary('13000000-eeee-4000-8000-000000000001') -> 'packages') p
           where p ->> 'name' = 'Full board'), 1, 'catering: packages sold');

select is((select (b ->> 'taken')::integer
           from jsonb_array_elements(public.transport_summary('13000000-eeee-4000-8000-000000000001') -> 'buses') b
           where b ->> 'name' = 'Bus 1'), 2, 'transport: seats taken');
select is((select (b ->> 'free')::integer
           from jsonb_array_elements(public.transport_summary('13000000-eeee-4000-8000-000000000001') -> 'buses') b
           where b ->> 'name' = 'Bus 1'), 13, 'transport: free = 16 - 2 taken - 1 hold still open');

select is((select (o ->> 'booked')::integer
           from jsonb_array_elements(public.accommodation_summary('13000000-eeee-4000-8000-000000000001') -> 'options') o
           where o ->> 'name' = 'Dorm (women)'),
  1, 'accommodation: one dorm bed booked');
select is((select count(*)::integer from public.block_beds('13000000-b10c-4000-8000-000000000001')),
  4, 'block_beds lists every bed in the block');
select is((select count(*)::integer from public.block_beds('13000000-b10c-4000-8000-000000000001')
           where registration_id is not null), 1, 'the confirmed rider has a bed');

select tests.login('13000000-0000-4000-8000-000000000001');
select throws_ok($$ select public.catering_summary('13000000-eeee-4000-8000-000000000001') $$,
  'P0002', 'EVENT_NOT_FOUND', 'attendees cannot read the summaries');

select * from finish();
rollback;
