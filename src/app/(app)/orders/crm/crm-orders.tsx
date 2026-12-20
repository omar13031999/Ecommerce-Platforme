import Link from 'next/link';
import { getLocale, getTranslations } from 'next-intl/server';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Session } from '@/lib/auth/session';
import { cookies } from 'next/headers';
import { applyOrderFilters, CRM_SORT_COOKIE, CRM_SORTS, crmSortKey, ORDER_VIEWS, type OrderSearchParams, type OrderView } from '@/lib/orders-query';
import { tabCounts, type StatusCount } from '@/lib/tab-counts';
import { loadCommunes } from '@/lib/communes-query';
import { createAdminClient } from '@/lib/supabase/admin';
import { fromDbError } from '@/lib/errors';
import { cn } from '@/lib/utils';
import { CONFIRMATION_STATUSES } from '@/lib/domain/statuses';
import { Pagination } from '@/components/app/pagination';
import type { AppLocale } from '@/lib/format';
import { AgentCrm, type CrmCarrier, type CrmDuplicate, type CrmRow } from './agent-crm';
import { CrmToolbar } from './crm-toolbar';
import { lastCancelReason } from '@/lib/domain/cancel-reason';
import { normalizePhone, type PhoneHistory } from './crm-status';

const CRM_SELECT =
  'id, reference, version, customer_name, phone, phone2, address, wilaya_code, commune, delivery_type, delivery_fee, discount, total_amount, ' +
  'confirmation_status, delivery_status, delivery_provider_id, tracking_number, postponed_until, ordered_at, needs_review, possible_duplicate_of, customer_blocked, assigned_to, ' +
  'order_items(id, product_id, product_name, quantity, unit_price, created_at)';

/**
 * Customer history per phone for the "Check" column: number of orders, delivered, returned.
 * Counts only (no other customer data), for the phones of orders this user can already see.
 */
async function phoneHistory(phones: string[]): Promise<Record<string, PhoneHistory>> {
  const keys = [...new Set(phones.filter((p) => p.length >= 8))];
  if (!keys.length) return {};
  try {
    const { data } = await createAdminClient().from('orders').select('phone_normalized, delivery_status').in('phone_normalized', keys.map((k) => `0${k}`)).limit(5000); // SQL normalize_phone keeps the leading 0
    const out: Record<string, PhoneHistory> = {};
    for (const r of (data ?? []) as { phone_normalized: string; delivery_status: string }[]) {
      const k = normalizePhone(r.phone_normalized);
      const h = (out[k] ??= { total: 0, delivered: 0, returned: 0 });
      h.total += 1;
      if (r.delivery_status === 'delivered') h.delivered += 1;
      if (r.delivery_status === 'returned') h.returned += 1;
    }
    return out;
  } catch {
    return {}; // the history is a hint; never block the list
  }
}

/**
 * Earlier orders that lines probably duplicate: reference, status and date only (read with the
 * service role so a confirmer sees it even when the earlier order belongs to someone else);
 * `visible` says whether this user may open it.
 */
async function duplicateInfo(supabase: SupabaseClient, ids: string[], hideDate = false): Promise<Record<string, CrmDuplicate>> {
  const keys = [...new Set(ids)];
  if (!keys.length) return {};
  try {
    const [all, mine] = await Promise.all([
      createAdminClient().from('orders').select('id, reference, confirmation_status, ordered_at').in('id', keys),
      supabase.from('orders').select('id').in('id', keys),
    ]);
    const visible = new Set(((mine.data ?? []) as { id: string }[]).map((r) => r.id));
    return Object.fromEntries(((all.data ?? []) as Omit<CrmDuplicate, 'visible'>[]).map((r) => [r.id, { ...r, ...(hideDate ? { ordered_at: null } : {}), visible: visible.has(r.id) }]));
  } catch {
    return {};
  }
}

/**
 * Delivery companies the user can send to (needs delivery.manage; manual carriers have no API).
 * The default company of the settings comes first.
 */
async function sendCarriers(session: Session, supabase: SupabaseClient): Promise<CrmCarrier[]> {
  if (!session.can('delivery.manage')) return [];
  try {
    const [{ data }, setting] = await Promise.all([
      supabase.from('delivery_providers').select('id, name, code').eq('is_active', true).neq('code', 'manual').order('name'),
      createAdminClient().from('app_settings').select('value').eq('key', 'delivery').maybeSingle(),
    ]);
    const def = (setting.data?.value as { default_provider_id?: string | null } | null)?.default_provider_id ?? null;
    const list = ((data ?? []) as { id: string; name: string }[]).map((p) => ({ id: p.id, name: p.name }));
    return [...list.filter((p) => p.id === def), ...list.filter((p) => p.id !== def)];
  } catch {
    return [];
  }
}

/** Why each cancelled order was cancelled (note of its latest cancellation). Never blocks the page. */
async function cancelReasons(supabase: SupabaseClient, ids: string[]): Promise<Record<string, string>> {
  if (!ids.length) return {};
  try {
    const { data } = await supabase.from('order_events').select('order_id, event_type, new_value, note, created_at')
      .in('order_id', ids).eq('event_type', 'status_change').eq('new_value', 'cancelled').not('note', 'is', null).limit(2000);
    const by: Record<string, { event_type: string; new_value: string | null; note: string | null; created_at: string }[]> = {};
    for (const e of (data ?? []) as { order_id: string; event_type: string; new_value: string | null; note: string | null; created_at: string }[]) (by[e.order_id] ??= []).push(e);
    return Object.fromEntries(Object.entries(by).flatMap(([id, evs]) => { const r = lastCancelReason(evs); return r ? [[id, r]] : []; }));
  } catch {
    return {};
  }
}

/** Orders page of the confirmers (simple CRM: one editable line / card per order). */
export async function CrmOrders({ session, supabase, sp, preview }: { session: Session; supabase: SupabaseClient; sp: OrderSearchParams; preview: boolean }) {
  const t = await getTranslations();
  const locale = (await getLocale()) as AppLocale;
  const page = Math.max(1, Number(sp.page) || 1);
  const size = [25, 50, 100].includes(Number(sp.size)) ? Number(sp.size) : 25;
  const [{ data: ws }, { data: shared }] = await Promise.all([supabase.rpc('workload_statuses'), supabase.rpc('shared_pool_on')]);
  const sharedPool = shared === true;
  // Shared pool: every confirmer filters, sorts and sees HER own status of each order (0038). The computed
  // column costs a function call per row, so it is used only where it can differ from the real status:
  // shared pool on and a user who does not see every order (managers see the real status anyway).
  const STATUS: 'confirmation_status' | 'my_confirmation_status' = sharedPool && !session.can('orders.view_all') ? 'my_confirmation_status' : 'confirmation_status';
  const select = STATUS === 'my_confirmation_status' ? `${CRM_SELECT}, my_confirmation_status` : CRM_SELECT;
  const { query } = applyOrderFilters(supabase.from('orders').select(select, { count: 'exact' }), sp, (ws ?? ['new']) as string[], STATUS);
  const sortKey = crmSortKey(sp, (await cookies()).get(CRM_SORT_COOKIE)?.value);
  const { sort: sortCol, dir } = CRM_SORTS[sortKey];
  const col = sortCol === 'confirmation_status' ? STATUS : sortCol;
  let ordered = query.order(col, { ascending: dir === 'asc' });
  // Same status: the one waiting longest since the last call comes first.
  if (col === STATUS) ordered = ordered.order('updated_at', { ascending: true });
  const { data, count, error } = await ordered.order('id').range((page - 1) * size, page * size - 1);
  if (error) throw fromDbError(error);
  const baseRows = ((data ?? []) as unknown as (CrmRow & { my_confirmation_status?: CrmRow['confirmation_status'] })[]).map(({ my_confirmation_status, ...r }) => ({
    ...r,
    confirmation_status: my_confirmation_status ?? r.confirmation_status,
    order_items: [...r.order_items].sort((a, b) => String((a as { created_at?: string }).created_at ?? '').localeCompare(String((b as { created_at?: string }).created_at ?? ''))),
  }));
  const reasons = await cancelReasons(supabase, baseRows.filter((r) => r.confirmation_status === 'cancelled').map((r) => r.id));
  // Confirmers never see when an order came in (stripped here, so it is not in the page data either).
  const hideOrderDate = session.profile.role === 'agent';
  const rows = baseRows.map((r) => {
    const row = reasons[r.id] ? { ...r, cancel_reason: reasons[r.id] } : r;
    return hideOrderDate ? { ...row, ordered_at: null } : row;
  });

  // The 4 tab counts in one call (status this user sees × delivery status), summed per tab here.
  const { data: statusCounts } = await supabase.rpc('my_order_status_counts');
  const counts = tabCounts((statusCounts ?? []) as StatusCount[]);
  const view = ORDER_VIEWS.includes(sp.view as OrderView) ? (sp.view as OrderView) : sp.status || sp.delivery || sp.q?.trim() ? 'all' : 'process';
  const keep = preview ? 'crm=1&' : '';
  const tabs = [
    { key: 'process', href: preview ? '/orders?crm=1' : '/orders', label: t('orders.tabToProcess'), count: counts[0]! },
    { key: 'confirmed', href: `/orders?${keep}view=confirmed`, label: t('orders.tabConfirmed'), count: counts[1]! },
    { key: 'tracking', href: `/orders?${keep}view=tracking&sort=updated_at&dir=desc`, label: t('orders.tabTracking'), count: counts[2]! },
    { key: 'closed', href: `/orders?${keep}view=closed&sort=updated_at&dir=desc`, label: t('orders.tabClosed'), count: counts[3]! },
  ];

  const [products, wilayas, communes, history, duplicates, carriers] = await Promise.all([
    supabase.from('products').select('id, name, selling_price').eq('is_archived', false).order('name'),
    supabase.from('wilayas').select('code, name_fr, name_ar').order('code'),
    loadCommunes(supabase),
    phoneHistory(rows.map((r) => normalizePhone(r.phone))),
    duplicateInfo(supabase, rows.flatMap((r) => (r.possible_duplicate_of ? [r.possible_duplicate_of] : [])), hideOrderDate),
    sendCarriers(session, supabase),
  ]);

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <h1 className="text-xl font-semibold md:text-2xl">{t('orders.myTitle')}</h1>
        {preview ? (
          <Link href="/orders" className="ms-auto rounded-md border px-3 py-1.5 text-xs text-muted-foreground hover:bg-muted">{t('crm.exitPreview')}</Link>
        ) : null}
      </div>
      <nav className="-mx-4 mb-3 flex gap-1.5 overflow-x-auto px-4 pb-1 md:mx-0 md:px-0" aria-label={t('orders.title')}>
        {tabs.map((tab) => (
          <Link key={tab.key} href={tab.href} className={cn('flex shrink-0 items-center gap-2 rounded-lg border px-3.5 py-2 text-sm font-medium transition-all',
            view === tab.key ? 'border-transparent bg-brand text-white shadow-md shadow-primary/25' : 'bg-card text-muted-foreground hover:bg-muted hover:text-foreground')}>
            {tab.label}
            <span className={cn('rounded-full px-2 py-0.5 text-xs tabular', view === tab.key ? 'bg-white/20 text-white' : 'bg-muted text-foreground')}>{tab.count}</span>
          </Link>
        ))}
      </nav>
      <CrmToolbar sortKey={sortKey} statuses={CONFIRMATION_STATUSES.map((s) => ({ value: s, label: t(`confirmation.${s}`) }))} />
      <div className="md:rounded-xl md:border md:bg-card md:p-2 md:shadow-sm">
        <AgentCrm
          rows={rows}
          catalog={(products.data ?? []).map((p) => ({ id: p.id, name: p.name, selling_price: Number(p.selling_price) }))}
          wilayas={(wilayas.data ?? []).map((w) => ({ code: w.code, name: locale === 'ar' ? w.name_ar : w.name_fr }))}
          communes={communes.data ?? []}
          history={history}
          duplicates={duplicates}
          carriers={carriers}
          currentUserId={session.userId}
          isManager={session.can('orders.manage')}
          isOwner={session.profile.role === 'admin'}
          sharedPool={sharedPool}
        />
      </div>
      <Pagination page={page} pageSize={size} total={count ?? 0} searchParams={{ ...(sp as Record<string, string | undefined>), ...(preview ? { crm: '1' } : {}) }} />
    </div>
  );
}
