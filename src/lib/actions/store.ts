'use server';
import { revalidateTag } from 'next/cache';
import { z } from 'zod';
import { createClient } from '@/lib/supabase/server';
import { requireUser } from '@/lib/auth/session';
import { AppError, fromDbError, runAction } from '@/lib/errors';
import { STORE_TAG } from '@/lib/store/catalog';
import legacy from '@/lib/store/legacy-catalog.json';

const lines = (s: string | undefined) => (s ?? '').split(/\r?\n/).map((x) => x.trim()).filter(Boolean);

const settingsSchema = z.object({
  enabled: z.boolean(),
  store_name: z.string().trim().min(1).max(80),
  pixel_ids: z.string().max(500),
  order_prefix: z.string().regex(/^[A-Za-z]{1,10}$/),
  sheet_backup_url: z.string().trim().max(300).refine((v) => v === '' || v.startsWith('https://script.google.com/'), 'sheet'),
});

export async function saveStoreSettings(input: z.input<typeof settingsSchema>) {
  return runAction(async () => {
    const session = await requireUser('settings.manage');
    const s = settingsSchema.parse(input);
    const ids = [...new Set(s.pixel_ids.split(/[\s,;]+/).map((x) => x.trim()).filter(Boolean))];
    if (ids.some((x) => !/^\d{10,20}$/.test(x))) throw new AppError('invalid_input', 400, { pixel_ids: ['pixel'] });
    const supabase = await createClient();
    const { error } = await supabase.from('store_settings').update({
      enabled: s.enabled, store_name: s.store_name, pixel_ids: ids, order_prefix: s.order_prefix,
      sheet_backup_url: s.sheet_backup_url || null, updated_by: session.userId,
    }).eq('id', true);
    if (error) throw fromDbError(error);
    revalidateTag(STORE_TAG);
  });
}

const offerLine = z.object({ qty: z.number().int().min(1).max(20), price: z.number().min(0), old: z.number().min(0).nullable(), title: z.string().min(1).max(60) });
/** One offer per line: "qty | price | old price (optional) | title" — e.g. "2 | 7990 | 8400 | قطعتين". */
function parseOffers(text: string | undefined) {
  return lines(text).map((l) => {
    const [q, p, o, ...t] = l.split('|').map((x) => x.trim());
    return offerLine.parse({ qty: Number(q), price: Number(p), old: o ? Number(o) : null, title: t.join(' | ') || `${q} قطع` });
  });
}

const productSchema = z.object({
  product_id: z.guid(),
  slug: z.string().trim().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/),
  published: z.boolean(),
  title: z.string().trim().max(200).optional(),
  category: z.string().regex(/^[a-z0-9_]{1,30}$/),
  hook: z.string().trim().max(300).optional(),
  description: z.string().trim().max(4000).optional(),
  compare_at_price: z.union([z.coerce.number().min(0), z.literal('').transform(() => null), z.null()]).optional(),
  price: z.union([z.coerce.number().min(0), z.literal('').transform(() => null), z.null()]).optional(),
  images: z.string().max(10000).optional(),
  sizes: z.string().max(300).optional(),
  offers: z.string().max(2000).optional(),
  delivery_profile: z.string().regex(/^[a-z0-9_]{1,20}$/),
  sheet_name: z.string().trim().max(300).optional(),
  sort_order: z.coerce.number().int().min(-100000).max(100000).default(0),
});

export async function saveStoreProduct(input: z.input<typeof productSchema>) {
  return runAction(async () => {
    await requireUser('products.manage');
    const p = productSchema.parse(input);
    const images = lines(p.images);
    if (images.some((u) => !/^https:\/\/\S+$/.test(u))) throw new AppError('invalid_input', 400, { images: ['url'] });
    if (p.published && images.length === 0) throw new AppError('invalid_input', 400, { images: ['required'] });
    const sizes = [...new Set((p.sizes ?? '').split(/[\s,;]+/).map((x) => x.trim()).filter(Boolean))];
    let offers;
    try { offers = parseOffers(p.offers); } catch { throw new AppError('invalid_input', 400, { offers: ['format'] }); }
    const supabase = await createClient();
    const { error } = await supabase.from('store_products').upsert({
      product_id: p.product_id, slug: p.slug, price: p.price ?? null, published: p.published, title: p.title || null, category: p.category,
      hook: p.hook || null, description: p.description || null, compare_at_price: p.compare_at_price ?? null,
      images, sizes, offers, delivery_profile: p.delivery_profile, sheet_name: p.sheet_name || null, sort_order: p.sort_order,
    }, { onConflict: 'product_id' });
    if (error) throw fromDbError(error);
    revalidateTag(STORE_TAG);
  });
}

export async function removeStoreProduct(productId: string) {
  return runAction(async () => {
    await requireUser('products.manage');
    const supabase = await createClient();
    const { error } = await supabase.from('store_products').delete().eq('product_id', z.guid().parse(productId));
    if (error) throw fromDbError(error);
    revalidateTag(STORE_TAG);
  });
}

/** Price list as text: one wilaya per line "code home stopdesk" ("-" = not offered). */
export async function saveDeliveryRates(input: { profile: string; text: string }) {
  return runAction(async () => {
    await requireUser('products.manage');
    const profile = z.string().regex(/^[a-z0-9_]{1,20}$/).parse(input.profile);
    const fee = (v: string | undefined) => (!v || v === '-' ? null : z.coerce.number().min(0).max(100000).parse(v));
    const rows = lines(input.text).map((l) => {
      const [c, h, s] = l.split(/[\s;,|]+/);
      const code = z.coerce.number().int().min(1).max(58).parse(c);
      return { profile, wilaya_code: code, home_fee: fee(h), stopdesk_fee: fee(s) };
    });
    if (!rows.length) throw new AppError('invalid_input');
    const supabase = await createClient();
    const { error } = await supabase.from('store_delivery_rates').upsert(rows, { onConflict: 'profile,wilaya_code' });
    if (error) throw fromDbError(error);
    revalidateTag(STORE_TAG);
    return rows.length;
  });
}

// ---------------------------------------------------------------------------------------------------------
// One-time import of the landing-page store (35 products) into the catalogue: preview first, then apply.
type Legacy = {
  slug: string; name: string; sheet: string | null; sku: string; price: number; old: number | null;
  offers: { qty: number; price: number; old?: number | null; title: string }[]; sizes: string[]; images: string[];
  hook: string | null; description: string | null; category: string; profile: string; sort: number;
};
const LEGACY = legacy as Legacy[];
const GENERIC_SKUS = new Set(['TTT', 'CMP']); // reused by several landing pages: never match on them
const norm = (s: string) => s.normalize('NFKD').replace(/[\u064B-\u0652\u0640]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim().toLowerCase();

export type LegacyPlan = { slug: string; name: string; storePrice: number; action: 'link' | 'create' | 'skip'; productId?: string; productName?: string; platformPrice?: number; reason?: string };

async function plan(): Promise<LegacyPlan[]> {
  const supabase = await createClient();
  const [{ data: products, error }, { data: existing, error: e2 }] = await Promise.all([
    supabase.from('products').select('id, name, sku, selling_price').eq('is_archived', false),
    supabase.from('store_products').select('product_id, slug'),
  ]);
  if (error || e2) throw fromDbError(error ?? e2);
  const bySku = new Map<string, typeof products>();
  for (const p of products ?? []) if (p.sku) bySku.set(p.sku.trim().toLowerCase(), [...(bySku.get(p.sku.trim().toLowerCase()) ?? []), p]);
  const taken = new Set((existing ?? []).map((x) => x.product_id));
  const slugs = new Set((existing ?? []).map((x) => x.slug));
  const out: LegacyPlan[] = [];
  for (const l of LEGACY) {
    if (slugs.has(l.slug)) { out.push({ slug: l.slug, name: l.name, storePrice: l.price, action: 'skip', reason: 'already' }); continue; }
    const skuHits = GENERIC_SKUS.has(l.sku) ? [] : bySku.get(l.sku.toLowerCase()) ?? [];
    let hit = skuHits.length === 1 ? skuHits[0] : undefined;
    if (!hit) {
      const names = [l.name, l.sheet].filter(Boolean).map((x) => norm(x!));
      const hits = (products ?? []).filter((p) => names.includes(norm(p.name)));
      if (hits.length === 1) hit = hits[0];
    }
    if (hit && !taken.has(hit.id)) {
      taken.add(hit.id);
      out.push({ slug: l.slug, name: l.name, storePrice: l.price, action: 'link', productId: hit.id, productName: hit.name, platformPrice: Number(hit.selling_price) });
    } else {
      out.push({ slug: l.slug, name: l.name, storePrice: l.price, action: 'create' });
    }
  }
  return out;
}

export async function previewLegacyImport() {
  return runAction(async () => {
    await requireUser('products.manage');
    return plan();
  });
}

export async function applyLegacyImport(input: { usePagePrices: boolean }) {
  return runAction(async () => {
    const session = await requireUser('products.manage');
    const steps = await plan();
    const supabase = await createClient();
    let created = 0, linked = 0;
    for (const s of steps) {
      if (s.action === 'skip') continue;
      const l = LEGACY.find((x) => x.slug === s.slug)!;
      let productId = s.productId;
      if (s.action === 'create') {
        const row = { name: l.name, sku: GENERIC_SKUS.has(l.sku) ? null : l.sku, selling_price: l.price, created_by: session.userId };
        let { data, error } = await supabase.from('products').insert(row).select('id').single();
        if (error?.code === '23505') ({ data, error } = await supabase.from('products').insert({ ...row, sku: null }).select('id').single()); // SKU held by an archived product
        if (error || !data) throw fromDbError(error);
        productId = data.id; created++;
      } else {
        linked++;
        if (input.usePagePrices && s.platformPrice !== l.price) { // owner chose to align the catalogue on the pages
          const { error } = await supabase.from('products').update({ selling_price: l.price }).eq('id', productId!);
          if (error) throw fromDbError(error);
        }
      }
      const { error } = await supabase.from('store_products').insert({
        product_id: productId, slug: l.slug,
        // keep the landing-page price for the store even when the catalogue price is left as it is
        price: s.action === 'link' && !input.usePagePrices && s.platformPrice !== l.price ? l.price : null,
        published: true, title: l.name, category: l.category, hook: l.hook,
        description: l.description, compare_at_price: l.old, images: l.images, sizes: l.sizes,
        offers: l.offers.map((o) => ({ qty: o.qty, price: o.price, old: o.old ?? null, title: o.title })),
        delivery_profile: l.profile, sheet_name: l.sheet, sort_order: l.sort,
      });
      if (error) throw fromDbError(error);
    }
    // First import: the general pixels and the sheet backup used by the landing pages.
    const { data: st } = await supabase.from('store_settings').select('pixel_ids, sheet_backup_url').maybeSingle();
    if (st && (!st.pixel_ids?.length || !st.sheet_backup_url)) {
      await supabase.from('store_settings').update({
        pixel_ids: st.pixel_ids?.length ? st.pixel_ids : ['370001996112682', '918375404484034', '900418195923881', '1259930062213855', '1700557387882301'],
        sheet_backup_url: st.sheet_backup_url ?? 'https://script.google.com/macros/s/AKfycbzuuL_GfcFKYSmoQORa8q4wBuRahj7wV4-X47qK1QKQgwthv3pVZngdfsFhDq3tj_Kh3Q/exec',
      }).eq('id', true);
    }
    revalidateTag(STORE_TAG);
    return { created, linked };
  });
}
