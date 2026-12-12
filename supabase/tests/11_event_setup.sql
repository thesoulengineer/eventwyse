-- 11. Slice 2: event columns and date rules, publishing (D9), scheduled opening,
-- organiser settings, slug and question locks, event_overview, churches (D3).
begin;
create extension if not exists pgtap with schema extensions;
select plan(54);

-- ---- helpers (rolled back with the transaction) ---------------------------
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
create function tests.logout() returns void language plpgsql as $$
begin
  execute 'reset role';
  perform set_config('request.jwt.claims', '', true);
end $$;
-- Reads as the owner, past RLS.
create function tests.event(p_id uuid) returns public.events
language sql security definer set search_path = '' as $$
  select * from public.events where id = p_id $$;
create function tests.audit_count(p_event uuid, p_action text) returns integer
language sql security definer set search_path = '' as $$
  select count(*)::integer from public.audit_log where event_id = p_event and action = p_action $$;
grant execute on all functions in schema tests to anon, authenticated;
-- ---------------------------------------------------------------------------

select tests.new_user('11000000-0000-4000-8000-000000000001', 'Kat Admin', 'super_admin');
select tests.new_user('11000000-0000-4000-8000-000000000002', 'Olo Organiser', 'organiser');
select tests.new_user('11000000-0000-4000-8000-000000000003', 'Other Organiser', 'organiser');

-- E1 paid draft, E2 free draft, E3 open, E4 for the overview.
insert into public.events (id, title, slug, starts_at, capacity, price, phase) values
  ('11000000-eeee-4000-8000-000000000001', 'Paid Camp', 'paid-camp-11', now() + interval '30 days', 100, 350, 'draft'),
  ('11000000-eeee-4000-8000-000000000002', 'Free Day', 'free-day-11', now() + interval '30 days', 50, 0, 'draft'),
  ('11000000-eeee-4000-8000-000000000003', 'Open Event', 'open-event-11', now() + interval '30 days', 50, 0, 'registration_open'),
  ('11000000-eeee-4000-8000-000000000004', 'Busy Event', 'busy-event-11', now() + interval '30 days', 20, 100, 'registration_open');
insert into public.event_staff (event_id, profile_id) values
  ('11000000-eeee-4000-8000-000000000001', '11000000-0000-4000-8000-000000000002'),
  ('11000000-eeee-4000-8000-000000000003', '11000000-0000-4000-8000-000000000002'),
  ('11000000-eeee-4000-8000-000000000004', '11000000-0000-4000-8000-000000000002');

-- ---- columns and date rules ------------------------------------------------
select tests.login('11000000-0000-4000-8000-000000000001');
select lives_ok($$ update public.events set bank_name = 'FNB', registration_opens_at = now() + interval '1 day',
                     cover_path = '11000000-eeee-4000-8000-000000000003/cover.jpg'
                   where id = '11000000-eeee-4000-8000-000000000003' $$,
  'super admins write the new columns');
select throws_ok($$ update public.events set registration_closes_at = starts_at + interval '1 hour'
                    where id = '11000000-eeee-4000-8000-000000000002' $$,
  '23514', null, 'registration cannot close after the event starts');
select throws_ok($$ update public.events set registration_opens_at = now() + interval '5 days',
                      registration_closes_at = now() + interval '4 days'
                    where id = '11000000-eeee-4000-8000-000000000002' $$,
  '23514', null, 'registration must open before it closes');
select throws_ok($$ update public.events set add_ons_close_at = starts_at + interval '1 day'
                    where id = '11000000-eeee-4000-8000-000000000002' $$,
  '23514', null, 'add-ons must close before the event starts');

select tests.logout();
set local role anon;
select throws_ok($$ select bank_name from public.events limit 1 $$, '42501', null, 'anon cannot read bank details');
select throws_ok($$ select registration_opens_at from public.public_events limit 1 $$, '42703', null,
  'public_events leaves out the new columns');
reset role;

-- ---- publishing (D9) -------------------------------------------------------------
select tests.login('11000000-0000-4000-8000-000000000002');
select throws_ok($$ select public.set_event_phase('11000000-eeee-4000-8000-000000000001', 'registration_open') $$,
  '42501', 'FORBIDDEN', 'organisers cannot publish');

select tests.login('11000000-0000-4000-8000-000000000001');
select throws_ok($$ select public.set_event_phase('11000000-eeee-4000-8000-000000000001', 'registration_open') $$,
  '22023', 'PUBLISH_BLOCKED', 'a paid event without bank details cannot be published');
update public.events set bank_name = 'FNB', bank_account = '   '
where id = '11000000-eeee-4000-8000-000000000001';
select throws_ok($$ select public.set_event_phase('11000000-eeee-4000-8000-000000000001', 'registration_open') $$,
  '22023', 'PUBLISH_BLOCKED', 'a blank account number does not count');
update public.events set bank_account = '62000000000' where id = '11000000-eeee-4000-8000-000000000001';
select is((public.set_event_phase('11000000-eeee-4000-8000-000000000001', 'registration_open')).phase,
  'registration_open'::public.event_phase, 'a super admin publishes a paid event with bank details');
select is((public.set_event_phase('11000000-eeee-4000-8000-000000000002', 'registration_open')).phase,
  'registration_open'::public.event_phase, 'a free event needs no bank details');
select is(tests.audit_count('11000000-eeee-4000-8000-000000000001', 'event.settings_changed') > 0, true,
  'publishing is in the audit log');

-- Organisers may move back one phase (reopen), but not into draft.
select tests.login('11000000-0000-4000-8000-000000000002');
select is((public.set_event_phase('11000000-eeee-4000-8000-000000000001', 'registration_closed')).phase,
  'registration_closed'::public.event_phase, 'an organiser closes registration');
select is((public.set_event_phase('11000000-eeee-4000-8000-000000000001', 'registration_open')).phase,
  'registration_open'::public.event_phase, 'an organiser reopens registration');
select throws_ok($$ select public.set_event_phase('11000000-eeee-4000-8000-000000000001', 'draft') $$,
  '42501', 'FORBIDDEN', 'organisers cannot unpublish');
select throws_ok($$ select public.set_event_phase('11000000-eeee-4000-8000-000000000002', 'registration_closed') $$,
  'P0002', 'EVENT_NOT_FOUND', 'organisers cannot move events they are not assigned to');

-- ---- scheduled opening -------------------------------------------------------------
select tests.logout();
insert into public.events (id, title, slug, starts_at, capacity, price, phase, registration_opens_at, bank_name, bank_account) values
  ('11000000-eeee-4000-8000-000000000005', 'Scheduled OK', 'scheduled-ok-11', now() + interval '30 days', 10, 100, 'draft',
   now() - interval '1 minute', 'FNB', '62000000000'),
  ('11000000-eeee-4000-8000-000000000006', 'Scheduled bad', 'scheduled-bad-11', now() + interval '30 days', 10, 100, 'draft',
   now() - interval '1 minute', null, null),
  ('11000000-eeee-4000-8000-000000000007', 'Scheduled later', 'scheduled-later-11', now() + interval '30 days', 10, 0, 'draft',
   now() + interval '1 day', null, null);
select is(public.open_scheduled_events(), 1, 'one scheduled event opens');
select is((tests.event('11000000-eeee-4000-8000-000000000005')).phase, 'registration_open'::public.event_phase,
  'the ready event is open');
select is((tests.event('11000000-eeee-4000-8000-000000000006')).phase, 'draft'::public.event_phase,
  'an event failing the checks stays draft');
select is((tests.event('11000000-eeee-4000-8000-000000000007')).phase, 'draft'::public.event_phase,
  'an event with a future opening time stays draft');
select public.open_scheduled_events();
select is(tests.audit_count('11000000-eeee-4000-8000-000000000006', 'event.scheduled_open_failed'), 1,
  'the failure is logged once, not every run');
select is((select actor_id from public.audit_log
           where event_id = '11000000-eeee-4000-8000-000000000005' and action = 'event.settings_changed'
           order by at desc limit 1), null, 'the scheduled opening is logged with no actor (System)');
select ok(not has_function_privilege('authenticated', 'public.open_scheduled_events()', 'execute'),
  'clients cannot run the scheduler');

-- ---- organiser settings ------------------------------------------------------------
select tests.login('11000000-0000-4000-8000-000000000002');
select is((public.update_event_settings('11000000-eeee-4000-8000-000000000003',
            '{"title": "Open Event 2027", "capacity": 60, "allow_walk_ins": true}')).title,
  'Open Event 2027', 'an organiser changes the title');
select is((tests.event('11000000-eeee-4000-8000-000000000003')).capacity, 60, 'and the capacity');
select throws_ok($$ select public.update_event_settings('11000000-eeee-4000-8000-000000000003', '{"price": 10}') $$,
  '42501', 'FORBIDDEN', 'organisers cannot change the price');
select throws_ok($$ select public.update_event_settings('11000000-eeee-4000-8000-000000000003',
                      '{"bank_account": "1", "title": "x"}') $$,
  '42501', 'FORBIDDEN', 'or bank details, even next to allowed fields');
select throws_ok($$ select public.update_event_settings('11000000-eeee-4000-8000-000000000003', '{"slug": "new-slug"}') $$,
  '42501', 'FORBIDDEN', 'or the slug');
update public.events set price = 999 where id = '11000000-eeee-4000-8000-000000000003';
select is((tests.event('11000000-eeee-4000-8000-000000000003')).price, 0::numeric(10,2),
  'a direct update by an organiser changes nothing');
select throws_ok($$ select public.update_event_settings('11000000-eeee-4000-8000-000000000002', '{"title": "x"}') $$,
  'P0002', 'EVENT_NOT_FOUND', 'organisers cannot edit events they are not assigned to');
select throws_ok($$ select public.update_event_settings('11000000-eeee-4000-8000-000000000003',
                      '{"registration_closes_at": "2099-01-01T00:00:00Z"}') $$,
  '23514', null, 'the date rules still apply');
select is(tests.audit_count('11000000-eeee-4000-8000-000000000003', 'event.settings_changed') > 0, true,
  'settings changes are in the audit log');

select tests.logout();
update public.events set phase = 'event_day' where id = '11000000-eeee-4000-8000-000000000004';
select tests.login('11000000-0000-4000-8000-000000000002');
select throws_ok($$ select public.update_event_settings('11000000-eeee-4000-8000-000000000004', '{"title": "x"}') $$,
  'P0001', 'EVENT_PHASE', 'settings lock on Event day');
select tests.logout();
update public.events set phase = 'registration_open' where id = '11000000-eeee-4000-8000-000000000004';

-- ---- slug ----------------------------------------------------------------------------
select tests.login('11000000-0000-4000-8000-000000000001');
select is(public.slug_available('paid-camp-11'), false, 'a used slug is taken');
select is(public.slug_available('paid-camp-11', '11000000-eeee-4000-8000-000000000001'), true,
  'an event''s own slug is available to it');
select is(public.slug_available('brand-new-11'), true, 'an unused slug is available');
select throws_ok($$ update public.events set slug = 'renamed-11' where id = '11000000-eeee-4000-8000-000000000001' $$,
  '22023', 'SLUG_LOCKED', 'the slug is locked after publishing');
select tests.logout();
update public.events set slug = 'scheduled-later-renamed' where id = '11000000-eeee-4000-8000-000000000007';
select is((tests.event('11000000-eeee-4000-8000-000000000007')).slug, 'scheduled-later-renamed',
  'a draft can change its slug');
select tests.login('11000000-0000-4000-8000-000000000002');
select throws_ok($$ select public.slug_available('x') $$, '42501', 'FORBIDDEN', 'organisers cannot probe slugs');

-- ---- questions -------------------------------------------------------------------------
select tests.logout();
insert into public.event_questions (id, event_id, label, type, sort_order) values
  ('11000000-cccc-4000-8000-000000000001', '11000000-eeee-4000-8000-000000000004', 'Emergency contact', 'short_text', 1),
  ('11000000-cccc-4000-8000-000000000002', '11000000-eeee-4000-8000-000000000004', 'T-shirt size', 'short_text', 2);
insert into public.registrations (id, event_id, reg_number, status, full_name, whatsapp, date_of_birth, gender, is_walk_in)
values ('11000000-aaaa-4000-8000-000000000001', '11000000-eeee-4000-8000-000000000004', 1, 'awaiting_payment',
        'Walk In', '+26771000001', '2000-01-01', 'female', true);
insert into public.answers (registration_id, question_id, value)
values ('11000000-aaaa-4000-8000-000000000001', '11000000-cccc-4000-8000-000000000001', '"Mma Neo"');

select tests.login('11000000-0000-4000-8000-000000000001');
select throws_ok($$ update public.event_questions set type = 'long_text' where id = '11000000-cccc-4000-8000-000000000001' $$,
  '22023', 'QUESTION_LOCKED', 'an answered question keeps its type');
select lives_ok($$ update public.event_questions set type = 'long_text' where id = '11000000-cccc-4000-8000-000000000002' $$,
  'an unanswered question can change type');
select throws_ok($$ delete from public.event_questions where id = '11000000-cccc-4000-8000-000000000001' $$,
  '23503', null, 'an answered question cannot be deleted');
select public.reorder_event_questions('11000000-eeee-4000-8000-000000000004',
  array['11000000-cccc-4000-8000-000000000002', '11000000-cccc-4000-8000-000000000001']::uuid[]);
select is((select array_agg(id order by sort_order) from public.event_questions
           where event_id = '11000000-eeee-4000-8000-000000000004'),
  array['11000000-cccc-4000-8000-000000000002', '11000000-cccc-4000-8000-000000000001']::uuid[],
  'reorder writes every sort_order');
select throws_ok($$ select public.reorder_event_questions('11000000-eeee-4000-8000-000000000004',
                      array['11000000-cccc-4000-8000-000000000002']::uuid[]) $$,
  '22023', 'INVALID_INPUT', 'reorder needs every question');

-- ---- event_overview: one registration per status ------------------------------------------
select tests.logout();
insert into public.registrations (id, event_id, reg_number, status, full_name, whatsapp, date_of_birth, gender, is_walk_in, ticket_token)
values
  ('11000000-aaaa-4000-8000-000000000002', '11000000-eeee-4000-8000-000000000004', 2, 'awaiting_payment', 'B', '+26771000002', '2000-01-01', 'male', true, null),
  ('11000000-aaaa-4000-8000-000000000003', '11000000-eeee-4000-8000-000000000004', 3, 'pop_submitted',    'C', '+26771000003', '2000-01-01', 'male', true, null),
  ('11000000-aaaa-4000-8000-000000000004', '11000000-eeee-4000-8000-000000000004', 4, 'pending_approval', 'D', '+26771000004', '2000-01-01', 'male', true, null),
  ('11000000-aaaa-4000-8000-000000000005', '11000000-eeee-4000-8000-000000000004', 5, 'confirmed',        'E', '+26771000005', '2000-01-01', 'male', true, 'ABCDEFGHJKLM'),
  ('11000000-aaaa-4000-8000-000000000006', '11000000-eeee-4000-8000-000000000004', 6, 'expired',          'F', '+26771000006', '2000-01-01', 'male', true, null),
  ('11000000-aaaa-4000-8000-000000000007', '11000000-eeee-4000-8000-000000000004', 7, 'cancelled',        'G', '+26771000007', '2000-01-01', 'male', true, null);
insert into public.payments (id, registration_id, kind, amount_due, line_items, reference, status, due_at) values
  ('11000000-9999-4000-8000-000000000001', '11000000-aaaa-4000-8000-000000000001', 'registration', 100, '[]', 'R1', 'awaiting_payment', now() + interval '3 hours'),
  ('11000000-9999-4000-8000-000000000002', '11000000-aaaa-4000-8000-000000000002', 'registration', 100, '[]', 'R2', 'awaiting_payment', now() + interval '40 hours'),
  ('11000000-9999-4000-8000-000000000003', '11000000-aaaa-4000-8000-000000000003', 'registration', 100, '[]', 'R3', 'pop_submitted', now() + interval '1 hour');
insert into public.proofs (payment_id, storage_path, amount, uploaded_at) values
  ('11000000-9999-4000-8000-000000000003', 'x/y/z.pdf', 100, now() - interval '7 hours');

select tests.login('11000000-0000-4000-8000-000000000002');
select is(public.event_overview('11000000-eeee-4000-8000-000000000004') -> 'counts',
  (select jsonb_object_agg(status, n) from (
     select status, count(*)::integer n from public.registrations
     where event_id = '11000000-eeee-4000-8000-000000000004' group by status) s),
  'counts by status match a SQL count');
select is((public.event_overview('11000000-eeee-4000-8000-000000000004') ->> 'active')::integer, 5,
  'active leaves out expired and cancelled');
select is((public.event_overview('11000000-eeee-4000-8000-000000000004') ->> 'deadlines_24h')::integer, 1,
  'one registration deadline in the next 24 hours');
select is((public.event_overview('11000000-eeee-4000-8000-000000000004') ->> 'proofs_waiting')::integer, 1,
  'one proof waiting');
select is(public.event_overview('11000000-eeee-4000-8000-000000000004') #>> '{oldest_proof,reg_code}', 'REG-0003',
  'the oldest proof is named by REG code');
select is(jsonb_array_length(public.event_overview('11000000-eeee-4000-8000-000000000003') -> 'recent') > 0, true,
  'recent activity comes from the audit log, which organisers cannot read directly');
select tests.login('11000000-0000-4000-8000-000000000003');
select throws_ok($$ select public.event_overview('11000000-eeee-4000-8000-000000000004') $$,
  'P0002', 'EVENT_NOT_FOUND', 'unassigned organisers get nothing');

-- ---- churches (D3) -----------------------------------------------------------------------------
select tests.login('11000000-0000-4000-8000-000000000001');
insert into public.churches (name) values ('Lobatse');
select throws_ok($$ insert into public.churches (name) values ('  lobatse ') $$,
  '23505', null, 'church names are unique, ignoring case and spaces');
select tests.login('11000000-0000-4000-8000-000000000002');
select throws_ok($$ insert into public.churches (name) values ('Serowe') $$,
  '42501', null, 'organisers cannot add churches');
select tests.logout();
set local role anon;
select is((select count(*)::integer from public.churches where name = 'Lobatse'), 1,
  'anyone can read the church list (for the registration form)');
reset role;

select * from finish();
rollback;
