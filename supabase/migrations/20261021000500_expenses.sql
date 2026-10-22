-- ============================================================================
-- expenses: payments, installments, closing the balance, anonymous report totals.
-- The app only records payments — nothing is ever marked paid automatically.
-- ============================================================================

create function public.payments_before_write() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  det public.expense_details;
begin
  if tg_op = 'UPDATE' and not public.is_server_op() then
    new.item_id := old.item_id;
    new.seq := old.seq;
  end if;

  if new.status = 'paid' and (tg_op = 'INSERT' or old.status <> 'paid') then
    select * into det from public.expense_details where item_id = new.item_id;
    if det.amount is null or det.is_estimate or det.method is null then
      raise exception 'לפני סימון "שולם" צריך סכום סופי ואמצעי תשלום' using errcode = '23514';
    end if;
  end if;

  if tg_op = 'INSERT' or new.status <> old.status then
    if new.status = 'open' then
      new.marked_by := null;
      new.marked_at := null;
    else
      new.marked_by := auth.uid();
      new.marked_at := now();
    end if;
  end if;
  return new;
end $$;

create trigger payments_before_insert before insert on public.expense_payments
for each row execute function public.payments_before_write();
create trigger payments_before_update before update on public.expense_payments
for each row execute function public.payments_before_write();

/** Item is done once every payment row is settled and at least one was paid. */
create function public.sync_expense_status(p_item uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  open_n int;
  paid_n int;
  total_n int;
  cur text;
  target text;
  prev text;
begin
  select count(*) filter (where status = 'open'), count(*) filter (where status = 'paid'), count(*)
  into open_n, paid_n, total_n
  from public.expense_payments where item_id = p_item;
  select status into cur from public.items where id = p_item;

  target := case
    when total_n = 0 then cur
    when open_n > 0 then 'open'
    when paid_n > 0 then 'done'
    else 'cancelled' end;

  if target <> cur then
    prev := public.begin_server_op();
    update public.items set status = target where id = p_item;
    perform public.end_server_op(prev);
  end if;
end $$;

create function public.payments_after_write() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  it    public.items;
  total int;
  prev_s text;
begin
  if tg_op = 'UPDATE' and new.status = old.status and new.amount = old.amount then
    return null;
  end if;
  select * into it from public.items where id = new.item_id;
  select count(*) into total from public.expense_payments where item_id = new.item_id and status <> 'cancelled';

  -- only intermediate installments notify here; the final one is announced by the item itself
  prev_s := public.set_silent(false);
  if new.status = 'paid' and (tg_op = 'INSERT' or old.status <> 'paid') and total > 1 and auth.uid() is not null then
    perform public.enqueue_notification(
      a, 'status_mark', it.id, it.title,
      public.member_name(auth.uid()) || ' סימן/ה "שולם" לתשלום ' || new.seq || ' מתוך ' || total ||
        ' · ' || new.amount || ' ₪',
      '/item/' || it.id, true)
    from unnest(it.assignees) a where a <> auth.uid();
  end if;
  perform public.restore_silent(prev_s);

  perform public.sync_expense_status(new.item_id);
  perform public.refresh_item_reminders(new.item_id);
  return null;
end $$;

create trigger payments_after_insert after insert on public.expense_payments
for each row execute function public.payments_after_write();
create trigger payments_after_update after update on public.expense_payments
for each row execute function public.payments_after_write();

/**
 * Mark the expense (or its next installment) as paid.
 * First call on an expense with installments opens the whole series.
 * Optional p_amount / p_method finalize the amount at the same time ("already paid").
 */
create function public.mark_expense_paid(p_item uuid, p_amount numeric default null, p_method text default null)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  det   public.expense_details;
  nxt   uuid;
  n     int;
  per   numeric(12, 2);
  first date;
  i     int;
  prev  text;
begin
  if not public.can_write_item(p_item) then
    raise exception 'אין הרשאה' using errcode = '42501';
  end if;

  if p_amount is not null or p_method is not null then
    update public.expense_details
    set amount = coalesce(p_amount, amount), method = coalesce(p_method, method), is_estimate = false
    where item_id = p_item;
  end if;
  select * into det from public.expense_details where item_id = p_item;
  if det.item_id is null then
    raise exception 'זו לא הוצאה';
  end if;

  select id into nxt from public.expense_payments where item_id = p_item and status = 'open' order by seq limit 1;
  if nxt is not null then
    update public.expense_payments set status = 'paid' where id = nxt;
    return nxt;
  end if;

  if exists (select 1 from public.expense_payments where item_id = p_item) then
    raise exception 'כל התשלומים כבר סומנו';
  end if;

  n := greatest(det.installments, 1);
  first := coalesce(det.first_charge_on, (now() at time zone 'Asia/Jerusalem')::date);
  per := trunc(coalesce(det.amount, 0) / n, 2);

  prev := public.begin_server_op();
  for i in 1..n loop
    insert into public.expense_payments (item_id, seq, amount, due_on, status)
    values (p_item, i,
            case when i = n then coalesce(det.amount, 0) - per * (n - 1) else per end,
            (first + make_interval(months => i - 1))::date,
            case when i = 1 then 'paid' else 'open' end)
    returning case when i = 1 then id else nxt end into nxt;
  end loop;
  perform public.end_server_op(prev);
  return nxt;
end $$;

/** "סגור יתרה": p_mode = 'paid' records one payment for the remaining balance; 'cancelled' drops it. */
create function public.close_expense_balance(p_item uuid, p_mode text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  remaining numeric(12, 2);
  paid_sum  numeric(12, 2);
  next_seq  int;
  prev      text;
begin
  if not public.can_write_item(p_item) then
    raise exception 'אין הרשאה' using errcode = '42501';
  end if;
  if p_mode not in ('paid', 'cancelled') then
    raise exception 'מצב לא חוקי';
  end if;

  if not exists (select 1 from public.expense_payments where item_id = p_item) then
    if p_mode = 'paid' then
      perform public.mark_expense_paid(p_item);
    else
      update public.items set status = 'cancelled' where id = p_item;
    end if;
    return;
  end if;

  select coalesce(sum(amount) filter (where status = 'open'), 0),
         coalesce(sum(amount) filter (where status = 'paid'), 0),
         coalesce(max(seq), 0) + 1
  into remaining, paid_sum, next_seq
  from public.expense_payments where item_id = p_item;

  prev := public.begin_server_op();
  update public.expense_payments set status = 'cancelled' where item_id = p_item and status = 'open';
  if p_mode = 'paid' and remaining > 0 then
    insert into public.expense_payments (item_id, seq, amount, due_on, status)
    values (p_item, next_seq, remaining, (now() at time zone 'Asia/Jerusalem')::date, 'paid');
  elsif p_mode = 'cancelled' then
    update public.expense_details set amount = paid_sum where item_id = p_item;
  end if;
  perform public.end_server_op(prev);
  perform public.sync_expense_status(p_item);
end $$;

/**
 * Shared-report row for other members' anonymous private expenses: totals only, nothing identifying.
 * p_basis: 'charge' (by payment month) or 'purchase' (by expense opening month).
 */
create function public.anonymous_private_totals(p_from date, p_to date, p_basis text default 'charge')
returns table (month date, paid numeric, expected numeric)
language sql stable security definer set search_path = '' as $$
  with mine as (
    select i.id, i.opened_at
    from public.items i
    join public.expense_details d on d.item_id = i.id
    where i.household_id = public.my_household()
      and i.kind = 'expense' and d.private_mode = 'anonymous' and i.created_by <> auth.uid()
  )
  select date_trunc('month', case when p_basis = 'purchase'
                                  then (m.opened_at at time zone 'Asia/Jerusalem')::date
                                  else p.due_on end)::date as month,
         sum(p.amount) filter (where p.status = 'paid'),
         sum(p.amount) filter (where p.status = 'open')
  from mine m
  join public.expense_payments p on p.item_id = m.id
  where (case when p_basis = 'purchase' then (m.opened_at at time zone 'Asia/Jerusalem')::date else p.due_on end)
        between p_from and p_to
  group by 1
  order by 1
$$;
