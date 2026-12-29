/**
 * Ads report (owner request 2026-12-29, "like Ads Manager, plus what Meta doesn't know"):
 * every Meta campaign / ad set / ad with its spend and delivery metrics, joined with the
 * platform's own orders — orders, confirmed, delivered, returned, cost per delivered order
 * and profit after ads.
 *
 * Attribution of an order to the ads (owner choice: "both"):
 *  1. the order carries Meta ids (meta_ad_id / meta_adset_id / meta_campaign_id): it belongs to that ad;
 *  2. otherwise by product: the order's product is linked to campaigns (explicit campaign→product
 *     link, else the campaign name contains the product name), and the order is split between
 *     those campaigns pro rata to their spend in the period — then inside a campaign between its
 *     ad sets / ads pro rata to their spend. Counts can therefore be fractional.
 * Pure functions, no I/O, so the rules are unit-tested.
 */

export type Level = 'campaign' | 'adset' | 'ad';

export type SpendRow = {
  date: string;
  ad_account_id: string;
  account_name: string;
  campaign_id: string | null;
  campaign_name: string | null;
  adset_id: string | null;
  adset_name: string | null;
  ad_id: string;
  ad_name: string | null;
  spend_dzd: number | null;
  impressions: number;
  reach: number | null;
  clicks: number;
  results?: Record<string, number> | null;
};

export type OrderRow = {
  id: string;
  date: string; // order date (Algiers)
  meta_campaign_id: string | null;
  meta_adset_id: string | null;
  meta_ad_id: string | null;
  product_ids: string[];
  confirmed: boolean;
  delivered: boolean; // distributed / delivered
  returned: boolean; // returned / failed delivery
  in_transit: boolean;
  revenue: number; // product revenue (delivered orders count it)
  profit: number | null; // gross profit before ads (final orders only: delivered or returned loss)
};

export type Product = { id: string; name: string };

export type Metrics = {
  spend: number;
  impressions: number;
  reach: number;
  clicks: number;
  link_clicks: number;
  meta_purchases: number;
  meta_messages: number;
  orders: number;
  confirmed: number;
  delivered: number;
  returned: number;
  in_transit: number;
  delivered_revenue: number;
  profit_before_ads: number;
};

export type ReportRow = Metrics & {
  key: string;
  name: string;
  account: string;
  campaign: string | null; // parent campaign name (ad set / ad levels)
  linked_by: 'ids' | 'product' | 'both' | 'none';
};

export const emptyMetrics = (): Metrics => ({
  spend: 0, impressions: 0, reach: 0, clicks: 0, link_clicks: 0, meta_purchases: 0, meta_messages: 0,
  orders: 0, confirmed: 0, delivered: 0, returned: 0, in_transit: 0, delivered_revenue: 0, profit_before_ads: 0,
});

const PURCHASE_KEYS = ['offsite_conversion.fb_pixel_purchase', 'purchase', 'omni_purchase', 'onsite_web_purchase'];
const MESSAGE_KEYS = ['onsite_conversion.messaging_conversation_started_7d'];
const firstOf = (r: Record<string, number> | null | undefined, keys: string[]) => {
  if (!r) return 0;
  for (const k of keys) if (typeof r[k] === 'number') return r[k]!;
  return 0;
};

const norm = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/** Products whose name appears in the campaign name (for campaigns without an explicit link). */
export function guessCampaignProducts(campaignName: string | null, products: Product[]): string[] {
  if (!campaignName) return [];
  const c = ` ${norm(campaignName)} `;
  return products.filter((p) => {
    const n = norm(p.name);
    return n.length >= 3 && c.includes(` ${n} `);
  }).map((p) => p.id);
}

const keyOf = (r: SpendRow, level: Level) =>
  level === 'campaign' ? (r.campaign_id ?? `-${r.ad_account_id}`) : level === 'adset' ? (r.adset_id ?? `-${r.campaign_id ?? r.ad_account_id}`) : r.ad_id;
const nameOf = (r: SpendRow, level: Level) =>
  (level === 'campaign' ? r.campaign_name : level === 'adset' ? r.adset_name : r.ad_name) ?? '—';

function addOrder(m: Metrics, o: OrderRow, w: number) {
  m.orders += w;
  if (o.confirmed) m.confirmed += w;
  if (o.delivered) { m.delivered += w; m.delivered_revenue += w * o.revenue; }
  if (o.returned) m.returned += w;
  if (o.in_transit) m.in_transit += w;
  if (o.profit !== null) m.profit_before_ads += w * o.profit;
}

export type ReportInput = {
  spend: SpendRow[];
  orders: OrderRow[];
  products: Product[];
  campaignProducts: { campaign_id: string; product_id: string }[];
};

/** Rows at one level, plus the orders the ads could not be linked to. */
export function buildReport(input: ReportInput, level: Level): { rows: ReportRow[]; unlinked: Metrics } {
  const rows = new Map<string, ReportRow>();
  const row = (r: SpendRow) => {
    const k = keyOf(r, level);
    let x = rows.get(k);
    if (!x) {
      x = { ...emptyMetrics(), key: k, name: nameOf(r, level), account: r.account_name, campaign: level === 'campaign' ? null : r.campaign_name, linked_by: 'none' };
      rows.set(k, x);
    }
    return x;
  };
  // Spend side, and the hierarchy ad → ad set → campaign.
  const adParent = new Map<string, SpendRow>();
  const campaignSpend = new Map<string, number>();
  const childSpend = new Map<string, Map<string, number>>(); // campaign → (level key → spend)
  const campaignNames = new Map<string, string | null>();
  for (const r of input.spend) {
    const x = row(r);
    const s = Number(r.spend_dzd ?? 0);
    x.spend += s;
    x.impressions += Number(r.impressions) || 0;
    x.reach += Number(r.reach ?? 0) || 0;
    x.clicks += Number(r.clicks) || 0;
    x.link_clicks += firstOf(r.results, ['link_click']);
    x.meta_purchases += firstOf(r.results, PURCHASE_KEYS);
    x.meta_messages += firstOf(r.results, MESSAGE_KEYS);
    adParent.set(r.ad_id, r);
    if (r.campaign_id) {
      campaignSpend.set(r.campaign_id, (campaignSpend.get(r.campaign_id) ?? 0) + s);
      campaignNames.set(r.campaign_id, r.campaign_name);
      const cm = childSpend.get(r.campaign_id) ?? new Map<string, number>();
      cm.set(keyOf(r, level), (cm.get(keyOf(r, level)) ?? 0) + s);
      childSpend.set(r.campaign_id, cm);
    }
  }

  // Product → campaigns (explicit links first; name guess only for campaigns with no explicit link).
  const explicit = new Map<string, Set<string>>();
  for (const l of input.campaignProducts) {
    if (!campaignSpend.has(l.campaign_id)) continue;
    const s = explicit.get(l.campaign_id) ?? new Set<string>();
    s.add(l.product_id);
    explicit.set(l.campaign_id, s);
  }
  const productCampaigns = new Map<string, string[]>();
  for (const cid of campaignSpend.keys()) {
    const prods = explicit.get(cid) ?? new Set(guessCampaignProducts(campaignNames.get(cid) ?? null, input.products));
    for (const p of prods) productCampaigns.set(p, [...(productCampaigns.get(p) ?? []), cid]);
  }

  const mark = (x: ReportRow, how: 'ids' | 'product') => {
    x.linked_by = x.linked_by === 'none' || x.linked_by === how ? how : 'both';
  };
  // Split a campaign's share of an order between its children at this level, by spend.
  const giveToCampaign = (cid: string, o: OrderRow, w: number, how: 'ids' | 'product') => {
    const children = childSpend.get(cid);
    if (!children || !children.size) return false;
    const total = [...children.values()].reduce((a, b) => a + b, 0);
    for (const [k, s] of children) {
      const share = total > 0 ? s / total : 1 / children.size;
      const x = rows.get(k);
      if (!x || share === 0) continue;
      addOrder(x, o, w * share);
      mark(x, how);
    }
    return true;
  };

  const unlinked = emptyMetrics();
  for (const o of input.orders) {
    // 1. Meta ids on the order.
    const byAd = o.meta_ad_id ? adParent.get(o.meta_ad_id) : undefined;
    if (byAd) {
      const x = rows.get(keyOf(byAd, level));
      if (x) { addOrder(x, o, 1); mark(x, 'ids'); continue; }
    }
    if (o.meta_adset_id && level !== 'ad') {
      const r = input.spend.find((s) => s.adset_id === o.meta_adset_id);
      if (r) {
        const x = rows.get(keyOf(r, level));
        if (x) { addOrder(x, o, 1); mark(x, 'ids'); continue; }
      }
    }
    const cid = o.meta_campaign_id ?? (o.meta_adset_id ? input.spend.find((s) => s.adset_id === o.meta_adset_id)?.campaign_id : null) ?? null;
    if (cid && campaignSpend.has(cid) && giveToCampaign(cid, o, 1, 'ids')) continue;

    // 2. By product, split between the product's campaigns by their spend.
    const camps = [...new Set(o.product_ids.flatMap((p) => productCampaigns.get(p) ?? []))];
    const total = camps.reduce((a, c) => a + (campaignSpend.get(c) ?? 0), 0);
    if (!camps.length) { addOrder(unlinked, o, 1); continue; }
    for (const c of camps) {
      const share = total > 0 ? (campaignSpend.get(c) ?? 0) / total : 1 / camps.length;
      if (share > 0) giveToCampaign(c, o, share, 'product');
    }
  }
  return { rows: [...rows.values()].sort((a, b) => b.spend - a.spend), unlinked };
}

export function totals(rows: Metrics[]): Metrics {
  const t = emptyMetrics();
  for (const r of rows) for (const k of Object.keys(t) as (keyof Metrics)[]) t[k] += r[k];
  return t;
}

/** Derived columns (null when the denominator is 0). */
export function derived(m: Metrics) {
  const div = (a: number, b: number) => (b > 0 ? a / b : null);
  return {
    cpm: div(m.spend * 1000, m.impressions),
    ctr: div(m.link_clicks || m.clicks, m.impressions),
    cpc: div(m.spend, m.link_clicks || m.clicks),
    confirm_rate: div(m.confirmed, m.orders),
    delivery_rate: div(m.delivered, m.delivered + m.returned),
    cost_per_order: div(m.spend, m.orders),
    cost_per_confirmed: div(m.spend, m.confirmed),
    cost_per_delivered: div(m.spend, m.delivered),
    profit_after_ads: m.profit_before_ads - m.spend,
    roas: div(m.delivered_revenue, m.spend),
  };
}

/** Daily series of the whole report (spend by spend date, orders by order date) for the chart. */
export function dailySeries(input: ReportInput, from: string, to: string) {
  const days: string[] = [];
  for (let d = new Date(`${from}T00:00:00Z`); d.toISOString().slice(0, 10) <= to; d.setUTCDate(d.getUTCDate() + 1)) days.push(d.toISOString().slice(0, 10));
  return days.map((day) => {
    const spend = input.spend.filter((r) => r.date === day);
    const { rows, unlinked } = buildReport({ ...input, spend: input.spend, orders: input.orders.filter((o) => o.date === day) }, 'campaign');
    const linked = totals(rows);
    // spend of the day only (buildReport above used the whole period's spend for the split)
    const m = { ...linked, spend: 0, impressions: 0, clicks: 0, link_clicks: 0, reach: 0, meta_purchases: 0, meta_messages: 0 };
    for (const r of spend) {
      m.spend += Number(r.spend_dzd ?? 0);
      m.impressions += Number(r.impressions) || 0;
      m.clicks += Number(r.clicks) || 0;
      m.link_clicks += firstOf(r.results, ['link_click']);
      m.meta_purchases += firstOf(r.results, PURCHASE_KEYS);
    }
    void unlinked;
    return { day, ...m, ...derived(m) };
  });
}

/** The period just before [from, to], of the same length. */
export function previousPeriod(from: string, to: string) {
  const f = new Date(`${from}T00:00:00Z`).getTime();
  const t = new Date(`${to}T00:00:00Z`).getTime();
  const len = Math.round((t - f) / 86_400_000) + 1;
  const pTo = new Date(f - 86_400_000).toISOString().slice(0, 10);
  const pFrom = new Date(f - len * 86_400_000).toISOString().slice(0, 10);
  return { from: pFrom, to: pTo };
}
