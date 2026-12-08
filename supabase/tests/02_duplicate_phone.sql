-- 2. Duplicate phone is rejected, but allowed again after cancellation.
begin;
create extension if not exists pgtap with schema extensions;
select plan(6);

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
grant execute on all functions in schema tests to anon, authenticated;
-- ---------------------------------------------------------------------------

-- Two accounts sharing one phone, written differently (normalisation makes them equal).
select tests.new_user('22222222-0000-4000-8000-000000000001', 'Phone A', '74 200 001');
select tests.new_user('22222222-0000-4000-8000-000000000002', 'Phone B', '+267 74-200-001');

insert into public.events (id, title, slug, starts_at, capacity, price, status) values
  ('22222222-eeee-4000-8000-000000000001', 'Dup test', 'dup-test', now() + interval '7 days', 10, 0, 'open');

select is((select count(distinct phone)::int from public.profiles
           where id in ('22222222-0000-4000-8000-000000000001', '22222222-0000-4000-8000-000000000002')),
  1, 'both phones normalise to the same value');

select tests.login('22222222-0000-4000-8000-000000000001');
select lives_ok($$ select public.register('22222222-eeee-4000-8000-000000000001') $$, 'A registers');

select tests.login('22222222-0000-4000-8000-000000000002');
select throws_ok($$ select public.register('22222222-eeee-4000-8000-000000000001') $$,
  'P0001', 'DUPLICATE_PHONE', 'B with the same phone is rejected');

select tests.login('22222222-0000-4000-8000-000000000001');
select is((public.cancel_registration(
            (select id from public.registrations where event_id = '22222222-eeee-4000-8000-000000000001'))).status,
  'cancelled'::public.registration_status, 'A cancels');

select tests.login('22222222-0000-4000-8000-000000000002');
select lives_ok($$ select public.register('22222222-eeee-4000-8000-000000000001') $$,
  'B can register once A has cancelled');

reset role;
select is((select array_agg(re.to_status::text order by re.created_at, re.to_status)
           from public.registration_events re
           join public.registrations r on r.id = re.registration_id
           where r.user_id = '22222222-0000-4000-8000-000000000001'),
  array['confirmed', 'cancelled'], 'history records A''s transitions');

select * from finish();
rollback;
