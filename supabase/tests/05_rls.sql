-- 5. RLS: attendee isolation, organiser scoping, no direct status/role changes,
--    anon sees only open events, PoP storage isolation.
begin;
create extension if not exists pgtap with schema extensions;
select plan(20);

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
create function tests.reg(p_user uuid, p_event uuid) returns uuid language sql security definer as $$
  select id from public.registrations where user_id = p_user and event_id = p_event $$;
grant execute on all functions in schema tests to anon, authenticated;
-- ---------------------------------------------------------------------------

-- A, B attendees; O organiser assigned to E1 only.
select tests.new_user('55555555-0000-4000-8000-00000000000a', 'Attendee A', '74500001');
select tests.new_user('55555555-0000-4000-8000-00000000000b', 'Attendee B', '74500002');
select tests.new_user('55555555-0000-4000-8000-00000000000c', 'Organiser O', '74500003');
update public.profiles set role = 'organiser' where id = '55555555-0000-4000-8000-00000000000c';

insert into public.events (id, title, slug, starts_at, capacity, price, status) values
  ('55555555-eeee-4000-8000-000000000001', 'E1 assigned',   'rls-e1', now() + interval '7 days', 10, 100, 'open'),
  ('55555555-eeee-4000-8000-000000000002', 'E2 unassigned', 'rls-e2', now() + interval '7 days', 10, 100, 'open'),
  ('55555555-eeee-4000-8000-000000000003', 'E3 draft',      'rls-e3', now() + interval '7 days', 10, 0,   'draft');
insert into public.event_organisers (event_id, profile_id) values
  ('55555555-eeee-4000-8000-000000000001', '55555555-0000-4000-8000-00000000000c');

select tests.login('55555555-0000-4000-8000-00000000000a');
select public.register('55555555-eeee-4000-8000-000000000001');

select tests.login('55555555-0000-4000-8000-00000000000b');
select public.register('55555555-eeee-4000-8000-000000000001');
select public.register('55555555-eeee-4000-8000-000000000002');

-- B uploads and submits a PoP for E1.
reset role;
insert into storage.objects (bucket_id, name, owner)
values ('pop', '55555555-eeee-4000-8000-000000000001/'
               || tests.reg('55555555-0000-4000-8000-00000000000b', '55555555-eeee-4000-8000-000000000001')
               || '/b-receipt.png',
        '55555555-0000-4000-8000-00000000000b');
select tests.login('55555555-0000-4000-8000-00000000000b');
select public.submit_pop(
  tests.reg('55555555-0000-4000-8000-00000000000b', '55555555-eeee-4000-8000-000000000001'),
  '55555555-eeee-4000-8000-000000000001/'
    || tests.reg('55555555-0000-4000-8000-00000000000b', '55555555-eeee-4000-8000-000000000001')
    || '/b-receipt.png');

-- ---- attendee A -----------------------------------------------------------
select tests.login('55555555-0000-4000-8000-00000000000a');

select is((select count(*)::int from public.registrations), 1, 'A sees only their own registration');
select is((select count(*)::int from public.registrations
           where user_id = '55555555-0000-4000-8000-00000000000b'), 0, 'A cannot see B''s registrations');
select is((select count(*)::int from public.payment_proofs), 0, 'A cannot see B''s proof of payment');
select is((select count(*)::int from storage.objects where bucket_id = 'pop'), 0, 'A cannot see B''s PoP file');
select is((select count(*)::int from public.profiles), 1, 'A sees only their own profile');

select throws_ok($$ update public.registrations set status = 'confirmed' $$,
  '42501', null, 'A cannot update registration status directly');
select throws_ok($$ insert into public.registrations (event_id, user_id, phone, status)
                    values ('55555555-eeee-4000-8000-000000000002', '55555555-0000-4000-8000-00000000000a',
                            '+26774500001', 'confirmed') $$,
  '42501', null, 'A cannot insert a registration directly');
select throws_ok($$ update public.profiles set role = 'admin' where id = '55555555-0000-4000-8000-00000000000a' $$,
  '42501', null, 'A cannot change their own role');
select throws_ok($$ select public.set_user_role('55555555-0000-4000-8000-00000000000a', 'admin') $$,
  '42501', 'FORBIDDEN', 'A cannot use set_user_role');

select lives_ok($$ update public.profiles set full_name = 'A Renamed', phone = '74 599 999'
                   where id = '55555555-0000-4000-8000-00000000000a' $$,
  'A can update name and phone');
select is((select phone from public.profiles where id = '55555555-0000-4000-8000-00000000000a'),
  '+26774599999', 'phone is normalised on update');
select is((select role::text from public.profiles where id = '55555555-0000-4000-8000-00000000000a'),
  'attendee', 'role unchanged');

select throws_ok(format($$ insert into storage.objects (bucket_id, name, owner) values ('pop', %L, %L) $$,
                   '55555555-eeee-4000-8000-000000000001/'
                     || tests.reg('55555555-0000-4000-8000-00000000000b', '55555555-eeee-4000-8000-000000000001')
                     || '/sneaky.png',
                   '55555555-0000-4000-8000-00000000000a'),
  '42501', null, 'A cannot upload into B''s PoP folder');

-- ---- organiser O ----------------------------------------------------------
select tests.login('55555555-0000-4000-8000-00000000000c');

select is((select count(*)::int from public.registrations
           where event_id = '55555555-eeee-4000-8000-000000000001'), 2, 'O sees registrations of the assigned event');
select is((select count(*)::int from public.registrations
           where event_id = '55555555-eeee-4000-8000-000000000002'), 0, 'O cannot see registrations of an unassigned event');
select is((select count(*)::int from public.events
           where id = '55555555-eeee-4000-8000-000000000003'), 0, 'O cannot see an unassigned draft event');
select is((select count(*)::int from public.payment_proofs), 1, 'O sees the proof for the assigned event');
select is((select count(*)::int from storage.objects where bucket_id = 'pop'), 1, 'O can read the PoP file for the assigned event');
select throws_ok($$ select * from public.export_roster('55555555-eeee-4000-8000-000000000002') $$,
  '42501', 'FORBIDDEN', 'O cannot export the roster of an unassigned event');

-- ---- anon -----------------------------------------------------------------
reset role;
select set_config('request.jwt.claims', '{"role":"anon"}', true);
set local role anon;
select is((select count(*)::int from public.public_events
           where id in ('55555555-eeee-4000-8000-000000000001', '55555555-eeee-4000-8000-000000000003')),
  1, 'logged out: only the open event is visible');

select * from finish();
rollback;
