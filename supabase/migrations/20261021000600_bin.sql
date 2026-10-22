-- ============================================================================
-- bin: personal recycle bin. An item exists once; bin_holders records who binned it.
-- It is deleted from the database only when nobody shares it or holds it anymore.
-- ============================================================================

create table public.bin_requests (
  id           uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households (id) on delete cascade,
  item_id      uuid not null references public.items (id) on delete cascade,
  user_id      uuid not null references auth.users (id) on delete cascade,
  requested_by uuid references auth.users (id),
  -- the binned item had no assignee and the binning user was its designator: first "keep" becomes designator
  pick_designator boolean not null default false,
  created_at   timestamptz not null default now(),
  expires_at   timestamptz not null default now() + interval '24 hours',
  answer       text check (answer in ('keep', 'bin', 'expired')),
  answered_at  timestamptz
);
create unique index bin_requests_pending_idx on public.bin_requests (item_id, user_id) where answer is null;

create table public.bin_empty_schedules (
  id             uuid primary key default gen_random_uuid(),
  household_id   uuid not null references public.households (id) on delete cascade,
  target_user_id uuid not null references auth.users (id) on delete cascade,
  scheduled_by   uuid not null references auth.users (id),
  run_at         timestamptz not null default now() + interval '24 hours',
  cancelled      boolean not null default false,
  done_at        timestamptz,
  created_at     timestamptz not null default now()
);

-- storage objects whose rows are gone; the cron-tick Edge Function deletes the files
create table public.storage_gc (
  path       text primary key,
  created_at timestamptz not null default now()
);

alter table public.bin_requests enable row level security;
alter table public.bin_empty_schedules enable row level security;
alter table public.storage_gc enable row level security;

create policy bin_requests_read on public.bin_requests for select to authenticated
  using (user_id = auth.uid());
create policy bin_schedules_read on public.bin_empty_schedules for select to authenticated
  using (public.is_admin(household_id) or target_user_id = auth.uid());

-- ---------------------------------------------------------------------------
-- core move: take p_user out of sharing/assignment and record them as a holder
-- ---------------------------------------------------------------------------
create function public._bin_move(p_item uuid, p_user uuid, p_ask_others boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare
  it          public.items;
  was_assign  boolean;
  was_desig   boolean;
  others      uuid[];
  others_asg  uuid[];
  ask         uuid[] := '{}';
  pick_desig  boolean := false;
  u           uuid;
  prev        text;
  prev_s      text;
  asked_body  text;
begin
  select * into it from public.items where id = p_item for update;
  if it.id is null or not (p_user = any (it.shared_with)) then
    return;
  end if;

  was_assign := p_user = any (it.assignees);
  was_desig := it.designator_id = p_user;
  others := array_remove(it.shared_with, p_user);
  others_asg := array_remove(it.assignees, p_user);

  if p_ask_others and cardinality(others) > 0 and it.status = 'open' then
    if cardinality(it.assignees) = 0 then
      if was_desig then
        ask := others;                 -- no assignee, binner was designator: everyone decides
        pick_desig := true;
      end if;                          -- no assignee, binner not designator: nothing happens
    elsif not was_assign then
      ask := it.assignees;             -- someone else is responsible: they decide
    elsif cardinality(others_asg) > 0 then
      ask := others_asg;               -- shared responsibility: the other assignee decides
    else
      ask := others;                   -- binner was the only assignee: everyone decides
      pick_desig := true;
    end if;
  end if;

  prev := public.begin_server_op();
  prev_s := public.set_silent(true);
  update public.items
  set shared_with = others,
      assignees = others_asg,
      designator_id = case when was_desig then null else designator_id end,
      bin_holders = bin_holders || jsonb_build_array(jsonb_build_object(
        'user_id', p_user, 'at', now(), 'was_assignee', was_assign, 'was_designator', was_desig))
  where id = p_item;
  perform public.restore_silent(prev_s);
  perform public.end_server_op(prev);

  delete from public.bin_requests where item_id = p_item and user_id = p_user and answer is null;
  delete from public.reminders where item_id = p_item and user_id = p_user and sent_at is null;

  asked_body := public.member_name(p_user) || ' העביר/ה לסל את "' || it.title || '". להעביר גם אצלך?';
  foreach u in array ask loop
    insert into public.bin_requests (household_id, item_id, user_id, requested_by, pick_designator)
    values (it.household_id, p_item, u, p_user, pick_desig)
    on conflict do nothing;
    perform public.enqueue_notification(u, 'bin_request', p_item, it.title,
      asked_body || ' · ' || public.fmt_due(it.due_at, it.due_has_time),
      '/requests', false);
  end loop;
end $$;
revoke execute on function public._bin_move(uuid, uuid, boolean) from public, anon, authenticated;

/** Delete the item for good once nobody shares or holds it. */
create function public._bin_gc(p_item uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.storage_gc (path)
  select storage_path from public.attachments a
  join public.items i on i.id = a.item_id
  where a.item_id = p_item and cardinality(i.shared_with) = 0 and i.bin_holders = '[]'::jsonb
  on conflict do nothing;
  delete from public.items where id = p_item and cardinality(shared_with) = 0 and bin_holders = '[]'::jsonb;
end $$;
revoke execute on function public._bin_gc(uuid) from public, anon, authenticated;

create function public._bin_purge(p_item uuid, p_user uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  prev text;
  prev_s text;
begin
  prev := public.begin_server_op();
  prev_s := public.set_silent(true);
  update public.items
  set bin_holders = coalesce((select jsonb_agg(e) from jsonb_array_elements(bin_holders) e
                              where (e ->> 'user_id')::uuid <> p_user), '[]'::jsonb)
  where id = p_item;
  perform public.restore_silent(prev_s);
  perform public.end_server_op(prev);
  perform public._bin_gc(p_item);
end $$;
revoke execute on function public._bin_purge(uuid, uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- client API
-- ---------------------------------------------------------------------------
create function public.move_to_bin(p_item uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.can_write_item(p_item) then
    raise exception 'אין הרשאה' using errcode = '42501';
  end if;
  perform public._bin_move(p_item, auth.uid(), true);
  perform public._bin_gc(p_item);
end $$;

/** Undo / restore: back to exactly what the user had (assignee, designator, or just shared). */
create function public.restore_from_bin(p_item uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  it    public.items;
  entry jsonb;
  prev  text;
  prev_s text;
begin
  select * into it from public.items where id = p_item for update;
  select e into entry from jsonb_array_elements(it.bin_holders) e where (e ->> 'user_id')::uuid = auth.uid();
  if entry is null or not public.is_member(it.household_id) then
    raise exception 'הפריט לא בסל שלך' using errcode = '42501';
  end if;

  prev := public.begin_server_op();
  prev_s := public.set_silent(true);
  update public.items
  set bin_holders = coalesce((select jsonb_agg(e) from jsonb_array_elements(bin_holders) e
                              where (e ->> 'user_id')::uuid <> auth.uid()), '[]'::jsonb),
      shared_with = array_append(shared_with, auth.uid()),
      assignees = case when (entry ->> 'was_assignee')::boolean then array_append(assignees, auth.uid())
                       else assignees end,
      designator_id = case when (entry ->> 'was_designator')::boolean and designator_id is null
                           then auth.uid() else designator_id end
  where id = p_item;
  perform public.restore_silent(prev_s);
  perform public.end_server_op(prev);

  -- the user changed their mind: pending requests they caused are moot
  delete from public.bin_requests where item_id = p_item and requested_by = auth.uid() and answer is null;
end $$;

create function public.purge_from_bin(p_item uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.items
                 where id = p_item and bin_holders @> public.bin_entry(auth.uid())) then
    raise exception 'הפריט לא בסל שלך' using errcode = '42501';
  end if;
  perform public._bin_purge(p_item, auth.uid());
end $$;

create function public._empty_bin(p_user uuid) returns int
language plpgsql security definer set search_path = '' as $$
declare
  r record;
  n int := 0;
begin
  for r in select id from public.items where bin_holders @> public.bin_entry(p_user) loop
    perform public._bin_purge(r.id, p_user);
    n := n + 1;
  end loop;
  return n;
end $$;
revoke execute on function public._empty_bin(uuid) from public, anon, authenticated;

create function public.empty_my_bin() returns int
language plpgsql security definer set search_path = '' as $$
begin
  if public.my_household() is null then
    raise exception 'אין הרשאה' using errcode = '42501';
  end if;
  return public._empty_bin(auth.uid());
end $$;

create function public.answer_bin_request(p_request uuid, p_keep boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare
  req public.bin_requests;
begin
  select * into req from public.bin_requests where id = p_request for update;
  if req.id is null or req.user_id <> auth.uid() then
    raise exception 'אין הרשאה' using errcode = '42501';
  end if;
  perform public._answer_bin_request(req, case when p_keep then 'keep' else 'bin' end);
end $$;

create function public._answer_bin_request(req public.bin_requests, p_answer text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  prev text;
  prev_s text;
begin
  if req.answer is not null then
    return;
  end if;
  update public.bin_requests set answer = p_answer, answered_at = now() where id = req.id;

  if p_answer = 'keep' then
    if req.pick_designator then
      prev := public.begin_server_op();
      prev_s := public.set_silent(true);
      update public.items set designator_id = req.user_id
      where id = req.item_id and designator_id is null and cardinality(assignees) = 0;
      perform public.restore_silent(prev_s);
      perform public.end_server_op(prev);
    end if;
  else
    -- 'bin' or 'expired': moves to this user's bin; others are not asked again
    perform public._bin_move(req.item_id, req.user_id, false);
    perform public._bin_gc(req.item_id);
  end if;
end $$;
revoke execute on function public._answer_bin_request(public.bin_requests, text) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- admin: bin sizes (counts only, never content) and scheduled emptying
-- ---------------------------------------------------------------------------
create function public.bin_counts() returns table (user_id uuid, items bigint)
language sql stable security definer set search_path = '' as $$
  select m.user_id,
         (select count(*) from public.items i
          where i.household_id = m.household_id and i.bin_holders @> public.bin_entry(m.user_id))
  from public.members m
  where public.is_admin(m.household_id) and m.household_id = public.my_household()
$$;

create function public.schedule_bin_empty(p_target uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  hh  uuid := public.my_household();
  sid uuid;
  cnt int;
begin
  if not public.is_admin(hh) then
    raise exception 'אין הרשאה' using errcode = '42501';
  end if;
  if exists (select 1 from public.members where user_id = p_target and household_id = hh and role = 'owner')
     and p_target <> auth.uid() then
    raise exception 'אי אפשר לרוקן את הסל של הבעלים' using errcode = '42501';
  end if;
  if not exists (select 1 from public.members where user_id = p_target and household_id = hh) then
    raise exception 'משתמש לא נמצא';
  end if;

  if p_target = auth.uid() then
    perform public._empty_bin(p_target);
    return null;
  end if;

  insert into public.bin_empty_schedules (household_id, target_user_id, scheduled_by)
  values (hh, p_target, auth.uid()) returning id into sid;
  select count(*) into cnt from public.items where bin_holders @> public.bin_entry(p_target);
  perform public.enqueue_notification(p_target, 'bin_empty_warning', null, 'הסל שלך יתרוקן בעוד 24 שעות',
    public.member_name(auth.uid()) || ' קבע/ה ריקון של ' || cnt || ' פריטים בסל. אפשר לשחזר עד אז.',
    '/bin', false);
  return sid;
end $$;

create function public.cancel_bin_empty(p_schedule uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  update public.bin_empty_schedules set cancelled = true
  where id = p_schedule and done_at is null and public.is_admin(household_id);
end $$;
