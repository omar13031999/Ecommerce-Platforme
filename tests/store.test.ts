import { describe, expect, it, vi, beforeEach } from 'vitest';
import legacy from '@/lib/store/legacy-catalog.json';
import { normalizePhone, orderSubtotal, validPhone, WILAYAS_AR, WILAYAS_FR, dzd } from '@/lib/store/shared';

describe('store helpers', () => {
  it('normalises Algerian phones', () => {
    expect(normalizePhone('+213 661 23 45 67')).toBe('0661234567');
    expect(normalizePhone('00213770000000')).toBe('0770000000');
    expect(normalizePhone('550000000')).toBe('0550000000');
    expect(validPhone('0661234567')).toBe(true);
    expect(validPhone('0212345678')).toBe(false);
  });
  it('computes offer and quantity subtotals like the database', () => {
    const offers = [{ qty: 2, price: 7990 }];
    expect(orderSubtotal(4200, offers, 0, 3)).toEqual({ units: 3, amount: 12600 });
    expect(orderSubtotal(4200, offers, 1, 3)).toEqual({ units: 2, amount: 7990 });
    expect(orderSubtotal(4200, offers, 5, 1)).toEqual({ units: 1, amount: 4200 });
  });
  it('has 58 wilayas in both languages and formats DZD', () => {
    expect(WILAYAS_AR).toHaveLength(58);
    expect(WILAYAS_FR).toHaveLength(58);
    expect(dzd(8240)).toBe('\u20668 240 DA\u2069');
  });
});

describe('landing-page catalogue', () => {
  it('is complete and valid for the database constraints', () => {
    expect(legacy).toHaveLength(35);
    const slugs = new Set<string>();
    for (const p of legacy) {
      expect(p.slug).toMatch(/^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/);
      expect(slugs.has(p.slug)).toBe(false);
      slugs.add(p.slug);
      expect(p.price).toBeGreaterThan(0);
      expect(p.images.length).toBeGreaterThan(0);
      p.images.forEach((u) => expect(u).toMatch(/^https:\/\//));
      expect(['kids', 'home', 'car', 'shoes']).toContain(p.category);
      expect(['std', 'hn']).toContain(p.profile);
      p.offers.forEach((o) => { expect(o.qty).toBeGreaterThan(0); expect(o.price).toBeGreaterThan(0); });
    }
    expect(legacy.find((p) => p.slug === 'microscope-kids')).toMatchObject({ price: 4200, offers: [{ qty: 2, price: 7990 }] });
    expect(legacy.find((p) => p.slug === 'pedal-exercice')?.price).toBe(8600);
  });
});

describe('POST /api/store/order', () => {
  const rpc = vi.fn();
  beforeEach(() => {
    rpc.mockReset();
    vi.resetModules();
    vi.doMock('@/lib/supabase/admin', () => ({ createAdminClient: () => ({ rpc }) }));
    vi.doMock('@/lib/store/catalog', () => ({ getStoreData: async () => ({ enabled: true }) }));
  });
  const req = (body: unknown, ip = '1.1.1.1') => new Request('http://x/api/store/order', {
    method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body), headers: { 'x-forwarded-for': ip },
  });
  const good = { external_id: 'Omar123456789', slug: 'microscope-kids', offer: 1, customer_name: 'Ali', phone: '0661234567', wilaya: 16, commune: 'Bab Ezzouar' };

  it('passes a valid order to store_place_order and returns the reference', async () => {
    rpc.mockResolvedValue({ data: { reference: 10500, total: 8240, created: true }, error: null });
    const { POST } = await import('@/app/api/store/order/route');
    const res = await POST(req(good) as never);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, reference: 10500, total: 8240 });
    expect(rpc).toHaveBeenCalledWith('store_place_order', { p: expect.objectContaining({ slug: 'microscope-kids', offer: 1, delivery_type: 'home', abandoned: false }) });
  });
  it('rejects malformed bodies without touching the database', async () => {
    const { POST } = await import('@/app/api/store/order/route');
    expect((await POST(req('not json', '2.2.2.2') as never)).status).toBe(400);
    expect((await POST(req({ ...good, external_id: 'x' }, '2.2.2.2') as never)).status).toBe(400);
    expect((await POST(req({ ...good, website: 'spam' }, '2.2.2.2') as never)).status).toBe(400);
    expect(rpc).not.toHaveBeenCalled();
  });
  it('maps business errors to 400 and database outages to 503 (sheet fallback)', async () => {
    const { POST } = await import('@/app/api/store/order/route');
    rpc.mockResolvedValueOnce({ data: null, error: { message: 'invalid_phone' } });
    const a = await POST(req(good, '3.3.3.3') as never);
    expect(a.status).toBe(400);
    expect(await a.json()).toMatchObject({ error: 'invalid_phone' });
    rpc.mockResolvedValueOnce({ data: null, error: { message: 'canceling statement due to statement timeout', code: '57014' } });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect((await POST(req(good, '3.3.3.3') as never)).status).toBe(503);
  });
});

describe('landing-page import plan', () => {
  it('links unique SKUs / names, never generic SKUs, and creates the rest', async () => {
    vi.resetModules();
    const products = [
      { id: 'p1', name: 'Pédalier', sku: 'PED01', selling_price: 8000 },          // linked by SKU
      { id: 'p2', name: 'منظم فجوة المقاعد الذكي', sku: 'TTT', selling_price: 1500 }, // generic SKU → matched by name only
      { id: 'p3', name: 'Talkie autre', sku: 'XYZ', selling_price: 100 },
    ];
    const from = (table: string) => ({
      select: () => (table === 'products'
        ? { eq: async () => ({ data: products, error: null }) }
        : Promise.resolve({ data: [{ product_id: 'p9', slug: 'VCOMB3' }], error: null })),
    });
    vi.doMock('@/lib/supabase/server', () => ({ createClient: async () => ({ from }) }));
    vi.doMock('@/lib/auth/session', () => ({ requireUser: async () => ({ userId: 'u', can: () => true }) }));
    vi.doMock('next/cache', () => ({ revalidateTag: () => {}, unstable_cache: (f: unknown) => f }));
    const { previewLegacyImport } = await import('@/lib/actions/store');
    const res = await previewLegacyImport();
    expect(res.ok).toBe(true);
    const plan = res.ok ? res.data! : [];
    expect(plan).toHaveLength(35);
    expect(plan.find((p) => p.slug === 'pedal-exercice')).toMatchObject({ action: 'link', productId: 'p1', platformPrice: 8000, storePrice: 8600 });
    expect(plan.find((p) => p.slug === 'organise')).toMatchObject({ action: 'link', productId: 'p2' });
    expect(plan.find((p) => p.slug === 'talkies-walkie-camera')).toMatchObject({ action: 'create' }); // SKU TTT is generic
    expect(plan.find((p) => p.slug === 'VCOMB3')).toMatchObject({ action: 'skip' });
  });
});

describe('sheet import skips rows already recorded by the store', () => {
  it('blanks only rows whose order id is a store (api) order', async () => {
    vi.resetModules();
    const calls: string[][] = [];
    const db = { from: () => ({ select: () => ({ eq: () => ({ is: () => ({ in: async (_c: string, ids: string[]) => { calls.push(ids); return { data: [{ external_id: 'Omar123456789' }], error: null }; } }) }) }) }) };
    vi.doMock('@/lib/supabase/admin', () => ({ createAdminClient: () => db }));
    const { blankStoreRows } = await import('@/lib/services/sheets-sync');
    const rows = [
      ['Omar123456789', 'Ali', '0661234567'],   // recorded by the store → blanked
      ['Omar987654321', 'Sami', '0770000000'],  // sheet fallback (platform was down) → kept
      ['TWC502924146', 'Karim', '0550000000'],  // landing page order → kept
      ['', 'no id', ''],
    ];
    const r = await blankStoreRows(db as never, rows);
    expect(r.skipped).toBe(1);
    expect(r.rows[0]).toEqual(['', '', '']);
    expect(r.rows.slice(1)).toEqual(rows.slice(1));
    expect(calls[0]).toEqual(['Omar123456789', 'Omar987654321', 'TWC502924146']);
  });
});
