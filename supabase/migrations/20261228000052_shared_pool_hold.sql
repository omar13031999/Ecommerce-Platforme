-- Shared pool: an order is held by the confirmer who starts working on it (owner request 2026-12-28).
-- In the shared pool every open order is shown to every confirmer, so two of them could call the same
-- customer at the same time; the first to save took the order and the other's edits were refused
-- ("Cette commande ne vous est plus assignée"). Now, as soon as a confirmer opens an order, calls the
-- customer, writes to him on WhatsApp or starts editing the line, the order is HELD for her for
-- 10 minutes (renewed while she works) and disappears from the other confirmers' lists — including the
-- confirmer it was assigned to. A status change ends the hold (the order goes back to the pool if it
-- is still open); an abandoned hold simply expires. Managers (orders.view_all) always see everything.

create table if not exists public.order_holds (
  order_id   uuid primary key references public.orders (id) on delete cascade,
  agent_id   uuid not null references auth.users (id) on delete cascade,
  held_until timestamptz not null
);
create index if not exists order_holds_agent_idx on public.order_holds (agent_id);
alter table public.order_holds enable row level security;
-- Readable (who holds which order, no customer data) so the orders policy below stays plain SQL;
-- written only by the functions below.
drop policy if exists order_holds_select on public.order_holds;
create policy order_holds_select on public.order_holds for select to authenticated using (true);
grant select on public.order_holds to authenticated;

-- Visibility: same rules as 0043, minus the orders another confirmer is holding right now.
drop policy if exists orders_select on public.orders;
create policy orders_select on public.orders for select to authenticated
  using (
    (select public.has_permission('orders.view_all'))
    or (
      (
        (assigned_to = (select auth.uid()) and (select public.is_active_user()))
        or ((select public.shared_pool_on())
            and (select public.is_active_user())
            and confirmation_status = any (public.open_confirmation_statuses())
            and delivery_status in ('not_submitted', 'submission_failed'))
      )
      and not exists (select 1 from public.order_holds h
                       where h.order_id = orders.id and h.agent_id <> (select auth.uid()) and h.held_until > now())
    )
  );

-- Take (or renew) the hold. Returns {"ok": true} or {"ok": false, "held_by": "<name>"}.
-- Nothing to hold for managers, outside pool mode or for orders no longer open.
create or replace function public.hold_shared_order(p_order_id uuid)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  o record;
  h record;
begin
  if v_uid is null or not public.is_active_user() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  select id, confirmation_status, delivery_status into o from public.orders where id = p_order_id for update;
  if not found then
    raise exception 'order_not_found' using errcode = 'P0002';
  end if;
  if public.has_permission('orders.view_all') or not public.in_shared_pool(o.confirmation_status, o.delivery_status) then
    return jsonb_build_object('ok', true);
  end if;
  select agent_id, held_until into h from public.order_holds where order_id = p_order_id;
  if found and h.agent_id <> v_uid and h.held_until > now() then
    return jsonb_build_object('ok', false,
      'held_by', coalesce((select nullif(full_name, '') from public.profiles where id = h.agent_id), 'une autre confirmatrice'));
  end if;
  insert into public.order_holds (order_id, agent_id, held_until)
  values (p_order_id, v_uid, now() + interval '10 minutes')
  on conflict (order_id) do update set agent_id = excluded.agent_id, held_until = excluded.held_until;
  return jsonb_build_object('ok', true);
end
$$;

-- End my hold (after a status change, or when I leave the order).
create or replace function public.release_shared_order(p_order_id uuid)
returns void
language sql security definer set search_path = ''
as $$
  delete from public.order_holds where order_id = p_order_id and agent_id = auth.uid();
$$;

-- Claim (0037): refused while another confirmer holds the order.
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
  if exists (select 1 from public.order_holds h
              where h.order_id = p_order_id and h.agent_id <> v_uid and h.held_until > now())
     and not public.has_permission('orders.manage') then
    raise exception 'held_by_other' using errcode = '42501';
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
revoke execute on function public.hold_shared_order(uuid) from public, anon;
grant execute on function public.hold_shared_order(uuid) to authenticated;
revoke execute on function public.release_shared_order(uuid) from public, anon;
grant execute on function public.release_shared_order(uuid) to authenticated;
-- Old holds are useless once expired; keep the table small.
delete from public.order_holds where held_until < now() - interval '1 day';
