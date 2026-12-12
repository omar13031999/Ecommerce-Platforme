-- Time-based rotation (owner request 2026-12-12): an open order nobody touched for N minutes
-- moves to another confirmer, with the same "fresh start" as the no-answer rotation (0033).
-- Settings (app_settings 'assignment'): idle_rotation_enabled (default off), idle_rotation_minutes
-- (default 60), idle_rotation_statuses (default new, no_answer_1, no_answer_2); max_redistributions
-- is shared with the no-answer rotation.
-- Safety: an order only goes to a confirmer ONLINE now (presence < 10 min), so nothing moves at
-- night; the idle clock starts at the first confirmer connection of the day (no morning burst).

create or replace function public._redistribute(p_order_id uuid, p_reason text, p_exclude uuid[])
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  o public.orders;
  v_new uuid;
  v_notes jsonb;
begin
  perform public.lock_assignment_engine();
  select * into o from public.orders where id = p_order_id for update;
  if not found or not public._is_assignable(o) then
    return null;
  end if;

  v_new := public.assign_order(o.id, 'redistribution',
             coalesce(p_exclude, '{}'::uuid[]) || case when o.assigned_to is null then '{}'::uuid[] else array[o.assigned_to] end,
             true);

  if v_new is not null and v_new is distinct from o.assigned_to then
    select coalesce(jsonb_agg(x order by x ->> 'at'), '[]'::jsonb) into v_notes
    from (
      select jsonb_build_object('at', n.created_at, 'author_id', n.author_id, 'body', n.body, 'kind', 'note') as x
      from public.order_notes n where n.order_id = o.id
      union all
      select jsonb_build_object('at', e.created_at, 'author_id', e.actor_id, 'body', e.note,
                                'kind', 'status', 'status', e.new_value)
      from public.order_events e
      where e.order_id = o.id and e.event_type = 'status_change' and e.note is not null
    ) s;

    insert into public.order_redistributions (order_id, from_agent_id, to_agent_id, status, contact_attempts, reason, notes_snapshot)
    values (o.id, o.assigned_to, v_new, o.confirmation_status, o.contact_attempts, p_reason, v_notes);

    -- Fresh start: "new" again for the receiving agent. last_redistributed_status is cleared so
    -- the new agent's own no-answers can trigger the next redistribution (up to max_redistributions).
    perform set_config('app.event_reason', 'redistribution_reset', true);
    update public.orders
       set redistribution_count = redistribution_count + 1,
           last_redistributed_status = null,
           confirmation_status = case when confirmation_status = 'new' then confirmation_status else 'new' end,
           postponed_until = null,
           -- clock time (not transaction time): everything written in this transfer transaction
           -- (previous agent's last status + note, the reset itself) stays out of the new agent's view.
           assigned_at = clock_timestamp()
     where id = o.id;
    perform set_config('app.event_reason', '', true);
  elsif v_new is not null then
    -- No other agent: remember we tried at this level to avoid re-trying in a loop.
    update public.orders set last_redistributed_status = o.confirmation_status where id = o.id;
  end if;
  return v_new;
end
$$;

create or replace function public.redistribute_order(p_order_id uuid, p_reason text default 'no_answer_threshold')
returns uuid
language plpgsql security definer set search_path = ''
as $$
begin
  return public._redistribute(p_order_id, p_reason, '{}'::uuid[]);
end
$$;

create or replace function public.rotate_idle_orders(p_limit integer default 50)
returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  s jsonb := public.assignment_settings();
  v_minutes integer;
  v_statuses public.confirmation_status[];
  v_max integer;
  v_offline uuid[];
  v_day_start timestamptz;
  v_new uuid;
  v_n integer := 0;
  r record;
begin
  if not coalesce((s ->> 'idle_rotation_enabled')::boolean, false) then
    return 0;
  end if;
  v_minutes := greatest(10, coalesce((s ->> 'idle_rotation_minutes')::integer, 60));
  v_statuses := coalesce(
    (select array_agg(x::public.confirmation_status) from jsonb_array_elements_text(s -> 'idle_rotation_statuses') x),
    array['new', 'no_answer_1', 'no_answer_2']::public.confirmation_status[]);
  v_max := coalesce((s ->> 'max_redistributions')::integer, 3);

  -- Confirmers not online right now cannot receive an order.
  select coalesce(array_agg(p.id), '{}'::uuid[]) into v_offline
    from public.profiles p
   where p.role = 'agent'
     and not exists (select 1 from public.user_presence_sessions u
                      where u.user_id = p.id and u.last_seen_at > now() - interval '10 minutes');

  -- The idle clock starts when the first confirmer connects today (Algiers day).
  select min(u.started_at) into v_day_start
    from public.user_presence_sessions u
    join public.profiles p on p.id = u.user_id and p.role = 'agent'
   where u.last_seen_at >= (date_trunc('day', now() at time zone 'Africa/Algiers') at time zone 'Africa/Algiers');
  if v_day_start is null then
    return 0;
  end if;

  for r in
    select o.id, o.assigned_to
      from public.orders o
     where o.assigned_to is not null
       and o.confirmation_status = any (v_statuses)
       and o.delivery_status in ('not_submitted', 'submission_failed')
       and not o.needs_review
       and o.redistribution_count < v_max
       and greatest(o.updated_at, coalesce(o.assigned_at, o.updated_at), v_day_start,
                    -- a postponed order only counts once its call-back time has passed
                    coalesce(o.postponed_until, '-infinity'::timestamptz)) < now() - make_interval(mins => v_minutes)
     order by o.updated_at
     limit greatest(1, least(p_limit, 200))
  loop
    -- Nobody online can take it: leave it (no "assignment skipped" noise every 5 minutes).
    continue when public.pick_agent(r.id, v_offline || r.assigned_to) is null;
    v_new := public._redistribute(r.id, 'idle_timeout', v_offline);
    if v_new is not null and v_new is distinct from r.assigned_to then
      v_n := v_n + 1;
    end if;
  end loop;
  return v_n;
end
$$;

revoke execute on function public._redistribute(uuid, text, uuid[]) from public, anon, authenticated;
revoke execute on function public.rotate_idle_orders(integer) from public, anon, authenticated;
grant execute on function public.rotate_idle_orders(integer) to service_role;
