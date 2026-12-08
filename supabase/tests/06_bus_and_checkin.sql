-- 6. Bus seats (conflict, switching, release on cancel) and the check-in boundary.
begin;
create extension if not exists pgtap with schema extensions;
select plan(12);

-- ---- helpers --------------------------------------------------------------
create schema tests;
grant usage on schema tests to anon, authenticated;
create function tests.new_user(p_id uuid, p_name text, p_phone text) returns uuid language sql as $$
  insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data)
  values (p_id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
          p_id || '@test.local', jsonb_build_object('full_name', p_name, 'phone', p_phone))
  returning id $$;
create function tests.login(p_id uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_id, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
end $$;
create function tests.reg(p_user uuid) returns uuid language sql security definer as $$
  select id from public.registrations
  where user_id = p_user and event_id = '66666666-eeee-4000-8000-000000000001' $$;
create function tests.code(p_user uuid) returns text language sql security definer as $$
  select t.code from public.tickets t where t.registration_id = tests.reg(p_user) $$;
grant execute on all functions in schema tests to anon, authenticated;
-- ---------------------------------------------------------------------------

select tests.new_user('66666666-0000-4000-8000-00000000000a', 'Rider A', '74600001');
select tests.new_user('66666666-0000-4000-8000-00000000000b', 'Rider B', '74600002');
select tests.new_user('66666666-0000-4000-8000-00000000000c', 'Trip Org', '74600003');
update public.profiles set role = 'organiser' where id = '66666666-0000-4000-8000-00000000000c';

insert into public.events (id, title, slug, starts_at, capacity, price, has_bus_seating, status) values
  ('66666666-eeee-4000-8000-000000000001', 'Trip',     'bus-test', now() + interval '7 days', 10, 0, true,  'open'),
  ('66666666-eeee-4000-8000-000000000002', 'No bus',   'bus-test-none', now() + interval '7 days', 10, 0, false, 'open');
insert into public.event_organisers values ('66666666-eeee-4000-8000-000000000001', '66666666-0000-4000-8000-00000000000c');
insert into public.bus_seats (event_id, bus_label, seat_no)
select '66666666-eeee-4000-8000-000000000001', 'Bus A', n from generate_series(1, 3) n;

select tests.login('66666666-0000-4000-8000-00000000000a');
select public.register('66666666-eeee-4000-8000-000000000001');
select tests.login('66666666-0000-4000-8000-00000000000b');
select public.register('66666666-eeee-4000-8000-000000000001');

-- Seats ----------------------------------------------------------------------
select tests.login('66666666-0000-4000-8000-00000000000a');
select is((public.assign_bus_seat(tests.reg('66666666-0000-4000-8000-00000000000a'), 'Bus A', 1)).seat_no, 1,
  'A takes seat 1');

select tests.login('66666666-0000-4000-8000-00000000000b');
select throws_ok($$ select public.assign_bus_seat(tests.reg('66666666-0000-4000-8000-00000000000b'), 'Bus A', 1) $$,
  'P0001', 'SEAT_TAKEN', 'B cannot take the same seat');
select throws_ok($$ select public.assign_bus_seat(tests.reg('66666666-0000-4000-8000-00000000000b'), 'Bus A', 99) $$,
  'P0002', 'SEAT_NOT_FOUND', 'non-existent seat is reported');
select is((select count(*)::int from public.available_bus_seats('66666666-eeee-4000-8000-000000000001')), 2,
  'two seats are still free');

select tests.login('66666666-0000-4000-8000-00000000000a');
select lives_ok($$ select public.assign_bus_seat(tests.reg('66666666-0000-4000-8000-00000000000a'), 'Bus A', 2) $$,
  'A switches to seat 2');

select tests.login('66666666-0000-4000-8000-00000000000b');
select lives_ok($$ select public.assign_bus_seat(tests.reg('66666666-0000-4000-8000-00000000000b'), 'Bus A', 1) $$,
  'B now gets the seat A released');

-- Roster + check-in ----------------------------------------------------------
select tests.login('66666666-0000-4000-8000-00000000000c');
select is((select count(*)::int from public.export_roster('66666666-eeee-4000-8000-000000000001')), 2,
  'roster lists both confirmed attendees');
select is((select seat_no from public.export_roster('66666666-eeee-4000-8000-000000000001')
           where attendee_name = 'Rider B'), 1, 'roster includes the bus seat');

select is(
  public.import_check_ins('66666666-eeee-4000-8000-000000000001', jsonb_build_array(
    jsonb_build_object('code', tests.code('66666666-0000-4000-8000-00000000000a'), 'scanned_at', '2026-12-20T07:05:00+02:00', 'device_id', 'gate-1'),
    jsonb_build_object('code', lower(tests.code('66666666-0000-4000-8000-00000000000a')), 'scanned_at', '2026-12-20T07:01:00+02:00', 'device_id', 'gate-2'),
    jsonb_build_object('code', 'ZZZZZZZZZZ', 'scanned_at', '2026-12-20T07:02:00+02:00', 'device_id', 'gate-1')
  )),
  '{"inserted": 1, "duplicate": 1, "unknown": 1}'::jsonb,
  'import counts inserted / duplicate / unknown');

select is((select scanned_at from public.check_ins), '2026-12-20T07:01:00+02:00'::timestamptz,
  'earliest scan in the batch wins');

select is(
  public.import_check_ins('66666666-eeee-4000-8000-000000000001', jsonb_build_array(
    jsonb_build_object('code', tests.code('66666666-0000-4000-8000-00000000000a'), 'scanned_at', '2026-12-20T06:00:00+02:00'))),
  '{"inserted": 0, "duplicate": 1, "unknown": 0}'::jsonb,
  're-importing an already checked-in ticket counts as duplicate');

-- Cancelling releases the seat.
select tests.login('66666666-0000-4000-8000-00000000000b');
select public.cancel_registration(tests.reg('66666666-0000-4000-8000-00000000000b'));
reset role;
select is((select count(*)::int from public.bus_seats
           where event_id = '66666666-eeee-4000-8000-000000000001' and registration_id is null), 2,
  'cancellation frees the bus seat');

select * from finish();
rollback;
