import Link from 'next/link';
import { getLocale, getTranslations } from 'next-intl/server';
import { requirePage } from '@/lib/auth/session';
import { resolveRange } from '@/lib/dates';
import { createClient } from '@/lib/supabase/server';
import { PageHeader } from '@/components/app/page-header';
import { Card, CardContent } from '@/components/ui/card';
import { formatDateTime, type AppLocale } from '@/lib/format';
import { buildReport, dailySeries, previousPeriod, totals, type Level, type OrderRow, type SpendRow } from '@/lib/ad-report';
import { AdsReport } from './ads-report';

const ALGIERS_MS = 3_600_000;
const localDay = (ts: string) => new Date(new Date(ts).getTime() + ALGIERS_MS).toISOString().slice(0, 10);
const startOf = (day: string) => new Date(new Date(`${day}T00:00:00Z`).getTime() - ALGIERS_MS).toISOString();

/** Ads report: every Meta campaign / ad set / ad with the platform's own orders, deliveries and profit. */
export default async function AdsReportPage({ searchParams }: { searchParams: Promise<{ range?: string; from?: string; to?: string; account?: string }> }) {
  const session = await requirePage('ads.view', 'finance.view');
  const sp = await searchParams;
  const range = resolveRange(sp, 'this_month');
  const prev = previousPeriod(range.from, range.to);
  const t = await getTranslations();
  const locale = (await getLocale()) as AppLocale;
  const supabase = await createClient();
  const account = sp.account && /^[0-9a-f-]{36}$/.test(sp.account) ? sp.account : null;
  const canProfit = session.can('finance.view');

  let spendQ = supabase.from('ad_spend_daily')
    .select('date, ad_account_id, account_name, campaign_id, campaign_name, adset_id, adset_name, ad_id, ad_name, spend_dzd, impressions, reach, clicks, results')
    .gte('date', prev.from).lte('date', range.to).limit(50000);
  if (account) spendQ = spendQ.eq('ad_account_id', account);
  const nextDay = new Date(`${range.to}T00:00:00Z`); nextDay.setUTCDate(nextDay.getUTCDate() + 1);
  const until = startOf(nextDay.toISOString().slice(0, 10));

  const [{ data: spendRaw }, { data: accounts }, { data: ordersRaw }, { data: products }, { data: links }, profitRes] = await Promise.all([
    spendQ,
    supabase.from('ad_accounts').select('id, name, last_synced_at').order('name'),
    supabase.from('orders')
      .select('id, ordered_at, confirmation_status, delivery_status, meta_campaign_id, meta_adset_id, meta_ad_id, order_items(product_id, line_total)')
      .gte('ordered_at', startOf(prev.from)).lt('ordered_at', until).limit(20000),
    supabase.from('products').select('id, name').eq('is_archived', false),
    supabase.from('ad_campaign_products').select('campaign_id, product_id'),
    canProfit
      ? supabase.from('order_profit').select('order_id, gross_profit, product_revenue, bucket')
        .gte('ordered_at', startOf(prev.from)).lt('ordered_at', until).limit(20000)
      : Promise.resolve({ data: [] as { order_id: string; gross_profit: number | null; product_revenue: number; bucket: string }[] }),
  ]);

  const profit = new Map((profitRes.data ?? []).map((p) => [p.order_id as string, p]));
  const orders: OrderRow[] = (ordersRaw ?? []).map((o) => {
    const items = (o.order_items ?? []) as { product_id: string | null; line_total: number }[];
    const p = profit.get(o.id);
    const final = p && ['realized', 'delivered_unsettled', 'returned'].includes(p.bucket);
    return {
      id: o.id,
      date: localDay(o.ordered_at),
      meta_campaign_id: o.meta_campaign_id, meta_adset_id: o.meta_adset_id, meta_ad_id: o.meta_ad_id,
      product_ids: [...new Set(items.map((i) => i.product_id).filter((x): x is string => !!x))],
      confirmed: o.confirmation_status === 'confirmed',
      delivered: o.confirmation_status === 'confirmed' && ['distributed', 'delivered'].includes(o.delivery_status),
      returned: o.confirmation_status === 'confirmed' && ['returned', 'failed_delivery'].includes(o.delivery_status),
      in_transit: o.confirmation_status === 'confirmed' && ['submitted', 'processing', 'ready_for_pickup', 'picked_up', 'in_transit', 'out_for_delivery'].includes(o.delivery_status),
      revenue: p ? Number(p.product_revenue) : items.reduce((s, i) => s + Number(i.line_total), 0),
      profit: canProfit && final && p?.gross_profit !== null && p?.gross_profit !== undefined ? Number(p.gross_profit) : null,
    };
  });
  const spend = (spendRaw ?? []).map((r) => ({ ...r, spend_dzd: r.spend_dzd === null ? null : Number(r.spend_dzd), results: (r.results ?? {}) as Record<string, number> })) as SpendRow[];

  const inRange = <T extends { date: string }>(rows: T[], f: string, to: string) => rows.filter((r) => r.date >= f && r.date <= to);
  const base = { products: products ?? [], campaignProducts: links ?? [] };
  const cur = { ...base, spend: inRange(spend, range.from, range.to), orders: inRange(orders, range.from, range.to) };
  const before = { ...base, spend: inRange(spend, prev.from, prev.to), orders: inRange(orders, prev.from, prev.to) };
  // When an account is picked, only its campaigns' orders count (orders not linked to it are left out).
  const levels = Object.fromEntries((['campaign', 'adset', 'ad'] as Level[]).map((l) => [l, buildReport(cur, l)])) as Record<Level, ReturnType<typeof buildReport>>;
  const prevCampaigns = buildReport(before, 'campaign');
  const lastSync = (accounts ?? []).map((a) => a.last_synced_at).filter(Boolean).sort().at(-1) ?? null;

  return (
    <div className="grid gap-5">
      <PageHeader title={t('adsReport.title')} description={t('adsReport.subtitle')} />
      {!accounts?.length ? (
        <Card>
          <CardContent className="p-4 text-sm">
            {t('adsReport.notConnected')}{' '}
            {session.can('integrations.manage') ? <Link className="text-primary hover:underline" href="/settings/integrations">{t('ads.connectMeta')} →</Link> : null}
          </CardContent>
        </Card>
      ) : null}
      <AdsReport
        range={range}
        prev={prev}
        account={account}
        accounts={(accounts ?? []).map((a) => ({ id: a.id, name: a.name }))}
        lastSync={lastSync ? formatDateTime(lastSync, locale) : null}
        canProfit={canProfit}
        levels={{ campaign: levels.campaign.rows, adset: levels.adset.rows, ad: levels.ad.rows }}
        unlinked={levels.campaign.unlinked}
        total={totals(levels.campaign.rows)}
        prevTotal={totals(prevCampaigns.rows)}
        series={dailySeries(cur, range.from, range.to)}
        prevSeries={dailySeries(before, prev.from, prev.to)}
      />
    </div>
  );
}
