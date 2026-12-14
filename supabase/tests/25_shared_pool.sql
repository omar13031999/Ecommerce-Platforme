\o /dev/null
\echo '--- shared pool: open orders visible to every confirmer, confirmed ones only to their confirmer'
begin;
set constraints all immediate;
select tests.login(null);
create temp table ids as select
  tests.create_user('sm@t', 'manager') as mgr,
  tests.create_user('sa@t', 'agent', true, 50) as a,
  tests.create_user('sb@t', 'agent', true, 50) as b;
grant select on ids to authenticated;
update public.app_settings set value = value || '{"auto_assign_enabled": false, "redistribution_enabled": true, "redistribution_threshold": 2}' where key = 'assignment';
create temp table t as select tests.new_order('Pool 1', '0555333111') as o1, tests.new_order('Pool 2', '0555333222') as o2;
grant select on t to authenticated;
select public._assign_to((select o1 from t), (select a from ids), 'manual', null);
select public._assign_to((select o2 from t), (select a from ids), 'manual', null);

-- Mode off: B sees nothing of A's
select tests.login((select b from ids)); set role authenticated;
select tests.assert((select count(*) from public.orders where id in ((select o1 from t), (select o2 from t))) = 0, 'off: B does not see A''s orders');
select tests.assert(public.claim_shared_order((select o1 from t)) is null, 'off: no claim');
reset role;

update public.app_settings set value = value || '{"shared_pool_enabled": true}' where key = 'assignment';

-- On: B sees both open orders and their items
select tests.login((select b from ids)); set role authenticated;
select tests.assert((select count(*) from public.orders where id in ((select o1 from t), (select o2 from t))) = 2, 'on: B sees the open orders');
-- B works on o1: claim keeps the common status, then her change applies
select tests.assert(public.claim_shared_order((select o1 from t)) is not null, 'B claims o1');
select public.set_confirmation_status((select o1 from t), 'no_answer_1');
select public.set_confirmation_status((select o1 from t), 'no_answer_2'); -- threshold reached, but no rotation in shared mode
reset role;
select tests.assert((select assigned_to from public.orders where id = (select o1 from t)) = (select b from ids), 'o1 is B''s, not rotated');
select tests.assert((select confirmation_status = 'no_answer_2' from public.orders where id = (select o1 from t)), 'common status kept');

-- A still sees o1 (open) and can take it back with its common status
select tests.login((select a from ids)); set role authenticated;
select tests.assert((select count(*) from public.orders where id = (select o1 from t)) = 1, 'A still sees open o1');
select public.claim_shared_order((select o1 from t));
reset role;
select tests.assert((select confirmation_status = 'no_answer_2' from public.orders where id = (select o1 from t)), 'claim back keeps no_answer_2');

-- B confirms o2: it disappears for A
select tests.login((select b from ids)); set role authenticated;
select public.claim_shared_order((select o2 from t));
select public.set_confirmation_status((select o2 from t), 'confirmed');
reset role;
select tests.login((select a from ids)); set role authenticated;
select tests.assert((select count(*) from public.orders where id = (select o2 from t)) = 0, 'confirmed o2 hidden from A');
select tests.assert(public.claim_shared_order((select o2 from t)) is null, 'A cannot claim a confirmed order');
reset role;
select tests.login((select b from ids)); set role authenticated;
select tests.assert((select count(*) from public.orders where id = (select o2 from t)) = 1, 'B keeps her confirmed o2');
reset role;

-- Managers never take orders from the pool
select tests.login((select mgr from ids)); set role authenticated;
select tests.assert(public.claim_shared_order((select o1 from t)) is null, 'manager does not claim');
reset role;
rollback;
\o
\echo 'shared pool OK'
