-- ============================================================================
-- security hardening (findings of the 2026-10-22 review)
-- ============================================================================

-- 1. Nothing is callable without signing in. Helpers that take arbitrary ids are internal only.
revoke execute on all functions in schema public from public, anon;
alter default privileges in schema public revoke execute on functions from public, anon;

revoke execute on function public.sync_expense_status(uuid) from authenticated;
revoke execute on function public.active_member_ids(uuid) from authenticated;
revoke execute on function public.member_name(uuid) from authenticated;
revoke execute on function public.assignee_label(uuid[]) from authenticated;
revoke execute on function public.compute_remind_at(timestamptz, boolean, boolean, int, uuid) from authenticated;
revoke execute on function public.fallback_shopping_category(uuid) from authenticated;

-- 2. Only the current designator (or the server) hands the designator role to someone else.
--    Named to fire before items_before_update (triggers fire in name order).
create function public.items_a_designator_guard() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.designator_id is distinct from old.designator_id
     and old.designator_id is not null
     and not public.is_server_op()
     and auth.uid() is distinct from old.designator_id then
    new.designator_id := old.designator_id;
  end if;
  return new;
end $$;

create trigger items_a_designator_guard before update on public.items
for each row execute function public.items_a_designator_guard();

-- 3. Expense details belong to expense items only.
create function public.expense_details_kind_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if (select kind from public.items where id = new.item_id) is distinct from 'expense' then
    raise exception 'פרטי הוצאה שייכים רק להוצאה';
  end if;
  new.item_id := coalesce(old.item_id, new.item_id);
  return new;
end $$;

create trigger expense_details_kind_guard before insert or update on public.expense_details
for each row execute function public.expense_details_kind_guard();

-- 4. Snooze: the row must belong to the item.
create or replace function public.snooze_item(p_item uuid, p_row uuid, p_minutes int) returns timestamptz
language plpgsql security definer set search_path = '' as $$
declare
  it     public.items;
  due    timestamptz;
  has_t  boolean;
  new_t  timestamptz;
  pr     public.user_prefs;
begin
  if not public.can_read_item(p_item) then
    raise exception 'אין הרשאה' using errcode = '42501';
  end if;
  if p_minutes is not null and (p_minutes < 1 or p_minutes > 60 * 24 * 7) then
    raise exception 'זמן לא חוקי';
  end if;
  select * into it from public.items where id = p_item;
  select * into pr from public.user_prefs where user_id = auth.uid();

  if p_row is not null then
    select o.due_at, it.due_has_time into due, has_t
    from public.task_occurrences o where o.id = p_row and o.item_id = p_item;
    if due is null then
      select public.local_at(p.due_on, '23:59'), false into due, has_t
      from public.expense_payments p where p.id = p_row and p.item_id = p_item;
    end if;
    if due is null then
      raise exception 'השורה לא שייכת לפריט';
    end if;
  else
    due := it.due_at;
    has_t := it.due_has_time;
  end if;
  -- a date without time is due at the end of that day
  if due is not null and not has_t then
    due := public.local_at((due at time zone 'Asia/Jerusalem')::date, '23:59');
  end if;

  if p_minutes is null then
    new_t := public.local_at((now() at time zone 'Asia/Jerusalem')::date + 1,
                             coalesce(pr.reminder_defaults ->> 'untimedTime', '09:00'));
  else
    new_t := now() + make_interval(mins => p_minutes);
  end if;

  if due is not null and due > now() and new_t > due then
    raise exception 'האפשרות הזו מסתיימת אחרי מועד היעד';
  end if;

  delete from public.reminders where item_id = p_item and user_id = auth.uid() and sent_at is null
    and row_id is not distinct from p_row;
  insert into public.reminders (household_id, item_id, row_id, user_id, due_at, remind_at, snoozed_until)
  values (it.household_id, p_item, p_row, auth.uid(), coalesce(due, new_t), new_t, new_t);
  return new_t;
end $$;
revoke execute on function public.snooze_item(uuid, uuid, int) from public, anon;
grant execute on function public.snooze_item(uuid, uuid, int) to authenticated;
