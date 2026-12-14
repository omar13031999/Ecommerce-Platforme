-- Shared pool mode (owner request 2026-12-14), switched on/off in Settings (assignment.shared_pool_enabled):
--  * every OPEN order (new, no answer…, postponed, unreachable; not sent to a carrier) is visible to
--    every active confirmer, whoever it is assigned to;
--  * the confirmer who works on it claims it (claim_shared_order, called by the app before her
--    change); its common status is kept (no per-confirmer restore);
--  * once confirmed or cancelled it is no longer open: only its confirmer (and managers) still see it;
--  * no rotation between confirmers while the mode is on.

alter table public.order_assignments drop constraint if exists order_assignments_reason_check;
alter table public.order_assignments add constraint order_assignments_reason_check
  check (reason in ('auto', 'manual', 'redistribution', 'agent_unavailable', 'rebalance', 'shared_claim'));

create or replace function public.shared_pool_on()
returns boolean
language sql stable security definer set search_path = ''
as $$
  select coalesce((public.assignment_settings() ->> 'shared_pool_enabled')::boolean, false)
$$;

create or replace function public.in_shared_pool(p_status public.confirmation_status, p_delivery public.delivery_status)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select public.shared_pool_on()
     and p_status = any (public.open_confirmation_statuses())
     and p_delivery in ('not_submitted', 'submission_failed')
     and public.is_active_user()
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
  -- A claim from the shared pool keeps the order's common status (everyone works the same state).
  if v_prev is distinct from p_agent and p_reason <> 'shared_claim' and v_status = any (public.open_confirmation_statuses()) then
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
  -- Shared pool: orders are not moved between confirmers (everyone sees the open orders anyway).
  if public.shared_pool_on() then
    return null;
  end if;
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

-- Claim an open order of the shared pool before working on it. Returns the order's new version when it
-- changed hands (the caller then uses it as the expected version), null otherwise.
create or replace function public.claim_shared_order(p_order_id uuid, p_expected_version integer default null)
returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  o public.orders;
  v_uid uuid := auth.uid();
begin
  if v_uid is null or not public.is_active_user() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  select * into o from public.orders where id = p_order_id for update;
  if not found then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  if o.assigned_to = v_uid or public.has_permission('orders.manage') then
    return null; -- already hers; managers never take orders from the pool
  end if;
  if not public.in_shared_pool(o.confirmation_status, o.delivery_status) then
    return null; -- not in the pool (mode off, or already confirmed/cancelled/sent): the normal checks apply
  end if;
  if p_expected_version is not null and o.version <> p_expected_version then
    raise exception 'stale_version' using errcode = '40001';
  end if;
  perform public._assign_to(o.id, v_uid, 'shared_claim', v_uid);
  return (select version from public.orders where id = o.id);
end
$$;
revoke execute on function public.claim_shared_order(uuid, integer) from public, anon;
grant execute on function public.claim_shared_order(uuid, integer) to authenticated;

-- Visibility
drop policy if exists orders_select on public.orders;
create policy orders_select on public.orders for select to authenticated
  using (public.has_permission('orders.view_all')
         or (assigned_to = auth.uid() and public.is_active_user())
         or public.in_shared_pool(confirmation_status, delivery_status));

create or replace function public.can_view_order(p_order_id uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select public.has_permission('orders.view_all')
      or exists (select 1 from public.orders o
                 where o.id = p_order_id and public.is_active_user()
                   and (o.assigned_to = auth.uid() or public.in_shared_pool(o.confirmation_status, o.delivery_status)))
$$;

grant execute on function public.shared_pool_on() to authenticated;
revoke execute on function public._assign_to(uuid, uuid, text, uuid) from public, anon, authenticated;
revoke execute on function public._redistribute(uuid, text, uuid[]) from public, anon, authenticated;
