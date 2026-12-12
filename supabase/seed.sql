-- Local development seed (v2). All users have password: password1234
--
--   admin@sedibeng.test      super_admin
--   organiser@sedibeng.test  organiser   (assigned to the youth camp, leaders retreat and choir draft)
--   gate@sedibeng.test       checkin     (assigned to the youth camp)
--   neo@example.test         attendee
--   kagiso@example.test      attendee
--
--   attendee01..40@example.test  attendees with registrations (slice 3)
--
-- Staff permissions need an MFA (aal2) session. admin@ and organiser@ have an
-- authenticator seeded with the secret below (see "Staff authenticators").

-- ---------------------------------------------------------------------------
-- Users (on_auth_user_created creates their profiles)
-- ---------------------------------------------------------------------------
insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, recovery_token, email_change_token_new, email_change
)
select
  '00000000-0000-0000-0000-000000000000', u.id, 'authenticated', 'authenticated', u.email,
  extensions.crypt('password1234', extensions.gen_salt('bf')), now(),
  '{"provider":"email","providers":["email"]}'::jsonb,
  jsonb_build_object('full_name', u.full_name),
  now(), now(), '', '', '', ''
from (values
  ('a0000000-0000-4000-8000-000000000001'::uuid, 'admin@sedibeng.test',     'Lesedi Admin'),
  ('a0000000-0000-4000-8000-000000000002'::uuid, 'organiser@sedibeng.test', 'Thato Organiser'),
  ('a0000000-0000-4000-8000-000000000005'::uuid, 'gate@sedibeng.test',      'Boitumelo Gate'),
  ('a0000000-0000-4000-8000-000000000003'::uuid, 'neo@example.test',        'Neo Attendee'),
  ('a0000000-0000-4000-8000-000000000004'::uuid, 'kagiso@example.test',     'Kagiso Attendee')
) as u(id, email, full_name);

insert into auth.identities (id, user_id, provider_id, provider, identity_data, last_sign_in_at, created_at, updated_at)
select gen_random_uuid(), u.id, u.id::text, 'email',
       jsonb_build_object('sub', u.id::text, 'email', u.email, 'email_verified', true),
       now(), now(), now()
from auth.users u
where u.email like '%@sedibeng.test' or u.email like '%@example.test';

update public.profiles set staff_role = 'super_admin' where id = 'a0000000-0000-4000-8000-000000000001';
update public.profiles set staff_role = 'organiser'   where id = 'a0000000-0000-4000-8000-000000000002';
update public.profiles set staff_role = 'checkin'     where id = 'a0000000-0000-4000-8000-000000000005';

-- Pre-fill values, as if they had registered before.
update public.profiles
set whatsapp = '72 111 111', date_of_birth = '2000-01-05', gender = 'female', home_church = 'Gaborone Central'
where id = 'a0000000-0000-4000-8000-000000000003';

-- ---------------------------------------------------------------------------
-- Events (times are Africa/Gaborone, UTC+2)
-- ---------------------------------------------------------------------------
insert into public.events (
  id, title, slug, description, venue, starts_at, ends_at, capacity, price,
  requires_approval, time_to_pay_hours, transport_enabled, phase,
  registration_closes_at, add_ons_close_at, created_by, bus_price, allow_walk_ins
) values
  ('e0000000-0000-4000-8000-000000000001', 'Open Studio Evening', 'open-studio-evening',
   'A free evening. No approval, no meals, no transport.', 'Sedibeng Studios, Gaborone',
   '2027-01-15 18:00+02', '2027-01-15 21:00+02', 100, 0,
   false, 48, false, 'registration_open', null, null, 'a0000000-0000-4000-8000-000000000001', 0, false),

  ('e0000000-0000-4000-8000-000000000002', 'Youth Camp Weekend', 'youth-camp-weekend',
   'Paid weekend camp with meals, bus and accommodation add-ons.', 'Kanye Campsite',
   '2027-02-05 16:00+02', '2027-02-07 15:00+02', 120, 350.00,
   false, 48, true, 'registration_open', '2027-01-22 23:59+02', '2027-01-29 23:59+02',
   'a0000000-0000-4000-8000-000000000001', 120.00, true),

  ('e0000000-0000-4000-8000-000000000003', 'Leaders Retreat', 'leaders-retreat',
   'Free, but every registration is approved by an organiser.', 'Mokolodi',
   '2027-03-12 09:00+02', '2027-03-12 17:00+02', 30, 0,
   true, 48, false, 'registration_open', null, null, 'a0000000-0000-4000-8000-000000000001', 0, false);

-- Paid events need bank details before they can be published.
update public.events set bank_name = 'First National Bank Botswana', bank_account = '62000000001'
where id = 'e0000000-0000-4000-8000-000000000002';

-- A draft, still being set up: the organiser can edit it but not publish it.
insert into public.events (
  id, title, slug, description, venue, starts_at, ends_at, capacity, price,
  requires_approval, time_to_pay_hours, transport_enabled, phase, created_by
) values
  ('e0000000-0000-4000-8000-000000000004', 'Winter Choir Workshop', 'winter-choir-workshop',
   'Draft event for setup screens.', 'Sedibeng Studios, Gaborone',
   '2027-06-19 09:00+02', '2027-06-19 16:00+02', 60, 150.00,
   false, 48, false, 'draft', 'a0000000-0000-4000-8000-000000000001');

-- Home churches attendees pick from ("Not listed" is handled by the form).
insert into public.churches (name) values
  ('Gaborone Central'), ('Gaborone West'), ('Broadhurst'), ('Kanye'), ('Mogoditshane'), ('Tlokweng');

-- The gate volunteer scans at the gate only (slice 5 enforces stations).
insert into public.event_staff (event_id, profile_id, stations) values
  ('e0000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000002', '{}'),
  ('e0000000-0000-4000-8000-000000000004', 'a0000000-0000-4000-8000-000000000002', '{}'),
  ('e0000000-0000-4000-8000-000000000003', 'a0000000-0000-4000-8000-000000000002', '{}'),
  ('e0000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000005', '{gate}');

-- ---------------------------------------------------------------------------
-- Youth camp: questions
-- ---------------------------------------------------------------------------
insert into public.event_questions (id, event_id, label, help_text, type, options, required, sort_order, is_dietary) values
  ('c0000000-0000-4000-8000-000000000001', 'e0000000-0000-4000-8000-000000000002',
   'Emergency contact (name and phone)', null, 'short_text', null, true, 1, false),
  ('c0000000-0000-4000-8000-000000000002', 'e0000000-0000-4000-8000-000000000002',
   'Dietary needs', null, 'single_choice', '["None", "Vegetarian", "Vegan", "Halal", "Gluten-free"]', true, 2, true),
  ('c0000000-0000-4000-8000-000000000003', 'e0000000-0000-4000-8000-000000000002',
   'Do you have any allergies?', null, 'yes_no', null, true, 3, false);

-- Only shown when the allergies answer is yes.
insert into public.event_questions (id, event_id, label, type, required, sort_order, show_if) values
  ('c0000000-0000-4000-8000-000000000004', 'e0000000-0000-4000-8000-000000000002',
   'Which allergies?', 'short_text', true, 4,
   '{"question_id": "c0000000-0000-4000-8000-000000000003", "equals": true}');

-- ---------------------------------------------------------------------------
-- Youth camp: meals (Friday supper to Sunday lunch, 6 meals)
-- ---------------------------------------------------------------------------
insert into public.meal_slots (id, event_id, day, meal) values
  ('d0000000-0000-4000-8000-000000000001', 'e0000000-0000-4000-8000-000000000002', '2027-02-05', 'supper'),
  ('d0000000-0000-4000-8000-000000000002', 'e0000000-0000-4000-8000-000000000002', '2027-02-06', 'breakfast'),
  ('d0000000-0000-4000-8000-000000000003', 'e0000000-0000-4000-8000-000000000002', '2027-02-06', 'lunch'),
  ('d0000000-0000-4000-8000-000000000004', 'e0000000-0000-4000-8000-000000000002', '2027-02-06', 'supper'),
  ('d0000000-0000-4000-8000-000000000005', 'e0000000-0000-4000-8000-000000000002', '2027-02-07', 'breakfast'),
  ('d0000000-0000-4000-8000-000000000006', 'e0000000-0000-4000-8000-000000000002', '2027-02-07', 'lunch');

insert into public.meal_packages (id, event_id, name, price, sort_order) values
  ('f0000000-0000-4000-8000-000000000001', 'e0000000-0000-4000-8000-000000000002', 'Full board',      420.00, 1),
  ('f0000000-0000-4000-8000-000000000002', 'e0000000-0000-4000-8000-000000000002', '2 meals a day',   280.00, 2),
  ('f0000000-0000-4000-8000-000000000003', 'e0000000-0000-4000-8000-000000000002', '1 meal a day',    150.00, 3),
  ('f0000000-0000-4000-8000-000000000004', 'e0000000-0000-4000-8000-000000000002', 'No meals',          0.00, 4);

insert into public.meal_package_slots (package_id, meal_slot_id)
select 'f0000000-0000-4000-8000-000000000001'::uuid, id from public.meal_slots
where event_id = 'e0000000-0000-4000-8000-000000000002'
union all
-- 2 meals a day: breakfast + supper
select 'f0000000-0000-4000-8000-000000000002'::uuid, id from public.meal_slots
where event_id = 'e0000000-0000-4000-8000-000000000002' and meal in ('breakfast', 'supper')
union all
-- 1 meal a day: lunch, plus Friday supper
select 'f0000000-0000-4000-8000-000000000003'::uuid, id from public.meal_slots
where event_id = 'e0000000-0000-4000-8000-000000000002'
  and (meal = 'lunch' or (day = '2027-02-05' and meal = 'supper'));

-- ---------------------------------------------------------------------------
-- Youth camp: buses (commuter 2+3 x 13 = 65, coach 2+2 x 15 = 60)
-- ---------------------------------------------------------------------------
insert into public.buses (id, event_id, name, plate, rows, seats_left, seats_right,
                          departs_at, pickup_point, conductor_name, conductor_phone) values
  ('b0000000-0000-4000-8000-000000000001', 'e0000000-0000-4000-8000-000000000002', 'Bus 1', 'B 123 ABC', 13, 2, 3,
   '2027-02-05 13:00+02', 'Main Mall, Gaborone', 'Tebogo M.', '+26771234567'),
  ('b0000000-0000-4000-8000-000000000002', 'e0000000-0000-4000-8000-000000000002', 'Bus 2', 'B 456 DEF', 15, 2, 2,
   '2027-02-05 13:30+02', 'Game City, Gaborone', 'Onalenna K.', '+26772345678');

-- Front row of Bus 1 held for leaders.
insert into public.bus_held_seats (bus_id, seat_number, note) values
  ('b0000000-0000-4000-8000-000000000001', 1, 'Leader'),
  ('b0000000-0000-4000-8000-000000000001', 2, 'Leader');

-- ---------------------------------------------------------------------------
-- Youth camp: accommodation
-- ---------------------------------------------------------------------------
insert into public.accommodation_options (id, event_id, name, price, capacity, gender_rule, sort_order) values
  ('ac000000-0000-4000-8000-000000000001', 'e0000000-0000-4000-8000-000000000002', 'Dorm bed (women)',        150.00, 40,   'women',       1),
  ('ac000000-0000-4000-8000-000000000002', 'e0000000-0000-4000-8000-000000000002', 'Dorm bed (men)',          150.00, 40,   'men',         2),
  ('ac000000-0000-4000-8000-000000000003', 'e0000000-0000-4000-8000-000000000002', 'Shared room for 4',       250.00, 16,   'same_gender', 3),
  ('ac000000-0000-4000-8000-000000000004', 'e0000000-0000-4000-8000-000000000002', 'Camping spot',             50.00, null, 'none',        4),
  ('ac000000-0000-4000-8000-000000000005', 'e0000000-0000-4000-8000-000000000002', 'Not staying',               0.00, null, 'none',        5);

insert into public.accommodation_blocks (option_id, name, capacity, sort_order) values
  ('ac000000-0000-4000-8000-000000000001', 'Block A', 20, 1),
  ('ac000000-0000-4000-8000-000000000001', 'Block B', 20, 2),
  ('ac000000-0000-4000-8000-000000000002', 'Block C', 20, 1),
  ('ac000000-0000-4000-8000-000000000002', 'Block D', 20, 2),
  ('ac000000-0000-4000-8000-000000000003', 'Room 1', 4, 1),
  ('ac000000-0000-4000-8000-000000000003', 'Room 2', 4, 2),
  ('ac000000-0000-4000-8000-000000000003', 'Room 3', 4, 3),
  ('ac000000-0000-4000-8000-000000000003', 'Room 4', 4, 4);

-- ---------------------------------------------------------------------------
-- Staff authenticators (local only). Add the secret to an authenticator app
-- to sign in as admin@, organiser@ or gate@ without enrolling:
--   JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP
-- (Playwright removes these and enrols its own; see e2e/helpers.ts.)
-- ---------------------------------------------------------------------------
insert into auth.mfa_factors (id, user_id, friendly_name, factor_type, status, created_at, updated_at, secret)
values
  ('af000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001', 'Seed authenticator', 'totp', 'verified', now(), now(), 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP'),
  ('af000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000002', 'Seed authenticator', 'totp', 'verified', now(), now(), 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP'),
  ('af000000-0000-4000-8000-000000000005', 'a0000000-0000-4000-8000-000000000005', 'Seed authenticator', 'totp', 'verified', now(), now(), 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP');

-- ---------------------------------------------------------------------------
-- Slice 3: about 40 registrations in every status, made by calling the real
-- functions as each person (so payments, messages and the audit log are
-- real). Proof files are rows only; `node scripts/seed-proofs.mjs` uploads a
-- placeholder image for each so the Review screen can show them.
--   Youth Camp: awaiting payment (some due within 24h), proofs waiting (two
--   rejected once and re-uploaded), confirmed, an add-on upgrade waiting,
--   expired and cancelled.
--   Leaders Retreat: pending approval (one under 18, one typed church),
--   approved and declined.
-- ---------------------------------------------------------------------------
insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, recovery_token, email_change_token_new, email_change
)
select
  '00000000-0000-0000-0000-000000000000',
  ('a1000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid, 'authenticated', 'authenticated',
  'attendee' || lpad(n::text, 2, '0') || '@example.test',
  extensions.crypt('password1234', extensions.gen_salt('bf')), now(),
  '{"provider":"email","providers":["email"]}'::jsonb,
  jsonb_build_object('full_name', name),
  now() - make_interval(days => (60 - n)::integer), now(), '', '', '', ''
from unnest(array[
  'Amantle Kgosi', 'Boipelo Mosweu', 'Chedza Molefe', 'Dineo Sebina', 'Gaone Tau', 'Kabelo Seretse',
  'Kagiso Mothibi', 'Keabetswe Ntsima', 'Lorato Phiri', 'Mpho Dube', 'Naledi Modise', 'Neo Khama',
  'Oaitse Moremi', 'Onalenna Pule', 'Refilwe Masire', 'Thabo Letsholo', 'Tshepo Gabaake', 'Tumelo Ramotswa',
  'Bontle Segokgo', 'Kelebogile Mmusi', 'Lesego Sithole', 'Masego Rantao', 'Mothusi Kebonang', 'Ofentse Mogae',
  'Palesa Moatlhodi', 'Pako Seleka', 'Sethunya Motsumi', 'Tebogo Lekoko', 'Tlotlo Molapisi', 'Wame Baitse',
  'Atang Nkwe', 'Bakang Mosimanegape', 'Dikeledi Rre', 'Goitse Monnakgotla', 'Itumeleng Setlhare',
  'Kefilwe Moagi', 'Lame Kgari', 'Mompati Ditshwanelo', 'Nametso Bogatsu', 'Seabelo Tshekiso'
]) with ordinality as t(name, n);

insert into auth.identities (id, user_id, provider_id, provider, identity_data, last_sign_in_at, created_at, updated_at)
select gen_random_uuid(), u.id, u.id::text, 'email',
       jsonb_build_object('sub', u.id::text, 'email', u.email, 'email_verified', true),
       now(), now(), now()
from auth.users u
where u.email like 'attendee__@example.test';

create function pg_temp.act(p_user uuid, p_staff boolean default false) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object(
    'sub', p_user, 'role', 'authenticated', 'aal', case when p_staff then 'aal2' else 'aal1' end)::text, false)
$$;
create function pg_temp.attendee(n integer) returns uuid language sql as $$
  select ('a1000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid
$$;
-- Puts a proof file row in place and submits it as the attendee.
create function pg_temp.submit(p_reg uuid, p_file text) returns uuid language plpgsql as $$
declare
  v_reg     public.registrations;
  v_payment uuid;
  v_path    text;
begin
  select * into v_reg from public.registrations where id = p_reg;
  select id into v_payment from public.payments
  where registration_id = p_reg and status = 'awaiting_payment' order by created_at desc limit 1;
  v_path := v_reg.event_id || '/' || v_reg.id || '/' || p_file;
  insert into storage.objects (bucket_id, name, owner, metadata)
  values ('pop', v_path, v_reg.user_id, '{"mimetype": "image/png"}');
  perform pg_temp.act(v_reg.user_id);
  return (public.submit_pop(v_payment, v_path)).id;
end $$;

do $$
declare
  c_camp    constant uuid := 'e0000000-0000-4000-8000-000000000002';
  c_retreat constant uuid := 'e0000000-0000-4000-8000-000000000003';
  c_studio  constant uuid := 'e0000000-0000-4000-8000-000000000001';
  c_admin   constant uuid := 'a0000000-0000-4000-8000-000000000001';
  c_org     constant uuid := 'a0000000-0000-4000-8000-000000000002';
  v_churches text[] := array['Gaborone Central', 'Gaborone West', 'Broadhurst', 'Kanye', 'Mogoditshane', 'Tlokweng'];
  v_diets    text[] := array['None', 'None', 'None', 'Vegetarian', 'Halal', 'Vegan', 'Gluten-free'];
  v_packages uuid[] := array['f0000000-0000-4000-8000-000000000001', 'f0000000-0000-4000-8000-000000000002',
                             'f0000000-0000-4000-8000-000000000003', 'f0000000-0000-4000-8000-000000000004']::uuid[];
  v_reg     public.registrations;
  v_regs    uuid[] := '{}';
  v_gender  public.gender;
  v_option  uuid;
  v_details jsonb;
  v_answers jsonb;
  v_proof   uuid;
  n integer;
begin
  -- Youth Camp: attendees 1-30, held over the last few weeks.
  for n in 1..30 loop
    v_gender := case when n % 2 = 0 then 'male' else 'female' end;
    v_option := case n % 4
      when 0 then 'ac000000-0000-4000-8000-000000000005'  -- not staying
      when 1 then case when v_gender = 'female' then 'ac000000-0000-4000-8000-000000000001'
                       else 'ac000000-0000-4000-8000-000000000002' end
      when 2 then 'ac000000-0000-4000-8000-000000000004'  -- camping
      else 'ac000000-0000-4000-8000-000000000005' end;
    v_details := jsonb_build_object(
      'whatsapp', '7' || (1000000 + n * 7919)::text,
      'date_of_birth', (date '1996-01-01' + n * 97),
      'gender', v_gender,
      'home_church', case when n = 7 then 'Ramotswa Revival Centre' else v_churches[1 + n % 6] end);
    v_answers := jsonb_build_object(
      'c0000000-0000-4000-8000-000000000001', 'Mma ' || split_part((select full_name from public.profiles where id = pg_temp.attendee(n)), ' ', 2) || ', 7' || (2000000 + n)::text,
      'c0000000-0000-4000-8000-000000000002', v_diets[1 + n % 7],
      'c0000000-0000-4000-8000-000000000003', n % 5 = 0)
      || case when n % 5 = 0 then jsonb_build_object('c0000000-0000-4000-8000-000000000004',
                                    case when n % 10 = 0 then 'Peanuts, "tree nuts"' else 'Penicillin, dust' end)
              else '{}'::jsonb end;

    perform pg_temp.act(pg_temp.attendee(n));
    v_reg := public.hold_seat(c_camp, v_details, v_answers, v_packages[1 + n % 4], n % 3 = 0, v_option);
    v_regs := v_regs || v_reg.id;
    update public.registrations set created_at = now() - make_interval(days => 31 - n, hours => n % 7)
    where id = v_reg.id;
  end loop;

  -- 1-8 awaiting payment: 1-3 due within 24h, 4-8 later.
  update public.payments set due_at = now() + make_interval(hours => 3 + (array_position(v_regs, registration_id) * 6))
  where registration_id = any (v_regs[1:3]);
  update public.payments set due_at = now() + make_interval(hours => 30 + array_position(v_regs, registration_id))
  where registration_id = any (v_regs[4:8]);

  -- 9-15 proof waiting; 9 and 10 were rejected once and uploaded again.
  for n in 9..15 loop
    update public.payments set due_at = now() + make_interval(hours => 2 + n * 2) where registration_id = v_regs[n];
    v_proof := pg_temp.submit(v_regs[n], 'proof-1.png');
    if n in (9, 10) then
      perform pg_temp.act(c_org, true);
      perform public.review_pop(v_proof, false,
        case n when 9 then 'Amount doesn''t match' else 'Proof is unreadable' end);
      perform pg_temp.submit(v_regs[n], 'proof-2.png');
    end if;
  end loop;

  -- 16-25 confirmed.
  for n in 16..25 loop
    v_proof := pg_temp.submit(v_regs[n], 'proof-1.png');
    perform pg_temp.act(case when n % 2 = 0 then c_org else c_admin end, true);
    perform public.review_pop(v_proof, true);
  end loop;

  -- 17 asks for a meal upgrade and sends its proof: waiting for review.
  perform pg_temp.act(pg_temp.attendee(17));
  perform public.request_add_on_change(v_regs[17], 'meals', 'f0000000-0000-4000-8000-000000000001');
  perform pg_temp.submit(v_regs[17], 'meals-1.png');

  -- Slice 4: seats for two of the three confirmed bus riders (18, 21; 24 has
  -- none yet), badge roles, and 25 waiting for a bed.
  perform pg_temp.act(c_org, true);
  perform public.move_seat(v_regs[18], 'b0000000-0000-4000-8000-000000000001', 7);
  perform public.move_seat(v_regs[21], 'b0000000-0000-4000-8000-000000000002', 3);
  perform public.set_badge_role(v_regs[16], 'leader');
  perform public.set_badge_role(v_regs[19], 'leader');
  perform public.set_badge_role(v_regs[20], 'speaker');
  perform public.unassign_bed(v_regs[25]);

  -- 26-28 expired (deadline passed), 29-30 cancelled.
  update public.payments set due_at = now() - interval '1 minute' where registration_id = any (v_regs[26:28]);
  perform set_config('request.jwt.claims', '', false);  -- pg_cron runs this with no user
  perform public.expire_overdue();
  perform pg_temp.act(pg_temp.attendee(29));
  perform public.cancel_registration(v_regs[29]);
  perform pg_temp.act(c_org, true);
  perform public.cancel_registration(v_regs[30]);

  -- Leaders Retreat (free, approval): attendees 31-38.
  v_regs := '{}';
  for n in 31..38 loop
    v_details := jsonb_build_object(
      'whatsapp', '7' || (3000000 + n * 7919)::text,
      'date_of_birth', case when n = 33 then (current_date - interval '16 years')::date else date '1985-01-01' + n * 131 end,
      'gender', case when n % 2 = 0 then 'male' else 'female' end,
      'home_church', case when n = 34 then 'Lobatse Living Waters' else v_churches[1 + n % 6] end)
      || case when n = 33 then '{"guardian_name": "Mma Goitseone", "guardian_phone": "72 345 678"}'::jsonb else '{}'::jsonb end;
    perform pg_temp.act(pg_temp.attendee(n));
    v_reg := public.hold_seat(c_retreat, v_details);
    v_regs := v_regs || v_reg.id;
    update public.registrations set created_at = now() - make_interval(days => 39 - n) where id = v_reg.id;
  end loop;
  perform pg_temp.act(c_admin, true);
  perform public.approve_registration(v_regs[6], true);
  perform public.approve_registration(v_regs[7], true);
  perform public.approve_registration(v_regs[8], false, 'Event is full for this group');

  -- Open Studio Evening (free): attendees 39-40, confirmed at once.
  for n in 39..40 loop
    perform pg_temp.act(pg_temp.attendee(n));
    perform public.hold_seat(c_studio, jsonb_build_object(
      'whatsapp', '7' || (4000000 + n)::text, 'date_of_birth', '1999-05-05', 'gender', 'female'));
  end loop;

  perform set_config('request.jwt.claims', '', false);
end $$;

-- Nothing in the seed has been sent; leave the queue for the outbox to pick
-- up only what the e2e tests create.
update public.message_queue set status = 'cancelled', error = 'seed' where status = 'queued';
