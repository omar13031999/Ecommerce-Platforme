-- Confirmers can be dedicated to some products. profiles.assigned_product_ids
-- empty = all products (the default, so nothing changes until the owner picks).
-- pick_agent() keeps an order for the confirmers whose list contains one of its
-- products (or who take all products). When no active confirmer could ever take
-- it (unknown product, or all of them dedicated elsewhere), any confirmer may,
-- so no order stays stuck.
alter table public.profiles add column if not exists assigned_product_ids uuid[] not null default '{}';

create or replace function public.pick_agent(p_order_id uuid, p_exclude uuid[] default '{}')
returns uuid
language sql stable security definer set search_path = ''
as $$
  with ws as (select public.workload_statuses() as statuses),
  items as (select array_agg(i.product_id) filter (where i.product_id is not null) as ids
              from public.order_items i where i.order_id = p_order_id),
  candidates as (
    select
      p.id,
      p.max_active_orders,
      (select count(*) from public.orders o, ws
        where o.assigned_to = p.id
          and o.confirmation_status = any (ws.statuses)
          and o.delivery_status in ('not_submitted', 'submission_failed')) as workload,
      exists (select 1 from public.order_assignments a where a.order_id = p_order_id and a.agent_id = p.id) as handled_before,
      (select max(a.started_at) from public.order_assignments a where a.agent_id = p.id) as last_assigned_at,
      (cardinality(p.assigned_product_ids) = 0 or p.assigned_product_ids && coalesce(items.ids, '{}'::uuid[])) as eligible
    from public.profiles p, items
    where p.role = 'agent'
      and p.is_active
      and p.accepts_assignments
      and not (p.id = any (coalesce(p_exclude, '{}'::uuid[])))
  )
  select c.id from candidates c
  where c.workload < c.max_active_orders
    and (c.eligible or not exists (select 1 from candidates e where e.eligible))
  order by c.handled_before asc, c.workload asc, c.last_assigned_at asc nulls first, c.id
  limit 1
$$;

-- New orders are now assigned at the end of the transaction that created them,
-- once their products (order_items) exist, so the product rule can apply.
create or replace function public.tg_order_auto_assign()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if coalesce((public.assignment_settings() ->> 'auto_assign_enabled')::boolean, true)
     and exists (select 1 from public.orders o where o.id = new.id and o.assigned_to is null) then
    perform public.assign_order(new.id, 'auto', '{}', false);
  end if;
  return null;
end
$$;

drop trigger if exists orders_zz_auto_assign on public.orders;
create constraint trigger orders_zz_auto_assign after insert on public.orders
  deferrable initially deferred
  for each row execute function public.tg_order_auto_assign();

-- Owner / managers choose the products of a confirmer (empty array = all).
create or replace function public.set_agent_products(p_user_id uuid, p_product_ids uuid[])
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if not public.has_permission('team.manage') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if not exists (select 1 from public.profiles where id = p_user_id and role = 'agent') then
    raise exception 'not_an_agent' using errcode = '22023';
  end if;
  update public.profiles
     set assigned_product_ids = coalesce((select array_agg(distinct x) from unnest(p_product_ids) x
                                          where exists (select 1 from public.products pr where pr.id = x)), '{}')
   where id = p_user_id;
  -- A confirmer who now accepts more products may take waiting orders.
  perform public.assign_waiting_orders(100);
end
$$;

revoke execute on function public.set_agent_products(uuid, uuid[]) from public, anon;
grant execute on function public.set_agent_products(uuid, uuid[]) to authenticated;
