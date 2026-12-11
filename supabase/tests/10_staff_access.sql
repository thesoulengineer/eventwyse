-- 10. Slice 1: stations, invites, authenticator resets, admin summaries, staff directory.
begin;
create extension if not exists pgtap with schema extensions;
select plan(40);

-- ---- helpers (rolled back with the transaction) ---------------------------
create schema tests;
grant usage on schema tests to anon, authenticated;
create function tests.new_user(p_id uuid, p_name text, p_staff public.staff_role default null, p_email text default null)
returns uuid language plpgsql as $$
begin
  insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data, email_confirmed_at)
  values (p_id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
          coalesce(p_email, p_id || '@test.local'), jsonb_build_object('full_name', p_name), now());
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
-- staff_invites has no client grants; tests read it as the owner.
create function tests.invites(p_email text, p_open_only boolean)
returns setof public.staff_invites language sql security definer set search_path = '' as $$
  select * from public.staff_invites
  where email = p_email and (not p_open_only or revoked_at is null) order by created_at desc;
$$;
grant execute on all functions in schema tests to anon, authenticated;
-- ---------------------------------------------------------------------------

select tests.new_user('10000000-0000-4000-8000-000000000001', 'Kat Admin', 'super_admin');
select tests.new_user('10000000-0000-4000-8000-000000000002', 'Olo Organiser', 'organiser');
select tests.new_user('10000000-0000-4000-8000-000000000003', 'Gabi Gate', 'checkin');
select tests.new_user('10000000-0000-4000-8000-000000000004', 'Ati Attendee', null, 'ati@example.test');

insert into public.events (id, title, slug, starts_at, capacity, phase) values
  ('10000000-eeee-4000-8000-000000000001', 'Camp', 'camp-10', now() + interval '30 days', 100, 'registration_open'),
  ('10000000-eeee-4000-8000-000000000002', 'Fun Day', 'fun-day-10', now() + interval '60 days', 50, 'draft'),
  ('10000000-eeee-4000-8000-000000000003', 'Retreat', 'retreat-10', now() + interval '90 days', 40, 'draft');
insert into public.buses (id, event_id, name, rows, seats_left, seats_right) values
  ('10000000-bbbb-4000-8000-000000000001', '10000000-eeee-4000-8000-000000000001', 'Bus 1', 10, 2, 2),
  ('10000000-bbbb-4000-8000-000000000002', '10000000-eeee-4000-8000-000000000002', 'Bus A', 10, 2, 2);

-- ---- set_event_staff -------------------------------------------------------
select tests.login('10000000-0000-4000-8000-000000000002');
select throws_ok($$ select public.set_event_staff('10000000-0000-4000-8000-000000000003',
  array['10000000-eeee-4000-8000-000000000001']::uuid[], array['gate']) $$,
  '42501', 'FORBIDDEN', 'organisers cannot change assignments');

select tests.login('10000000-0000-4000-8000-000000000001', false);
select throws_ok($$ select public.set_event_staff('10000000-0000-4000-8000-000000000003',
  array['10000000-eeee-4000-8000-000000000001']::uuid[], array['gate']) $$,
  '42501', 'FORBIDDEN', 'super admin without MFA cannot change assignments');

select tests.login('10000000-0000-4000-8000-000000000001');
select throws_ok($$ select public.set_event_staff('10000000-0000-4000-8000-000000000003', '{}'::uuid[], array['gate']) $$,
  '22023', 'EVENT_REQUIRED', 'an event is required');
select throws_ok($$ select public.set_event_staff('10000000-0000-4000-8000-000000000003',
  array['10000000-eeee-4000-8000-000000000001']::uuid[], '{}') $$,
  '22023', 'STATION_REQUIRED', 'volunteers need a station');
select throws_ok($$ select public.set_event_staff('10000000-0000-4000-8000-000000000003',
  array['10000000-eeee-4000-8000-000000000001']::uuid[], array['kitchen']) $$,
  '22023', 'INVALID_STATION', 'unknown stations are refused');
select throws_ok($$ select public.set_event_staff('10000000-0000-4000-8000-000000000003',
  array['10000000-eeee-4000-8000-000000000001']::uuid[], array['board:10000000-bbbb-4000-8000-000000000002']) $$,
  '22023', 'INVALID_STATION', 'a bus from another event is refused');
select throws_ok($$ select public.set_event_staff('10000000-0000-4000-8000-000000000004',
  array['10000000-eeee-4000-8000-000000000001']::uuid[], array['gate']) $$,
  '22023', 'NOT_STAFF', 'attendees cannot be assigned');

select lives_ok($$ select public.set_event_staff('10000000-0000-4000-8000-000000000003',
  array['10000000-eeee-4000-8000-000000000001', '10000000-eeee-4000-8000-000000000002']::uuid[],
  array['gate', 'board:10000000-bbbb-4000-8000-000000000001']) $$,
  'super admin assigns a volunteer to two events');
select is((select stations from public.event_staff
           where profile_id = '10000000-0000-4000-8000-000000000003' and event_id = '10000000-eeee-4000-8000-000000000001'),
  array['gate', 'board:10000000-bbbb-4000-8000-000000000001'], 'a bus station stays on its own event');
select is((select stations from public.event_staff
           where profile_id = '10000000-0000-4000-8000-000000000003' and event_id = '10000000-eeee-4000-8000-000000000002'),
  array['gate'], 'and is left off the other event');

select lives_ok($$ select public.set_event_staff('10000000-0000-4000-8000-000000000003',
  array['10000000-eeee-4000-8000-000000000001']::uuid[], array['meal']) $$,
  'assignments are replaced');
select is((select count(*)::int from public.event_staff where profile_id = '10000000-0000-4000-8000-000000000003'), 1,
  'the dropped event is unassigned');
select is((select count(*)::int from public.audit_log
           where action = 'staff.stations_changed' and target_id = '10000000-0000-4000-8000-000000000003'), 1,
  'the station change is audited');
select is((select count(*)::int from public.audit_log
           where action = 'staff.unassigned' and target_id = '10000000-0000-4000-8000-000000000003'), 1,
  'the unassignment is audited');

select lives_ok($$ select public.set_event_staff('10000000-0000-4000-8000-000000000002',
  array['10000000-eeee-4000-8000-000000000001']::uuid[], array['gate']) $$,
  'organisers are assigned without stations');
select is((select stations from public.event_staff where profile_id = '10000000-0000-4000-8000-000000000002'),
  '{}'::text[], 'organiser stations are ignored');

-- ---- invites ---------------------------------------------------------------
select throws_ok($$ select * from public.create_staff_invite('10000000-0000-4000-8000-000000000002@test.local', 'organiser',
  array['10000000-eeee-4000-8000-000000000001']::uuid[]) $$,
  '23505', 'ALREADY_STAFF', 'existing staff cannot be invited');
select throws_ok($$ select * from public.create_staff_invite('new@example.test', 'organiser', '{}'::uuid[]) $$,
  '22023', 'EVENT_REQUIRED', 'organiser invites need an event');
select throws_ok($$ select * from public.create_staff_invite('new@example.test', 'checkin',
  array['10000000-eeee-4000-8000-000000000001']::uuid[], '{}') $$,
  '22023', 'STATION_REQUIRED', 'volunteer invites need a station');
select throws_ok($$ select * from public.create_staff_invite('not-an-email', 'organiser',
  array['10000000-eeee-4000-8000-000000000001']::uuid[]) $$,
  '22023', 'INVALID_EMAIL', 'bad emails are refused');

select is((select has_account from public.create_staff_invite(' ATI@example.test ', 'organiser',
  array['10000000-eeee-4000-8000-000000000002', '10000000-eeee-4000-8000-000000000003']::uuid[])),
  true, 'inviting an attendee reports the existing account');
select is((select count(*)::int from public.audit_log where action = 'staff.invited' and details ->> 'email' = 'ati@example.test'), 1,
  'the invite is audited with a normalised email');
select is((select length(token) from public.create_staff_invite('other@example.test', 'super_admin')), 48,
  'the invite returns a link secret');
select is((select has_account from public.create_staff_invite('fresh@example.test', 'checkin',
  array['10000000-eeee-4000-8000-000000000001']::uuid[], array['board:*'])),
  false, 'a new email has no account');

select is((select count(*)::int from public.staff_directory() where kind = 'invite'), 3, 'open invites are listed');
select is((select count(*)::int from public.staff_directory() where kind = 'person'
           and profile_id in ('10000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000002',
                              '10000000-0000-4000-8000-000000000003')), 3, 'staff are listed');

-- Re-inviting supersedes the open invite.
select lives_ok($$ select * from public.create_staff_invite('fresh@example.test', 'organiser',
  array['10000000-eeee-4000-8000-000000000001']::uuid[]) $$, 're-invite');
select is((select count(*)::int from tests.invites('fresh@example.test', true)), 1,
  'only the newest invite stays open');

-- Revoke.
select lives_ok($$ select public.revoke_staff_invite((select id from tests.invites('fresh@example.test', true))) $$, 'super admin revokes an invite');
select throws_ok($$ select public.revoke_staff_invite((select id from tests.invites('fresh@example.test', false) limit 1)) $$,
  'P0002', 'INVITE_INVALID', 'a revoked invite cannot be revoked again');

-- The attendee accepts without MFA (they set it up in the same flow).
select tests.login('10000000-0000-4000-8000-000000000004', false);
select is((select inviter_name from public.my_staff_invite()), 'Kat', 'the invitee sees who invited them');
select is((select event_titles from public.my_staff_invite()), array['Fun Day', 'Retreat'], 'and which events');
select is(public.accept_staff_invite(), 'organiser'::public.staff_role, 'accepting grants the role');
select is((select count(*)::int from public.event_staff where profile_id = '10000000-0000-4000-8000-000000000004'), 2,
  'and the event assignments');
select throws_ok($$ select public.accept_staff_invite() $$, 'P0002', 'INVITE_INVALID', 'an invite works once');

select tests.login('10000000-0000-4000-8000-000000000004', true);
select is((select array_agg(title order by starts_at) from public.admin_event_summaries()),
  array['Fun Day', 'Retreat'], 'an organiser sees only assigned events');
select tests.login('10000000-0000-4000-8000-000000000004', false);
select is((select count(*)::int from public.admin_event_summaries()), 0, 'no events load without MFA');

-- ---- authenticator reset ---------------------------------------------------
select tests.login('10000000-0000-4000-8000-000000000001');
select throws_ok($$ select public.log_authenticator_reset('10000000-0000-4000-8000-000000000001') $$,
  '42501', 'CANNOT_RESET_SELF', 'super admins cannot reset their own authenticator');
select lives_ok($$ select public.log_authenticator_reset('10000000-0000-4000-8000-000000000004') $$,
  'super admin resets an authenticator');
select is((select actor_id from public.audit_log where action = 'staff.mfa_reset' order by id desc limit 1),
  '10000000-0000-4000-8000-000000000001'::uuid, 'the reset is audited with the actor');

select * from finish();
rollback;
