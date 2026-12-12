\o /dev/null
\echo '--- each confirmer keeps her own state on an order (manual hand-overs A -> B -> A -> B)'
begin;
set constraints all immediate;
select tests.login(null);
create temp table ids as select
  tests.create_user('pm@t', 'manager') as mgr,
  tests.create_user('pa@t', 'agent', true, 50) as a,
  tests.create_user('pb@t', 'agent', true, 50) as b;
grant select on ids to authenticated;
update public.app_settings set value = value || '{"auto_assign_enabled": false, "redistribution_enabled": false}' where key = 'assignment';
create temp table t as select tests.new_order('Order A', '0555222333') as o;
grant select on t to authenticated;

-- manager hands it to A
select tests.login((select mgr from ids)); set role authenticated;
select public.manual_assign_orders(array[(select o from t)], (select a from ids));
reset role;

-- A: 2 calls without answer
select tests.login((select a from ids)); set role authenticated;
select public.set_confirmation_status((select o from t), 'no_answer_1', 'A appel 1');
select public.set_confirmation_status((select o from t), 'no_answer_2', 'A appel 2');
reset role;

-- -> B: new for her, and she sees none of A's history
select tests.login((select mgr from ids)); set role authenticated;
select public.manual_assign_orders(array[(select o from t)], (select b from ids));
reset role;
select tests.assert((select confirmation_status = 'new' from public.orders where id = (select o from t)), 'B gets it as new');
select tests.login((select b from ids)); set role authenticated;
select tests.assert((select count(*) from public.order_events where order_id = (select o from t) and note like 'A %') = 0, 'B does not see A''s calls');
select public.set_confirmation_status((select o from t), 'no_answer_1', 'B appel 1');
select public.set_confirmation_status((select o from t), 'no_answer_2');
select public.set_confirmation_status((select o from t), 'no_answer_3');
select public.set_confirmation_status((select o from t), 'no_answer_4');
select public.set_confirmation_status((select o from t), 'no_answer_5', 'B appel 5');
reset role;

-- -> back to A: she finds HER 2 calls (no_answer_2) and her own history, not B's
select tests.login((select mgr from ids)); set role authenticated;
select public.manual_assign_orders(array[(select o from t)], (select a from ids));
reset role;
select tests.assert((select confirmation_status = 'no_answer_2' from public.orders where id = (select o from t)), 'A finds her own no_answer_2');
select tests.login((select a from ids)); set role authenticated;
select tests.assert((select count(*) from public.order_events where order_id = (select o from t) and note like 'A %') = 2, 'A sees her own calls');
select tests.assert((select count(*) from public.order_events where order_id = (select o from t) and note like 'B %') = 0, 'A does not see B''s calls');
select public.set_confirmation_status((select o from t), 'no_answer_3');
select public.set_confirmation_status((select o from t), 'no_answer_4');
select public.set_confirmation_status((select o from t), 'no_answer_5');
reset role;

-- -> back to B: she finds HER 5 calls (no_answer_5)
select tests.login((select mgr from ids)); set role authenticated;
select public.manual_assign_orders(array[(select o from t)], (select b from ids));
reset role;
select tests.assert((select confirmation_status = 'no_answer_5' from public.orders where id = (select o from t)), 'B finds her own no_answer_5');

-- The manager sees everything
select tests.login((select mgr from ids)); set role authenticated;
select tests.assert((select count(*) from public.order_events where order_id = (select o from t) and (note like 'A %' or note like 'B %')) = 4, 'manager sees all calls');
reset role;

-- A confirmed order keeps its status when it changes hands
select tests.login((select b from ids)); set role authenticated;
select public.set_confirmation_status((select o from t), 'confirmed');
reset role;
select tests.login((select mgr from ids)); set role authenticated;
select public.manual_assign_orders(array[(select o from t)], (select a from ids), true);
reset role;
select tests.assert((select confirmation_status = 'confirmed' from public.orders where id = (select o from t)), 'confirmed stays confirmed');
rollback;
\o
\echo 'per-confirmer history OK'
