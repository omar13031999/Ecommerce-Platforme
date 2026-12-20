\o /dev/null
\echo '--- shared pool: one status, one history and one no-answer count per confirmer'
begin;
set constraints all immediate;
select tests.login(null);
create temp table ids as select
  tests.create_user('sm@t', 'manager') as mgr,
  tests.create_user('sa@t', 'agent', true, 50) as a,
  tests.create_user('sb@t', 'agent', true, 50) as b,
  tests.create_user('sc@t', 'agent', true, 50) as c;
grant select on ids to authenticated;
update public.app_settings set value = value || '{"auto_assign_enabled": false, "redistribution_enabled": true, "redistribution_threshold": 2, "shared_pool_enabled": false}' where key = 'assignment';
create temp table t as select tests.new_order('Pool 1', '0555333111') as o1, tests.new_order('Pool 2', '0555333222') as o2;
grant select on t to authenticated;
select public._assign_to((select o1 from t), (select a from ids), 'manual', null);
select public._assign_to((select o2 from t), (select a from ids), 'manual', null);

-- Mode off: B sees nothing of A's
select tests.login((select b from ids)); set role authenticated;
select tests.assert((select count(*) from public.orders where id in ((select o1 from t), (select o2 from t))) = 0, 'off: B does not see A''s orders');
select tests.assert(public.claim_shared_order((select o1 from t)) is null, 'off: no claim');
reset role;

-- A (holder) makes 2 calls on o1 before the mode is switched on
select tests.login((select a from ids)); set role authenticated;
select public.set_confirmation_status((select o1 from t), 'no_answer_1', 'A call 1');
reset role;
update public.app_settings set value = value || '{"shared_pool_enabled": true}' where key = 'assignment';
select tests.login((select a from ids)); set role authenticated;
select public.set_confirmation_status((select o1 from t), 'no_answer_2', 'A call 2'); -- threshold reached: no rotation in the pool
insert into public.order_notes (order_id, author_id, body) select o1, (select a from ids), 'A note' from t;
reset role;
select tests.assert((select assigned_to from public.orders where id = (select o1 from t)) = (select a from ids), 'no rotation in the pool');

-- 1. B sees o1 with HER status (new), and none of A's history
select tests.login((select b from ids)); set role authenticated;
select tests.assert((select count(*) from public.orders where id in ((select o1 from t), (select o2 from t))) = 2, 'B sees the open orders');
select tests.assert((select public.my_confirmation_status(o) = 'new' from public.orders o where id = (select o1 from t)), 'B sees o1 as new');
select tests.assert((select count(*) from public.orders o where o.id = (select o1 from t) and public.my_confirmation_status(o) = 'new') = 1, 'filter on her own status');
select tests.assert((select count(*) from public.order_events where order_id = (select o1 from t) and (note like 'A %' or event_type = 'status_change')) = 0, 'B does not see A''s calls');
select tests.assert((select count(*) from public.order_notes where order_id = (select o1 from t)) = 0, 'B does not see A''s notes');
-- B works on it: the claim gives her HER status (new), then her own count starts at 1
select public.claim_shared_order((select o1 from t));
select public.set_confirmation_status((select o1 from t), 'no_answer_1', 'B call 1');
reset role;
select tests.assert((select assigned_to from public.orders where id = (select o1 from t)) = (select b from ids), 'o1 now held by B');
select tests.assert((select confirmation_status = 'no_answer_1' from public.orders where id = (select o1 from t)), 'real status = holder''s (B: no_answer_1)');

-- 2/3. A, not holding o1 anymore, still sees HER no_answer_2 and HER own history, not B's
select tests.login((select a from ids)); set role authenticated;
select tests.assert((select public.my_confirmation_status(o) = 'no_answer_2' from public.orders o where id = (select o1 from t)), 'A still sees her no_answer_2');
select tests.assert((select count(*) from public.order_events where order_id = (select o1 from t) and note like 'A %') = 2, 'A sees her 2 calls before taking it back');
select tests.assert((select count(*) from public.order_events where order_id = (select o1 from t) and note like 'B %') = 0, 'A never sees B''s calls');
select tests.assert((select count(*) from public.order_notes where order_id = (select o1 from t)) = 1, 'A sees her own note');
-- A takes it back: no_answer_2 -> her 3rd call is no_answer_3 (per-confirmer count)
select public.claim_shared_order((select o1 from t));
select public.set_confirmation_status((select o1 from t), 'no_answer_3', 'A call 3');
reset role;
select tests.assert((select confirmation_status = 'no_answer_3' from public.orders where id = (select o1 from t)), 'A continues from her own count');

-- B still sees her no_answer_1; C (never worked on it) sees new
select tests.login((select b from ids)); set role authenticated;
select tests.assert((select public.my_confirmation_status(o) = 'no_answer_1' from public.orders o where id = (select o1 from t)), 'B keeps her no_answer_1');
reset role;
select tests.login((select c from ids)); set role authenticated;
select tests.assert((select public.my_confirmation_status(o) = 'new' from public.orders o where id = (select o1 from t)), 'C sees new');
reset role;

-- A remembered "postponed" comes back as new
select tests.login((select c from ids)); set role authenticated;
select public.claim_shared_order((select o2 from t));
select public.set_confirmation_status((select o2 from t), 'postponed', 'rappeler');
reset role;
select tests.login((select b from ids)); set role authenticated;
select public.claim_shared_order((select o2 from t));
reset role;
select tests.login((select c from ids)); set role authenticated;
select tests.assert((select public.my_confirmation_status(o) = 'new' from public.orders o where id = (select o2 from t)), 'remembered postponed -> new');
reset role;

-- 4. B confirms o2: it leaves the pool, the others no longer see it
select tests.login((select b from ids)); set role authenticated;
select public.set_confirmation_status((select o2 from t), 'confirmed');
reset role;
select tests.login((select a from ids)); set role authenticated;
select tests.assert((select count(*) from public.orders where id = (select o2 from t)) = 0, 'confirmed o2 hidden from A');
select tests.assert(public.claim_shared_order((select o2 from t)) is null, 'A cannot claim a confirmed order');
reset role;
select tests.login((select b from ids)); set role authenticated;
select tests.assert((select count(*) from public.orders where id = (select o2 from t)) = 1, 'B keeps her confirmed o2');
reset role;

-- Managers: real status, full history, never claim
select tests.login((select mgr from ids)); set role authenticated;
select tests.assert((select public.my_confirmation_status(o) = o.confirmation_status from public.orders o where id = (select o1 from t)), 'manager sees the real status');
select tests.assert((select count(*) from public.order_events where order_id = (select o1 from t) and (note like 'A %' or note like 'B %')) = 4, 'manager sees every call');
select tests.assert(public.claim_shared_order((select o1 from t)) is null, 'manager does not claim');
reset role;
rollback;
\o
\echo 'shared pool per confirmer OK'
