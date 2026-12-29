import { describe, expect, it } from 'vitest';
import { buildReport, derived, guessCampaignProducts, previousPeriod, totals, dailySeries, type OrderRow, type SpendRow } from '@/lib/ad-report';

const sp = (o: Partial<SpendRow>): SpendRow => ({
  date: '2026-12-10', ad_account_id: 'acc', account_name: 'Hanoutna', campaign_id: 'c1', campaign_name: 'Microscope 1',
  adset_id: 's1', adset_name: 'Set 1', ad_id: 'a1', ad_name: 'Ad 1', spend_dzd: 1000, impressions: 10000, reach: 8000, clicks: 200,
  results: { link_click: 150, 'offsite_conversion.fb_pixel_purchase': 5 }, ...o,
});
const ord = (o: Partial<OrderRow>): OrderRow => ({
  id: Math.random().toString(36), date: '2026-12-10', meta_campaign_id: null, meta_adset_id: null, meta_ad_id: null,
  product_ids: ['p1'], confirmed: true, delivered: false, returned: false, in_transit: false, revenue: 4000, profit: null, ...o,
});
const products = [{ id: 'p1', name: 'Microscope' }, { id: 'p2', name: 'Pedal' }];

describe('guessCampaignProducts', () => {
  it('finds a product whose name is in the campaign name', () => {
    expect(guessCampaignProducts('Microscope 1 - Algiers', products)).toEqual(['p1']);
    expect(guessCampaignProducts('Promo hiver', products)).toEqual([]);
  });
});

describe('buildReport', () => {
  it('links orders by Meta ad id first', () => {
    const { rows } = buildReport({
      spend: [sp({}), sp({ campaign_id: 'c2', campaign_name: 'Pedal X', adset_id: 's2', ad_id: 'a2', spend_dzd: 500 })],
      orders: [ord({ meta_ad_id: 'a2', product_ids: ['p1'], delivered: true, profit: 1500 })],
      products, campaignProducts: [],
    }, 'campaign');
    const c2 = rows.find((r) => r.key === 'c2')!;
    expect(c2.orders).toBe(1);
    expect(c2.delivered).toBe(1);
    expect(c2.linked_by).toBe('ids');
    expect(derived(c2).profit_after_ads).toBe(1000);
    expect(rows.find((r) => r.key === 'c1')!.orders).toBe(0);
  });

  it('splits product orders between the product\'s campaigns by spend', () => {
    const { rows, unlinked } = buildReport({
      spend: [sp({ spend_dzd: 3000 }), sp({ campaign_id: 'c2', campaign_name: 'Other', adset_id: 's2', ad_id: 'a2', spend_dzd: 1000 })],
      orders: [ord({}), ord({}), ord({ product_ids: ['p2'] })],
      products, campaignProducts: [{ campaign_id: 'c2', product_id: 'p1' }],
    }, 'campaign');
    // c1 guessed by name (Microscope), c2 explicitly linked → 2 orders split 3:1
    expect(rows.find((r) => r.key === 'c1')!.orders).toBeCloseTo(1.5);
    expect(rows.find((r) => r.key === 'c2')!.orders).toBeCloseTo(0.5);
    expect(rows.find((r) => r.key === 'c2')!.linked_by).toBe('product');
    expect(unlinked.orders).toBe(1); // Pedal: no campaign
  });

  it('splits inside a campaign between ads by spend at ad level', () => {
    const { rows } = buildReport({
      spend: [sp({ spend_dzd: 100 }), sp({ ad_id: 'a9', ad_name: 'Ad 9', spend_dzd: 300 })],
      orders: [ord({ meta_campaign_id: 'c1' })],
      products, campaignProducts: [],
    }, 'ad');
    expect(rows.find((r) => r.key === 'a1')!.orders).toBeCloseTo(0.25);
    expect(rows.find((r) => r.key === 'a9')!.orders).toBeCloseTo(0.75);
  });

  it('totals, derived metrics and Meta results', () => {
    const { rows } = buildReport({ spend: [sp({}), sp({ date: '2026-12-11' })], orders: [ord({ delivered: true, profit: 500 }), ord({ returned: true, profit: -300 })], products, campaignProducts: [] }, 'campaign');
    const t = totals(rows);
    const d = derived(t);
    expect(t.spend).toBe(2000);
    expect(t.link_clicks).toBe(300);
    expect(t.meta_purchases).toBe(10);
    expect(d.cpm).toBe(100);
    expect(d.cost_per_delivered).toBe(2000);
    expect(d.delivery_rate).toBe(0.5);
    expect(d.profit_after_ads).toBe(200 - 2000);
  });
});

describe('dailySeries / previousPeriod', () => {
  it('one point per day with the day\'s spend', () => {
    const s = dailySeries({ spend: [sp({}), sp({ date: '2026-12-11', spend_dzd: 400 })], orders: [ord({ date: '2026-12-11' })], products, campaignProducts: [] }, '2026-12-10', '2026-12-12');
    expect(s.map((x) => x.day)).toEqual(['2026-12-10', '2026-12-11', '2026-12-12']);
    expect(s.map((x) => x.spend)).toEqual([1000, 400, 0]);
    expect(s[1]!.orders).toBeCloseTo(1);
  });
  it('previous period of the same length', () => {
    expect(previousPeriod('2026-12-01', '2026-12-28')).toEqual({ from: '2026-11-03', to: '2026-11-30' });
    expect(previousPeriod('2026-12-10', '2026-12-10')).toEqual({ from: '2026-12-09', to: '2026-12-09' });
  });
});
