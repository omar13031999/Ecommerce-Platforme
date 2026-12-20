\o /dev/null
\echo '--- time-based rotation (idle orders move to an online confirmer)'
begin;
set constraints all immediate;
select tests.login(null);
create temp table ids as select
  tests.create_user('ia@t', 'agent', true, 50) as a,
  tests.create_user('ib@t', 'agent', true, 50) as b,
  tests.create_user('ic@t', 'agent', true, 50) as c;
update public.app_settings set value = value || '{"auto_assign_enabled": false, "max_redistributions": 3, "shared_pool_enabled": false}' where key = 'assignment';

create temp table t as select tests.new_order('Idle', '0555111222') as o1, tests.new_order('Fresh', '0555111333') as o2, tests.new_order('Late', '0555111444') as o3;
do $$ declare r record; begin
  select * into r from ids;
  perform public._assign_to((select o1 from t), r.a, 'manual', null);
  perform public._assign_to((select o2 from t), r.a, 'manual', null);
  perform public._assign_to((select o3 from t), r.a, 'manual', null);
end $$;
-- Backdate (bypass the updated_at trigger): o1 idle 2 h, o2 idle 30 min, o3 idle 2 h but at no_answer_5.
set session_replication_role = replica;
update public.orders set updated_at = now() - interval '2 hours', assigned_at = now() - interval '2 hours' where id = (select o1 from t);
update public.orders set updated_at = now() - interval '30 minutes', assigned_at = now() - interval '30 minutes' where id = (select o2 from t);
update public.orders set updated_at = now() - interval '2 hours', assigned_at = now() - interval '2 hours', confirmation_status = 'no_answer_5' where id = (select o3 from t);
set session_replication_role = origin;

-- Off by default
select tests.assert(public.rotate_idle_orders() = 0, 'disabled by default');
update public.app_settings set value = value || '{"idle_rotation_enabled": true, "idle_rotation_minutes": 60}' where key = 'assignment';

-- Nobody online: nothing moves (night)
select tests.assert(public.rotate_idle_orders() = 0, 'no confirmer online -> no rotation');

-- B online since 3 h, C offline
insert into public.user_presence_sessions (user_id, started_at, last_seen_at) select b, now() - interval '3 hours', now() from ids;
select tests.assert(public.rotate_idle_orders() = 1, 'one idle order rotated');
select tests.assert((select assigned_to from public.orders where id = (select o1 from t)) = (select b from ids), 'idle order goes to the online confirmer (B, not offline C)');
select tests.assert((select confirmation_status = 'new' from public.orders where id = (select o1 from t)), 'fresh start for B');
select tests.assert((select reason = 'idle_timeout' from public.order_redistributions where order_id = (select o1 from t)), 'reason recorded');
select tests.assert((select assigned_to from public.orders where id = (select o2 from t)) = (select a from ids), 'order idle 30 min stays');
select tests.assert((select assigned_to from public.orders where id = (select o3 from t)) = (select a from ids), 'status not selected stays');

-- Just moved: not moved again right away
select tests.assert(public.rotate_idle_orders() = 0, 'no ping-pong');

-- Idle clock starts at the first connection of the day: team connected 20 min ago -> nothing yet
update public.orders set assigned_to = (select a from ids) where id = (select o1 from t);
set session_replication_role = replica;
update public.orders set updated_at = now() - interval '2 hours', assigned_at = now() - interval '2 hours' where id = (select o1 from t);
set session_replication_role = origin;
update public.user_presence_sessions set started_at = now() - interval '20 minutes';
select tests.assert(public.rotate_idle_orders() = 0, 'idle clock starts when the team starts the day');

-- A postponed order waits for its call-back time
update public.orders set assigned_to = (select b from ids) where id = (select o1 from t);
update public.user_presence_sessions set started_at = now() - interval '5 hours';
update public.app_settings set value = value || '{"idle_rotation_statuses": ["postponed"]}' where key = 'assignment';
set session_replication_role = replica;
update public.orders set confirmation_status = 'postponed', postponed_until = now() + interval '1 hour',
  updated_at = now() - interval '3 hours', assigned_at = now() - interval '3 hours' where id = (select o2 from t);
set session_replication_role = origin;
select tests.assert(public.rotate_idle_orders() = 0, 'postponed order not due yet stays');

-- Not callable by users
select tests.login((select b from ids)); set role authenticated;
do $$ begin
  perform public.rotate_idle_orders();
  raise exception 'should have failed';
exception when insufficient_privilege then null;
end $$;
reset role;
rollback;
\echo 'idle rotation OK'
