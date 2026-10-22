-- ============================================================================
-- items: one table for task / errand / shopping / expense, plus per-kind details,
-- recurring-task occurrences, expense payments and the change log.
-- ============================================================================

create table public.items (
  id                      uuid primary key default gen_random_uuid(),
  household_id            uuid not null references public.households (id) on delete cascade,
  kind                    text not null check (kind in ('task', 'errand', 'shopping', 'expense')),
  title                   text not null check (length(trim(title)) > 0),
  notes                   text,
  created_by              uuid not null default auth.uid() references auth.users (id),
  opened_at               timestamptz not null default now(),
  due_at                  timestamptz,
  due_has_time            boolean not null default false,
  status                  text not null default 'open' check (status in ('open', 'done', 'cancelled')),
  closed_at               timestamptz,
  closed_by               uuid references auth.users (id),
  visibility              text not null default 'shared' check (visibility in ('shared', 'private')),
  shared_with             uuid[] not null default '{}',
  assignees               uuid[] not null default '{}',
  designator_id           uuid references auth.users (id),
  -- [{user_id, at, was_assignee, was_designator, warned}]
  bin_holders             jsonb not null default '[]',
  -- {text, lat, lng, placeId, provider}
  location                jsonb,
  -- {freq, interval, count, until, endless}
  recurrence              jsonb,
  reminder_offset_minutes int check (reminder_offset_minutes >= 0),
  -- set by the client on an update to ask for a notification about a minor change; reset by trigger
  notify_minor            boolean not null default false,
  -- idempotency key for items queued offline
  client_id               uuid unique,
  updated_at              timestamptz not null default now(),
  updated_by              uuid references auth.users (id)
);
create index items_household_idx on public.items (household_id, kind, status);
create index items_shared_idx on public.items using gin (shared_with);
create index items_bin_idx on public.items using gin (bin_holders jsonb_path_ops);
create index items_closed_idx on public.items (closed_at) where status <> 'open';
create index items_due_idx on public.items (due_at);

create table public.shopping_details (
  item_id     uuid primary key references public.items (id) on delete cascade,
  quantity    numeric(10, 2),
  unit        text,
  category_id uuid references public.categories (id) on delete set null,
  product_id  uuid references public.products (id) on delete set null
);

create table public.expense_details (
  item_id         uuid primary key references public.items (id) on delete cascade,
  amount          numeric(12, 2) check (amount >= 0),
  is_estimate     boolean not null default true,
  payee           text,
  category_id     uuid references public.categories (id) on delete set null,
  method          text check (method in ('credit', 'cash', 'transfer', 'payment_app', 'check', 'standing_order')),
  card_label      text,
  card_last4      text check (card_last4 ~ '^[0-9]{4}$'),
  installments    int not null default 1 check (installments between 1 and 120),
  first_charge_on date,
  private_mode    text not null default 'shared' check (private_mode in ('shared', 'anonymous', 'hidden'))
);

create table public.task_occurrences (
  id      uuid primary key default gen_random_uuid(),
  item_id uuid not null references public.items (id) on delete cascade,
  due_at  timestamptz not null,
  status  text not null default 'open' check (status in ('open', 'done', 'skipped', 'cancelled')),
  done_by uuid references auth.users (id),
  done_at timestamptz,
  unique (item_id, due_at)
);
create index task_occurrences_due_idx on public.task_occurrences (due_at) where status = 'open';

create table public.expense_payments (
  id        uuid primary key default gen_random_uuid(),
  item_id   uuid not null references public.items (id) on delete cascade,
  seq       int not null,
  amount    numeric(12, 2) not null check (amount >= 0),
  due_on    date not null,
  status    text not null default 'open' check (status in ('open', 'paid', 'cancelled')),
  marked_by uuid references auth.users (id),
  marked_at timestamptz,
  unique (item_id, seq)
);
create index expense_payments_due_idx on public.expense_payments (due_on) where status = 'open';

create table public.item_history (
  id             bigint generated always as identity primary key,
  item_id        uuid not null references public.items (id) on delete cascade,
  actor_id       uuid references auth.users (id),
  changed_fields text[] not null,
  old_values     jsonb,
  new_values     jsonb,
  notified       boolean not null default false,
  at             timestamptz not null default now()
);
create index item_history_item_idx on public.item_history (item_id, at desc);

-- ---------------------------------------------------------------------------
-- Access helpers
-- ---------------------------------------------------------------------------
create function public.bin_entry(uid uuid) returns jsonb
language sql immutable set search_path = '' as $$
  select jsonb_build_array(jsonb_build_object('user_id', uid))
$$;

create function public.can_read_item(p_item uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.items i
    where i.id = p_item and public.is_member(i.household_id)
      and (auth.uid() = any (i.shared_with) or i.bin_holders @> public.bin_entry(auth.uid())))
$$;

create function public.can_write_item(p_item uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.items i
    where i.id = p_item and public.is_member(i.household_id) and auth.uid() = any (i.shared_with))
$$;

create function public.fmt_due(p_at timestamptz, p_has_time boolean) returns text
language sql stable set search_path = '' as $$
  select case
    when p_at is null then 'ללא תאריך'
    when p_has_time then to_char(p_at at time zone 'Asia/Jerusalem', 'DD.MM HH24:MI')
    else to_char(p_at at time zone 'Asia/Jerusalem', 'DD.MM') end
$$;

create function public.assignee_label(p_assignees uuid[]) returns text
language sql stable security definer set search_path = '' as $$
  select case
    when coalesce(cardinality(p_assignees), 0) = 0 then 'ללא אחראי'
    else (select string_agg(display_name, ' ו') from public.members where user_id = any (p_assignees)) end
$$;

-- ---------------------------------------------------------------------------
-- items: BEFORE INSERT — server-owned fields, sharing model, private rules
-- ---------------------------------------------------------------------------
create function public.items_before_insert() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is not null then
    new.created_by := auth.uid();
  end if;
  -- offline items keep the phone's time unless it is in the future
  new.opened_at := least(coalesce(new.opened_at, now()), now());
  new.bin_holders := '[]';
  new.notify_minor := false;
  new.updated_at := now();
  new.updated_by := new.created_by;

  if new.kind = 'shopping' then
    new.visibility := 'shared';
  end if;
  if new.visibility = 'private' then
    new.shared_with := array[new.created_by];
  else
    new.shared_with := public.active_member_ids(new.household_id);
  end if;
  if not (new.created_by = any (new.shared_with)) then
    raise exception 'אין הרשאה' using errcode = '42501';
  end if;

  new.assignees := array(select distinct a from unnest(new.assignees) a where a = any (new.shared_with));
  if new.designator_id is null or not (new.designator_id = any (new.shared_with)) then
    new.designator_id := new.created_by;
  end if;

  if new.status <> 'open' then
    new.closed_at := now();
    new.closed_by := new.created_by;
  else
    new.closed_at := null;
    new.closed_by := null;
  end if;
  return new;
end $$;

create trigger items_before_insert before insert on public.items
for each row execute function public.items_before_insert();

-- ---------------------------------------------------------------------------
-- items: BEFORE UPDATE — immutables, visibility switch, change log, notifications
-- ---------------------------------------------------------------------------
create function public.items_before_update() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  uid       uuid := auth.uid();
  server    boolean := public.is_server_op();
  changed   text[] := '{}';
  old_vals  jsonb := '{}';
  new_vals  jsonb := '{}';
  material  boolean;
  minor     boolean;
  recipient uuid;
  recipients uuid[];
  body      text;
  ntf_kind  text;
  bin_users uuid[];
begin
  new.id := old.id;
  new.household_id := old.household_id;
  new.created_by := old.created_by;
  new.opened_at := old.opened_at;
  new.client_id := old.client_id;
  if new.kind <> old.kind and not (new.kind in ('task', 'errand') and old.kind in ('task', 'errand')) then
    raise exception 'אפשר להחליף רק בין משימה לסידור';
  end if;

  if not server then
    new.bin_holders := old.bin_holders;
    new.shared_with := old.shared_with;
    if new.kind = 'shopping' then
      new.visibility := 'shared';
    end if;
    if new.visibility <> old.visibility then
      if uid <> old.created_by then
        raise exception 'רק מי שיצר את הפריט משנה את הנראות שלו' using errcode = '42501';
      end if;
      if new.visibility = 'private' then
        new.shared_with := array[old.created_by];
      else
        select coalesce(array_agg((e ->> 'user_id')::uuid), '{}') into bin_users
        from jsonb_array_elements(old.bin_holders) e;
        new.shared_with := array(select m from unnest(public.active_member_ids(old.household_id)) m
                                 where not (m = any (bin_users)));
      end if;
    end if;
  end if;

  new.assignees := array(select distinct a from unnest(new.assignees) a where a = any (new.shared_with));
  if new.designator_id is not null and not (new.designator_id = any (new.shared_with)) then
    new.designator_id := null;
  end if;
  if new.designator_id is null and cardinality(new.shared_with) > 0 and not server then
    new.designator_id := coalesce(uid, new.shared_with[1]);
  end if;

  if new.status <> old.status then
    if new.status = 'open' then
      new.closed_at := null;
      new.closed_by := null;
    else
      new.closed_at := now();
      new.closed_by := uid;
    end if;
  end if;

  -- change log ---------------------------------------------------------------
  if new.title is distinct from old.title then
    changed := array_append(changed, 'title');
    old_vals := old_vals || jsonb_build_object('title', old.title);
    new_vals := new_vals || jsonb_build_object('title', new.title);
  end if;
  if new.notes is distinct from old.notes then
    changed := array_append(changed, 'notes');
  end if;
  if new.due_at is distinct from old.due_at or new.due_has_time is distinct from old.due_has_time then
    changed := array_append(changed, 'due_at');
    old_vals := old_vals || jsonb_build_object('due_at', old.due_at);
    new_vals := new_vals || jsonb_build_object('due_at', new.due_at);
  end if;
  if new.assignees is distinct from old.assignees then
    changed := array_append(changed, 'assignees');
    old_vals := old_vals || jsonb_build_object('assignees', old.assignees);
    new_vals := new_vals || jsonb_build_object('assignees', new.assignees);
  end if;
  if new.status is distinct from old.status then
    changed := array_append(changed, 'status');
    old_vals := old_vals || jsonb_build_object('status', old.status);
    new_vals := new_vals || jsonb_build_object('status', new.status);
  end if;
  if new.visibility is distinct from old.visibility then
    changed := array_append(changed, 'visibility');
  end if;
  if new.location is distinct from old.location then
    changed := array_append(changed, 'location');
  end if;
  if new.recurrence is distinct from old.recurrence then
    changed := array_append(changed, 'recurrence');
  end if;
  if new.kind is distinct from old.kind then
    changed := array_append(changed, 'kind');
  end if;
  if new.designator_id is distinct from old.designator_id then
    changed := array_append(changed, 'designator_id');
  end if;
  if new.reminder_offset_minutes is distinct from old.reminder_offset_minutes then
    changed := array_append(changed, 'reminder');
  end if;

  if cardinality(changed) = 0 then
    new.notify_minor := false;
    return new;
  end if;
  new.updated_at := now();
  new.updated_by := uid;

  -- notifications -------------------------------------------------------------
  material := changed && array['due_at', 'assignees', 'status'];
  minor := not material and new.notify_minor and changed && array['title', 'notes'];

  if uid is not null and (material or minor) and coalesce(current_setting('app.silent', true), '') <> 'on' then
    recipients := array(select distinct r from unnest(old.assignees || new.assignees) r
                        where r <> uid and r = any (new.shared_with));
    if cardinality(new.assignees) = 0 and new.designator_id is not null and new.designator_id <> uid then
      recipients := array(select distinct r from unnest(recipients || new.designator_id) r);
    end if;

    if new.status <> old.status and new.status = 'done' then
      ntf_kind := 'status_mark';
      body := public.member_name(uid) || ' סימן/ה "' ||
              case new.kind when 'shopping' then 'נקנה' when 'expense' then 'שולם' else 'בוצע' end || '"';
    elsif new.status <> old.status and new.status = 'cancelled' then
      ntf_kind := 'material_change';
      body := public.member_name(uid) || ' ביטל/ה את הפריט';
    elsif material then
      ntf_kind := 'material_change';
      body := public.member_name(uid) || ': ' ||
        case
          when 'due_at' = any (changed) then 'תאריך היעד שונה ל-' || public.fmt_due(new.due_at, new.due_has_time)
          when 'assignees' = any (changed) then 'האחריות עברה ל' || public.assignee_label(new.assignees)
          else 'הפריט נפתח מחדש' end;
    else
      ntf_kind := 'minor_change';
      body := public.member_name(uid) || ' עדכן/ה ' ||
              case when 'title' = any (changed) then 'את הכותרת' else 'את ההערות' end;
    end if;

    foreach recipient in array recipients loop
      perform public.enqueue_notification(
        recipient, ntf_kind, new.id, new.title,
        body || ' · ' || public.fmt_due(new.due_at, new.due_has_time) || ' · ' || public.assignee_label(new.assignees),
        '/item/' || new.id, true);
    end loop;
  end if;

  insert into public.item_history (item_id, actor_id, changed_fields, old_values, new_values, notified)
  values (new.id, uid, changed, old_vals, new_vals, material or minor);

  new.notify_minor := false;
  return new;
end $$;

create trigger items_before_update before update on public.items
for each row execute function public.items_before_update();

-- ---------------------------------------------------------------------------
-- items: AFTER INSERT/UPDATE — side effects on occurrences, products, reminders
-- ---------------------------------------------------------------------------
create function public.items_after_write() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  prev text;
begin
  prev := public.begin_server_op();

  if tg_op = 'INSERT' then
    insert into public.item_history (item_id, actor_id, changed_fields)
    values (new.id, new.created_by, array['created']);
  end if;

  -- recurring tasks: (re)expand occurrences when the rule or anchor changed
  if new.kind in ('task', 'errand') and (
       tg_op = 'INSERT'
       or new.recurrence is distinct from old.recurrence
       or new.due_at is distinct from old.due_at) then
    perform public.regen_occurrences(new.id);
  end if;

  if tg_op = 'UPDATE' and new.status <> old.status then
    if new.status = 'cancelled' then
      update public.task_occurrences set status = 'cancelled'
      where item_id = new.id and status = 'open' and due_at > now();
    end if;
    if new.kind = 'shopping' and new.status = 'done' then
      update public.products p set last_bought_at = now()
      from public.shopping_details d
      where d.item_id = new.id and p.id = d.product_id;
    end if;
  end if;

  if tg_op = 'INSERT'
     or new.status is distinct from old.status
     or new.due_at is distinct from old.due_at
     or new.due_has_time is distinct from old.due_has_time
     or new.assignees is distinct from old.assignees
     or new.designator_id is distinct from old.designator_id
     or new.reminder_offset_minutes is distinct from old.reminder_offset_minutes then
    perform public.refresh_item_reminders(new.id);
  end if;

  perform public.end_server_op(prev);
  return null;
end $$;

create trigger items_after_insert after insert on public.items
for each row execute function public.items_after_write();
create trigger items_after_update after update on public.items
for each row execute function public.items_after_write();

-- ---------------------------------------------------------------------------
-- shopping_details: link to the product catalog, inherit category
-- ---------------------------------------------------------------------------
create function public.shopping_details_before_write() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  it   public.items;
  prod public.products;
begin
  select * into it from public.items where id = new.item_id;
  if it.kind <> 'shopping' then
    raise exception 'פרטי קנייה שייכים רק לפריט קנייה';
  end if;

  insert into public.products (household_id, name, name_key, category_id, last_quantity, last_unit)
  values (it.household_id, it.title, public.product_key(it.title), new.category_id, new.quantity, new.unit)
  on conflict (household_id, name_key) do update
    set name = excluded.name,
        category_id = coalesce(excluded.category_id, public.products.category_id),
        last_quantity = coalesce(excluded.last_quantity, public.products.last_quantity),
        last_unit = coalesce(excluded.last_unit, public.products.last_unit),
        last_added_at = now()
  returning * into prod;

  new.product_id := prod.id;
  new.category_id := coalesce(new.category_id, prod.category_id, public.fallback_shopping_category(it.household_id));
  if prod.category_id is null then
    update public.products set category_id = new.category_id where id = prod.id;
  end if;
  return new;
end $$;

create trigger shopping_details_before_insert before insert on public.shopping_details
for each row execute function public.shopping_details_before_write();
create trigger shopping_details_before_update before update of category_id, quantity, unit on public.shopping_details
for each row execute function public.shopping_details_before_write();

-- ---------------------------------------------------------------------------
-- expense_details: private mode drives the item's visibility
-- ---------------------------------------------------------------------------
create function public.expense_details_after_write() returns trigger
language plpgsql set search_path = '' as $$
begin
  update public.items
  set visibility = case when new.private_mode = 'shared' then 'shared' else 'private' end
  where id = new.item_id
    and visibility <> case when new.private_mode = 'shared' then 'shared' else 'private' end;
  return null;
end $$;

create trigger expense_details_after_write after insert or update of private_mode on public.expense_details
for each row execute function public.expense_details_after_write();

-- ---------------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------------
alter table public.items enable row level security;
alter table public.shopping_details enable row level security;
alter table public.expense_details enable row level security;
alter table public.task_occurrences enable row level security;
alter table public.expense_payments enable row level security;
alter table public.item_history enable row level security;

create policy items_read on public.items for select to authenticated
  using (public.is_member(household_id)
         and (auth.uid() = any (shared_with) or bin_holders @> public.bin_entry(auth.uid())));
create policy items_insert on public.items for insert to authenticated
  with check (public.is_member(household_id) and created_by = auth.uid());
create policy items_update on public.items for update to authenticated
  using (public.is_member(household_id) and auth.uid() = any (shared_with))
  with check (public.is_member(household_id));
-- no DELETE policy: removal goes through the bin functions

create policy shopping_details_read on public.shopping_details for select to authenticated
  using (public.can_read_item(item_id));
create policy shopping_details_write on public.shopping_details for insert to authenticated
  with check (public.can_write_item(item_id));
create policy shopping_details_update on public.shopping_details for update to authenticated
  using (public.can_write_item(item_id)) with check (public.can_write_item(item_id));

create policy expense_details_read on public.expense_details for select to authenticated
  using (public.can_read_item(item_id));
create policy expense_details_write on public.expense_details for insert to authenticated
  with check (public.can_write_item(item_id));
create policy expense_details_update on public.expense_details for update to authenticated
  using (public.can_write_item(item_id)) with check (public.can_write_item(item_id));

create policy occurrences_read on public.task_occurrences for select to authenticated
  using (public.can_read_item(item_id));
create policy occurrences_update on public.task_occurrences for update to authenticated
  using (public.can_write_item(item_id)) with check (public.can_write_item(item_id));

create policy payments_read on public.expense_payments for select to authenticated
  using (public.can_read_item(item_id));
create policy payments_update on public.expense_payments for update to authenticated
  using (public.can_write_item(item_id)) with check (public.can_write_item(item_id));

create policy history_read on public.item_history for select to authenticated
  using (public.can_read_item(item_id));
