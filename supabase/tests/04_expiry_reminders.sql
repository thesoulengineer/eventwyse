-- 4. expire_overdue (holds and upgrades), pop_submitted never expires,
--    payment reminders, System actor in the audit log.
begin;
create extension if not exists pgtap with schema extensions;
select plan(13);

-- The seed has registrations, payments and audit entries of its own; these
-- tests count across all events, so start from none (rolled back at the end).
truncate public.registrations, public.audit_log cascade;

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
create function tests.d() returns jsonb language sql as $$
  select '{"whatsapp": "71 234 567", "date_of_birth": "2001-03-04", "gender": "male"}'::jsonb $$;
create function tests.status(p_user uuid, p_event uuid) returns public.registration_status language sql security definer as $$
  select status from public.registrations where user_id = p_user and event_id = p_event
  order by created_at desc limit 1 $$;
grant execute on all functions in schema tests to anon, authenticated;
-- ---------------------------------------------------------------------------

select tests.new_user('04000000-0000-4000-8000-000000000001', 'Late Payer');
select tests.new_user('04000000-0000-4000-8000-000000000002', 'Next In Line');
select tests.new_user('04000000-0000-4000-8000-000000000003', 'Upgrader');

insert into public.events (id, title, slug, starts_at, capacity, price, phase) values
  ('04000000-eeee-4000-8000-000000000001', 'One place', 'expire-one', now() + interval '7 days', 1, 100, 'registration_open'),
  ('04000000-eeee-4000-8000-000000000002', 'Free + meals', 'expire-meals', now() + interval '7 days', 9, 0, 'registration_open');
insert into public.meal_packages (id, event_id, name, price) values
  ('04000000-aaaa-4000-8000-000000000001', '04000000-eeee-4000-8000-000000000002', 'No meals', 0),
  ('04000000-aaaa-4000-8000-000000000002', '04000000-eeee-4000-8000-000000000002', 'Full', 200);

select tests.login('04000000-0000-4000-8000-000000000001');
select public.hold_seat('04000000-eeee-4000-8000-000000000001', tests.d());

select tests.login('04000000-0000-4000-8000-000000000002');
select throws_ok($$ select public.hold_seat('04000000-eeee-4000-8000-000000000001', tests.d()) $$,
  'P0001', 'EVENT_FULL', 'an unpaid hold takes the place');
select throws_ok($$ select public.expire_overdue() $$, '42501', null, 'clients cannot run expire_overdue');

-- Upgrader: confirmed with no meals, then an upgrade payment.
select tests.login('04000000-0000-4000-8000-000000000003');
select public.hold_seat('04000000-eeee-4000-8000-000000000002', tests.d(), '{}', '04000000-aaaa-4000-8000-000000000001');
select public.request_add_on_change(
  (select id from public.registrations where user_id = '04000000-0000-4000-8000-000000000003'),
  'meals', '04000000-aaaa-4000-8000-000000000002');

-- ---- reminders ---------------------------------------------------------------
reset role;
update public.payments set due_at = now() + interval '5 hours'
where registration_id in (select id from public.registrations where user_id = '04000000-0000-4000-8000-000000000001');
select is(public.enqueue_payment_reminders(), 1, 'reminder queued for the payment due within 6 hours');
select is(public.enqueue_payment_reminders(), 0, 'reminder is not queued twice');

-- ---- expiry ------------------------------------------------------------------
-- Cron runs with no signed-in user.
select set_config('request.jwt.claims', '', true);
update public.payments set due_at = now() - interval '1 minute' where status = 'awaiting_payment'
  and registration_id in (select id from public.registrations
                          where user_id in ('04000000-0000-4000-8000-000000000001', '04000000-0000-4000-8000-000000000003'));

select is(public.expire_overdue(), 2, 'one hold and one upgrade expire');
select is(tests.status('04000000-0000-4000-8000-000000000001', '04000000-eeee-4000-8000-000000000001'),
  'expired'::public.registration_status, 'unpaid hold expired');
select is(tests.status('04000000-0000-4000-8000-000000000003', '04000000-eeee-4000-8000-000000000002'),
  'confirmed'::public.registration_status, 'unpaid upgrade lapses; the registration stays confirmed');
select is((select meal_package_id from public.registrations where user_id = '04000000-0000-4000-8000-000000000003'),
  '04000000-aaaa-4000-8000-000000000001'::uuid, '... and keeps its package');
select is((select actor_id from public.audit_log where action = 'registration.hold_expired'), null,
  'expiry is logged with the System actor');

select tests.login('04000000-0000-4000-8000-000000000002');
select lives_ok($$ select public.hold_seat('04000000-eeee-4000-8000-000000000001', tests.d()) $$, 'the freed place can be taken');

-- ---- pop_submitted never expires ---------------------------------------------
reset role;
update public.payments set status = 'pop_submitted', remaining_seconds_at_submit = 60, due_at = now() - interval '1 hour'
where registration_id in (select id from public.registrations where user_id = '04000000-0000-4000-8000-000000000002');
update public.registrations set status = 'pop_submitted' where user_id = '04000000-0000-4000-8000-000000000002';

select is(public.expire_overdue(), 0, 'nothing expires while a proof is waiting for review');
select is(tests.status('04000000-0000-4000-8000-000000000002', '04000000-eeee-4000-8000-000000000001'),
  'pop_submitted'::public.registration_status, 'pop_submitted registration untouched');

select is((select count(*)::int from public.message_queue where template_key = 'payment_reminder'), 1,
  'exactly one reminder in the queue');

select * from finish();
rollback;
