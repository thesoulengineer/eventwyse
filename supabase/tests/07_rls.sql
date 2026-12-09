-- 7. RLS: attendee isolation, organiser scoping, no direct workflow writes,
--    anon access, audit log visibility, storage isolation.
begin;
create extension if not exists pgtap with schema extensions;
select plan(24);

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
  select '{"whatsapp": "71 234 567", "date_of_birth": "2001-03-04", "gender": "female"}'::jsonb $$;
create function tests.reg(p_user uuid, p_event uuid) returns uuid language sql security definer as $$
  select id from public.registrations where user_id = p_user and event_id = p_event $$;
create function tests.pay(p_user uuid, p_event uuid) returns uuid language sql security definer as $$
  select id from public.payments where registration_id = tests.reg(p_user, p_event) $$;
grant execute on all functions in schema tests to anon, authenticated;
-- ---------------------------------------------------------------------------

select tests.new_user('07000000-0000-4000-8000-00000000000a', 'Attendee A');
select tests.new_user('07000000-0000-4000-8000-00000000000b', 'Attendee B');
select tests.new_user('07000000-0000-4000-8000-00000000000c', 'Organiser O', 'organiser');
select tests.new_user('07000000-0000-4000-8000-00000000000e', 'Super S', 'super_admin');

insert into public.events (id, title, slug, starts_at, capacity, price, phase) values
  ('07000000-eeee-4000-8000-000000000001', 'E1 assigned',   'rls-e1', now() + interval '7 days', 10, 100, 'registration_open'),
  ('07000000-eeee-4000-8000-000000000002', 'E2 unassigned', 'rls-e2', now() + interval '7 days', 10, 100, 'registration_open'),
  ('07000000-eeee-4000-8000-000000000003', 'E3 draft',      'rls-e3', now() + interval '7 days', 10, 0,   'draft');
insert into public.event_staff values ('07000000-eeee-4000-8000-000000000001', '07000000-0000-4000-8000-00000000000c');
insert into public.event_questions (id, event_id, label, type, required) values
  ('07000000-cccc-4000-8000-000000000001', '07000000-eeee-4000-8000-000000000001', 'Note', 'short_text', false),
  ('07000000-cccc-4000-8000-000000000003', '07000000-eeee-4000-8000-000000000003', 'Hidden', 'short_text', false);
insert into public.meal_packages (event_id, name, price) values
  ('07000000-eeee-4000-8000-000000000003', 'Draft meals', 10);

select tests.login('07000000-0000-4000-8000-00000000000a');
select public.hold_seat('07000000-eeee-4000-8000-000000000001', tests.d(), '{"07000000-cccc-4000-8000-000000000001": "from A"}');
select tests.login('07000000-0000-4000-8000-00000000000b');
select public.hold_seat('07000000-eeee-4000-8000-000000000001', tests.d(), '{"07000000-cccc-4000-8000-000000000001": "from B"}');
select public.hold_seat('07000000-eeee-4000-8000-000000000002', tests.d());

-- B uploads and submits a PoP for E1.
reset role;
insert into storage.objects (bucket_id, name, owner) values
  ('pop', '07000000-eeee-4000-8000-000000000001/'
          || tests.reg('07000000-0000-4000-8000-00000000000b', '07000000-eeee-4000-8000-000000000001') || '/b.png',
   '07000000-0000-4000-8000-00000000000b');
select tests.login('07000000-0000-4000-8000-00000000000b');
select public.submit_pop(tests.pay('07000000-0000-4000-8000-00000000000b', '07000000-eeee-4000-8000-000000000001'),
  '07000000-eeee-4000-8000-000000000001/'
    || tests.reg('07000000-0000-4000-8000-00000000000b', '07000000-eeee-4000-8000-000000000001') || '/b.png');

-- ---- attendee A ---------------------------------------------------------------
select tests.login('07000000-0000-4000-8000-00000000000a');
select is((select count(*)::int from public.registrations), 1, 'A sees only their own registration');
select is((select count(*)::int from public.payments), 1, 'A sees only their own payment');
select is((select count(*)::int from public.proofs), 0, 'A cannot see B''s proof');
select is((select value #>> '{}' from public.answers), 'from A', 'A sees only their own answers');
select is((select count(*)::int from storage.objects where bucket_id = 'pop'), 0, 'A cannot see B''s PoP file');
select is((select count(*)::int from public.profiles), 1, 'A sees only their own profile');
select is((select count(*)::int from public.message_queue), 0, 'A cannot read the message queue');
select is((select count(*)::int from public.audit_log), 0, 'A cannot read the audit log');
select is((select count(*)::int from public.event_questions where event_id = '07000000-eeee-4000-8000-000000000003'), 0,
  'questions of a draft event are hidden');

select throws_ok($$ update public.registrations set status = 'confirmed' $$, '42501', null, 'no direct status updates');
select throws_ok($$ insert into public.payments (registration_id, kind, amount_due, line_items, reference, due_at)
                   values (tests.reg('07000000-0000-4000-8000-00000000000a', '07000000-eeee-4000-8000-000000000001'),
                           'registration', 1, '[]', 'X', now()) $$, '42501', null, 'no direct payment inserts');
select throws_ok($$ insert into public.meal_packages (event_id, name, price)
                   values ('07000000-eeee-4000-8000-000000000001', 'Free lunch', 0) $$, '42501', null, 'attendees cannot add meal packages');
select throws_ok(format($$ insert into storage.objects (bucket_id, name, owner) values ('pop', %L, %L) $$,
                   '07000000-eeee-4000-8000-000000000001/'
                     || tests.reg('07000000-0000-4000-8000-00000000000b', '07000000-eeee-4000-8000-000000000001') || '/x.png',
                   '07000000-0000-4000-8000-00000000000a'),
  '42501', null, 'A cannot upload into B''s PoP folder');
select throws_ok($$ insert into storage.objects (bucket_id, name, owner)
                   values ('answers', '07000000-eeee-4000-8000-000000000001/07000000-0000-4000-8000-00000000000b/id.pdf',
                           '07000000-0000-4000-8000-00000000000a') $$,
  '42501', null, 'A cannot upload into B''s answer-file folder');
select lives_ok($$ insert into storage.objects (bucket_id, name, owner)
                  values ('answers', '07000000-eeee-4000-8000-000000000001/07000000-0000-4000-8000-00000000000a/id.pdf',
                          '07000000-0000-4000-8000-00000000000a') $$,
  'A can upload into their own answer-file folder');

-- ---- organiser O ---------------------------------------------------------------
select tests.login('07000000-0000-4000-8000-00000000000c', true);
select is((select count(*)::int from public.registrations where event_id = '07000000-eeee-4000-8000-000000000001'), 2,
  'O sees registrations of the assigned event');
select is((select count(*)::int from public.registrations where event_id = '07000000-eeee-4000-8000-000000000002'), 0,
  'O cannot see an unassigned event''s registrations');
select is((select count(*)::int from storage.objects where bucket_id = 'pop'), 1, 'O can read the PoP for the assigned event');
select is((select count(*)::int from public.profiles where id = '07000000-0000-4000-8000-00000000000b'), 1,
  'O sees profiles of attendees of the assigned event');
select is((select count(*)::int from public.audit_log), 0, 'organisers cannot read the audit log');

select tests.login('07000000-0000-4000-8000-00000000000c', false);
select is((select count(*)::int from public.registrations), 0, 'O without MFA sees nothing');

select tests.login('07000000-0000-4000-8000-00000000000e', true);
select ok((select count(*)::int from public.audit_log) > 0, 'super admin reads the audit log');

-- ---- anon ----------------------------------------------------------------------
reset role;
select set_config('request.jwt.claims', '{"role":"anon"}', true);
set local role anon;
select is((select count(*)::int from public.public_events
           where id in ('07000000-eeee-4000-8000-000000000001', '07000000-eeee-4000-8000-000000000003')),
  1, 'logged out: only the open event');
select is((select count(*)::int from public.meal_packages
           where event_id = '07000000-eeee-4000-8000-000000000003'), 0, 'logged out: draft event packages hidden');

select * from finish();
rollback;
