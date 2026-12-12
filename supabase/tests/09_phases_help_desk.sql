-- 9. Event phases (who may move them, one step at a time, closing add-ons),
--    phase locks, help desk (find, late payment, walk-ins, cases), live view,
--    wrapped up = read-only except syncing scans.
begin;
create extension if not exists pgtap with schema extensions;
select plan(29);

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
create function tests.hold() returns void language sql as $$
  select public.hold_seat('09000000-eeee-4000-8000-000000000001', tests.d(), '{}', '09000000-aaaa-4000-8000-000000000001') $$;
create function tests.reg(p_user uuid) returns public.registrations language sql security definer as $$
  select * from public.registrations where user_id = p_user and event_id = '09000000-eeee-4000-8000-000000000001' $$;
create function tests.phase(p_phase public.event_phase) returns public.event_phase language sql as $$
  select (public.set_event_phase('09000000-eeee-4000-8000-000000000001', p_phase)).phase $$;
grant execute on all functions in schema tests to anon, authenticated;
-- ---------------------------------------------------------------------------

select tests.new_user('09000000-0000-4000-8000-00000000000a', 'Late Payer');
select tests.new_user('09000000-0000-4000-8000-00000000000b', 'Proof Waiting');
select tests.new_user('09000000-0000-4000-8000-00000000000c', 'Upgrader');
select tests.new_user('09000000-0000-4000-8000-0000000000c0', 'Organiser', 'organiser');
select tests.new_user('09000000-0000-4000-8000-0000000000e0', 'Super', 'super_admin');
select tests.new_user('09000000-0000-4000-8000-0000000000f0', 'Gate', 'checkin');

insert into public.events (id, title, slug, starts_at, capacity, price) values
  ('09000000-eeee-4000-8000-000000000001', 'Camp', 'phase-test', now() + interval '7 days', 10, 100);
insert into public.event_staff (event_id, profile_id, stations) values
  ('09000000-eeee-4000-8000-000000000001', '09000000-0000-4000-8000-0000000000c0', '{}'),
  ('09000000-eeee-4000-8000-000000000001', '09000000-0000-4000-8000-0000000000f0', '{gate}');
-- Desk proofs (D18): photos uploaded at the help desk.
insert into storage.objects (bucket_id, name) values
  ('pop', 'desk/09000000-eeee-4000-8000-000000000001/late.jpg'),
  ('pop', 'desk/09000000-eeee-4000-8000-000000000001/walkin.jpg');
insert into public.meal_packages (id, event_id, name, price) values
  ('09000000-aaaa-4000-8000-000000000001', '09000000-eeee-4000-8000-000000000001', 'No meals', 0),
  ('09000000-aaaa-4000-8000-000000000002', '09000000-eeee-4000-8000-000000000001', 'Full', 200);

-- ---- moving phases ---------------------------------------------------------------
select tests.login('09000000-0000-4000-8000-00000000000a');
select throws_ok($$ select tests.phase('registration_open') $$, 'P0002', 'EVENT_NOT_FOUND', 'attendees cannot move phases');

-- Publishing is super admin only (D9); the super admin publishes, then the organiser runs it.
select tests.login('09000000-0000-4000-8000-0000000000e0', true);
update public.events set bank_name = 'FNB', bank_account = '62000000000'
where id = '09000000-eeee-4000-8000-000000000001';
select is(tests.phase('registration_open'), 'registration_open'::public.event_phase, 'a super admin publishes');

select tests.login('09000000-0000-4000-8000-0000000000c0', true);
select throws_ok($$ select tests.phase('add_ons_closed') $$, 'P0001', 'INVALID_PHASE_CHANGE', 'phases move one step at a time');
select throws_ok($$ select tests.phase('draft') $$, '42501', 'FORBIDDEN', 'organisers cannot move back to draft');

select tests.login('09000000-0000-4000-8000-0000000000e0', true);
select is(tests.phase('draft'), 'draft'::public.event_phase, 'a super admin can step back');
select tests.phase('registration_open');

-- A: unpaid. B: proof waiting for review. C: confirmed, with a meal upgrade unpaid.
select tests.login('09000000-0000-4000-8000-00000000000a');
select tests.hold();
select tests.login('09000000-0000-4000-8000-00000000000b');
select tests.hold();
select tests.login('09000000-0000-4000-8000-00000000000c');
select tests.hold();

reset role;
select private.accept_payment((select id from public.payments where registration_id = (tests.reg('09000000-0000-4000-8000-00000000000c')).id), 'bank_transfer');
insert into storage.objects (bucket_id, name, owner)
select 'pop', r.event_id || '/' || r.id || '/b.pdf', r.user_id from tests.reg('09000000-0000-4000-8000-00000000000b') r;

select tests.login('09000000-0000-4000-8000-00000000000c');
select public.request_add_on_change((tests.reg('09000000-0000-4000-8000-00000000000c')).id, 'meals', '09000000-aaaa-4000-8000-000000000002');
select tests.login('09000000-0000-4000-8000-00000000000b');
select public.submit_pop(
  (select id from public.payments where registration_id = (tests.reg('09000000-0000-4000-8000-00000000000b')).id),
  (select r.event_id || '/' || r.id || '/b.pdf' from tests.reg('09000000-0000-4000-8000-00000000000b') r));

-- ---- closing add-ons ------------------------------------------------------------
select tests.login('09000000-0000-4000-8000-0000000000c0', true);
select tests.phase('registration_closed');
select is(tests.phase('add_ons_closed'), 'add_ons_closed'::public.event_phase, 'organiser closes add-ons');

select is((tests.reg('09000000-0000-4000-8000-00000000000a')).status, 'expired'::public.registration_status,
  'closing add-ons ends unpaid holds');
reset role;
select is((select status::text from public.payments where registration_id = (tests.reg('09000000-0000-4000-8000-00000000000c')).id
           and kind = 'meals') || ' ' || (tests.reg('09000000-0000-4000-8000-00000000000c')).status,
  'cancelled confirmed', 'unpaid add-on changes are cancelled; the registration stays confirmed');
select is((tests.reg('09000000-0000-4000-8000-00000000000b')).status, 'pop_submitted'::public.registration_status,
  'a proof already submitted is kept for review');

select tests.login('09000000-0000-4000-8000-00000000000a');
select throws_ok($$ select public.submit_pop(
  (select id from public.payments where registration_id = (tests.reg('09000000-0000-4000-8000-00000000000a')).id), 'x/y/z.pdf') $$,
  'P0001', 'EVENT_PHASE', 'no payments once add-ons are closed');

select tests.login('09000000-0000-4000-8000-0000000000c0', true);
select lives_ok($$ select public.review_pop((select proof_id from public.pop_review_queue), true) $$,
  'proofs already submitted can still be accepted');
select is((tests.reg('09000000-0000-4000-8000-00000000000b')).status, 'confirmed'::public.registration_status, '... confirming the registration');

select tests.login('09000000-0000-4000-8000-0000000000f0', true);
select throws_ok($$ select public.scan('09000000-eeee-4000-8000-000000000001', 'gate', 'X', 'gate-1') $$,
  'P0001', 'EVENT_PHASE', 'no scanning before Event Day');

-- ---- Event Day: help desk ------------------------------------------------------------
select tests.login('09000000-0000-4000-8000-0000000000c0', true);
select tests.phase('event_day');

select tests.login('09000000-0000-4000-8000-00000000000c');
select throws_ok($$ select public.request_add_on_change((tests.reg('09000000-0000-4000-8000-00000000000c')).id, 'meals',
                    '09000000-aaaa-4000-8000-000000000002') $$,
  'P0001', 'EVENT_PHASE', 'attendees cannot change anything on Event Day');

select tests.login('09000000-0000-4000-8000-0000000000f0', true);
select throws_ok($$ select * from public.help_desk_find('09000000-eeee-4000-8000-000000000001', 'REG-0001') $$,
  '42501', 'FORBIDDEN', 'check-in staff do not get the help desk');

select tests.login('09000000-0000-4000-8000-0000000000c0', true);
select is((select full_name from public.help_desk_find('09000000-eeee-4000-8000-000000000001', 'reg-1')),
  'Late Payer', 'find by REG number');
select is((public.help_desk_take_payment((tests.reg('09000000-0000-4000-8000-00000000000a')).id,
           'desk/09000000-eeee-4000-8000-000000000001/late.jpg', 'Paid cash')).status,
  'confirmed'::public.registration_status, 'late payment at the desk confirms an expired hold');
reset role;
select is((select method::text from public.payments where registration_id = (tests.reg('09000000-0000-4000-8000-00000000000a')).id),
  'help_desk', '... recorded as a help-desk payment');

select tests.login('09000000-0000-4000-8000-0000000000c0', true);
select throws_ok($$ select public.help_desk_walk_in('09000000-eeee-4000-8000-000000000001', tests.d(), '{}',
                    '09000000-aaaa-4000-8000-000000000001') $$,
  'P0001', 'WALK_INS_NOT_ALLOWED', 'walk-ins only when the event allows them');

reset role;
update public.events set allow_walk_ins = true where id = '09000000-eeee-4000-8000-000000000001';
select tests.login('09000000-0000-4000-8000-0000000000c0', true);
select is((select status::text || ' ' || is_walk_in || ' ' || (user_id is null)
           from public.help_desk_walk_in('09000000-eeee-4000-8000-000000000001',
                  tests.d() || '{"full_name": "Walk In"}', '{}', '09000000-aaaa-4000-8000-000000000001',
                  false, null, 'desk/09000000-eeee-4000-8000-000000000001/walkin.jpg')),
  'confirmed true true', 'walk-in: confirmed at once, no account');
select is((select p.method::text || ' ' || p.amount_due from public.payments p join public.registrations r on r.id = p.registration_id
           where r.full_name = 'Walk In'), 'help_desk 100.00', 'walk-in paid at the desk');

select is((public.help_desk_log_case('09000000-eeee-4000-8000-000000000001', 'badge_reprint',
           (tests.reg('09000000-0000-4000-8000-00000000000b')).id, 'Badge lost', false)).status,
  'open'::public.help_desk_status, 'other cases are logged');
select is((public.event_day_overview('09000000-eeee-4000-8000-000000000001')) ->> 'help_desk_open', '1',
  'live view counts open help-desk cases');
select is((public.help_desk_resolve_case((select id from public.help_desk_cases where kind = 'badge_reprint'), 'Reprinted')).status,
  'resolved'::public.help_desk_status, 'cases are resolved');

-- ---- Event Day: scanners and live view ------------------------------------------------
select tests.login('09000000-0000-4000-8000-0000000000f0', true);
select public.scanner_heartbeat('09000000-eeee-4000-8000-000000000001', 'gate-1', 'gate', 3);
select is((public.scan('09000000-eeee-4000-8000-000000000001', 'gate',
           (tests.reg('09000000-0000-4000-8000-00000000000a')).ticket_token, 'gate-1')) ->> 'result',
  'valid', 'the late payer''s new ticket scans');

select tests.login('09000000-0000-4000-8000-0000000000c0', true);
select is((select (o ->> 'confirmed') || ' ' || (o ->> 'checked_in') || ' ' || (o -> 'scanners' -> 0 ->> 'online')
           from public.event_day_overview('09000000-eeee-4000-8000-000000000001') o),
  '4 1 true', 'live view: confirmed, checked in, scanner online');

-- ---- wrapped up -------------------------------------------------------------------
select tests.phase('wrapped_up');
select tests.login('09000000-0000-4000-8000-0000000000f0', true);
select throws_ok($$ select public.scan('09000000-eeee-4000-8000-000000000001', 'gate', 'X', 'gate-1') $$,
  'P0001', 'EVENT_PHASE', 'no scanning after wrap-up');
select is((public.sync_scans('09000000-eeee-4000-8000-000000000001', jsonb_build_array(jsonb_build_object(
           'id', '09000000-5ca0-4000-8000-000000000001', 'kind', 'gate',
           'token', (tests.reg('09000000-0000-4000-8000-00000000000b')).ticket_token,
           'scanned_at', now() - interval '1 hour', 'scanner_id', 'gate-2')))) ->> 'applied',
  '1', 'late offline scans can still be synced back');

reset role;
select is((select count(*)::int from public.audit_log
           where event_id = '09000000-eeee-4000-8000-000000000001' and details ? 'phase'),
  7, 'every phase change is in the audit log');

select * from finish();
rollback;
