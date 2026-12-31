-- Permission tests from the spec ("בדיקות אוטומטיות להרשאות"). Run: npx supabase test db
begin;
create extension if not exists pgtap with schema extensions;
select plan(15);

-- ---------------------------------------------------------------- fixtures
insert into auth.users (id, email, aud, role)
values ('00000000-0000-0000-0000-00000000000a', 'owner@test.local', 'authenticated', 'authenticated'),
       ('00000000-0000-0000-0000-00000000000b', 'partner@test.local', 'authenticated', 'authenticated'),
       ('00000000-0000-0000-0000-00000000000c', 'stranger@test.local', 'authenticated', 'authenticated');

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

select pg_temp.login('00000000-0000-0000-0000-00000000000a');
select public.bootstrap_household('בית', 'בעלים');
select pg_temp.logout();

insert into public.members (user_id, household_id, display_name, email, role)
select '00000000-0000-0000-0000-00000000000b', id, 'בת הזוג', 'partner@test.local', 'member' from public.households;

-- owner creates a shared task, a private anonymous expense and a private hidden one
select pg_temp.login('00000000-0000-0000-0000-00000000000a');
insert into public.items (id, household_id, kind, title, assignees, opened_at)
select '10000000-0000-0000-0000-000000000001', id, 'task', 'משימה משותפת',
       array['00000000-0000-0000-0000-00000000000a'::uuid], now() - interval '1 day' from public.households;
insert into public.items (id, household_id, kind, title, visibility)
select '10000000-0000-0000-0000-000000000002', id, 'expense', 'הפתעה', 'private' from public.households;
insert into public.expense_details (item_id, amount, is_estimate, method, private_mode)
values ('10000000-0000-0000-0000-000000000002', 500, false, 'cash', 'anonymous');
select public.mark_expense_paid('10000000-0000-0000-0000-000000000002');
select pg_temp.logout();

-- ---------------------------------------------------------------- tests
-- 1-2: the other member can't read the owner's private expense, and sees only an aggregated anonymous total
select pg_temp.login('00000000-0000-0000-0000-00000000000b');
select is((select count(*)::int from public.items where id = '10000000-0000-0000-0000-000000000002'), 0,
  'a member cannot read another member''s private expense');
select is((select sum(paid)::numeric from public.anonymous_private_totals(current_date - 31, current_date + 31)), 500::numeric,
  'anonymous private expenses appear only as a total');
select is((select count(*)::int from public.expense_payments where item_id = '10000000-0000-0000-0000-000000000002'), 0,
  'payments of a private expense are hidden too');
select is((select count(*)::int from public.items where id = '10000000-0000-0000-0000-000000000001'), 1,
  'shared items are visible to the other member');
select pg_temp.logout();

-- 5: a non-member sees nothing
select pg_temp.login('00000000-0000-0000-0000-00000000000c');
select is((select count(*)::int from public.items), 0, 'a non-member sees no items');
select is((select count(*)::int from public.members), 0, 'a non-member sees no members');
select pg_temp.logout();

-- 7-9: an extra admin can't appoint admins or act on the owner
update public.members set role = 'admin' where user_id = '00000000-0000-0000-0000-00000000000b';
insert into auth.users (id, email, aud, role) values ('00000000-0000-0000-0000-00000000000d', 'kid@test.local', 'authenticated', 'authenticated');
insert into public.members (user_id, household_id, display_name, email)
select '00000000-0000-0000-0000-00000000000d', id, 'ילד', 'kid@test.local' from public.households;

select pg_temp.login('00000000-0000-0000-0000-00000000000b');
select throws_ok($$update public.members set role = 'admin' where user_id = '00000000-0000-0000-0000-00000000000d'$$,
  '42501', null, 'an admin who is not the owner cannot appoint admins');
select throws_ok($$update public.members set active = false where user_id = '00000000-0000-0000-0000-00000000000a'$$,
  '42501', null, 'nobody can disable the owner');
select throws_ok($$select public.schedule_bin_empty('00000000-0000-0000-0000-00000000000a')$$,
  '42501', null, 'nobody can empty the owner''s bin');
select pg_temp.logout();

-- 10: nobody can change the opening date
select pg_temp.login('00000000-0000-0000-0000-00000000000a');
update public.items set opened_at = now() - interval '1 year' where id = '10000000-0000-0000-0000-000000000001';
select ok((select opened_at > now() - interval '2 days' from public.items where id = '10000000-0000-0000-0000-000000000001'),
  'opened_at cannot be changed');

-- 11: a future opening date from the phone is clamped to the server time
insert into public.items (id, household_id, kind, title, opened_at)
select '10000000-0000-0000-0000-000000000003', id, 'task', 'מהעתיד', now() + interval '3 days' from public.households;
select ok((select opened_at <= now() from public.items where id = '10000000-0000-0000-0000-000000000003'),
  'opened_at in the future is replaced by the server time');

-- 12-13: whoever binned an item can't edit it, only restore or purge
select public.move_to_bin('10000000-0000-0000-0000-000000000001');
update public.items set title = 'שונה' where id = '10000000-0000-0000-0000-000000000001';
select pg_temp.logout();
select is((select title from public.items where id = '10000000-0000-0000-0000-000000000001'), 'משימה משותפת',
  'a user who binned an item cannot edit it');
select is((select count(*)::int from public.bin_requests where item_id = '10000000-0000-0000-0000-000000000001'), 2,
  'binning the only assignee''s item asks every other sharer');

-- 14-16: the row is deleted only when nobody holds it
select pg_temp.login('00000000-0000-0000-0000-00000000000a');
select public.purge_from_bin('10000000-0000-0000-0000-000000000001');
select pg_temp.logout();
select is((select count(*)::int from public.items where id = '10000000-0000-0000-0000-000000000001'), 1,
  'an item still shared with others survives one user''s purge');

select pg_temp.login('00000000-0000-0000-0000-00000000000b');
select public.move_to_bin('10000000-0000-0000-0000-000000000001');
select public.purge_from_bin('10000000-0000-0000-0000-000000000001');
select pg_temp.logout();
select pg_temp.login('00000000-0000-0000-0000-00000000000d');
select public.move_to_bin('10000000-0000-0000-0000-000000000001');
select public.purge_from_bin('10000000-0000-0000-0000-000000000001');
select pg_temp.logout();
select is((select count(*)::int from public.items where id = '10000000-0000-0000-0000-000000000001'), 0,
  'the item is deleted once nobody holds it');

select * from finish();
rollback;
