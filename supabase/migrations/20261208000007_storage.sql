-- 07: storage buckets and policies

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  ('pop', 'pop', false, 5242880,
   array['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif', 'application/pdf']),
  ('event-media', 'event-media', true, 10485760,
   array['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/svg+xml'])
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- ---------------------------------------------------------------------------
-- Path helpers for the pop bucket: {event_id}/{registration_id}/{filename}
-- ---------------------------------------------------------------------------
grant usage on schema private to authenticated;

-- Returns the registration id if the path is well formed and matches a real
-- registration of that event; null otherwise. Never raises on bad input.
create or replace function private.pop_path_registration(p_name text)
returns uuid
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  c_uuid constant text := '[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}';
  v_parts text[];
  v_reg_id uuid;
begin
  if p_name is null or p_name like '%..%' then
    return null;
  end if;
  v_parts := string_to_array(p_name, '/');
  if array_length(v_parts, 1) <> 3
     or v_parts[1] !~ ('^' || c_uuid || '$')
     or v_parts[2] !~ ('^' || c_uuid || '$')
     or v_parts[3] = '' then
    return null;
  end if;

  select r.id into v_reg_id
  from public.registrations r
  where r.id = v_parts[2]::uuid and r.event_id = v_parts[1]::uuid;
  return v_reg_id;
end;
$$;

-- Owner may upload only while the registration is awaiting payment.
create or replace function private.can_upload_pop(p_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.registrations r
    where r.id = private.pop_path_registration(p_name)
      and r.user_id = auth.uid()
      and r.status = 'awaiting_payment'
  );
$$;

-- Owner, assigned organisers and admins may read.
create or replace function private.can_read_pop(p_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.registrations r
    where r.id = private.pop_path_registration(p_name)
      and (r.user_id = auth.uid() or public.can_manage_event(r.event_id))
  );
$$;

grant execute on function private.can_upload_pop(text) to authenticated;
grant execute on function private.can_read_pop(text)   to authenticated;

-- ---------------------------------------------------------------------------
-- pop policies (private bucket). No update/delete: submissions are evidence.
-- Size and MIME type are enforced by the bucket settings above.
-- ---------------------------------------------------------------------------
create policy pop_insert_owner on storage.objects
  for insert to authenticated
  with check (bucket_id = 'pop' and private.can_upload_pop(name));

create policy pop_select on storage.objects
  for select to authenticated
  using (bucket_id = 'pop' and private.can_read_pop(name));

-- ---------------------------------------------------------------------------
-- event-media policies (public bucket: anyone reads, admins write)
-- ---------------------------------------------------------------------------
create policy event_media_select on storage.objects
  for select to anon, authenticated
  using (bucket_id = 'event-media');

create policy event_media_insert_admin on storage.objects
  for insert to authenticated
  with check (bucket_id = 'event-media' and public.is_admin());

create policy event_media_update_admin on storage.objects
  for update to authenticated
  using (bucket_id = 'event-media' and public.is_admin())
  with check (bucket_id = 'event-media' and public.is_admin());

create policy event_media_delete_admin on storage.objects
  for delete to authenticated
  using (bucket_id = 'event-media' and public.is_admin());
