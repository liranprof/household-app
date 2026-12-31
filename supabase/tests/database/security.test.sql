-- Security regressions from the 2026-10-22 review. Run: npx supabase test db
begin;
create extension if not exists pgtap with schema extensions;
select plan(15);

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

select pg_temp.login('00000000-0000-0000-0000-00000000000a');
select public.bootstrap_household('בית', 'בעלים');
select pg_temp.logout();
insert into public.members (user_id, household_id, display_name, email)
select '00000000-0000-0000-0000-00000000000b', id, 'בת הזוג', 'partner@test.local' from public.households;

-- anonymous visitors can call nothing
select ok(not has_function_privilege('anon', 'public.bootstrap_household(text, text)', 'execute'), 'anon cannot bootstrap');
select ok(not has_function_privilege('anon', 'public.anonymous_private_totals(date, date, text)', 'execute'), 'anon cannot read report totals');
select ok(not has_function_privilege('anon', 'public.is_member(uuid)', 'execute'), 'anon cannot probe membership');

-- internal helpers are not part of the API
select ok(not has_function_privilege('authenticated', 'public.sync_expense_status(uuid)', 'execute'), 'sync_expense_status is internal');
select ok(not has_function_privilege('authenticated', 'public.member_name(uuid)', 'execute'), 'member_name is internal');
select ok(not has_function_privilege('authenticated', 'public.active_member_ids(uuid)', 'execute'), 'active_member_ids is internal');
select ok(has_function_privilege('authenticated', 'public.move_to_bin(uuid)', 'execute'), 'API functions stay callable when signed in');

-- first-time owner setup is server-only, and only while no household exists
select ok(not has_function_privilege('authenticated', 'public._bootstrap_household(uuid, text, text)', 'execute')
          and not has_function_privilege('anon', 'public._bootstrap_household(uuid, text, text)', 'execute'),
  'only the setup function (service_role) can create the owner household');
select ok(has_function_privilege('service_role', 'public._bootstrap_household(uuid, text, text)', 'execute'), 'service_role can run setup');
select throws_ok($$select public._bootstrap_household('00000000-0000-0000-0000-00000000000b', 'שני', 'שני')$$,
  '42501', null, 'setup refuses once a household exists');

-- designator role is handed over only by the designator
select pg_temp.login('00000000-0000-0000-0000-00000000000a');
insert into public.items (id, household_id, kind, title)
select '40000000-0000-0000-0000-000000000001', id, 'task', 'ללא אחראי' from public.households;
select pg_temp.logout();
select pg_temp.login('00000000-0000-0000-0000-00000000000b');
update public.items set designator_id = '00000000-0000-0000-0000-00000000000b' where id = '40000000-0000-0000-0000-000000000001';
select pg_temp.logout();
select is((select designator_id from public.items where id = '40000000-0000-0000-0000-000000000001'),
  '00000000-0000-0000-0000-00000000000a'::uuid, 'a non-designator cannot take the designator role');
select pg_temp.login('00000000-0000-0000-0000-00000000000a');
update public.items set designator_id = '00000000-0000-0000-0000-00000000000b' where id = '40000000-0000-0000-0000-000000000001';
select pg_temp.logout();
select is((select designator_id from public.items where id = '40000000-0000-0000-0000-000000000001'),
  '00000000-0000-0000-0000-00000000000b'::uuid, 'the designator can hand the role over');

-- expense details only on expenses
select pg_temp.login('00000000-0000-0000-0000-00000000000a');
select throws_ok($$insert into public.expense_details (item_id, amount) values ('40000000-0000-0000-0000-000000000001', 5)$$,
  'P0001', null, 'expense details cannot be attached to a task');

-- snooze row must belong to the item
insert into public.items (id, household_id, kind, title, due_at, recurrence)
select '40000000-0000-0000-0000-000000000002', id, 'task', 'חוזרת', now() + interval '2 days', '{"freq":"daily","interval":1,"count":2}'
from public.households;
select throws_ok(format($$select public.snooze_item('40000000-0000-0000-0000-000000000001', %L, 5)$$,
  (select id from public.task_occurrences where item_id = '40000000-0000-0000-0000-000000000002' limit 1)),
  'P0001', null, 'snooze rejects a row of another item');
select lives_ok(format($$select public.snooze_item('40000000-0000-0000-0000-000000000002', %L, 5)$$,
  (select id from public.task_occurrences where item_id = '40000000-0000-0000-0000-000000000002' limit 1)),
  'snooze accepts a row of the same item');
select pg_temp.logout();

select * from finish();
rollback;
