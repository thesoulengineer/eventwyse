-- 14. Slice 5, event day: stations are enforced (scan, sync, heartbeat,
--     offline copy), a bus copy for the conductor, "Bus is leaving" (D17)
--     with the organisers' email, a proof required at the help desk (D18),
--     and the read helpers (overview, still to arrive, my stations, transport).
begin;
create extension if not exists pgtap with schema extensions;
select plan(54);

-- ---- helpers --------------------------------------------------------------
create schema tests;
grant usage on schema tests to anon, authenticated;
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
create function tests.login(p_id uuid, p_mfa boolean default true) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object(
    'sub', p_id, 'role', 'authenticated', 'aal', case when p_mfa then 'aal2' else 'aal1' end)::text, true);
  execute 'set local role authenticated';
end $$;
create function tests.hold(p_bus boolean) returns void language sql as $$
  select public.hold_seat('14000000-eeee-4000-8000-000000000001',
    '{"whatsapp": "71000001", "date_of_birth": "2000-01-01", "gender": "female"}', '{}',
    '14000000-aaaa-4000-8000-000000000001', p_bus);
$$;
create function tests.reg(p_user uuid) returns uuid language sql security definer as $$
  select id from public.registrations where user_id = p_user and event_id = '14000000-eeee-4000-8000-000000000001' $$;
create function tests.token(p_user uuid) returns text language sql security definer as $$
  select ticket_token from public.registrations where user_id = p_user and event_id = '14000000-eeee-4000-8000-000000000001' $$;
create function tests.scan(p_kind public.scan_kind, p_user uuid, p_bus uuid default null, p_slot uuid default null)
returns jsonb language sql as $$
  select public.scan('14000000-eeee-4000-8000-000000000001', p_kind, tests.token(p_user), 'test-1', p_slot, p_bus) $$;
grant execute on all functions in schema tests to anon, authenticated;
-- ---------------------------------------------------------------------------

-- A, B: Bus 1 seats 1 and 2. C: Bus 2 seat 1. D: hasn't paid.
select tests.new_user('14000000-0000-4000-8000-00000000000a', 'Amo Bus One');
select tests.new_user('14000000-0000-4000-8000-00000000000b', 'Bontle Bus One');
select tests.new_user('14000000-0000-4000-8000-00000000000c', 'Chedza Bus Two');
select tests.new_user('14000000-0000-4000-8000-00000000000d', 'Dineo Unpaid');
select tests.new_user('14000000-0000-4000-8000-0000000000c0', 'Olorato Organiser', 'organiser');
select tests.new_user('14000000-0000-4000-8000-0000000000e0', 'Super', 'super_admin');
select tests.new_user('14000000-0000-4000-8000-0000000000f0', 'Gate Volunteer', 'checkin');
select tests.new_user('14000000-0000-4000-8000-0000000000f1', 'Bus One Conductor', 'checkin');

insert into public.events (id, title, slug, starts_at, capacity, price, transport_enabled, phase) values
  ('14000000-eeee-4000-8000-000000000001', 'Camp', 'event-day-test', now() + interval '1 day', 20, 100, true,
   'registration_open'),
  ('14000000-eeee-4000-8000-000000000002', 'Other', 'event-day-other', now() + interval '9 days', 20, 0, false,
   'draft');
insert into public.meal_slots (id, event_id, day, meal) values
  ('14000000-5555-4000-8000-000000000001', '14000000-eeee-4000-8000-000000000001',
   (now() at time zone 'Africa/Gaborone')::date, 'lunch');
insert into public.meal_packages (id, event_id, name, price) values
  ('14000000-aaaa-4000-8000-000000000001', '14000000-eeee-4000-8000-000000000001', 'Full', 0);
insert into public.meal_package_slots values
  ('14000000-aaaa-4000-8000-000000000001', '14000000-5555-4000-8000-000000000001');
insert into public.buses (id, event_id, name, rows, seats_left, seats_right) values
  ('14000000-bbbb-4000-8000-000000000001', '14000000-eeee-4000-8000-000000000001', 'Bus 1', 4, 2, 2),
  ('14000000-bbbb-4000-8000-000000000002', '14000000-eeee-4000-8000-000000000001', 'Bus 2', 4, 2, 2);
insert into public.event_staff (event_id, profile_id, stations) values
  ('14000000-eeee-4000-8000-000000000001', '14000000-0000-4000-8000-0000000000c0', '{}'),
  ('14000000-eeee-4000-8000-000000000001', '14000000-0000-4000-8000-0000000000f0', '{gate}'),
  ('14000000-eeee-4000-8000-000000000001', '14000000-0000-4000-8000-0000000000f1',
   '{board:14000000-bbbb-4000-8000-000000000001}');

select tests.login('14000000-0000-4000-8000-00000000000a', false);
select tests.hold(true);
select tests.login('14000000-0000-4000-8000-00000000000b', false);
select tests.hold(true);
select tests.login('14000000-0000-4000-8000-00000000000c', false);
select tests.hold(true);
select tests.login('14000000-0000-4000-8000-00000000000d', false);
select tests.hold(false);

reset role;
select private.accept_payment(p.id, 'bank_transfer') from public.payments p
where p.registration_id in (tests.reg('14000000-0000-4000-8000-00000000000a'),
                            tests.reg('14000000-0000-4000-8000-00000000000b'),
                            tests.reg('14000000-0000-4000-8000-00000000000c'));
insert into public.seat_assignments (bus_id, seat_number, registration_id) values
  ('14000000-bbbb-4000-8000-000000000001', 1, tests.reg('14000000-0000-4000-8000-00000000000a')),
  ('14000000-bbbb-4000-8000-000000000001', 2, tests.reg('14000000-0000-4000-8000-00000000000b')),
  ('14000000-bbbb-4000-8000-000000000002', 1, tests.reg('14000000-0000-4000-8000-00000000000c'));
-- Desk proofs (D18) uploaded at the help desk; one for another event.
insert into storage.objects (bucket_id, name) values
  ('pop', 'desk/14000000-eeee-4000-8000-000000000001/late.jpg'),
  ('pop', 'desk/14000000-eeee-4000-8000-000000000002/wrong.jpg');
update public.events set phase = 'add_ons_closed' where id = '14000000-eeee-4000-8000-000000000001';

-- ---- the day before: offline copies and my stations ------------------------------------
select tests.login('14000000-0000-4000-8000-0000000000f0');
select is((select jsonb_agg(s -> 'stations') from jsonb_array_elements(public.my_scan_stations()) s),
  '[[{"station": "gate"}]]'::jsonb, 'my stations: the gate volunteer gets the gate of their event');
select ok(not (public.scanner_snapshot('14000000-eeee-4000-8000-000000000001', 'gate-1', 'gate')
               -> 'registrations' -> 0 ? 'whatsapp'), 'a gate copy has no phone numbers');
select is(jsonb_array_length(public.scanner_snapshot('14000000-eeee-4000-8000-000000000001', 'gate-1')
               -> 'registrations'), 3, 'no station named: the gate copy (ticketed registrations)');
select throws_ok($$ select public.scanner_snapshot('14000000-eeee-4000-8000-000000000001', 'gate-1', 'meal') $$,
  '42501', 'STATION_NOT_ALLOWED', 'no meal copy for a gate volunteer');
select throws_ok($$ select public.scanner_snapshot('14000000-eeee-4000-8000-000000000001', 'gate-1', 'board',
                    '14000000-bbbb-4000-8000-000000000001') $$,
  '42501', 'STATION_NOT_ALLOWED', 'no bus copy for a gate volunteer');

select tests.login('14000000-0000-4000-8000-0000000000f1');
select is((select jsonb_agg(x ->> 'name') from jsonb_array_elements(public.my_scan_stations() -> 0 -> 'stations') x),
  '["Bus 1"]'::jsonb, 'my stations: a conductor gets their bus only');
select throws_ok($$ select public.scanner_snapshot('14000000-eeee-4000-8000-000000000001', 'c-1') $$,
  '42501', 'STATION_NOT_ALLOWED', 'a conductor gets no gate copy');
select throws_ok($$ select public.scanner_snapshot('14000000-eeee-4000-8000-000000000001', 'c-1', 'board',
                    '14000000-bbbb-4000-8000-000000000002') $$,
  '42501', 'STATION_NOT_ALLOWED', 'a conductor gets no copy of another bus');
create temp table bus_copy as
  select public.scanner_snapshot('14000000-eeee-4000-8000-000000000001', 'c-1', 'board',
                                 '14000000-bbbb-4000-8000-000000000001') as s;
select is((select string_agg((p ->> 'seat_number') || ' ' || (p ->> 'full_name') || ' ' || (p ->> 'whatsapp'), '; ')
           from bus_copy, jsonb_array_elements(s -> 'passengers') p),
  '1 Amo Bus One +26771000001; 2 Bontle Bus One +26771000001', 'a bus copy: that bus''s passengers with phones');
select is((select r ->> 'bus_name' from bus_copy, jsonb_array_elements(s -> 'registrations') r
           where r ->> 'full_name' = 'Chedza Bus Two'), 'Bus 2', '... and every other ticket''s bus, for "wrong bus"');
select ok(not exists (select 1 from bus_copy, jsonb_array_elements(s -> 'registrations') r where r ? 'whatsapp'),
  '... with no phones for anyone else');

select tests.login('14000000-0000-4000-8000-0000000000c0');
select is((select jsonb_array_length(s -> 'stations') from jsonb_array_elements(public.my_scan_stations()) s),
  4, 'my stations: organisers get every station (gate, meal, both buses)');
select ok(public.scanner_snapshot('14000000-eeee-4000-8000-000000000001', 'o-1', 'meal') ? 'meal_slots',
  'organisers get any copy');

reset role;
update public.events set phase = 'event_day' where id = '14000000-eeee-4000-8000-000000000001';

-- ---- stations are enforced -----------------------------------------------------------------
select tests.login('14000000-0000-4000-8000-0000000000f0');
select is(tests.scan('gate', '14000000-0000-4000-8000-00000000000a') ->> 'result', 'valid', 'gate volunteer scans at the gate');
select throws_ok($$ select tests.scan('meal', '14000000-0000-4000-8000-00000000000a', null,
                    '14000000-5555-4000-8000-000000000001') $$,
  '42501', 'STATION_NOT_ALLOWED', 'scan refuses the meal station');
select throws_ok($$ select tests.scan('board', '14000000-0000-4000-8000-00000000000a',
                    '14000000-bbbb-4000-8000-000000000001') $$,
  '42501', 'STATION_NOT_ALLOWED', 'scan refuses a bus');
select lives_ok($$ select public.scanner_heartbeat('14000000-eeee-4000-8000-000000000001', 'gate-1', 'gate', 2) $$,
  'heartbeat at their station');
select throws_ok($$ select public.scanner_heartbeat('14000000-eeee-4000-8000-000000000001', 'gate-1', 'meal', 0) $$,
  '42501', 'STATION_NOT_ALLOWED', 'heartbeat checks the station');

create temp table synced as
  select public.sync_scans('14000000-eeee-4000-8000-000000000001', jsonb_build_array(
    jsonb_build_object('id', '14000000-9999-4000-8000-000000000001', 'kind', 'gate',
      'token', tests.token('14000000-0000-4000-8000-00000000000b'), 'scanned_at', now() - interval '5 minutes',
      'scanner_id', 'gate-1'),
    jsonb_build_object('id', '14000000-9999-4000-8000-000000000002', 'kind', 'meal',
      'token', tests.token('14000000-0000-4000-8000-00000000000b'), 'scanned_at', now() - interval '4 minutes',
      'scanner_id', 'gate-1', 'meal_slot_id', '14000000-5555-4000-8000-000000000001'))) as r;
select is((select (r ->> 'applied') || ' ' || (r ->> 'refused') from synced), '1 1',
  'sync: the gate row is applied, the meal row refused');
select is((select string_agg(x ->> 'result', ',') from synced, jsonb_array_elements(r -> 'results') x),
  'valid,station_not_allowed', '... and the refused row says why');
reset role;
select is((select count(*)::int from public.scans where id = '14000000-9999-4000-8000-000000000002'), 0,
  '... and is not stored');
select is((select count(*)::int from public.meal_servings), 0, '... so nobody was served');

-- ---- a conductor's bus ----------------------------------------------------------------------
select tests.login('14000000-0000-4000-8000-0000000000f1');
select is(tests.scan('board', '14000000-0000-4000-8000-00000000000a', '14000000-bbbb-4000-8000-000000000001') ->> 'result',
  'boarded', 'conductor boards their passenger');
select is((select r ->> 'result' || ' ' || (r ->> 'bus') from
           tests.scan('board', '14000000-0000-4000-8000-00000000000c', '14000000-bbbb-4000-8000-000000000001') r),
  'wrong_bus Bus 2', 'another bus''s ticket: wrong bus');
select throws_ok($$ select tests.scan('board', '14000000-0000-4000-8000-00000000000c',
                    '14000000-bbbb-4000-8000-000000000002') $$,
  '42501', 'STATION_NOT_ALLOWED', 'conductor cannot board another bus');
select throws_ok($$ select public.bus_departed('14000000-bbbb-4000-8000-000000000002') $$,
  '42501', 'STATION_NOT_ALLOWED', '... nor send it off');
select throws_ok($$ select tests.scan('gate', '14000000-0000-4000-8000-00000000000c') $$,
  '42501', 'STATION_NOT_ALLOWED', '... nor scan at the gate');

create temp table departed as
  select public.bus_departed('14000000-bbbb-4000-8000-000000000001', now() - interval '1 minute') as r;
select is((select (r ->> 'missed_count') || ' ' || (r -> 'missed' -> 0 ->> 'full_name') from departed),
  '1 Bontle Bus One', 'bus leaves: whoever wasn''t on board is missed');
select throws_ok($$ select public.bus_departed('14000000-bbbb-4000-8000-000000000001') $$,
  'P0001', 'BUS_ALREADY_DEPARTED', 'a bus leaves once');

reset role;
select is((select (departed_at < now()) || ' ' || (departed_by = '14000000-0000-4000-8000-0000000000f1')
           from public.buses where id = '14000000-bbbb-4000-8000-000000000001'),
  'true true', 'the departure time is when the button was pressed, and who pressed it');
select is((select count(*)::int from public.seat_assignments where missed_at is not null), 1, 'one seat marked missed');
select is((select details ->> 'missed' from public.audit_log where action = 'bus.departed'), '1', 'the departure is audited');
select is((select string_agg(coalesce(profile_id::text, 'none') || ' ' || (registration_id is null) || ' '
                             || (variables ->> 'count') || ' ' || (variables ->> 'bus'), ',')
           from public.message_queue where template_key = 'missed_bus'),
  '14000000-0000-4000-8000-0000000000c0 true 1 Bus 1', 'the organiser gets one missed_bus email');
select is((select email || ' ' || event_slug || ' ' || (subject is not null)
           from public.claim_messages(100) where template_key = 'missed_bus'),
  '14000000-0000-4000-8000-0000000000c0@test.local event-day-test true',
  'the sender finds the organiser''s address and the template');
select throws_ok($$ insert into public.message_queue (template_key, channel) values ('direct', 'email') $$,
  '23514', null, 'a message needs exactly one recipient');

select tests.login('14000000-0000-4000-8000-0000000000c0');
select is((select (o ->> 'missed_bus') || ' ' || (o -> 'buses' -> 0 ->> 'boarded') || ' ' || (o -> 'buses' -> 0 ->> 'missed')
                  || ' ' || (o -> 'buses' -> 0 ->> 'departed_at' is not null)
           from public.event_day_overview('14000000-eeee-4000-8000-000000000001') o),
  '1 1 1 true', 'live view: missed count and the bus''s boarding');
select is((select jsonb_array_length(t -> 'missed') || ' ' || (t -> 'buses' -> 0 ->> 'boarded')
           from public.transport_summary('14000000-eeee-4000-8000-000000000001') t),
  '1 1', 'Transport: the missed list and who is on board');

-- Picked up on the way: boarding clears the missed mark.
select tests.login('14000000-0000-4000-8000-0000000000f1');
select is(tests.scan('board', '14000000-0000-4000-8000-00000000000b', '14000000-bbbb-4000-8000-000000000001') ->> 'result',
  'boarded', 'scanning still works after the bus left');
reset role;
select is((select count(*)::int from public.seat_assignments where missed_at is not null), 0, '... and clears missed');

-- ---- still to arrive ---------------------------------------------------------------------------
select tests.login('14000000-0000-4000-8000-0000000000f0');
select throws_ok($$ select * from public.still_to_arrive('14000000-eeee-4000-8000-000000000001') $$,
  '42501', 'FORBIDDEN', 'volunteers do not get the still-to-arrive list');
select tests.login('14000000-0000-4000-8000-0000000000c0');
select is((select string_agg(full_name || ' ' || status || ' ' || coalesce(bus_name, '-'), '; ')
           from public.still_to_arrive('14000000-eeee-4000-8000-000000000001')),
  'Chedza Bus Two confirmed Bus 2; Dineo Unpaid awaiting_payment -',
  'still to arrive: confirmed first, with how they come; checked-in people are gone');

-- ---- the help desk needs a proof (D18) -------------------------------------------------------
select throws_ok($$ select public.help_desk_take_payment(tests.reg('14000000-0000-4000-8000-00000000000d'), null) $$,
  'P0001', 'PROOF_REQUIRED', 'no late payment without a proof');
select throws_ok($$ select public.help_desk_take_payment(tests.reg('14000000-0000-4000-8000-00000000000d'),
                    'desk/14000000-eeee-4000-8000-000000000002/wrong.jpg') $$,
  'P0001', 'PROOF_REQUIRED', '... from this event''s desk folder');
select throws_ok($$ select public.help_desk_take_payment(tests.reg('14000000-0000-4000-8000-00000000000d'),
                    'desk/14000000-eeee-4000-8000-000000000001/never-uploaded.jpg') $$,
  'P0001', 'PROOF_REQUIRED', '... that was actually uploaded');
select is((public.help_desk_take_payment(tests.reg('14000000-0000-4000-8000-00000000000d'),
           'desk/14000000-eeee-4000-8000-000000000001/late.jpg', 'EFT on the phone')).status,
  'confirmed'::public.registration_status, 'with a proof: confirmed and ticketed');
select is((select pr.status || ' ' || pr.amount || ' ' || (pr.reviewed_by = '14000000-0000-4000-8000-0000000000c0')
           from public.proofs pr join public.payments p on p.id = pr.payment_id
           where p.registration_id = tests.reg('14000000-0000-4000-8000-00000000000d')
             and pr.storage_path = 'desk/14000000-eeee-4000-8000-000000000001/late.jpg'),
  'accepted 100.00 true', 'the desk proof is on their record, accepted by the staff member');
select is((public.event_day_overview('14000000-eeee-4000-8000-000000000001')) ->> 'help_desk_resolved_today', '1',
  'live view counts cases solved today');

reset role;
update public.events set allow_walk_ins = true where id = '14000000-eeee-4000-8000-000000000001';
select tests.login('14000000-0000-4000-8000-0000000000c0');
select throws_ok($$ select public.help_desk_walk_in('14000000-eeee-4000-8000-000000000001',
                    '{"full_name": "Walk In", "whatsapp": "71000009", "date_of_birth": "2000-01-01", "gender": "male"}',
                    '{}', '14000000-aaaa-4000-8000-000000000001') $$,
  'P0001', 'PROOF_REQUIRED', 'a paid walk-in needs a proof too');

-- Storage: the desk folder is for managers on event day.
select ok(private.can_upload_desk_proof('desk/14000000-eeee-4000-8000-000000000001/new.jpg'),
  'organisers may upload to the desk folder on event day');
select ok(private.can_read_pop('desk/14000000-eeee-4000-8000-000000000001/late.jpg'), '... and read it');
select ok(not private.can_upload_desk_proof('desk/14000000-eeee-4000-8000-000000000002/new.jpg'),
  '... but not for an event they don''t run');
select tests.login('14000000-0000-4000-8000-0000000000f0');
select ok(not private.can_upload_desk_proof('desk/14000000-eeee-4000-8000-000000000001/new.jpg')
          and not private.can_read_pop('desk/14000000-eeee-4000-8000-000000000001/late.jpg'),
  'volunteers cannot upload or read desk proofs');

-- ---- wrapped up --------------------------------------------------------------------------------
select tests.login('14000000-0000-4000-8000-0000000000c0');
select public.set_event_phase('14000000-eeee-4000-8000-000000000001', 'wrapped_up');
select throws_ok($$ select tests.scan('gate', '14000000-0000-4000-8000-00000000000c') $$,
  'P0001', 'EVENT_PHASE', 'wrapped up: scanning stops');
select is((public.bus_departed('14000000-bbbb-4000-8000-000000000002', now() - interval '3 hours')) ->> 'missed_count', '1',
  'a departure queued offline still uploads after wrap-up');

select * from finish();
rollback;
