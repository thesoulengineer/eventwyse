-- 5. Transport: picking rules, held seats, staff moves, seat map, manifest, layouts.
begin;
create extension if not exists pgtap with schema extensions;
select plan(19);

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
create function tests.hold(p_bus boolean) returns void language sql as $$
  select public.hold_seat('05000000-eeee-4000-8000-000000000001',
    '{"whatsapp": "71000001", "date_of_birth": "2000-01-01", "gender": "male"}', '{}', null, p_bus) $$;
create function tests.reg(p_user uuid) returns uuid language sql security definer as $$
  select id from public.registrations where user_id = p_user and event_id = '05000000-eeee-4000-8000-000000000001' $$;
grant execute on all functions in schema tests to anon, authenticated;
-- ---------------------------------------------------------------------------

select tests.new_user('05000000-0000-4000-8000-00000000000a', 'Rider A');
select tests.new_user('05000000-0000-4000-8000-00000000000b', 'Rider B');
select tests.new_user('05000000-0000-4000-8000-00000000000c', 'Driver Own Car');
select tests.new_user('05000000-0000-4000-8000-00000000000d', 'Trip Org', 'organiser');

insert into public.events (id, title, slug, starts_at, capacity, transport_enabled, phase) values
  ('05000000-eeee-4000-8000-000000000001', 'Trip', 'transport-test', now() + interval '7 days', 50, true, 'registration_open');
insert into public.event_staff values ('05000000-eeee-4000-8000-000000000001', '05000000-0000-4000-8000-00000000000d');
-- 5 rows, 2+2 = 20 seats. Seat 1 held.
insert into public.buses (id, event_id, name, rows, seats_left, seats_right) values
  ('05000000-bbbb-4000-8000-000000000001', '05000000-eeee-4000-8000-000000000001', 'Bus 1', 5, 2, 2),
  ('05000000-bbbb-4000-8000-000000000002', '05000000-eeee-4000-8000-000000000001', 'Bus 2', 4, 2, 3);
insert into public.bus_held_seats (bus_id, seat_number) values ('05000000-bbbb-4000-8000-000000000001', 1);

-- Bus is free here (bus_price 0), so the holds confirm at once with the bus booked.
select tests.login('05000000-0000-4000-8000-00000000000a');
select tests.hold(true);
select tests.login('05000000-0000-4000-8000-00000000000b');
select tests.hold(true);
select tests.login('05000000-0000-4000-8000-00000000000c');
select tests.hold(false);

-- ---- picking -----------------------------------------------------------------
select throws_ok($$ select public.pick_seat(tests.reg('05000000-0000-4000-8000-00000000000c'), '05000000-bbbb-4000-8000-000000000001', 5) $$,
  'P0001', 'BUS_NOT_BOOKED', 'no seat without the bus add-on');

select tests.login('05000000-0000-4000-8000-00000000000a');
select throws_ok($$ select public.pick_seat(tests.reg('05000000-0000-4000-8000-00000000000a'), '05000000-bbbb-4000-8000-000000000001', 1) $$,
  'P0001', 'SEAT_HELD', 'held seats cannot be picked');
select throws_ok($$ select public.pick_seat(tests.reg('05000000-0000-4000-8000-00000000000a'), '05000000-bbbb-4000-8000-000000000001', 21) $$,
  'P0002', 'SEAT_NOT_FOUND', 'seat outside the layout');
select is((public.pick_seat(tests.reg('05000000-0000-4000-8000-00000000000a'), '05000000-bbbb-4000-8000-000000000001', 3)).seat_number,
  3, 'A picks seat 3');
select throws_ok($$ select public.pick_seat(tests.reg('05000000-0000-4000-8000-00000000000a'), '05000000-bbbb-4000-8000-000000000001', 4) $$,
  'P0001', 'SEAT_ALREADY_CHOSEN', 'one pick per registration');
select is((select state from public.bus_seat_map('05000000-bbbb-4000-8000-000000000001') where seat_number = 3), 'mine',
  'seat map shows A''s own seat');

select tests.login('05000000-0000-4000-8000-00000000000b');
select throws_ok($$ select public.pick_seat(tests.reg('05000000-0000-4000-8000-00000000000b'), '05000000-bbbb-4000-8000-000000000001', 3) $$,
  'P0001', 'SEAT_TAKEN', 'B cannot take A''s seat');
select is((select string_agg(seat_number || ':' || state, ',' order by seat_number)
           from public.bus_seat_map('05000000-bbbb-4000-8000-000000000001') where seat_number <= 4),
  '1:held,2:free,3:taken,4:free', 'seat map for B: held, free, taken');
select throws_ok($$ select public.move_seat(tests.reg('05000000-0000-4000-8000-00000000000b'), '05000000-bbbb-4000-8000-000000000001', 1) $$,
  '42501', 'FORBIDDEN', 'attendees cannot move seats');
select throws_ok($$ select * from public.bus_manifest('05000000-bbbb-4000-8000-000000000001') $$,
  'P0002', 'BUS_NOT_FOUND', 'attendees cannot read the manifest');

-- ---- staff -------------------------------------------------------------------
select tests.login('05000000-0000-4000-8000-00000000000d', true);
select lives_ok($$ select public.move_seat(tests.reg('05000000-0000-4000-8000-00000000000a'), '05000000-bbbb-4000-8000-000000000001', 1) $$,
  'organiser moves A into a held seat');
select is((select count(*)::int from public.bus_held_seats where bus_id = '05000000-bbbb-4000-8000-000000000001'), 0,
  'the hold is released when staff fill it');
select lives_ok($$ select public.move_seat(tests.reg('05000000-0000-4000-8000-00000000000b'), '05000000-bbbb-4000-8000-000000000001', 20) $$,
  'organiser places B in the last seat');
select is((select string_agg(seat_number || ' ' || full_name, ', ' order by seat_number)
           from public.bus_manifest('05000000-bbbb-4000-8000-000000000001')),
  '1 Rider A, 20 Rider B', 'manifest lists seat and name');

reset role;
select throws_ok($$ update public.buses set rows = 4 where id = '05000000-bbbb-4000-8000-000000000001' $$,
  'P0001', 'LAYOUT_CUTS_SEATS', 'a layout change cannot cut off assigned seats');
select throws_ok($$ insert into public.buses (event_id, name, rows, seats_left, seats_right)
                   values ('05000000-eeee-4000-8000-000000000001', 'Too long', 21, 2, 2) $$,
  '23514', null, 'custom layouts are limited to 4-20 rows');

-- Phases: attendees pick until registration closes; staff stop moving people on Event Day.
update public.events set phase = 'add_ons_closed' where id = '05000000-eeee-4000-8000-000000000001';
select tests.login('05000000-0000-4000-8000-00000000000a');
select throws_ok($$ select public.pick_seat(tests.reg('05000000-0000-4000-8000-00000000000a'), '05000000-bbbb-4000-8000-000000000001', 9) $$,
  'P0001', 'EVENT_PHASE', 'attendees cannot pick seats once add-ons are closed');
reset role;
update public.events set phase = 'event_day' where id = '05000000-eeee-4000-8000-000000000001';
select tests.login('05000000-0000-4000-8000-00000000000d', true);
select throws_ok($$ select public.move_seat(tests.reg('05000000-0000-4000-8000-00000000000a'), '05000000-bbbb-4000-8000-000000000001', 9) $$,
  'P0001', 'EVENT_PHASE', 'no seat moves on Event Day');
reset role;
update public.events set phase = 'registration_open' where id = '05000000-eeee-4000-8000-000000000001';

-- Cancelling frees the seat.
select tests.login('05000000-0000-4000-8000-00000000000b');
select public.cancel_registration(tests.reg('05000000-0000-4000-8000-00000000000b'));
reset role;
select is((select count(*)::int from public.seat_assignments where bus_id = '05000000-bbbb-4000-8000-000000000001'), 1,
  'cancellation frees the seat');

select * from finish();
rollback;
