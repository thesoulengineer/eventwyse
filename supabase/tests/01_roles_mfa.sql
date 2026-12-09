-- 1. Roles, MFA requirement, role changes, staff assignment.
begin;
create extension if not exists pgtap with schema extensions;
select plan(16);

-- ---- helpers (rolled back with the transaction) ---------------------------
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
grant execute on all functions in schema tests to anon, authenticated;
-- ---------------------------------------------------------------------------

select tests.new_user('01000000-0000-4000-8000-000000000001', 'Super', 'super_admin');
select tests.new_user('01000000-0000-4000-8000-000000000002', 'Org Assigned', 'organiser');
select tests.new_user('01000000-0000-4000-8000-000000000003', 'Org Other', 'organiser');
select tests.new_user('01000000-0000-4000-8000-000000000004', 'Gate', 'checkin');
select tests.new_user('01000000-0000-4000-8000-000000000005', 'Attendee');

insert into public.events (id, title, slug, starts_at, capacity, phase) values
  ('01000000-eeee-4000-8000-000000000001', 'Roles', 'roles-test', now() + interval '7 days', 10, 'registration_open');
insert into public.event_staff (event_id, profile_id) values
  ('01000000-eeee-4000-8000-000000000001', '01000000-0000-4000-8000-000000000002'),
  ('01000000-eeee-4000-8000-000000000001', '01000000-0000-4000-8000-000000000004');

-- Super admin without MFA is treated as an attendee.
select tests.login('01000000-0000-4000-8000-000000000001', false);
select is(public.is_super_admin(), false, 'super admin without MFA has no admin rights');
select throws_ok($$ insert into public.events (title, slug, starts_at, capacity) values ('X', 'x-no-mfa', now() + interval '1 day', 5) $$,
  '42501', null, 'creating an event needs MFA');

select tests.login('01000000-0000-4000-8000-000000000001', true);
select lives_ok($$ insert into public.events (title, slug, starts_at, capacity) values ('X', 'x-mfa', now() + interval '1 day', 5) $$,
  'super admin with MFA creates an event');

-- Organisers and check-in staff.
select tests.login('01000000-0000-4000-8000-000000000002', true);
select is(public.can_manage_event('01000000-eeee-4000-8000-000000000001'), true, 'assigned organiser can manage');
update public.events set capacity = 99 where id = '01000000-eeee-4000-8000-000000000001';
select is((select capacity from public.events where id = '01000000-eeee-4000-8000-000000000001'), 10,
  'organiser cannot edit event settings (update matches no rows)');

select tests.login('01000000-0000-4000-8000-000000000002', false);
select is(public.can_manage_event('01000000-eeee-4000-8000-000000000001'), false, 'organiser without MFA cannot manage');

select tests.login('01000000-0000-4000-8000-000000000003', true);
select is(public.can_manage_event('01000000-eeee-4000-8000-000000000001'), false, 'unassigned organiser cannot manage');

select tests.login('01000000-0000-4000-8000-000000000004', true);
select is(public.can_manage_event('01000000-eeee-4000-8000-000000000001'), false, 'check-in staff cannot manage');
select is(public.can_scan_event('01000000-eeee-4000-8000-000000000001'), true, 'check-in staff can scan');

-- Attendees cannot touch roles.
select tests.login('01000000-0000-4000-8000-000000000005');
select throws_ok($$ update public.profiles set staff_role = 'super_admin' where id = '01000000-0000-4000-8000-000000000005' $$,
  '42501', null, 'attendee cannot set their own role');
select throws_ok($$ select public.set_staff_role('01000000-0000-4000-8000-000000000005', 'super_admin') $$,
  '42501', 'FORBIDDEN', 'attendee cannot call set_staff_role');

-- Super admin manages roles.
select tests.login('01000000-0000-4000-8000-000000000001', true);
select throws_ok($$ select public.set_staff_role('01000000-0000-4000-8000-000000000001', 'organiser') $$,
  'P0001', 'CANNOT_DEMOTE_SELF', 'super admin cannot demote themselves');
select throws_ok($$ insert into public.event_staff (event_id, profile_id)
                   values ('01000000-eeee-4000-8000-000000000001', '01000000-0000-4000-8000-000000000005') $$,
  '42501', null, 'only staff can be assigned to an event');
select lives_ok($$ select public.set_staff_role('01000000-0000-4000-8000-000000000002', null) $$,
  'super admin removes an organiser');

reset role;
select is((select count(*)::int from public.event_staff where profile_id = '01000000-0000-4000-8000-000000000002'), 0,
  'removing the role removes event assignments');
select is((select details from public.audit_log where action = 'staff.role_changed'
           and target_id = '01000000-0000-4000-8000-000000000002'),
  '{"new": null, "old": "organiser"}'::jsonb, 'role change is audited with old and new value');

select * from finish();
rollback;
