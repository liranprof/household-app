-- ============================================================================
-- first-time owner setup: the setup-owner Edge Function creates the owner's account
-- (signups are closed) and calls this as service_role.
-- ============================================================================

create function public._bootstrap_household(p_user uuid, p_name text, p_display_name text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  hh uuid;
begin
  -- serialize concurrent setup attempts; only the first one can win
  lock table public.households in exclusive mode;
  if exists (select 1 from public.households) then
    raise exception 'משק הבית כבר קיים' using errcode = '42501';
  end if;
  if length(trim(coalesce(p_name, ''))) = 0 or length(trim(coalesce(p_display_name, ''))) = 0 then
    raise exception 'חסר שם';
  end if;
  insert into public.households (name, owner_id) values (trim(p_name), p_user) returning id into hh;
  insert into public.members (user_id, household_id, display_name, email, role)
  values (p_user, hh, trim(p_display_name), (select email from auth.users where id = p_user), 'owner');
  perform public.seed_household_categories(hh);
  return hh;
end $$;
revoke execute on function public._bootstrap_household(uuid, text, text) from public, anon, authenticated;
grant execute on function public._bootstrap_household(uuid, text, text) to service_role;

-- the in-app bootstrap (owner created from the dashboard) uses the same code path
create or replace function public.bootstrap_household(p_name text, p_display_name text) returns uuid
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;
  return public._bootstrap_household(auth.uid(), p_name, p_display_name);
end $$;
revoke execute on function public.bootstrap_household(text, text) from public, anon;
grant execute on function public.bootstrap_household(text, text) to authenticated;

/** Whether the first-time setup screen should be offered (only before any household exists). */
create function public.needs_setup() returns boolean
language sql stable security definer set search_path = '' as $$
  select not exists (select 1 from public.households)
$$;
revoke execute on function public.needs_setup() from public, anon, authenticated;
grant execute on function public.needs_setup() to service_role;
