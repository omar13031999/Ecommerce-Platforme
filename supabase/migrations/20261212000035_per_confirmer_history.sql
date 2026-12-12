-- One history per confirmer on each order (owner request 2026-12-12 14:35).
-- Example: A makes 2 unanswered calls -> order given to B: B sees it "new"; B makes 5 -> back to A:
-- A finds it at "no answer 2" (where SHE left it); A makes 3 more -> back to B: B finds "no answer 5".
--  * _assign_to: whenever an open order changes hands (manual, auto, rotation…), its status becomes
--    the receiving confirmer's last status on that order (order_assignments.status_at_end), or "new"
--    if she never had it. A remembered "postponed" restarts as "new" (its call-back time is gone).
--    Confirmed/cancelled/duplicate orders keep their status.
--  * Confirmers see in the history only what THEY did on the order (any period), plus non-status
--    events/notes written since their current assignment. Managers see everything.
--  * Replaces the 0033 "always new" reset; contact_attempts stays cumulative for managers.

create or replace function public.open_confirmation_statuses()
returns public.confirmation_status[]
language sql immutable set search_path = ''
as $$
  select array['new', 'no_answer_1', 'no_answer_2', 'no_answer_3', 'no_answer_4', 'no_answer_5',
               'no_answer_6', 'no_answer_7', 'no_answer_8', 'no_answer_9', 'unreachable', 'postponed']::public.confirmation_status[]
$$;

create or replace function public._assign_to(p_order_id uuid, p_agent uuid, p_reason text, p_actor uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_status public.confirmation_status;
  v_prev uuid;
  v_target public.confirmation_status;
begin
  select confirmation_status, assigned_to into v_status, v_prev from public.orders where id = p_order_id;

  update public.order_assignments
     set ended_at = now(), status_at_end = v_status, end_reason = p_reason
   where order_id = p_order_id and ended_at is null;

  v_target := v_status;
  if v_prev is distinct from p_agent and v_status = any (public.open_confirmation_statuses()) then
    select a.status_at_end into v_target
      from public.order_assignments a
     where a.order_id = p_order_id and a.agent_id = p_agent and a.ended_at is not null
     order by a.ended_at desc, a.id desc
     limit 1;
    if v_target is null or v_target = 'postponed' or not (v_target = any (public.open_confirmation_statuses())) then
      v_target := 'new';
    end if;
  end if;

  insert into public.order_assignments (order_id, agent_id, assigned_by, reason, status_at_start)
  values (p_order_id, p_agent, p_actor, p_reason, v_target);

  perform set_config('app.event_reason', p_reason, true);
  update public.orders
     -- clock time: events of the hand-over transaction itself stay out of the new holder's view
     set assigned_to = p_agent, assigned_at = clock_timestamp(), awaiting_assignment = false,
         confirmation_status = v_target,
         postponed_until = case when v_target is distinct from v_status then null else postponed_until end,
         last_redistributed_status = case when v_prev is distinct from p_agent then null else last_redistributed_status end
   where id = p_order_id;
  perform set_config('app.event_reason', '', true);
end
$$;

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

    -- The receiving confirmer's own state was restored by _assign_to (0036).
    update public.orders
       set redistribution_count = redistribution_count + 1,
           last_redistributed_status = null
     where id = o.id;
  elsif v_new is not null then
    -- No other agent: remember we tried at this level to avoid re-trying in a loop.
    update public.orders set last_redistributed_status = o.confirmation_status where id = o.id;
  end if;
  return v_new;
end
$$;

-- History visibility: confirmers see their own actions on the order (every period), and other
-- non-status events / notes only since their current assignment.
create or replace function public.can_view_order_event(p_order_id uuid, p_at timestamptz, p_actor uuid, p_event_type text)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select public.has_permission('orders.view_all')
      or public.has_permission('orders.manage')
      or exists (select 1 from public.orders o
                 where o.id = p_order_id and o.assigned_to = auth.uid() and public.is_active_user()
                   and (p_actor = auth.uid()
                        or (p_event_type not in ('status_change', 'assignment', 'assignment_skipped')
                            and (o.assigned_at is null or p_at >= o.assigned_at))))
$$;
revoke execute on function public.can_view_order_event(uuid, timestamptz, uuid, text) from public, anon;
grant execute on function public.can_view_order_event(uuid, timestamptz, uuid, text) to authenticated;

drop policy if exists order_events_select on public.order_events;
create policy order_events_select on public.order_events for select to authenticated
  using (public.can_view_order_event(order_id, created_at, actor_id, event_type));

drop policy if exists order_notes_select on public.order_notes;
create policy order_notes_select on public.order_notes for select to authenticated
  using (public.can_view_order_event(order_id, created_at, author_id, 'note'));

revoke execute on function public._assign_to(uuid, uuid, text, uuid) from public, anon, authenticated;
revoke execute on function public._redistribute(uuid, text, uuid[]) from public, anon, authenticated;
