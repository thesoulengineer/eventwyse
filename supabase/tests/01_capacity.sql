-- 1. Capacity can't be exceeded (+ event status and free-event outcomes).
begin;
create extension if not exists pgtap with schema extensions;
select plan(9);

-- ---- helpers (rolled back with the transaction) ---------------------------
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
grant execute on all functions in schema tests to anon, authenticated;
-- ---------------------------------------------------------------------------

select tests.new_user('11111111-0000-4000-8000-000000000001', 'Cap One',   '74100001');
select tests.new_user('11111111-0000-4000-8000-000000000002', 'Cap Two',   '74100002');
select tests.new_user('11111111-0000-4000-8000-000000000003', 'Cap Three', '74100003');

insert into public.events (id, title, slug, starts_at, capacity, price, status) values
  ('11111111-eeee-4000-8000-000000000001', 'Tiny free', 'cap-test-tiny', now() + interval '7 days', 2, 0, 'open'),
  ('11111111-eeee-4000-8000-000000000002', 'Closed',    'cap-test-closed', now() + interval '7 days', 5, 0, 'closed'),
  ('11111111-eeee-4000-8000-000000000003', 'Approval',  'cap-test-approval', now() + interval '7 days', 5, 0, 'open');
update public.events set requires_approval = true where id = '11111111-eeee-4000-8000-000000000003';

-- Fill the event.
select tests.login('11111111-0000-4000-8000-000000000001');
select is((public.register('11111111-eeee-4000-8000-000000000001')).status, 'confirmed'::public.registration_status,
  'free event without approval confirms immediately');

select tests.login('11111111-0000-4000-8000-000000000002');
select lives_ok($$ select public.register('11111111-eeee-4000-8000-000000000001') $$,
  'second registration fits');

-- One more is rejected.
select tests.login('11111111-0000-4000-8000-000000000003');
select throws_ok($$ select public.register('11111111-eeee-4000-8000-000000000001') $$,
  'P0001', 'EVENT_FULL', 'third registration is rejected: event full');

select throws_ok($$ select public.register('11111111-eeee-4000-8000-000000000002') $$,
  'P0001', 'EVENT_CLOSED', 'closed event rejects registration');

select is((public.register('11111111-eeee-4000-8000-000000000003')).status, 'pending_approval'::public.registration_status,
  'free event with approval goes to pending_approval');

reset role;

select is((select count(*)::int from public.registrations
           where event_id = '11111111-eeee-4000-8000-000000000001'
             and status not in ('cancelled', 'expired')),
  2, 'active registrations equal capacity, not more');

select is((select count(*)::int from public.tickets t
           join public.registrations r on r.id = t.registration_id
           where r.event_id = '11111111-eeee-4000-8000-000000000001'),
  2, 'a ticket was issued for each confirmed registration');

select ok((select bool_and(t.code ~ '^[A-HJ-NP-Z2-9]{10}$') from public.tickets t
           join public.registrations r on r.id = t.registration_id
           where r.event_id = '11111111-eeee-4000-8000-000000000001'),
  'ticket codes are 10 chars without 0/O/1/I');

select is(public.event_spots_remaining('11111111-eeee-4000-8000-000000000001'), 0,
  'event_spots_remaining reports 0');

select * from finish();
rollback;
