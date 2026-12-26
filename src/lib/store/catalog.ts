import 'server-only';
import { unstable_cache } from 'next/cache';
import { createAdminClient } from '@/lib/supabase/admin';

export const STORE_TAG = 'store';

export type StoreOffer = { qty: number; price: number; old?: number | null; title: string };
export type StoreProduct = {
  slug: string;
  name: string;
  category: string;
  price: number;
  compareAt: number | null;
  hook: string | null;
  description: string | null;
  images: string[];
  sizes: string[];
  offers: StoreOffer[];
  profile: string;
  sku: string | null;
  sheetName: string;
};
export type DeliveryRates = Record<string, { home: number | null; stop: number | null }>; // key = wilaya code
export type StoreData = {
  enabled: boolean;
  name: string;
  pixelIds: string[];
  orderPrefix: string;
  sheetBackupUrl: string | null;
  products: StoreProduct[];
  rates: Record<string, DeliveryRates>; // profile → wilaya → fees
};

type Row = {
  slug: string; price: number | null; published: boolean; title: string | null; category: string; hook: string | null; description: string | null;
  compare_at_price: number | null; images: string[]; sizes: string[]; offers: StoreOffer[]; delivery_profile: string; sheet_name: string | null;
  sort_order: number; products: { name: string; sku: string | null; selling_price: number; is_archived: boolean } | null;
};

async function load(): Promise<StoreData> {
  const db = createAdminClient();
  const [settings, rows, rates] = await Promise.all([
    db.from('store_settings').select('enabled, store_name, pixel_ids, order_prefix, sheet_backup_url').maybeSingle(),
    db.from('store_products')
      .select('slug, price, published, title, category, hook, description, compare_at_price, images, sizes, offers, delivery_profile, sheet_name, sort_order, products!inner(name, sku, selling_price, is_archived)')
      .eq('published', true).order('sort_order').order('slug'),
    db.from('store_delivery_rates').select('profile, wilaya_code, home_fee, stopdesk_fee'),
  ]);
  if (settings.error) throw settings.error;
  if (rows.error) throw rows.error;
  if (rates.error) throw rates.error;

  const products: StoreProduct[] = ((rows.data ?? []) as unknown as Row[])
    .filter((r) => r.products && !r.products.is_archived && r.images.length > 0)
    .map((r) => ({ r, price: r.price != null ? Number(r.price) : Number(r.products!.selling_price) }))
    .map(({ r, price }) => ({
      slug: r.slug,
      name: r.title?.trim() || r.products!.name,
      category: r.category,
      price,
      compareAt: r.compare_at_price != null && Number(r.compare_at_price) > price ? Number(r.compare_at_price) : null,
      hook: r.hook,
      description: r.description,
      images: r.images,
      sizes: r.sizes,
      offers: (Array.isArray(r.offers) ? r.offers : []).map((o) => ({ qty: Number(o.qty), price: Number(o.price), old: o.old != null ? Number(o.old) : null, title: String(o.title ?? '') })),
      profile: r.delivery_profile,
      sku: r.products!.sku,
      sheetName: r.sheet_name?.trim() || r.title?.trim() || r.products!.name,
    }));

  const byProfile: Record<string, DeliveryRates> = {};
  for (const r of rates.data ?? []) {
    (byProfile[r.profile] ??= {})[String(r.wilaya_code)] = {
      home: r.home_fee != null ? Number(r.home_fee) : null,
      stop: r.stopdesk_fee != null ? Number(r.stopdesk_fee) : null,
    };
  }
  const s = settings.data;
  return {
    enabled: Boolean(s?.enabled),
    name: s?.store_name ?? 'Family One',
    pixelIds: s?.pixel_ids ?? [],
    orderPrefix: s?.order_prefix ?? 'Omar',
    sheetBackupUrl: s?.sheet_backup_url ?? null,
    products,
    rates: byProfile,
  };
}

/**
 * The whole public catalogue in one cached read (3 small queries every 5 minutes at most, whatever the traffic):
 * the platform database is never hit per visitor. Back-office edits call revalidateTag(STORE_TAG).
 */
export const getStoreData = unstable_cache(load, ['store-data-v1'], { revalidate: 300, tags: [STORE_TAG] });
