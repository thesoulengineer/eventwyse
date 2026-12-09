-- 3. Payments: PoP submit -> reject (time left restored, not reset) -> resubmit
--    -> accept -> ticket; add-on changes (upgrade, move down, remove, closing
--    date); review queue.
--
-- now() is fixed inside a transaction, so elapsed time is simulated by moving
-- due_at back as postgres.
begin;
create extension if not exists pgtap with schema extensions;
select plan(32);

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
-- Read as postgres so the caller's RLS does not hide rows.
create function tests.reg() returns public.registrations language sql security definer as $$
  select * from public.registrations where user_id = '03000000-0000-4000-8000-000000000001' $$;
create function tests.open_payment(p_kind public.payment_kind default null) returns public.payments language sql security definer as $$
  select * from public.payments where registration_id = (tests.reg()).id
    and status in ('awaiting_payment', 'pop_submitted') and (p_kind is null or kind = p_kind) $$;
create function tests.pending_proof() returns uuid language sql security definer as $$
  select pr.id from public.proofs pr join public.payments p on p.id = pr.payment_id
  where p.registration_id = (tests.reg()).id and pr.status = 'submitted' $$;
create function tests.upload(p_file text) returns text language sql security definer as $$
  insert into storage.objects (bucket_id, name, owner)
  values ('pop', (tests.reg()).event_id || '/' || (tests.reg()).id || '/' || p_file, (tests.reg()).user_id)
  returning name $$;
create function tests.path(p_file text) returns text language sql security definer as $$
  select (tests.reg()).event_id || '/' || (tests.reg()).id || '/' || p_file $$;
grant execute on all functions in schema tests to anon, authenticated;
-- ---------------------------------------------------------------------------

select tests.new_user('03000000-0000-4000-8000-000000000001', 'Paying Attendee');
select tests.new_user('03000000-0000-4000-8000-000000000002', 'Assigned Org', 'organiser');
select tests.new_user('03000000-0000-4000-8000-000000000003', 'Other Org', 'organiser');

insert into public.events (id, title, slug, starts_at, capacity, price, time_to_pay_hours, phase,
                           add_ons_close_at, transport_enabled, bus_price) values
  ('03000000-eeee-4000-8000-000000000001', 'Paid camp', 'pay-test', now() + interval '14 days', 5, 350, 48,
   'registration_open', now() + interval '7 days', true, 120);
insert into public.event_staff values ('03000000-eeee-4000-8000-000000000001', '03000000-0000-4000-8000-000000000002');
insert into public.meal_packages (id, event_id, name, price) values
  ('03000000-aaaa-4000-8000-000000000001', '03000000-eeee-4000-8000-000000000001', 'Full board', 420),
  ('03000000-aaaa-4000-8000-000000000002', '03000000-eeee-4000-8000-000000000001', '1 meal a day', 150),
  ('03000000-aaaa-4000-8000-000000000003', '03000000-eeee-4000-8000-000000000001', 'No meals', 0);

select tests.login('03000000-0000-4000-8000-000000000001');
select public.hold_seat('03000000-eeee-4000-8000-000000000001', tests.d(), '{}', '03000000-aaaa-4000-8000-000000000002');

-- 10 hours pass: 38 hours remain.
reset role;
update public.payments set due_at = now() + interval '38 hours' where id = (tests.open_payment()).id;
select tests.upload('receipt-1.pdf');
select tests.upload('receipt-2.pdf');

-- ---- submit -----------------------------------------------------------------
select tests.login('03000000-0000-4000-8000-000000000001');
select throws_ok($$ select public.submit_pop((tests.open_payment()).id, 'elsewhere/receipt.pdf') $$,
  'P0001', 'INVALID_STORAGE_PATH', 'path outside the registration folder is rejected');
select throws_ok($$ select public.submit_pop((tests.open_payment()).id, tests.path('missing.pdf')) $$,
  'P0001', 'FILE_NOT_FOUND', 'the file must be uploaded first');
select throws_ok($$ select public.request_add_on_change((tests.reg()).id, 'bus', null, true) $$,
  'P0001', 'INVALID_STATUS', 'add-ons can only change once the registration is confirmed');
select lives_ok($$ select public.submit_pop((tests.open_payment()).id, tests.path('receipt-1.pdf')) $$, 'proof submitted');
select is((tests.reg()).status, 'pop_submitted'::public.registration_status, 'registration -> pop_submitted');
select is((tests.open_payment()).remaining_seconds_at_submit, 38 * 3600, 'time left captured at submit');

-- ---- review queue ------------------------------------------------------------
select tests.login('03000000-0000-4000-8000-000000000002', true);
select is((select kind::text || ' ' || reference || ' ' || amount_due from public.pop_review_queue),
  'registration REG-0001 500.00', 'review queue shows kind, reference and amount');

-- ---- reject ------------------------------------------------------------------
select tests.login('03000000-0000-4000-8000-000000000003', true);
select throws_ok($$ select public.review_pop(tests.pending_proof(), false, 'no') $$,
  '42501', 'FORBIDDEN', 'unassigned organiser cannot review');
select tests.login('03000000-0000-4000-8000-000000000002', false);
select throws_ok($$ select public.review_pop(tests.pending_proof(), false, 'no') $$,
  '42501', 'FORBIDDEN', 'assigned organiser without MFA cannot review');

select tests.login('03000000-0000-4000-8000-000000000002', true);
select throws_ok($$ select public.review_pop(tests.pending_proof(), false, '  ') $$,
  'P0001', 'REASON_REQUIRED', 'rejection needs a reason');
select lives_ok($$ select public.review_pop(tests.pending_proof(), false, 'Amount does not match') $$, 'organiser rejects');
select is((tests.reg()).status, 'awaiting_payment'::public.registration_status, 'registration back to awaiting_payment');
select is((tests.open_payment()).due_at, now() + interval '38 hours', 'deadline = the 38h that were left, not a fresh 48h');

reset role;
select is((select variables ->> 'reason' from public.message_queue
           where registration_id = (tests.reg()).id and template_key = 'pop_rejected'),
  'Amount does not match', 'pop_rejected email queued with the reason');

-- ---- resubmit and accept ----------------------------------------------------
select tests.login('03000000-0000-4000-8000-000000000001');
select lives_ok($$ select public.submit_pop((tests.open_payment()).id, tests.path('receipt-2.pdf')) $$, 'proof resubmitted');

select tests.login('03000000-0000-4000-8000-000000000002', true);
select is((public.review_pop(tests.pending_proof(), true, null)).method, 'bank_transfer'::public.payment_method, 'organiser accepts');
select is((tests.reg()).status, 'confirmed'::public.registration_status, 'registration confirmed');
select isnt((tests.reg()).ticket_token, null, 'ticket token issued');

reset role;
select is((select array_agg(pr.status::text order by pr.uploaded_at, pr.status) from public.proofs pr
           join public.payments p on p.id = pr.payment_id where p.registration_id = (tests.reg()).id),
  array['accepted', 'rejected'], 'both proofs kept');

-- ---- add-on changes ----------------------------------------------------------
select tests.login('03000000-0000-4000-8000-000000000001');
select is((public.request_add_on_change((tests.reg()).id, 'meals', '03000000-aaaa-4000-8000-000000000001')) ->> 'amount_due',
  '270.00', 'meal upgrade costs the difference (420 - 150)');
select is((tests.open_payment('meals')).reference, 'REG-0001-M', 'meal change reference has the -M suffix');
select throws_ok($$ select public.request_add_on_change((tests.reg()).id, 'meals', '03000000-aaaa-4000-8000-000000000003') $$,
  'P0001', 'PAYMENT_PENDING', 'one open change per add-on');
select is((public.request_add_on_change((tests.reg()).id, 'bus', null, true)) ->> 'reference',
  'REG-0001-B', 'a bus change can be open at the same time (-B)');
select is((tests.reg()).meal_package_id, '03000000-aaaa-4000-8000-000000000002'::uuid,
  'current package stays booked while the upgrade is open');

reset role;
select tests.upload('upgrade.pdf');
select tests.login('03000000-0000-4000-8000-000000000001');
select public.submit_pop((tests.open_payment('meals')).id, tests.path('upgrade.pdf'));
select is((tests.reg()).status, 'confirmed'::public.registration_status, 'an add-on proof does not change the registration status');

select tests.login('03000000-0000-4000-8000-000000000002', true);
select is((select kind::text from public.pop_review_queue), 'meals', 'queue marks the add-on payment');
select public.review_pop(tests.pending_proof(), true, null);
select is((tests.reg()).meal_package_id::text || ' ' || (tests.reg()).meals_paid,
  '03000000-aaaa-4000-8000-000000000001 420.00', 'accepted upgrade switches the package; 420 paid for meals');

-- Moving down: applied at once, nothing refunded; moving back up is then free.
select tests.login('03000000-0000-4000-8000-000000000001');
select is((public.request_add_on_change((tests.reg()).id, 'meals', '03000000-aaaa-4000-8000-000000000003')) ->> 'applied',
  'true', 'moving down applies at once');
select is((tests.reg()).meals_paid, 420.00::numeric, 'nothing is refunded (credit stays)');
select is((public.request_add_on_change((tests.reg()).id, 'meals', '03000000-aaaa-4000-8000-000000000001')) ->> 'amount_due',
  '0', 'moving back up to what was already paid costs nothing');
select throws_ok($$ select public.request_add_on_change((tests.reg()).id, 'meals', '03000000-aaaa-4000-8000-000000000001') $$,
  'P0001', 'NO_CHANGE', 'choosing the current option is not a change');

-- Add-ons close.
reset role;
update public.events set add_ons_close_at = now() - interval '1 minute' where id = '03000000-eeee-4000-8000-000000000001';
select tests.login('03000000-0000-4000-8000-000000000001');
select throws_ok($$ select public.request_add_on_change((tests.reg()).id, 'meals', '03000000-aaaa-4000-8000-000000000002') $$,
  'P0001', 'ADD_ONS_CLOSED', 'no add-on changes after add_ons_close_at');

select * from finish();
rollback;
