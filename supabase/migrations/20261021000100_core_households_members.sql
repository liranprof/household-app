-- ============================================================================
-- core: households, members, invitations, personal prefs, RLS helper functions
-- ============================================================================

create table public.households (
  id         uuid primary key default gen_random_uuid(),
  name       text not null,
  owner_id   uuid not null references auth.users (id),
  created_at timestamptz not null default now()
);

create table public.members (
  user_id      uuid primary key references auth.users (id) on delete cascade,
  household_id uuid not null references public.households (id) on delete cascade,
  display_name text not null,
  email        text not null,
  role         text not null default 'member' check (role in ('owner', 'admin', 'member')),
  active       boolean not null default true,
  joined_seq   bigint generated always as identity,
  created_at   timestamptz not null default now()
);
create index members_household_idx on public.members (household_id);
-- exactly one owner per household
create unique index members_one_owner_idx on public.members (household_id) where role = 'owner';

create table public.invitations (
  id           uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households (id) on delete cascade,
  user_id      uuid references auth.users (id) on delete cascade,
  email        text not null,
  display_name text not null,
  invited_by   uuid not null references auth.users (id),
  created_at   timestamptz not null default now(),
  expires_at   timestamptz not null,
  accepted_at  timestamptz
);

create table public.user_prefs (
  user_id           uuid primary key references auth.users (id) on delete cascade,
  default_assignee  text not null default 'me' check (default_assignee in ('me', 'all', 'none')),
  reminder_defaults jsonb not null default
    '{"timedMinutesBefore":60,"untimedTime":"09:00","paymentDaysBefore":1,"paymentTime":"09:00"}',
  quiet_hours       jsonb not null default '{"start":"22:00","end":"07:00"}',
  cart_gap_hours    numeric(4, 1) not null default 2 check (cart_gap_hours > 0),
  view_toggles      jsonb not null default '{}',
  updated_at        timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Helpers. SECURITY DEFINER so policies can call them without recursion.
-- ---------------------------------------------------------------------------

/** True inside server-side functions that may touch protected columns. */
create function public.is_server_op() returns boolean
language sql stable set search_path = '' as $$
  select auth.uid() is null or coalesce(current_setting('app.server_op', true), '') = 'on'
$$;

/** Turns server mode on and returns the previous value, to be handed to end_server_op. */
create function public.begin_server_op() returns text
language plpgsql volatile set search_path = '' as $$
declare
  prev text := coalesce(current_setting('app.server_op', true), '');
begin
  perform set_config('app.server_op', 'on', true);
  return prev;
end $$;

create function public.end_server_op(prev text) returns void
language plpgsql volatile set search_path = '' as $$
begin
  perform set_config('app.server_op', coalesce(prev, ''), true);
end $$;
/** Suppresses change notifications from the items trigger (callers send their own). Returns previous value. */
create function public.set_silent(p_on boolean) returns text
language plpgsql volatile set search_path = '' as $$
declare
  prev text := coalesce(current_setting('app.silent', true), '');
begin
  perform set_config('app.silent', case when p_on then 'on' else '' end, true);
  return prev;
end $$;

create function public.restore_silent(prev text) returns void
language plpgsql volatile set search_path = '' as $$
begin
  perform set_config('app.silent', coalesce(prev, ''), true);
end $$;
revoke execute on function public.set_silent(boolean) from public, anon, authenticated;
revoke execute on function public.restore_silent(text) from public, anon, authenticated;
revoke execute on function public.begin_server_op() from public, anon, authenticated;
revoke execute on function public.end_server_op(text) from public, anon, authenticated;

create function public.my_household() returns uuid
language sql stable security definer set search_path = '' as $$
  select household_id from public.members where user_id = auth.uid() and active
$$;

create function public.is_member(hh uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.members where user_id = auth.uid() and household_id = hh and active)
$$;

create function public.is_admin(hh uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.members
                 where user_id = auth.uid() and household_id = hh and active and role in ('owner', 'admin'))
$$;

create function public.is_owner(hh uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.members
                 where user_id = auth.uid() and household_id = hh and active and role = 'owner')
$$;

create function public.active_member_ids(hh uuid) returns uuid[]
language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(user_id order by joined_seq), '{}') from public.members
  where household_id = hh and active
$$;

create function public.member_name(uid uuid) returns text
language sql stable security definer set search_path = '' as $$
  select display_name from public.members where user_id = uid
$$;

-- ---------------------------------------------------------------------------
-- members guard: owner protections, only owner changes admin roles.
-- ---------------------------------------------------------------------------
create function public.members_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
begin
  if public.is_server_op() then
    return new;
  end if;
  new.user_id := old.user_id;
  new.household_id := old.household_id;
  new.email := old.email;

  if old.role = 'owner' then
    if new.role <> 'owner' or not new.active then
      raise exception 'אי אפשר להוריד ניהול מהבעלים או להשבית אותו' using errcode = '42501';
    end if;
    if uid <> old.user_id and new.display_name <> old.display_name then
      raise exception 'אי אפשר לפעול על החשבון של הבעלים' using errcode = '42501';
    end if;
    return new;
  end if;

  if new.role <> old.role then
    if new.role = 'owner' then
      raise exception 'אי אפשר להעביר בעלות' using errcode = '42501';
    end if;
    if not public.is_owner(old.household_id) then
      raise exception 'רק הבעלים ממנה ומוריד מנהלים' using errcode = '42501';
    end if;
  end if;

  if new.active <> old.active and not public.is_admin(old.household_id) then
    raise exception 'רק מנהל משבית משתמשים' using errcode = '42501';
  end if;

  if uid <> old.user_id and new.display_name <> old.display_name and not public.is_admin(old.household_id) then
    raise exception 'אין הרשאה' using errcode = '42501';
  end if;
  return new;
end $$;

create trigger members_guard before update on public.members
for each row execute function public.members_guard();

-- New members get prefs and are added to every shared, open item of the household.
create function public.members_after_insert() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  prev text;
begin
  insert into public.user_prefs (user_id) values (new.user_id) on conflict do nothing;
  prev := public.begin_server_op();
  update public.items set shared_with = array_append(shared_with, new.user_id)
  where household_id = new.household_id and visibility = 'shared' and status = 'open'
    and not (new.user_id = any (shared_with));
  perform public.end_server_op(prev);
  return new;
end $$;

create trigger members_after_insert after insert on public.members
for each row execute function public.members_after_insert();

-- ---------------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------------
alter table public.households enable row level security;
alter table public.members enable row level security;
alter table public.invitations enable row level security;
alter table public.user_prefs enable row level security;

create policy households_read on public.households for select to authenticated
  using (public.is_member(id));
create policy households_update on public.households for update to authenticated
  using (public.is_owner(id)) with check (public.is_owner(id));

create policy members_read on public.members for select to authenticated
  using (public.is_member(household_id) or user_id = auth.uid());
-- admins manage others, everyone may rename themselves; members_guard enforces the details
create policy members_update on public.members for update to authenticated
  using (public.is_admin(household_id) or user_id = auth.uid())
  with check (public.is_member(household_id));

create policy invitations_read on public.invitations for select to authenticated
  using (public.is_admin(household_id));

create policy prefs_own on public.user_prefs for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

-- ---------------------------------------------------------------------------
-- Bootstrap: the very first signed-in user creates the household and becomes owner.
-- Only possible while no household exists.
-- ---------------------------------------------------------------------------
create function public.bootstrap_household(p_name text, p_display_name text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  hh uuid;
begin
  if auth.uid() is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;
  if exists (select 1 from public.households) then
    raise exception 'משק הבית כבר קיים' using errcode = '42501';
  end if;
  insert into public.households (name, owner_id) values (p_name, auth.uid()) returning id into hh;
  insert into public.members (user_id, household_id, display_name, email, role)
  values (auth.uid(), hh, p_display_name, (select email from auth.users where id = auth.uid()), 'owner');
  perform public.seed_household_categories(hh);
  return hh;
end $$;

create function public.can_bootstrap() returns boolean
language sql stable security definer set search_path = '' as $$
  select auth.uid() is not null and not exists (select 1 from public.households)
$$;
