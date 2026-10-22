-- ============================================================================
-- retention (12 months on the server), scheduled jobs, realtime publication
-- ============================================================================

/** Items finishing their 12 months this calendar month, as seen by the current user (for export). */
create function public.expiring_this_month() returns setof public.items
language sql stable security invoker set search_path = '' as $$
  select * from public.items
  where status <> 'open'
    and closed_at < (date_trunc('month', now() at time zone 'Asia/Jerusalem') + interval '1 month'
                     - interval '12 months') at time zone 'Asia/Jerusalem'
    and auth.uid() = any (shared_with)
  order by closed_at
$$;

create function public.nightly() returns void
language plpgsql security definer set search_path = '' as $$
declare
  it    record;
  ent   record;
  m     record;
  cnt   int;
  cutoff timestamptz := now() - interval '12 months';
  prev  text;
  prev_s text;
begin
  prev := public.begin_server_op();
  prev_s := public.set_silent(true);

  -- endless recurrences: keep 12 months expanded; rolling reminder window for multi-row items
  for it in
    select id, recurrence from public.items
    where status = 'open' and (recurrence is not null or kind = 'expense')
  loop
    if coalesce((it.recurrence ->> 'endless')::boolean, false) then
      perform public.regen_occurrences(it.id);
    end if;
    perform public.refresh_item_reminders(it.id);
  end loop;

  -- finished items: delete 12 months after they finished (attachments go with them)
  insert into public.storage_gc (path)
  select a.storage_path from public.attachments a join public.items i on i.id = a.item_id
  where i.status <> 'open' and i.closed_at < cutoff
  on conflict do nothing;
  delete from public.items where status <> 'open' and closed_at < cutoff;

  -- finished occurrences / payments inside items that are still open
  delete from public.task_occurrences where status <> 'open' and coalesce(done_at, due_at) < cutoff;

  -- bin: warn 24h before an entry turns 12 months old, then purge it for that user only
  for ent in
    select i.id, i.title, (e ->> 'user_id')::uuid as user_id, (e ->> 'at')::timestamptz as at,
           coalesce((e ->> 'warned')::boolean, false) as warned
    from public.items i, jsonb_array_elements(i.bin_holders) e
  loop
    if ent.at < cutoff then
      perform public._bin_purge(ent.id, ent.user_id);
    elsif ent.at < cutoff + interval '1 day' and not ent.warned then
      perform public.enqueue_notification(ent.user_id, 'bin_empty_warning', null, 'פריט בסל יימחק מחר',
        '"' || ent.title || '" נמצא בסל 12 חודשים ויימחק בעוד 24 שעות.', '/bin', false);
      update public.items
      set bin_holders = (select jsonb_agg(case when (e ->> 'user_id')::uuid = ent.user_id
                                               then e || '{"warned":true}' else e end)
                         from jsonb_array_elements(bin_holders) e)
      where id = ent.id;
    end if;
  end loop;

  -- products not bought for 12 months leave the catalog
  delete from public.products where coalesce(last_bought_at, last_added_at) < cutoff;

  -- sent notifications and reminders are kept a month for debugging
  delete from public.notification_queue where sent_at < now() - interval '1 month';
  delete from public.reminders where sent_at < now() - interval '1 month';
  delete from public.bin_requests where answer is not null and answered_at < now() - interval '1 month';

  -- first of the month: "X items will be deleted this month"
  if extract(day from now() at time zone 'Asia/Jerusalem') = 1 then
    for m in select user_id from public.members where active loop
      select count(*) into cnt from public.items
      where status <> 'open' and m.user_id = any (shared_with)
        and closed_at < (date_trunc('month', now() at time zone 'Asia/Jerusalem') + interval '1 month'
                         - interval '12 months') at time zone 'Asia/Jerusalem';
      if cnt > 0 then
        perform public.enqueue_notification(m.user_id, 'monthly_purge', null, 'מחיקה חודשית',
          'החודש יימחקו ' || cnt || ' פריטים מההיסטוריה. אפשר לייצא אותם ל-Excel.', '/history?expiring=1', false);
      end if;
    end loop;
  end if;

  perform public.restore_silent(prev_s);
  perform public.end_server_op(prev);
end $$;
revoke execute on function public.nightly() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Scheduled jobs
-- The push sender is an Edge Function; its URL and shared secret live in Vault:
--   select vault.create_secret('https://<ref>.supabase.co', 'project_url');
--   select vault.create_secret('<random>', 'cron_secret');
-- ---------------------------------------------------------------------------
create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;

create function public.call_cron_function() returns void
language plpgsql security definer set search_path = '' as $$
declare
  url    text;
  secret text;
begin
  select decrypted_secret into url from vault.decrypted_secrets where name = 'project_url';
  select decrypted_secret into secret from vault.decrypted_secrets where name = 'cron_secret';
  if url is null or secret is null then
    return;
  end if;
  perform net.http_post(
    url := url || '/functions/v1/cron-tick',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', secret),
    body := '{}'::jsonb,
    timeout_milliseconds := 30000);
end $$;
revoke execute on function public.call_cron_function() from public, anon, authenticated;

select cron.schedule('household-tick', '* * * * *', $$select public.tick(); select public.call_cron_function();$$);
-- 01:00 UTC = 03:00/04:00 Israel time
select cron.schedule('household-nightly', '0 1 * * *', $$select public.nightly();$$);

-- ---------------------------------------------------------------------------
-- Realtime: screens refresh live when the other person changes something
-- ---------------------------------------------------------------------------
alter publication supabase_realtime add table
  public.items, public.shopping_details, public.expense_details, public.task_occurrences,
  public.expense_payments, public.bin_requests, public.category_name_requests, public.categories,
  public.attachments, public.members;
