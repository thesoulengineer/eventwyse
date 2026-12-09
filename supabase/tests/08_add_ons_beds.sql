-- 8. Add-ons after registration (bus added later, removed, accommodation moved
--    down) and beds (auto-assign by gender, waiting list, same-gender rooms,
--    manual moves, room list).
begin;
create extension if not exists pgtap with schema extensions;
select plan(20);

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
create function tests.hold(p_gender text, p_option uuid) returns void language sql as $$
  select public.hold_seat('08000000-eeee-4000-8000-000000000001',
    jsonb_build_object('whatsapp', '71000000', 'date_of_birth', '2000-01-01', 'gender', p_gender),
    '{}', null, false, p_option) $$;
create function tests.reg(p_user uuid) returns uuid language sql security definer as $$
  select id from public.registrations where user_id = p_user and event_id = '08000000-eeee-4000-8000-000000000001' $$;
create function tests.bed(p_user uuid) returns text language sql security definer as $$
  select b.name || ' · bed ' || ba.bed_number from public.bed_assignments ba
  join public.accommodation_blocks b on b.id = ba.block_id where ba.registration_id = tests.reg(p_user) $$;
grant execute on all functions in schema tests to anon, authenticated;
-- ---------------------------------------------------------------------------

select tests.new_user('08000000-0000-4000-8000-0000000000f1', 'Female One');
select tests.new_user('08000000-0000-4000-8000-0000000000f2', 'Female Two');
select tests.new_user('08000000-0000-4000-8000-0000000000f3', 'Female Three');
select tests.new_user('08000000-0000-4000-8000-0000000000f4', 'Female Four');
select tests.new_user('08000000-0000-4000-8000-0000000000a1', 'Male One');
select tests.new_user('08000000-0000-4000-8000-0000000000a2', 'Male Two');
select tests.new_user('08000000-0000-4000-8000-0000000000c0', 'Organiser', 'organiser');

-- Free ticket and free beds (so holds confirm at once); the bus costs P100.
insert into public.events (id, title, slug, starts_at, capacity, price, transport_enabled, bus_price, phase) values
  ('08000000-eeee-4000-8000-000000000001', 'Camp', 'beds-test', now() + interval '7 days', 50, 0, true, 100, 'registration_open');
insert into public.event_staff values ('08000000-eeee-4000-8000-000000000001', '08000000-0000-4000-8000-0000000000c0');
insert into public.accommodation_options (id, event_id, name, price, capacity, gender_rule, sort_order) values
  ('08000000-0ac0-4000-8000-000000000001', '08000000-eeee-4000-8000-000000000001', 'Women''s dorm', 0, 10, 'women', 1),
  ('08000000-0ac0-4000-8000-000000000002', '08000000-eeee-4000-8000-000000000001', 'Shared room', 0, 10, 'same_gender', 2),
  ('08000000-0ac0-4000-8000-000000000003', '08000000-eeee-4000-8000-000000000001', 'Not staying', 0, null, 'none', 3);
insert into public.accommodation_blocks (id, option_id, name, capacity, sort_order) values
  ('08000000-b10c-4000-8000-00000000000a', '08000000-0ac0-4000-8000-000000000001', 'Block A', 2, 1),
  ('08000000-b10c-4000-8000-000000000001', '08000000-0ac0-4000-8000-000000000002', 'Room 1', 2, 1),
  ('08000000-b10c-4000-8000-000000000002', '08000000-0ac0-4000-8000-000000000002', 'Room 2', 2, 2);
insert into public.buses (id, event_id, name, rows, seats_left, seats_right) values
  ('08000000-bbbb-4000-8000-000000000001', '08000000-eeee-4000-8000-000000000001', 'Bus 1', 4, 2, 2);

-- ---- automatic beds ---------------------------------------------------------------
select tests.login('08000000-0000-4000-8000-0000000000f1');
select tests.hold('female', '08000000-0ac0-4000-8000-000000000001');
select tests.login('08000000-0000-4000-8000-0000000000f2');
select tests.hold('female', '08000000-0ac0-4000-8000-000000000001');
select tests.login('08000000-0000-4000-8000-0000000000f3');
select tests.hold('female', '08000000-0ac0-4000-8000-000000000001');

select is(tests.bed('08000000-0000-4000-8000-0000000000f1'), 'Block A · bed 1', 'first confirmed booking gets bed 1');
select is(tests.bed('08000000-0000-4000-8000-0000000000f2'), 'Block A · bed 2', 'second gets bed 2');
select is(tests.bed('08000000-0000-4000-8000-0000000000f3'), null, 'no free bed: none assigned');

select tests.login('08000000-0000-4000-8000-0000000000c0', true);
select is((select string_agg(full_name, ',') from public.beds_waiting('08000000-eeee-4000-8000-000000000001')),
  'Female Three', 'she is on the waiting-for-a-bed list');

reset role;
insert into public.accommodation_blocks (option_id, name, capacity, sort_order) values
  ('08000000-0ac0-4000-8000-000000000001', 'Block B', 20, 2);
select tests.login('08000000-0000-4000-8000-0000000000c0', true);
select is(public.auto_assign_beds('08000000-eeee-4000-8000-000000000001'), 1, 'a new block fills the waiting list');
select is(tests.bed('08000000-0000-4000-8000-0000000000f3'), 'Block B · bed 1', '... with the first bed of the new block');

-- ---- same-gender rooms ------------------------------------------------------------
select tests.login('08000000-0000-4000-8000-0000000000a1');
select tests.hold('male', '08000000-0ac0-4000-8000-000000000002');
select tests.login('08000000-0000-4000-8000-0000000000f4');
select tests.hold('female', '08000000-0ac0-4000-8000-000000000002');
select tests.login('08000000-0000-4000-8000-0000000000a2');
select tests.hold('male', '08000000-0ac0-4000-8000-000000000002');

select is(tests.bed('08000000-0000-4000-8000-0000000000a1'), 'Room 1 · bed 1', 'first man opens Room 1');
select is(tests.bed('08000000-0000-4000-8000-0000000000f4'), 'Room 2 · bed 1', 'a woman is not put in the men''s room');
select is(tests.bed('08000000-0000-4000-8000-0000000000a2'), 'Room 1 · bed 2', 'the next man joins Room 1');

select tests.login('08000000-0000-4000-8000-0000000000c0', true);
select throws_ok($$ select public.assign_bed(tests.reg('08000000-0000-4000-8000-0000000000f4'), '08000000-b10c-4000-8000-000000000001', 2) $$,
  'P0001', 'ACCOMMODATION_GENDER', 'staff cannot put a woman in the men''s room either');
select throws_ok($$ select public.assign_bed(tests.reg('08000000-0000-4000-8000-0000000000a2'), '08000000-b10c-4000-8000-000000000001', 1) $$,
  'P0001', 'BED_TAKEN', 'a taken bed cannot be assigned');
select throws_ok($$ select public.assign_bed(tests.reg('08000000-0000-4000-8000-0000000000f4'), '08000000-b10c-4000-8000-00000000000a', 1) $$,
  'P0002', 'BLOCK_NOT_FOUND', 'only blocks of the booked option');
select lives_ok($$ select public.assign_bed(tests.reg('08000000-0000-4000-8000-0000000000a2'), '08000000-b10c-4000-8000-000000000001', 1)
                   from (select public.unassign_bed(tests.reg('08000000-0000-4000-8000-0000000000a1'))) x $$,
  'organiser moves people by hand');
select is((select count(*)::int from public.room_list('08000000-eeee-4000-8000-000000000001')), 5, 'room list has every bed in use');

-- ---- add-ons after registration ---------------------------------------------------
select tests.login('08000000-0000-4000-8000-0000000000f1');
select is((public.request_add_on_change(tests.reg('08000000-0000-4000-8000-0000000000f1'), 'bus', null, true)) ->> 'reference',
  'REG-0001-B', 'adding the bus later creates its own payment');
select throws_ok($$ select public.pick_seat(tests.reg('08000000-0000-4000-8000-0000000000f1'), '08000000-bbbb-4000-8000-000000000001', 5) $$,
  'P0001', 'BUS_NOT_BOOKED', 'no seat until the bus payment is accepted');

reset role;
-- Simulate the accepted bus payment (review is covered in 03).
select private.accept_payment((select id from public.payments where reference = 'REG-0001-B'
                               and registration_id = tests.reg('08000000-0000-4000-8000-0000000000f1')), 'bank_transfer');
select tests.login('08000000-0000-4000-8000-0000000000f1');
select is((public.pick_seat(tests.reg('08000000-0000-4000-8000-0000000000f1'), '08000000-bbbb-4000-8000-000000000001', 5)).seat_number,
  5, 'seat picked once the bus is paid');
select is((public.request_add_on_change(tests.reg('08000000-0000-4000-8000-0000000000f1'), 'bus', null, false)) ->> 'applied',
  'true', 'removing the bus applies at once (no refund)');
reset role;
select is((select count(*)::int from public.seat_assignments where registration_id = tests.reg('08000000-0000-4000-8000-0000000000f1')),
  0, '... and frees the seat');

-- Moving down out of a bed frees it; an emptied same-gender room forgets its gender.
select tests.login('08000000-0000-4000-8000-0000000000f4');
select public.request_add_on_change(tests.reg('08000000-0000-4000-8000-0000000000f4'), 'accommodation', null, null,
                                    '08000000-0ac0-4000-8000-000000000003');
reset role;
select is((select gender from public.accommodation_blocks where id = '08000000-b10c-4000-8000-000000000002'), null,
  'the emptied room can take either gender again');

select * from finish();
rollback;
