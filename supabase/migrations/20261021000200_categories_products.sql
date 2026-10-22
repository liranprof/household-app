-- ============================================================================
-- categories (shopping + expense), personal names/order, rename requests, product catalog
-- ============================================================================

create table public.categories (
  id           uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households (id) on delete cascade,
  kind         text not null check (kind in ('shopping', 'expense')),
  system_name  text not null check (length(trim(system_name)) > 0),
  is_default   boolean not null default false,
  created_by   uuid references auth.users (id),
  created_seq  bigint generated always as identity,
  created_at   timestamptz not null default now(),
  unique (household_id, kind, system_name)
);

create table public.user_category_prefs (
  user_id       uuid not null references auth.users (id) on delete cascade,
  category_id   uuid not null references public.categories (id) on delete cascade,
  personal_name text,
  sort_order    int,
  primary key (user_id, category_id)
);

create table public.category_name_requests (
  id           uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households (id) on delete cascade,
  category_id  uuid not null references public.categories (id) on delete cascade,
  new_name     text not null check (length(trim(new_name)) > 0),
  requested_by uuid not null default auth.uid() references auth.users (id),
  status       text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  decided_by   uuid references auth.users (id),
  decided_at   timestamptz,
  created_at   timestamptz not null default now()
);

create table public.products (
  id             uuid primary key default gen_random_uuid(),
  household_id   uuid not null references public.households (id) on delete cascade,
  name           text not null,
  name_key       text not null,
  category_id    uuid references public.categories (id) on delete set null,
  last_quantity  numeric(10, 2),
  last_unit      text,
  last_added_at  timestamptz not null default now(),
  last_bought_at timestamptz,
  unique (household_id, name_key)
);

create function public.product_key(p_name text) returns text
language sql immutable set search_path = '' as $$
  select lower(regexp_replace(trim(p_name), '\s+', ' ', 'g'))
$$;

-- Default categories, mirrored in _shared/domain/shopping.ts
create function public.seed_household_categories(hh uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  n    text;
  prev text := public.begin_server_op();
begin
  foreach n in array array['ירקות ופירות', 'חלב וביצים', 'בשר ודגים', 'מאפים', 'מזון יבש',
                           'קפואים', 'ניקיון', 'היגיינה', 'שונות'] loop
    insert into public.categories (household_id, kind, system_name, is_default)
    values (hh, 'shopping', n, true) on conflict do nothing;
  end loop;
  foreach n in array array['מזון', 'בית ותחזוקה', 'חשבונות', 'רכב', 'בריאות', 'ביגוד', 'פנאי', 'אחר'] loop
    insert into public.categories (household_id, kind, system_name, is_default)
    values (hh, 'expense', n, false) on conflict do nothing;
  end loop;
  perform public.end_server_op(prev);
end $$;
revoke execute on function public.seed_household_categories(uuid) from public, anon, authenticated;

create function public.fallback_shopping_category(hh uuid) returns uuid
language sql stable security definer set search_path = '' as $$
  select id from public.categories
  where household_id = hh and kind = 'shopping' and system_name = 'שונות' and is_default
$$;

-- Guard: system names change only by an admin (or an approved request); defaults are never deleted.
create function public.categories_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  fallback uuid;
begin
  if tg_op = 'UPDATE' then
    new.household_id := old.household_id;
    new.kind := old.kind;
    new.is_default := old.is_default;
    new.created_by := old.created_by;
    if new.system_name <> old.system_name and not public.is_server_op()
       and not public.is_admin(old.household_id) then
      raise exception 'שינוי שם מערכת דורש אישור מנהל' using errcode = '42501';
    end if;
    return new;
  end if;

  -- DELETE
  if old.is_default then
    raise exception 'אי אפשר למחוק קטגוריית ברירת מחדל' using errcode = '42501';
  end if;
  if old.kind = 'shopping' then
    fallback := public.fallback_shopping_category(old.household_id);
    update public.products set category_id = fallback where category_id = old.id;
    update public.shopping_details set category_id = fallback where category_id = old.id;
  end if;
  return old;
end $$;

create trigger categories_guard_update before update on public.categories
for each row execute function public.categories_guard();
create trigger categories_guard_delete before delete on public.categories
for each row execute function public.categories_guard();

create function public.categories_before_insert() returns trigger
language plpgsql set search_path = '' as $$
begin
  if not public.is_server_op() then
    new.created_by := auth.uid();
    new.is_default := false;
  end if;
  return new;
end $$;
create trigger categories_before_insert before insert on public.categories
for each row execute function public.categories_before_insert();

-- Rename requests -----------------------------------------------------------
create function public.category_requests_before_insert() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  cat public.categories;
begin
  select * into cat from public.categories where id = new.category_id;
  if cat.id is null or cat.household_id <> new.household_id then
    raise exception 'קטגוריה לא נמצאה';
  end if;
  new.requested_by := auth.uid();
  new.status := 'pending';
  new.decided_by := null;
  new.decided_at := null;
  return new;
end $$;
create trigger category_requests_before_insert before insert on public.category_name_requests
for each row execute function public.category_requests_before_insert();

create function public.category_requests_after_insert() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  admin_id uuid;
  old_name text;
begin
  select system_name into old_name from public.categories where id = new.category_id;
  for admin_id in
    select user_id from public.members
    where household_id = new.household_id and active and role in ('owner', 'admin') and user_id <> new.requested_by
  loop
    perform public.enqueue_notification(
      admin_id, 'category_rename_request', null,
      'בקשה לשינוי שם קטגוריה',
      public.member_name(new.requested_by) || ' מבקש/ת לשנות את "' || old_name || '" ל-"' || new.new_name || '"',
      '/settings/household?request=' || new.id, false);
  end loop;
  return new;
end $$;
create trigger category_requests_after_insert after insert on public.category_name_requests
for each row execute function public.category_requests_after_insert();

create function public.decide_category_rename(p_request uuid, p_approve boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare
  req public.category_name_requests;
  prev text;
begin
  select * into req from public.category_name_requests where id = p_request for update;
  if req.id is null or not public.is_admin(req.household_id) then
    raise exception 'אין הרשאה' using errcode = '42501';
  end if;
  if req.status <> 'pending' then
    return;
  end if;
  update public.category_name_requests
  set status = case when p_approve then 'approved' else 'rejected' end,
      decided_by = auth.uid(), decided_at = now()
  where id = p_request;
  if p_approve then
    prev := public.begin_server_op();
    update public.categories set system_name = req.new_name where id = req.category_id;
    perform public.end_server_op(prev);
  end if;
end $$;

-- RLS -----------------------------------------------------------------------
alter table public.categories enable row level security;
alter table public.user_category_prefs enable row level security;
alter table public.category_name_requests enable row level security;
alter table public.products enable row level security;

create policy categories_read on public.categories for select to authenticated
  using (public.is_member(household_id));
create policy categories_insert on public.categories for insert to authenticated
  with check (
    (kind = 'shopping' and public.is_member(household_id))
    or (kind = 'expense' and public.is_admin(household_id)));
create policy categories_update on public.categories for update to authenticated
  using (public.is_admin(household_id)) with check (public.is_admin(household_id));
create policy categories_delete on public.categories for delete to authenticated
  using (
    not is_default and (
      (kind = 'shopping' and public.is_member(household_id))
      or (kind = 'expense' and public.is_admin(household_id))));

create policy category_prefs_own on public.user_category_prefs for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

create policy category_requests_read on public.category_name_requests for select to authenticated
  using (requested_by = auth.uid() or public.is_admin(household_id));
create policy category_requests_insert on public.category_name_requests for insert to authenticated
  with check (public.is_member(household_id));

create policy products_read on public.products for select to authenticated
  using (public.is_member(household_id));
