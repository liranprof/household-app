-- Functional flows: recurrence, reminders, tick, installments, shopping catalog, categories, bin requests.
-- Run: npx supabase test db
begin;
create extension if not exists pgtap with schema extensions;
select plan(37);

insert into auth.users (id, email, aud, role)
values ('00000000-0000-0000-0000-00000000000a', 'owner@test.local', 'authenticated', 'authenticated'),
       ('00000000-0000-0000-0000-00000000000b', 'partner@test.local', 'authenticated', 'authenticated');

create function pg_temp.login(uid uuid) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
end $$;
create function pg_temp.logout() returns void language plpgsql as $$
begin
  perform set_config('role', 'postgres', true);
  perform set_config('request.jwt.claims', '', true);
end $$;
create function pg_temp.hh() returns uuid language sql as $$ select id from public.households limit 1 $$;
create function pg_temp.local(d date, t text) returns timestamptz language sql as $$
  select (d + t::time) at time zone 'Asia/Jerusalem' $$;

select pg_temp.login('00000000-0000-0000-0000-00000000000a');
select public.bootstrap_household('בית', 'בעלים');
select pg_temp.logout();
insert into public.members (user_id, household_id, display_name, email)
values ('00000000-0000-0000-0000-00000000000b', pg_temp.hh(), 'בת הזוג', 'partner@test.local');

-- ------------------------------------------------------------- bootstrap
select is((select count(*)::int from public.categories where kind = 'shopping' and is_default), 9, 'default shopping categories seeded');
select is((select count(*)::int from public.user_prefs), 2, 'prefs created for every member');

-- ------------------------------------------------------------- recurring tasks
select pg_temp.login('00000000-0000-0000-0000-00000000000a');
insert into public.items (id, household_id, kind, title, due_at, due_has_time, assignees, recurrence)
values ('20000000-0000-0000-0000-000000000001', pg_temp.hh(), 'task', 'השקיה',
        pg_temp.local(current_date + 1, '18:00'), true, array['00000000-0000-0000-0000-00000000000a'::uuid],
        '{"freq":"weekly","interval":1,"count":3}');
select is((select count(*)::int from public.task_occurrences where item_id = '20000000-0000-0000-0000-000000000001'), 3,
  'count-bounded recurrence expands to its occurrences');

update public.task_occurrences set status = 'done'
where id = (select id from public.task_occurrences where item_id = '20000000-0000-0000-0000-000000000001' order by due_at limit 1);
select is((select status from public.items where id = '20000000-0000-0000-0000-000000000001'), 'open',
  'item stays open while occurrences remain');
select is((select done_by from public.task_occurrences where item_id = '20000000-0000-0000-0000-000000000001' order by due_at limit 1),
  '00000000-0000-0000-0000-00000000000a'::uuid, 'done_by is recorded');

update public.task_occurrences set status = 'skipped' where item_id = '20000000-0000-0000-0000-000000000001' and status = 'open';
select is((select status from public.items where id = '20000000-0000-0000-0000-000000000001'), 'done',
  'bounded recurring task closes after the last occurrence is done or skipped');

insert into public.items (id, household_id, kind, title, due_at, recurrence)
values ('20000000-0000-0000-0000-000000000002', pg_temp.hh(), 'task', 'אשפה',
        pg_temp.local(current_date, '00:00') + interval '1 day', '{"freq":"daily","interval":1,"endless":true}');
select ok((select count(*) between 360 and 368 from public.task_occurrences where item_id = '20000000-0000-0000-0000-000000000002'),
  'endless recurrence is expanded 12 months ahead');

update public.items set recurrence = '{"freq":"weekly","interval":2,"count":4}' where id = '20000000-0000-0000-0000-000000000002';
select is((select count(*)::int from public.task_occurrences where item_id = '20000000-0000-0000-0000-000000000002'), 4,
  'editing the frequency recomputes the open future occurrences');

update public.items set status = 'cancelled' where id = '20000000-0000-0000-0000-000000000002';
select is((select count(*)::int from public.task_occurrences where item_id = '20000000-0000-0000-0000-000000000002' and status = 'open'), 0,
  'cancelling a recurring task cancels its open occurrences');

-- ------------------------------------------------------------- reminders
insert into public.items (id, household_id, kind, title, due_at, due_has_time, assignees)
values ('20000000-0000-0000-0000-000000000003', pg_temp.hh(), 'task', 'רופא שיניים',
        pg_temp.local(current_date + 2, '16:30'), true, array['00000000-0000-0000-0000-00000000000a'::uuid]);
select is((select remind_at from public.reminders where item_id = '20000000-0000-0000-0000-000000000003'),
  pg_temp.local(current_date + 2, '15:30'), 'timed item: reminder one hour before');

insert into public.items (id, household_id, kind, title, due_at, due_has_time, assignees)
values ('20000000-0000-0000-0000-000000000004', pg_temp.hh(), 'task', 'מאוחר בלילה',
        pg_temp.local(current_date + 2, '23:30'), true, array['00000000-0000-0000-0000-00000000000a'::uuid]);
select is((select remind_at from public.reminders where item_id = '20000000-0000-0000-0000-000000000004'),
  pg_temp.local(current_date + 3, '07:00'), 'a reminder inside quiet hours moves to 07:00');

insert into public.items (id, household_id, kind, title, due_at, due_has_time, assignees)
values ('20000000-0000-0000-0000-000000000005', pg_temp.hh(), 'task', 'בלי שעה',
        pg_temp.local(current_date + 2, '00:00'), false, '{}');
select is((select user_id from public.reminders where item_id = '20000000-0000-0000-0000-000000000005'),
  '00000000-0000-0000-0000-00000000000a'::uuid, 'item without assignee reminds its designator');
select is((select remind_at from public.reminders where item_id = '20000000-0000-0000-0000-000000000005'),
  pg_temp.local(current_date + 2, '09:00'), 'date-only item: reminder at 09:00 that day');

select lives_ok($$select public.snooze_item('20000000-0000-0000-0000-000000000003', null, 10)$$, 'snooze within the due time works');
select throws_ok($$select public.snooze_item('20000000-0000-0000-0000-000000000003', null, 60 * 24 * 5)$$,
  'P0001', null, 'snooze past the due time is refused');
select pg_temp.logout();

-- tick turns due reminders into notifications
update public.reminders set remind_at = now() - interval '1 minute' where item_id = '20000000-0000-0000-0000-000000000003';
select public.tick();
select is((select count(*)::int from public.notification_queue where item_id = '20000000-0000-0000-0000-000000000003' and kind = 'reminder'), 1,
  'tick queues a due reminder');
select ok((select bool_and(sent_at is not null) from public.reminders where item_id = '20000000-0000-0000-0000-000000000003'),
  'tick marks the reminder sent');

-- ------------------------------------------------------------- change notifications
select pg_temp.login('00000000-0000-0000-0000-00000000000b');
update public.items set due_at = due_at + interval '1 day' where id = '20000000-0000-0000-0000-000000000003';
update public.items set due_at = due_at + interval '1 day' where id = '20000000-0000-0000-0000-000000000003';
select pg_temp.logout();
select is((select (payload ->> 'count')::int from public.notification_queue
           where item_id = '20000000-0000-0000-0000-000000000003' and kind = 'material_change'), 2,
  'consecutive changes merge into one notification');
select is((select count(*)::int from public.notification_queue
           where item_id = '20000000-0000-0000-0000-000000000003' and user_id = '00000000-0000-0000-0000-00000000000b'), 0,
  'the editor is never notified about their own change');

select pg_temp.login('00000000-0000-0000-0000-00000000000b');
update public.items set notes = 'הערה' where id = '20000000-0000-0000-0000-000000000003';
select pg_temp.logout();
select is((select count(*)::int from public.notification_queue where item_id = '20000000-0000-0000-0000-000000000003' and kind = 'minor_change'), 0,
  'minor change without "שלח התראה" does not notify');
select ok((select 'notes' = any (changed_fields) from public.item_history
           where item_id = '20000000-0000-0000-0000-000000000003' order by id desc limit 1), 'minor change is logged');

-- ------------------------------------------------------------- expenses
select pg_temp.login('00000000-0000-0000-0000-00000000000a');
insert into public.items (id, household_id, kind, title, assignees)
values ('20000000-0000-0000-0000-000000000010', pg_temp.hh(), 'expense', 'טלוויזיה', array['00000000-0000-0000-0000-00000000000a'::uuid]);
insert into public.expense_details (item_id, amount, is_estimate, method, installments, first_charge_on)
values ('20000000-0000-0000-0000-000000000010', 300, true, 'credit', 3, current_date);
select throws_ok($$select public.mark_expense_paid('20000000-0000-0000-0000-000000000010')$$, '23514', null,
  'an estimate cannot be marked paid');
select lives_ok($$select public.mark_expense_paid('20000000-0000-0000-0000-000000000010', 300, 'credit')$$,
  'marking paid with a final amount opens the series');
select is((select count(*)::int from public.expense_payments where item_id = '20000000-0000-0000-0000-000000000010'), 3, 'three installments');
select is((select status from public.items where id = '20000000-0000-0000-0000-000000000010'), 'open', 'series keeps the expense open');
select public.close_expense_balance('20000000-0000-0000-0000-000000000010', 'cancelled');
select is((select status from public.items where id = '20000000-0000-0000-0000-000000000010'), 'done', 'closing the balance closes the expense');
select is((select amount from public.expense_details where item_id = '20000000-0000-0000-0000-000000000010'), 100.00,
  'cancelled balance updates the amount to what was paid');

-- ------------------------------------------------------------- shopping catalog + categories
insert into public.items (id, household_id, kind, title)
values ('20000000-0000-0000-0000-000000000020', pg_temp.hh(), 'shopping', 'חלב');
insert into public.shopping_details (item_id, quantity, unit) values ('20000000-0000-0000-0000-000000000020', 2, 'ליטר');
select is((select c.system_name from public.shopping_details d join public.categories c on c.id = d.category_id
           where d.item_id = '20000000-0000-0000-0000-000000000020'), 'שונות', 'unknown product falls back to "שונות"');
select is((select last_quantity from public.products where name_key = 'חלב'), 2.00, 'product saved in the catalog');
update public.items set status = 'done' where id = '20000000-0000-0000-0000-000000000020';
select ok((select last_bought_at is not null from public.products where name_key = 'חלב'), '"נקנה" updates the product');
select pg_temp.logout();

select pg_temp.login('00000000-0000-0000-0000-00000000000b');
insert into public.categories (id, household_id, kind, system_name)
values ('30000000-0000-0000-0000-000000000001', pg_temp.hh(), 'shopping', 'חיות מחמד');
insert into public.category_name_requests (household_id, category_id, new_name)
values (pg_temp.hh(), '30000000-0000-0000-0000-000000000001', 'חיות');
select pg_temp.logout();
select is((select count(*)::int from public.notification_queue where kind = 'category_rename_request'
           and user_id = '00000000-0000-0000-0000-00000000000a'), 1, 'rename request notifies the admins');
select pg_temp.login('00000000-0000-0000-0000-00000000000a');
select public.decide_category_rename((select id from public.category_name_requests limit 1), true);
select is((select system_name from public.categories where id = '30000000-0000-0000-0000-000000000001'), 'חיות',
  'approved request renames the system name');
update public.products set category_id = '30000000-0000-0000-0000-000000000001' where name_key = 'חלב';
delete from public.categories where id = '30000000-0000-0000-0000-000000000001';
select is((select c.system_name from public.products p join public.categories c on c.id = p.category_id where p.name_key = 'חלב'),
  'שונות', 'deleting a category moves its products to "שונות"');

-- ------------------------------------------------------------- bin requests
insert into public.items (id, household_id, kind, title, assignees)
values ('20000000-0000-0000-0000-000000000030', pg_temp.hh(), 'task', 'משותפת לשנינו',
        array['00000000-0000-0000-0000-00000000000a'::uuid, '00000000-0000-0000-0000-00000000000b'::uuid]);
select public.move_to_bin('20000000-0000-0000-0000-000000000030');
select pg_temp.logout();
select pg_temp.login('00000000-0000-0000-0000-00000000000b');
select public.answer_bin_request((select id from public.bin_requests where item_id = '20000000-0000-0000-0000-000000000030'), true);
select is((select assignees from public.items where id = '20000000-0000-0000-0000-000000000030'),
  array['00000000-0000-0000-0000-00000000000b'::uuid], '"keep" leaves the item with the other assignee only');
select pg_temp.logout();

select pg_temp.login('00000000-0000-0000-0000-00000000000a');
insert into public.items (id, household_id, kind, title, assignees)
values ('20000000-0000-0000-0000-000000000031', pg_temp.hh(), 'task', 'לא ענו', array['00000000-0000-0000-0000-00000000000b'::uuid]);
select public.move_to_bin('20000000-0000-0000-0000-000000000031');
select pg_temp.logout();
update public.bin_requests set expires_at = now() - interval '1 minute' where item_id = '20000000-0000-0000-0000-000000000031';
select public.tick();
select ok((select bin_holders @> public.bin_entry('00000000-0000-0000-0000-00000000000b')
           from public.items where id = '20000000-0000-0000-0000-000000000031'),
  'an unanswered request moves the item to that user''s bin after 24h');

select pg_temp.login('00000000-0000-0000-0000-00000000000a');
select public.schedule_bin_empty('00000000-0000-0000-0000-00000000000b');
select pg_temp.logout();
update public.bin_empty_schedules set run_at = now() - interval '1 minute';
select public.tick();
select ok((select not bin_holders @> public.bin_entry('00000000-0000-0000-0000-00000000000b')
           from public.items where id = '20000000-0000-0000-0000-000000000031'),
  'scheduled bin emptying purges the target''s bin (the item stays in the owner''s bin)');

-- ------------------------------------------------------------- nightly
select lives_ok($$select public.nightly()$$, 'nightly job runs');

select * from finish();
rollback;
