-- Local development seed. All users have password: password123
--
--   admin@sedibeng.test      admin
--   organiser@sedibeng.test  organiser (assigned to the paid event)
--   neo@example.test         attendee
--   kagiso@example.test      attendee

-- ---------------------------------------------------------------------------
-- Users (the on_auth_user_created trigger creates their profiles)
-- ---------------------------------------------------------------------------
insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, recovery_token, email_change_token_new, email_change
)
select
  '00000000-0000-0000-0000-000000000000', u.id, 'authenticated', 'authenticated', u.email,
  extensions.crypt('password123', extensions.gen_salt('bf')), now(),
  '{"provider":"email","providers":["email"]}'::jsonb,
  jsonb_build_object('full_name', u.full_name, 'phone', u.phone, 'date_of_birth', u.dob),
  now(), now(), '', '', '', ''
from (values
  ('a0000000-0000-4000-8000-000000000001'::uuid, 'admin@sedibeng.test',     'Lesedi Admin',      '71 000 001', '1988-04-12'),
  ('a0000000-0000-4000-8000-000000000002'::uuid, 'organiser@sedibeng.test', 'Thato Organiser',   '71 000 002', '1992-09-30'),
  ('a0000000-0000-4000-8000-000000000003'::uuid, 'neo@example.test',        'Neo Attendee',      '72 111 111', '2000-01-05'),
  ('a0000000-0000-4000-8000-000000000004'::uuid, 'kagiso@example.test',     'Kagiso Attendee',   '+267 73 222 222', '1999-07-21')
) as u(id, email, full_name, phone, dob);

insert into auth.identities (id, user_id, provider_id, provider, identity_data, last_sign_in_at, created_at, updated_at)
select gen_random_uuid(), u.id, u.id::text, 'email',
       jsonb_build_object('sub', u.id::text, 'email', u.email, 'email_verified', true),
       now(), now(), now()
from auth.users u
where u.id in (
  'a0000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000002',
  'a0000000-0000-4000-8000-000000000003', 'a0000000-0000-4000-8000-000000000004'
);

update public.profiles set role = 'admin'     where id = 'a0000000-0000-4000-8000-000000000001';
update public.profiles set role = 'organiser' where id = 'a0000000-0000-4000-8000-000000000002';

-- ---------------------------------------------------------------------------
-- Events (times are Africa/Gaborone, UTC+2)
-- ---------------------------------------------------------------------------
insert into public.events (
  id, title, slug, description, venue, starts_at, ends_at, capacity, price,
  requires_approval, payment_window_hours, has_bus_seating, status, created_by
) values
  ('e0000000-0000-4000-8000-000000000001', 'Open Studio Evening', 'open-studio-evening',
   'A free evening at the studio. No approval needed.', 'Sedibeng Studios, Gaborone',
   '2027-01-15 18:00+02', '2027-01-15 21:00+02', 100, 0,
   false, 48, false, 'open', 'a0000000-0000-4000-8000-000000000001'),

  ('e0000000-0000-4000-8000-000000000002', 'Photography Masterclass', 'photography-masterclass',
   'Paid workshop. Small capacity so the limits are easy to test.', 'Sedibeng Studios, Gaborone',
   '2027-01-23 09:00+02', '2027-01-23 16:00+02', 2, 350.00,
   false, 48, false, 'open', 'a0000000-0000-4000-8000-000000000001'),

  ('e0000000-0000-4000-8000-000000000003', 'Tsodilo Hills Day Trip', 'tsodilo-hills-day-trip',
   'Free trip by coach. Pick your seat after you are confirmed.', 'Departs Sedibeng Studios',
   '2027-02-06 06:00+02', '2027-02-06 20:00+02', 8, 0,
   false, 48, true, 'open', 'a0000000-0000-4000-8000-000000000001');

insert into public.event_organisers (event_id, profile_id)
values ('e0000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000002');

-- Two coaches with 4 seats each for the bus event.
insert into public.bus_seats (event_id, bus_label, seat_no)
select 'e0000000-0000-4000-8000-000000000003', b, n
from unnest(array['Bus A', 'Bus B']) b, generate_series(1, 4) n;
