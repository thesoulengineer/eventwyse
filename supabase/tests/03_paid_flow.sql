-- 3. Full paid flow: register -> PoP -> reject -> deadline = remaining time
--    (not reset) -> resubmit -> approve -> ticket exists.
--
-- now() is fixed inside a transaction, so elapsed time is simulated by moving
-- payment_deadline back as postgres (10 hours "pass" before the first upload).
begin;
create extension if not exists pgtap with schema extensions;
select plan(18);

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
-- The registration under test (read as postgres).
create function tests.reg() returns public.registrations language sql security definer as $$
  select * from public.registrations
  where event_id = '33333333-eeee-4000-8000-000000000001'
    and user_id = '33333333-0000-4000-8000-000000000001' $$;
-- The proof currently awaiting review (read as postgres, so callers' RLS doesn't hide it).
create function tests.pending_proof() returns uuid language sql security definer as $$
  select id from public.payment_proofs where registration_id = (tests.reg()).id and decision is null $$;
grant execute on all functions in schema tests to anon, authenticated;
-- ---------------------------------------------------------------------------

select tests.new_user('33333333-0000-4000-8000-000000000001', 'Paying Attendee', '74300001');
select tests.new_user('33333333-0000-4000-8000-000000000002', 'Assigned Org',    '74300002');
select tests.new_user('33333333-0000-4000-8000-000000000003', 'Other Org',       '74300003');
update public.profiles set role = 'organiser'
  where id in ('33333333-0000-4000-8000-000000000002', '33333333-0000-4000-8000-000000000003');

insert into public.events (id, title, slug, starts_at, capacity, price, payment_window_hours, status) values
  ('33333333-eeee-4000-8000-000000000001', 'Paid', 'paid-flow-test', now() + interval '14 days', 5, 250, 48, 'open');
insert into public.event_organisers (event_id, profile_id) values
  ('33333333-eeee-4000-8000-000000000001', '33333333-0000-4000-8000-000000000002');

-- register ------------------------------------------------------------------
select tests.login('33333333-0000-4000-8000-000000000001');
select lives_ok($$ select public.register('33333333-eeee-4000-8000-000000000001') $$, 'attendee registers');
select is((tests.reg()).status, 'awaiting_payment'::public.registration_status, 'paid event -> awaiting_payment');
select is((tests.reg()).payment_deadline, now() + interval '48 hours', 'deadline = now + payment_window_hours');

-- 10 hours pass; 38 hours remain.
reset role;
update public.registrations set payment_deadline = now() + interval '38 hours'
  where id = (tests.reg()).id;
insert into storage.objects (bucket_id, name, owner)
select 'pop', r.event_id || '/' || r.id || '/receipt-1.pdf', r.user_id from public.registrations r where r.id = (tests.reg()).id;
insert into storage.objects (bucket_id, name, owner)
select 'pop', r.event_id || '/' || r.id || '/receipt-2.pdf', r.user_id from public.registrations r where r.id = (tests.reg()).id;

-- submit PoP ----------------------------------------------------------------
select tests.login('33333333-0000-4000-8000-000000000001');
select throws_ok($$ select public.submit_pop((tests.reg()).id, 'somewhere-else/receipt.pdf') $$,
  'P0001', 'INVALID_STORAGE_PATH', 'path outside {event_id}/{registration_id}/ is rejected');

select lives_ok($$ select public.submit_pop((tests.reg()).id,
                    (tests.reg()).event_id || '/' || (tests.reg()).id || '/receipt-1.pdf') $$,
  'attendee submits proof of payment');
select is((tests.reg()).status, 'pop_submitted'::public.registration_status, 'status -> pop_submitted');
select is((tests.reg()).remaining_seconds_at_submit, 38 * 3600, 'remaining seconds captured at submit');

-- reject --------------------------------------------------------------------
select tests.login('33333333-0000-4000-8000-000000000003');
select throws_ok($$ select public.review_pop(tests.pending_proof(), false, 'nope') $$,
  '42501', 'FORBIDDEN', 'unassigned organiser cannot review');

select tests.login('33333333-0000-4000-8000-000000000002');
select throws_ok($$ select public.review_pop(tests.pending_proof(), false, '  ') $$,
  'P0001', 'REASON_REQUIRED', 'rejection needs a reason');

select lives_ok($$ select public.review_pop(tests.pending_proof(), false, 'Amount does not match') $$,
  'assigned organiser rejects');
select is((tests.reg()).status, 'awaiting_payment'::public.registration_status, 'reject -> awaiting_payment');
select is((tests.reg()).payment_deadline, now() + interval '38 hours',
  'deadline restored to the 38h that were left (not reset to 48h)');

-- resubmit ------------------------------------------------------------------
select tests.login('33333333-0000-4000-8000-000000000001');
select lives_ok($$ select public.submit_pop((tests.reg()).id,
                    (tests.reg()).event_id || '/' || (tests.reg()).id || '/receipt-2.pdf') $$,
  'attendee resubmits');

-- approve -------------------------------------------------------------------
select tests.login('33333333-0000-4000-8000-000000000002');
select is((public.review_pop(tests.pending_proof(), true, null)).status,
  'confirmed'::public.registration_status, 'approve -> confirmed');

select tests.login('33333333-0000-4000-8000-000000000001');
select is((select count(*)::int from public.tickets where registration_id = (tests.reg()).id), 1,
  'attendee can see their ticket');

reset role;
select is((select array_agg(decision::text order by submitted_at, decision) from public.payment_proofs
           where registration_id = (tests.reg()).id),
  array['approved', 'rejected'], 'both proofs kept with their decisions');
select is((select array_agg(to_status::text order by created_at, id) from public.registration_events
           where registration_id = (tests.reg()).id)::text[] @> array['awaiting_payment', 'pop_submitted', 'confirmed'],
  true, 'history recorded');
select is((select count(*)::int from public.registration_events where registration_id = (tests.reg()).id), 5,
  'five transitions logged (register, submit, reject, submit, approve)');

select * from finish();
rollback;
