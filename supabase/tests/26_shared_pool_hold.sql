\o /dev/null
\echo '--- shared pool: the confirmer working on an order holds it, the others stop seeing it'
begin;
set constraints all immediate;
select tests.login(null);
create temp table ids as select
  tests.create_user('hm@t', 'manager') as mgr,
  tests.create_user('ha@t', 'agent', true, 50) as a,
  tests.create_user('hb@t', 'agent', true, 50) as b;
grant select on ids to authenticated;
update public.app_settings set value = value || '{"auto_assign_enabled": false, "shared_pool_enabled": true}' where key = 'assignment';
create temp table t as select tests.new_order('Hold 1', '0555444111') as o1;
grant select on t to authenticated;
select public._assign_to((select o1 from t), (select a from ids), 'manual', null);

-- Both see the open order
select tests.login((select b from ids)); set role authenticated;
select tests.assert((select count(*) from public.orders where id = (select o1 from t)) = 1, 'B sees the pool order');
-- B starts working: she holds it
select tests.assert((public.hold_shared_order((select o1 from t)) ->> 'ok')::boolean, 'B takes the hold');
select tests.assert((public.hold_shared_order((select o1 from t)) ->> 'ok')::boolean, 'B renews her own hold');
reset role;

-- A (even the assignee) no longer sees it and cannot hold or claim it
select tests.login((select a from ids)); set role authenticated;
select tests.assert((select count(*) from public.orders where id = (select o1 from t)) = 0, 'A no longer sees the held order');
select tests.assert(not (public.hold_shared_order((select o1 from t)) ->> 'ok')::boolean, 'A cannot hold it');
select tests.assert(public.hold_shared_order((select o1 from t)) ? 'held_by', 'A is told who holds it');
reset role;

-- The manager still sees it
select tests.login((select mgr from ids)); set role authenticated;
select tests.assert((select count(*) from public.orders where id = (select o1 from t)) = 1, 'manager sees held orders');
reset role;

-- B claims (works) then changes the status and releases: back to the pool for A
select tests.login((select b from ids)); set role authenticated;
select public.claim_shared_order((select o1 from t));
select public.set_confirmation_status((select o1 from t), 'no_answer_1', 'B call 1');
select public.release_shared_order((select o1 from t));
reset role;
select tests.login((select a from ids)); set role authenticated;
select tests.assert((select count(*) from public.orders where id = (select o1 from t)) = 1, 'released: A sees it again');
select tests.assert((public.hold_shared_order((select o1 from t)) ->> 'ok')::boolean, 'A can hold it now');
reset role;

-- An expired hold does not hide the order
update public.order_holds set held_until = now() - interval '1 minute' where order_id = (select o1 from t);
select tests.login((select b from ids)); set role authenticated;
select tests.assert((select count(*) from public.orders where id = (select o1 from t)) = 1, 'expired hold: B sees it');
select tests.assert((public.hold_shared_order((select o1 from t)) ->> 'ok')::boolean, 'expired hold: B can take it');
reset role;

-- Claim refused while someone else holds it
select tests.login((select a from ids)); set role authenticated;
do $$ begin
  perform public.claim_shared_order((select o1 from t));
  raise exception 'claim should fail';
exception when others then
  if sqlerrm <> 'held_by_other' then raise; end if;
end $$;
reset role;

-- Mode off: holds are ignored by hold_shared_order (nothing to hold)
update public.app_settings set value = value || '{"shared_pool_enabled": false}' where key = 'assignment';
delete from public.order_holds;
select tests.login((select b from ids)); set role authenticated;
select tests.assert((public.hold_shared_order((select o1 from t)) ->> 'ok')::boolean, 'off: ok');
reset role;
select tests.assert((select count(*) from public.order_holds) = 0, 'off: no hold written');
rollback;
\o
\echo 'shared pool hold: OK'
