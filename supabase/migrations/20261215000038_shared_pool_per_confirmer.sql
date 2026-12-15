-- Shared pool, one state per confirmer (owner request 2026-12-15). Replaces the "common status"
-- behaviour of 0037 while the mode is on:
--  1. each confirmer sees every pool order with HER status: her last status on it
--     (order_assignments.status_at_end), or 'new' if she never worked on it; a remembered
--     'postponed' comes back as 'new' — same rule as the normal hand-overs (0035);
--  2. history: a confirmer sees her own calls, status changes and notes, on every order she can see
--     (also before she takes it), and never those of other confirmers; managers see everything;
--  3. the no-answer level is therefore per confirmer (her own status);
--  4. a confirmed / cancelled order leaves the pool and disappears for the others (unchanged);
--  5. orders.confirmation_status stays the status of the confirmer who holds the order (managers see
--     that one); the app reads my_confirmation_status (a PostgREST computed column) for confirmers;
--  6. no rotation while the mode is on (unchanged, _redistribute returns null).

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
  -- Every hand-over, shared-pool claims included, gives the receiving confirmer HER own state (0038).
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

-- The status THIS user sees for an order (computed column: select / filter / order by
-- "my_confirmation_status"). Managers, the holder, and anything outside the pool: the real status.
create or replace function public.my_confirmation_status(o public.orders)
returns public.confirmation_status
language sql stable security definer set search_path = ''
as $$
  select case
    when o.assigned_to is not distinct from auth.uid()
      or not public.in_shared_pool(o.confirmation_status, o.delivery_status)
      or public.has_permission('orders.view_all')
      or public.has_permission('orders.manage')
      then o.confirmation_status
    else coalesce(
      (select case when a.status_at_end = any (public.open_confirmation_statuses()) and a.status_at_end <> 'postponed'
                   then a.status_at_end end
         from public.order_assignments a
        where a.order_id = o.id and a.agent_id = auth.uid() and a.ended_at is not null
        order by a.ended_at desc, a.id desc
        limit 1),
      'new')
  end
$$;
revoke execute on function public.my_confirmation_status(public.orders) from public, anon;
grant execute on function public.my_confirmation_status(public.orders) to authenticated;

-- History: own actions always; never another confirmer's; non-status events / notes by managers or
-- the system stay visible. Requires being able to see the order (holder or shared pool).
create or replace function public.can_view_order_event(p_order_id uuid, p_at timestamptz, p_actor uuid, p_event_type text)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select public.has_permission('orders.view_all')
      or public.has_permission('orders.manage')
      or (public.can_view_order(p_order_id)
          and (p_actor = auth.uid()
               or (p_event_type not in ('status_change', 'assignment', 'assignment_skipped')
                   and (p_actor is null
                        or not exists (select 1 from public.profiles pr where pr.id = p_actor and pr.role = 'agent')))))
$$;

revoke execute on function public._assign_to(uuid, uuid, text, uuid) from public, anon, authenticated;
