-- ============================================================================
-- notifications: queue, reminders + snooze, push subscriptions, the per-minute tick
-- ============================================================================

create table public.notification_queue (
  id           bigint generated always as identity primary key,
  household_id uuid references public.households (id) on delete cascade,
  user_id      uuid not null references auth.users (id) on delete cascade,
  kind         text not null,
  item_id      uuid references public.items (id) on delete set null,
  -- {title, body, url, count}
  payload      jsonb not null,
  send_after   timestamptz not null default now(),
  sent_at      timestamptz,
  attempts     int not null default 0,
  created_at   timestamptz not null default now()
);
create index notification_queue_due_idx on public.notification_queue (send_after) where sent_at is null;

create table public.reminders (
  id            uuid primary key default gen_random_uuid(),
  household_id  uuid not null references public.households (id) on delete cascade,
  item_id       uuid not null references public.items (id) on delete cascade,
  -- task_occurrences.id or expense_payments.id when the reminder is for one row of the item
  row_id        uuid,
  user_id       uuid not null references auth.users (id) on delete cascade,
  due_at        timestamptz not null,
  remind_at     timestamptz not null,
  snoozed_until timestamptz,
  sent_at       timestamptz,
  created_at    timestamptz not null default now()
);
create index reminders_due_idx on public.reminders (remind_at) where sent_at is null;
create index reminders_item_idx on public.reminders (item_id);

create table public.push_subscriptions (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null default auth.uid() references auth.users (id) on delete cascade,
  endpoint     text not null unique,
  p256dh       text not null,
  auth         text not null,
  device_name  text,
  created_at   timestamptz not null default now(),
  last_used_at timestamptz
);

alter table public.notification_queue enable row level security;
alter table public.reminders enable row level security;
alter table public.push_subscriptions enable row level security;

create policy reminders_own on public.reminders for select to authenticated
  using (user_id = auth.uid());
create policy push_own on public.push_subscriptions for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

-- ---------------------------------------------------------------------------
create function public.enqueue_notification(
  p_user uuid, p_kind text, p_item uuid, p_title text, p_body text, p_url text, p_coalesce boolean)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  existing bigint;
begin
  if p_user is null then
    return;
  end if;
  if p_coalesce and p_item is not null then
    update public.notification_queue
    set payload = jsonb_build_object(
          'title', p_title,
          'body', 'כמה שינויים · ' || p_body,
          'url', p_url,
          'count', coalesce((payload ->> 'count')::int, 1) + 1),
        send_after = now() + interval '120 seconds'
    where id = (select id from public.notification_queue
                where user_id = p_user and item_id = p_item and sent_at is null
                  and kind in ('material_change', 'minor_change', 'status_mark')
                order by id desc limit 1)
    returning id into existing;
    if existing is not null then
      return;
    end if;
  end if;

  insert into public.notification_queue (household_id, user_id, kind, item_id, payload, send_after)
  values ((select household_id from public.members where user_id = p_user), p_user, p_kind, p_item,
          jsonb_build_object('title', p_title, 'body', p_body, 'url', p_url, 'count', 1),
          case when p_coalesce then now() + interval '120 seconds' else now() end);
end $$;
revoke execute on function public.enqueue_notification(uuid, text, uuid, text, text, text, boolean)
  from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- reminder time: defaults (or the item's offset), then shifted out of quiet hours
-- ---------------------------------------------------------------------------
create function public.local_at(p_date date, p_time text) returns timestamptz
language sql stable set search_path = '' as $$
  select (p_date + p_time::time) at time zone 'Asia/Jerusalem'
$$;

create function public.compute_remind_at(
  p_due timestamptz, p_has_time boolean, p_is_payment boolean, p_offset int, p_user uuid)
returns timestamptz
language plpgsql stable security definer set search_path = '' as $$
declare
  pr     public.user_prefs;
  d      jsonb;
  t      timestamptz;
  local_date date := (p_due at time zone 'Asia/Jerusalem')::date;
  lt     time;
  qs     time;
  qe     time;
begin
  select * into pr from public.user_prefs where user_id = p_user;
  d := coalesce(pr.reminder_defaults,
                '{"timedMinutesBefore":60,"untimedTime":"09:00","paymentDaysBefore":1,"paymentTime":"09:00"}');

  if p_offset is not null then
    t := case when p_has_time then p_due else public.local_at(local_date, d ->> 'untimedTime') end
         - make_interval(mins => p_offset);
  elsif p_is_payment then
    t := public.local_at(local_date - (d ->> 'paymentDaysBefore')::int, d ->> 'paymentTime');
  elsif p_has_time then
    t := p_due - make_interval(mins => (d ->> 'timedMinutesBefore')::int);
  else
    t := public.local_at(local_date, d ->> 'untimedTime');
  end if;

  qs := coalesce(pr.quiet_hours ->> 'start', '22:00')::time;
  qe := coalesce(pr.quiet_hours ->> 'end', '07:00')::time;
  lt := (t at time zone 'Asia/Jerusalem')::time;
  local_date := (t at time zone 'Asia/Jerusalem')::date;
  if qs > qe then
    if lt >= qs then
      t := public.local_at(local_date + 1, qe::text);
    elsif lt < qe then
      t := public.local_at(local_date, qe::text);
    end if;
  elsif lt >= qs and lt < qe then
    t := public.local_at(local_date, qe::text);
  end if;
  return t;
end $$;

/** Rebuild the not-yet-sent reminders of an item for its current recipients. */
create function public.refresh_item_reminders(p_item uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  it     public.items;
  recips uuid[];
  r      uuid;
  rw     record;
  t      timestamptz;
begin
  delete from public.reminders where item_id = p_item and sent_at is null;
  select * into it from public.items where id = p_item;
  if it.id is null or it.status <> 'open' or cardinality(it.shared_with) = 0 then
    return;
  end if;

  recips := case when cardinality(it.assignees) > 0 then it.assignees
                 when it.designator_id is not null then array[it.designator_id]
                 else '{}' end;

  foreach r in array recips loop
    for rw in
      select o.id as row_id, o.due_at, it.due_has_time as has_time, false as is_payment
      from public.task_occurrences o
      where it.recurrence is not null and o.item_id = p_item and o.status = 'open'
        and o.due_at > now() and o.due_at < now() + interval '60 days'
      union all
      select p.id, public.local_at(p.due_on, '23:59'), false, true
      from public.expense_payments p
      where p.item_id = p_item and p.status = 'open'
        and p.due_on >= (now() at time zone 'Asia/Jerusalem')::date
        and p.due_on < (now() at time zone 'Asia/Jerusalem')::date + 60
      union all
      select null::uuid, it.due_at, it.due_has_time, it.kind = 'expense'
      where it.due_at is not null and it.recurrence is null
        and not exists (select 1 from public.expense_payments where item_id = p_item)
        and (it.due_at > now() or (not it.due_has_time and it.due_at > now() - interval '1 day'))
    loop
      t := public.compute_remind_at(rw.due_at, rw.has_time, rw.is_payment, it.reminder_offset_minutes, r);
      insert into public.reminders (household_id, item_id, row_id, user_id, due_at, remind_at)
      values (it.household_id, p_item, rw.row_id, r, rw.due_at, greatest(t, now()));
    end loop;
  end loop;
end $$;
revoke execute on function public.refresh_item_reminders(uuid) from public, anon, authenticated;

/**
 * Snooze ("הזכר לי בעוד"). p_minutes null = tomorrow at the user's untimed reminder time.
 * Only options ending by the due time are allowed, unless the item is already overdue.
 */
create function public.snooze_item(p_item uuid, p_row uuid, p_minutes int) returns timestamptz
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
  select * into it from public.items where id = p_item;
  select * into pr from public.user_prefs where user_id = auth.uid();

  if p_row is not null then
    select o.due_at, it.due_has_time into due, has_t from public.task_occurrences o where o.id = p_row;
    if due is null then
      select public.local_at(p.due_on, '23:59'), false into due, has_t from public.expense_payments p where p.id = p_row;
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

-- ---------------------------------------------------------------------------
-- tick: every minute (pg_cron). Turns due reminders into notifications and expires bin work.
-- ---------------------------------------------------------------------------
create function public.tick() returns void
language plpgsql security definer set search_path = '' as $$
declare
  rm  record;
  req public.bin_requests;
  sch public.bin_empty_schedules;
  body text;
begin
  for rm in
    select r.*, i.title, i.due_has_time, i.assignees, i.kind
    from public.reminders r join public.items i on i.id = r.item_id
    where r.sent_at is null and r.remind_at <= now() and i.status = 'open'
    for update of r skip locked
  loop
    body := public.fmt_due(rm.due_at, rm.due_has_time and rm.kind <> 'expense') || ' · ' ||
            case when cardinality(rm.assignees) = 0 then 'ללא אחראי — צריך למנות אחראי'
                 else public.assignee_label(rm.assignees) end;
    perform public.enqueue_notification(rm.user_id, 'reminder', rm.item_id, rm.title, body,
      '/item/' || rm.item_id || '?remind=1' || coalesce('&row=' || rm.row_id, ''), false);
    update public.reminders set sent_at = now() where id = rm.id;
  end loop;

  for req in select * from public.bin_requests where answer is null and expires_at <= now() loop
    perform public._answer_bin_request(req, 'expired');
  end loop;

  for sch in
    select s.* from public.bin_empty_schedules s
    where not s.cancelled and s.done_at is null and s.run_at <= now()
  loop
    if not exists (select 1 from public.members where user_id = sch.target_user_id and role = 'owner') then
      perform public._empty_bin(sch.target_user_id);
    end if;
    update public.bin_empty_schedules set done_at = now() where id = sch.id;
  end loop;
end $$;
revoke execute on function public.tick() from public, anon, authenticated;
