-- 4. expire_overdue() expires overdue rows and frees the seat; pop_submitted never expires.
begin;
create extension if not exists pgtap with schema extensions;
select plan(8);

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
create function tests.status(p_user uuid) returns public.registration_status language sql security definer as $$
  select status from public.registrations
  where event_id = '44444444-eeee-4000-8000-000000000001' and user_id = p_user
  order by created_at desc limit 1 $$;
grant execute on all functions in schema tests to anon, authenticated;
-- ---------------------------------------------------------------------------

select tests.new_user('44444444-0000-4000-8000-000000000001', 'Late Payer',  '74400001');
select tests.new_user('44444444-0000-4000-8000-000000000002', 'Next In Line', '74400002');

-- Capacity 1, so the second registration only fits once the first has expired.
insert into public.events (id, title, slug, starts_at, capacity, price, status) values
  ('44444444-eeee-4000-8000-000000000001', 'One seat', 'expire-test', now() + interval '7 days', 1, 100, 'open');

select tests.login('44444444-0000-4000-8000-000000000001');
select lives_ok($$ select public.register('44444444-eeee-4000-8000-000000000001') $$, 'first attendee registers');

select tests.login('44444444-0000-4000-8000-000000000002');
select throws_ok($$ select public.register('44444444-eeee-4000-8000-000000000001') $$,
  'P0001', 'EVENT_FULL', 'event is full while payment is pending');

select throws_ok($$ select public.expire_overdue() $$,
  '42501', null, 'clients cannot call expire_overdue()');

-- The deadline passes.
reset role;
update public.registrations set payment_deadline = now() - interval '1 minute'
  where user_id = '44444444-0000-4000-8000-000000000001';

select is(public.expire_overdue(), 1, 'expire_overdue() expires one registration');
select is(tests.status('44444444-0000-4000-8000-000000000001'), 'expired'::public.registration_status,
  'overdue registration is expired');

select tests.login('44444444-0000-4000-8000-000000000002');
select lives_ok($$ select public.register('44444444-eeee-4000-8000-000000000001') $$,
  'the freed seat can be taken');

-- pop_submitted never expires, even with a past deadline.
reset role;
update public.registrations
  set status = 'pop_submitted', remaining_seconds_at_submit = 60, payment_deadline = now() - interval '1 hour'
  where user_id = '44444444-0000-4000-8000-000000000002';

select is(public.expire_overdue(), 0, 'nothing expires when the only overdue row is pop_submitted');
select is(tests.status('44444444-0000-4000-8000-000000000002'), 'pop_submitted'::public.registration_status,
  'pop_submitted registration untouched');

select * from finish();
rollback;
