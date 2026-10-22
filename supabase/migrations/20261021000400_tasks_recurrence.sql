-- ============================================================================
-- tasks: recurring-task occurrences (expansion, marking, completion)
-- ============================================================================

create function public.recurrence_step(p_rule jsonb) returns interval
language sql immutable set search_path = '' as $$
  select (greatest(coalesce((p_rule ->> 'interval')::int, 1), 1) ||
          case p_rule ->> 'freq'
            when 'daily' then ' days' when 'weekly' then ' weeks'
            when 'monthly' then ' months' when 'yearly' then ' years' end)::interval
$$;

/**
 * Expand a recurring item into occurrence rows.
 * Done/skipped/past rows are kept; open future rows are recomputed from the rule.
 * Endless rules are expanded 12 months ahead (the nightly job keeps extending them).
 */
create function public.regen_occurrences(p_item uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  it       public.items;
  rule     jsonb;
  step     interval;
  horizon  timestamptz;
  max_n    int;
  kept     int;
  inserted int := 0;
  n        int := 0;
  d        timestamptz;
begin
  select * into it from public.items where id = p_item;
  rule := it.recurrence;

  if rule is null or it.due_at is null or it.status <> 'open' then
    if rule is null then
      delete from public.task_occurrences where item_id = p_item and status = 'open';
    end if;
    return;
  end if;

  step := public.recurrence_step(rule);
  delete from public.task_occurrences where item_id = p_item and status = 'open' and due_at > now();
  select count(*) into kept from public.task_occurrences where item_id = p_item;

  max_n := nullif(rule ->> 'count', '')::int;
  if coalesce((rule ->> 'endless')::boolean, false) then
    horizon := now() + interval '12 months';
    max_n := null;
  elsif nullif(rule ->> 'until', '') is not null then
    horizon := ((rule ->> 'until')::date + 1)::timestamp at time zone 'Asia/Jerusalem';
  else
    horizon := now() + interval '5 years';
  end if;

  loop
    -- step from the anchor each time so monthly rules don't drift at month end
    d := it.due_at + step * n;
    n := n + 1;
    exit when d >= horizon or n > 5000;
    exit when max_n is not null and kept + inserted >= max_n;
    continue when kept > 0 and d <= now();
    insert into public.task_occurrences (item_id, due_at) values (p_item, d)
    on conflict (item_id, due_at) do nothing;
    if found then
      inserted := inserted + 1;
    end if;
  end loop;
end $$;
revoke execute on function public.regen_occurrences(uuid) from public, anon, authenticated;

-- Client may only change status (and only via can_write_item, see RLS).
create function public.occurrences_before_update() returns trigger
language plpgsql set search_path = '' as $$
begin
  if not public.is_server_op() then
    new.item_id := old.item_id;
    new.due_at := old.due_at;
  end if;
  if new.status <> old.status then
    if new.status = 'open' then
      new.done_by := null;
      new.done_at := null;
    else
      new.done_by := auth.uid();
      new.done_at := now();
    end if;
  end if;
  return new;
end $$;

create trigger occurrences_before_update before update on public.task_occurrences
for each row execute function public.occurrences_before_update();

-- A bounded recurring task closes once no open occurrence is left; reopening one reopens it.
create function public.occurrences_after_update() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  it     public.items;
  prev   text;
  prev_s text;
  open_left int;
begin
  if new.status = old.status then
    return null;
  end if;
  select * into it from public.items where id = new.item_id;
  select count(*) into open_left from public.task_occurrences where item_id = new.item_id and status = 'open';

  prev := public.begin_server_op();
  prev_s := public.set_silent(true);
  if open_left = 0 and it.status = 'open' and not coalesce((it.recurrence ->> 'endless')::boolean, false) then
    update public.items set status = 'done' where id = it.id;
  elsif open_left > 0 and it.status = 'done' then
    update public.items set status = 'open' where id = it.id;
  end if;
  perform public.restore_silent(prev_s);

  -- tell the assignees someone else marked their occurrence
  if new.status in ('done', 'skipped') and auth.uid() is not null then
    perform public.enqueue_notification(
      a, 'status_mark', it.id, it.title,
      public.member_name(auth.uid()) || ' סימן/ה "' ||
        case new.status when 'done' then 'בוצע' else 'דולג' end || '" למועד ' ||
        public.fmt_due(new.due_at, it.due_has_time),
      '/item/' || it.id, true)
    from unnest(it.assignees) a where a <> auth.uid();
  end if;

  perform public.refresh_item_reminders(it.id);
  perform public.end_server_op(prev);
  return null;
end $$;

create trigger occurrences_after_update after update on public.task_occurrences
for each row execute function public.occurrences_after_update();
