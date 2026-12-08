-- 01: extensions, enums, private schema, timezone

create extension if not exists pgcrypto with schema extensions;
create extension if not exists pg_cron;

-- All timestamps are timestamptz; this only changes how they are displayed.
alter database postgres set timezone to 'Africa/Gaborone';

-- Internal helpers live here. The schema is not exposed by the API, and
-- functions created in it are not executable by clients unless granted.
create schema if not exists private;
revoke all on schema private from public;
alter default privileges in schema private revoke execute on functions from public;

create type public.user_role as enum ('admin', 'organiser', 'attendee');

create type public.registration_status as enum (
  'registered',          -- reserved; not set by any v1 RPC
  'awaiting_payment',
  'pop_submitted',
  'pending_approval',
  'confirmed',
  'expired',
  'cancelled'
);

create type public.event_status as enum ('draft', 'open', 'closed');

create type public.pop_decision as enum ('approved', 'rejected');
