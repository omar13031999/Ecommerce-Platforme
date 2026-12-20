-- Faster order reads (2026-12-20): the platform kept cutting out because reading the orders list had
-- become slow (~1.8 s per query, up to 4.8 s) since the shared pool / per-confirmer status (0037/0038):
-- every page load runs ~5 such queries, and a few confirmers refreshing at once filled the ~10 API
-- connections (PGRST003 "Timed out acquiring connection from connection pool").
-- Same visibility rules as before, only cheaper:
--  1. orders_select: the permission / setting checks no longer run once PER ROW: wrapped in
--     "(select …)" they are evaluated once per query (Postgres InitPlan; Supabase RLS guidance);
--  2. my_confirmation_status: the cheap tests first (her own order, not in the pool) and the
--     permission checks / lookup only for the pool orders she does not hold;
--  3. index to find a confirmer's last status on an order directly.

-- 1. Visibility of orders (same rule as 0037: view_all, own orders, or the shared pool)
drop policy if exists orders_select on public.orders;
create policy orders_select on public.orders for select to authenticated
  using (
    (select public.has_permission('orders.view_all'))
    or (assigned_to = (select auth.uid()) and (select public.is_active_user()))
    or ((select public.shared_pool_on())
        and (select public.is_active_user())
        and confirmation_status = any (public.open_confirmation_statuses()) -- immutable: folded once at planning
        and delivery_status in ('not_submitted', 'submission_failed'))
  );

-- Order lines / children: managers decided once per query, the per-order check only for others.
drop policy if exists order_items_select on public.order_items;
create policy order_items_select on public.order_items for select to authenticated
  using ((select public.has_permission('orders.view_all')) or public.can_view_order(order_id));

-- 2. The status THIS user sees (same result as 0038, cheap tests first; CASE stops at the first match)
create or replace function public.my_confirmation_status(o public.orders)
returns public.confirmation_status
language sql stable security definer set search_path = ''
as $$
  select case
    when o.assigned_to is not distinct from auth.uid() then o.confirmation_status
    when o.delivery_status not in ('not_submitted', 'submission_failed')
      or not (o.confirmation_status = any (public.open_confirmation_statuses())) then o.confirmation_status
    when not public.shared_pool_on() then o.confirmation_status
    when public.has_permission('orders.view_all') or public.has_permission('orders.manage') then o.confirmation_status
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

-- 3. "Her last status on this order"
create index if not exists order_assignments_order_agent_ended_idx
  on public.order_assignments (order_id, agent_id, ended_at desc) where ended_at is not null;

-- 4. The confirmer page's 4 tab counts in ONE query (was 4 separate counts per page load):
--    one row per (status this user sees, delivery status); the app sums them per tab.
--    Security invoker: the user's own visibility rules (RLS) apply.
create or replace function public.my_order_status_counts()
returns table (status public.confirmation_status, delivery_status text, n bigint)
language sql stable security invoker set search_path = ''
as $$
  select case when (select public.shared_pool_on()) and not (select public.has_permission('orders.view_all'))
              then public.my_confirmation_status(o) else o.confirmation_status end,
         o.delivery_status::text,
         count(*)
    from public.orders o
   group by 1, 2
$$;
revoke all on function public.my_order_status_counts() from public, anon;
grant execute on function public.my_order_status_counts() to authenticated;
