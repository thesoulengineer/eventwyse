-- Local development seed (v2). All users have password: password1234
--
--   admin@sedibeng.test      super_admin
--   organiser@sedibeng.test  organiser   (assigned to the youth camp)
--   gate@sedibeng.test       checkin     (assigned to the youth camp)
--   neo@example.test         attendee
--   kagiso@example.test      attendee
--
-- Staff permissions need an MFA (aal2) session: enrol a TOTP factor after
-- signing in as a staff user (the local Studio/auth API allows it).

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

insert into public.event_staff (event_id, profile_id) values
  ('e0000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000002'),
  ('e0000000-0000-4000-8000-000000000004', 'a0000000-0000-4000-8000-000000000002'),
  ('e0000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000005');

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
