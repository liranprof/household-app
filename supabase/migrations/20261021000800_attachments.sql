-- ============================================================================
-- attachments: files in a private bucket, path = {household_id}/{item_id}/{uuid}-{name}.
-- A document inherits its item's visibility through can_read_item / can_write_item.
-- ============================================================================

create table public.attachments (
  id           uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households (id) on delete cascade,
  item_id      uuid not null references public.items (id) on delete cascade,
  storage_path text not null unique,
  file_name    text not null check (length(trim(file_name)) > 0),
  mime_type    text,
  size         bigint not null default 0,
  uploaded_by  uuid not null default auth.uid() references auth.users (id),
  created_at   timestamptz not null default now()
);
create index attachments_item_idx on public.attachments (item_id);

alter table public.attachments enable row level security;

create policy attachments_read on public.attachments for select to authenticated
  using (public.can_read_item(item_id));
create policy attachments_insert on public.attachments for insert to authenticated
  with check (public.can_write_item(item_id) and uploaded_by = auth.uid()
              and storage_path like household_id || '/' || item_id || '/%');
create policy attachments_update on public.attachments for update to authenticated
  using (public.can_write_item(item_id)) with check (public.can_write_item(item_id));
create policy attachments_delete on public.attachments for delete to authenticated
  using (public.can_write_item(item_id));

create function public.attachments_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  new.item_id := old.item_id;
  new.household_id := old.household_id;
  new.uploaded_by := old.uploaded_by;
  new.created_at := old.created_at;
  -- replacing the file: the old object is removed by the storage GC
  if new.storage_path <> old.storage_path then
    if new.storage_path not like old.household_id || '/' || old.item_id || '/%' then
      raise exception 'נתיב קובץ לא חוקי';
    end if;
    insert into public.storage_gc (path) values (old.storage_path) on conflict do nothing;
  end if;
  return new;
end $$;
create trigger attachments_guard before update on public.attachments
for each row execute function public.attachments_guard();

create function public.attachments_log() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    insert into public.item_history (item_id, actor_id, changed_fields, new_values)
    values (new.item_id, auth.uid(), array['attachment'], jsonb_build_object('file_name', new.file_name));
  elsif tg_op = 'DELETE' then
    insert into public.storage_gc (path) values (old.storage_path) on conflict do nothing;
    if exists (select 1 from public.items where id = old.item_id) then
      insert into public.item_history (item_id, actor_id, changed_fields, old_values)
      values (old.item_id, auth.uid(), array['attachment_removed'], jsonb_build_object('file_name', old.file_name));
    end if;
  end if;
  return null;
end $$;
create trigger attachments_log after insert or delete on public.attachments
for each row execute function public.attachments_log();

/** Storage used by attachments (admins), against the 1GB free-plan quota. */
create function public.storage_usage() returns bigint
language sql stable security definer set search_path = '' as $$
  select case when public.is_admin(public.my_household())
              then coalesce((select sum(size) from public.attachments where household_id = public.my_household()), 0)
         end
$$;

-- ---------------------------------------------------------------------------
-- Storage bucket + object policies
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('attachments', 'attachments', false, 20 * 1024 * 1024, array[
  'image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif',
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-powerpoint',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation'])
on conflict (id) do nothing;

create function public.storage_item_id(p_name text) returns uuid
language plpgsql immutable set search_path = '' as $$
begin
  return (string_to_array(p_name, '/'))[2]::uuid;
exception when others then
  return null;
end $$;

create policy attachments_objects_read on storage.objects for select to authenticated
  using (bucket_id = 'attachments' and public.can_read_item(public.storage_item_id(name)));
create policy attachments_objects_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'attachments'
              and (string_to_array(name, '/'))[1] = public.my_household()::text
              and public.can_write_item(public.storage_item_id(name)));
create policy attachments_objects_update on storage.objects for update to authenticated
  using (bucket_id = 'attachments' and public.can_write_item(public.storage_item_id(name)));
create policy attachments_objects_delete on storage.objects for delete to authenticated
  using (bucket_id = 'attachments' and public.can_write_item(public.storage_item_id(name)));
