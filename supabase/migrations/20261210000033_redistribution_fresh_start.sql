-- Redistribution = fresh start for the next confirmer (owner request 2026-12-10):
--  * the order goes back to "new" for the agent who receives it (the no-answer level and the
--    previous agent's calls are not shown to them);
--  * the history stays complete for managers: order_events (incl. the "→ new" change, reason
--    'redistribution_reset'), order_notes, order_redistributions (status, attempts and notes
--    snapshot at the time of the transfer), contact_attempts is kept (cumulative);
--  * confirmers only see events/notes written since the order was assigned to them, and no
--    longer see the redistribution records (previously visible to the receiving agent).

create or replace function public.redistribute_order(p_order_id uuid, p_reason text default 'no_answer_threshold')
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
             case when o.assigned_to is null then '{}'::uuid[] else array[o.assigned_to] end,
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

-- Confirmers see only what happened since the order was assigned to them.
create or replace function public.can_view_order_history(p_order_id uuid, p_at timestamptz)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select public.has_permission('orders.view_all')
      or public.has_permission('orders.manage')
      or exists (select 1 from public.orders o
                 where o.id = p_order_id and o.assigned_to = auth.uid() and public.is_active_user()
                   -- a transfer stamps assigned_at with clock time, so its own transaction stays hidden
                   and (o.assigned_at is null or p_at >= o.assigned_at))
$$;
revoke execute on function public.can_view_order_history(uuid, timestamptz) from public, anon;
grant execute on function public.can_view_order_history(uuid, timestamptz) to authenticated;

drop policy if exists order_events_select on public.order_events;
create policy order_events_select on public.order_events for select to authenticated
  using (public.can_view_order_history(order_id, created_at));

drop policy if exists order_notes_select on public.order_notes;
create policy order_notes_select on public.order_notes for select to authenticated
  using (public.can_view_order_history(order_id, created_at));

drop policy if exists order_redistributions_select on public.order_redistributions;
create policy order_redistributions_select on public.order_redistributions for select to authenticated
  using (public.has_permission('orders.view_all') or public.has_permission('orders.manage'));
