\o /dev/null
\echo '--- a confirmed order belongs to the confirmer who confirmed it'
begin;
set constraints all immediate;
select tests.login(null);
create temp table ids as select
  tests.create_user('co_m@t', 'manager') as mgr,
  tests.create_user('co_a@t', 'agent', true, 50) as a,
  tests.create_user('co_r@t', 'agent', true, 50) as r;
grant select on ids to authenticated;
-- r is a confirmer who was also given orders.manage (like rokaya)
update public.profiles set permissions = array['orders.manage'] where id = (select r from ids);
update public.app_settings set value = value || '{"auto_assign_enabled": false, "shared_pool_enabled": true}' where key = 'assignment';
create temp table t as select tests.new_order('Own 1', '0555444111') as o1, tests.new_order('Own 2', '0555444222') as o2,
  tests.new_order('Own 3', '0555444333') as o3;
grant select on t to authenticated;
select public._assign_to((select o1 from t), (select a from ids), 'manual', null);
select public._assign_to((select o2 from t), (select a from ids), 'manual', null);
select public._assign_to((select o3 from t), (select a from ids), 'manual', null);

-- r (agent + orders.manage) confirms an order held by a: it becomes hers
select tests.login((select r from ids)); set role authenticated;
select public.claim_shared_order((select o1 from t)); -- no claim for a "manager"
select public.set_confirmation_status((select o1 from t), 'confirmed', null);
reset role;
select tests.assert((select assigned_to from public.orders where id = (select o1 from t)) = (select r from ids), 'confirmed order belongs to r');
select tests.assert((select confirmation_status = 'confirmed' from public.orders where id = (select o1 from t)), 'o1 confirmed');
select tests.assert((select count(*) from public.order_assignments where order_id = (select o1 from t) and ended_at is null and agent_id = (select r from ids)) = 1, 'one open assignment for r');

-- r only calls (no answer) an order held by a: it stays a's (rule is about confirmation only)
select tests.login((select r from ids)); set role authenticated;
select public.set_confirmation_status((select o2 from t), 'no_answer_1', null);
reset role;
select tests.assert((select assigned_to from public.orders where id = (select o2 from t)) = (select a from ids), 'no answer: o2 stays with a');

-- a real manager confirming a's order does not take it
select tests.login((select mgr from ids)); set role authenticated;
select public.set_confirmation_status((select o3 from t), 'confirmed', null);
reset role;
select tests.assert((select assigned_to from public.orders where id = (select o3 from t)) = (select a from ids), 'manager confirm: o3 stays with a');
rollback;
\o
\echo 'confirmed owner OK'
