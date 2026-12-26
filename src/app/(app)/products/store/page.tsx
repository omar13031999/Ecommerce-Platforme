import { getLocale, getTranslations } from 'next-intl/server';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { PageHeader } from '@/components/app/page-header';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TBody, TD, TH, THead, TR } from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import { formatDZD, type AppLocale } from '@/lib/format';
import { StoreSettingsForm, StoreProductDialog, RemoveStoreProduct, RatesDialog, LegacyImport } from './store-client';

export default async function StoreAdminPage() {
  const session = await requirePage('products.manage');
  const t = await getTranslations('store');
  const locale = (await getLocale()) as AppLocale;
  const supabase = await createClient();
  const [settings, items, products, rates] = await Promise.all([
    supabase.from('store_settings').select('enabled, store_name, pixel_ids, order_prefix, sheet_backup_url').maybeSingle(),
    supabase.from('store_products').select('product_id, slug, price, published, title, category, hook, description, compare_at_price, images, sizes, offers, delivery_profile, sheet_name, sort_order, products(name, sku, selling_price, is_archived)').order('sort_order').order('slug'),
    supabase.from('products').select('id, name, sku, selling_price').eq('is_archived', false).order('name'),
    supabase.from('store_delivery_rates').select('profile, wilaya_code, home_fee, stopdesk_fee').order('wilaya_code'),
  ]);
  const s = settings.data;
  const appUrl = process.env.APP_URL ?? '';
  const inStore = new Set((items.data ?? []).map((i) => i.product_id));
  const profiles: Record<string, string> = {};
  for (const r of rates.data ?? []) profiles[r.profile] = `${profiles[r.profile] ?? ''}${r.wilaya_code} ${r.home_fee ?? '-'} ${r.stopdesk_fee ?? '-'}\n`;
  const available = (products.data ?? []).filter((p) => !inStore.has(p.id)).map((p) => ({ id: p.id, name: p.name, sku: p.sku, price: Number(p.selling_price) }));
  const profileNames = [...new Set(['std', 'hn', ...Object.keys(profiles)])];

  return (
    <div className="grid gap-4">
      <PageHeader
        title={t('title')}
        actions={
          <>
            {s?.enabled ? <a href="/store" target="_blank" className="text-sm text-primary hover:underline">{t('open')} ↗</a> : null}
            <LegacyImport />
            <StoreProductDialog products={available} profiles={profileNames} />
          </>
        }
      />
      <Card>
        <CardHeader><CardTitle>{t('settings')}</CardTitle></CardHeader>
        <CardContent>
          <p className="mb-3 text-sm text-muted-foreground">{t('linkHint')} <span dir="ltr" className="font-mono">{appUrl}/store</span></p>
          <StoreSettingsForm canEdit={session.can('settings.manage')} initial={{
            enabled: Boolean(s?.enabled), store_name: s?.store_name ?? 'Family One', pixel_ids: (s?.pixel_ids ?? []).join('\n'),
            order_prefix: s?.order_prefix ?? 'Omar', sheet_backup_url: s?.sheet_backup_url ?? '',
          }} />
        </CardContent>
      </Card>
      <Card>
        <CardHeader><CardTitle>{t('deliveryRates')}</CardTitle></CardHeader>
        <CardContent className="flex flex-wrap gap-2">
          {profileNames.map((p) => <RatesDialog key={p} profile={p} text={profiles[p] ?? ''} />)}
        </CardContent>
      </Card>
      <Card className="overflow-hidden">
        <Table>
          <THead><TR>
            <TH>{t('product')}</TH><TH>{t('link')}</TH><TH>{t('price')}</TH><TH>{t('offers')}</TH><TH>{t('state')}</TH><TH />
          </TR></THead>
          <TBody>
            {(items.data ?? []).map((i) => {
              const pr = i.products as unknown as { name: string; sku: string | null; selling_price: number; is_archived: boolean } | null;
              const offers = (i.offers as { qty: number; price: number; old?: number | null; title: string }[]) ?? [];
              return (
                <TR key={i.product_id}>
                  <TD><div className="font-medium">{i.title || pr?.name}</div><div className="text-xs text-muted-foreground">{pr?.name}{pr?.sku ? ` · ${pr.sku}` : ''}</div></TD>
                  <TD><a dir="ltr" className="font-mono text-xs text-primary hover:underline" href={`/store/p/${i.slug}`} target="_blank">/store/p/{i.slug}</a></TD>
                  <TD className="tabular">{formatDZD(i.price ?? pr?.selling_price ?? 0, locale)}{i.price != null ? <div className="text-xs text-muted-foreground">{t('catalogue')}: {formatDZD(pr?.selling_price ?? 0, locale)}</div> : null}{i.compare_at_price ? <div className="text-xs text-muted-foreground line-through">{formatDZD(i.compare_at_price, locale)}</div> : null}</TD>
                  <TD className="text-xs">{offers.map((o) => `${o.title}: ${o.price}`).join(' · ') || '—'}{i.sizes.length ? <div className="text-muted-foreground">{t('sizes')}: {i.sizes.join(', ')}</div> : null}</TD>
                  <TD>{pr?.is_archived ? <Badge className="bg-destructive/10 text-destructive ring-destructive/30">{t('archived')}</Badge>
                    : i.published ? <Badge className="bg-success/10 text-success ring-success/30">{t('published')}</Badge> : <Badge>{t('hidden')}</Badge>}</TD>
                  <TD className="flex justify-end gap-1">
                    <StoreProductDialog profiles={profileNames} item={{
                      product_id: i.product_id, productName: pr?.name ?? '', slug: i.slug, price: i.price, published: i.published, title: i.title ?? '', category: i.category,
                      hook: i.hook ?? '', description: i.description ?? '', compare_at_price: i.compare_at_price, images: i.images.join('\n'), sizes: i.sizes.join(', '),
                      offers: offers.map((o) => `${o.qty} | ${o.price} | ${o.old ?? ''} | ${o.title}`).join('\n'), delivery_profile: i.delivery_profile,
                      sheet_name: i.sheet_name ?? '', sort_order: i.sort_order,
                    }} />
                    <RemoveStoreProduct productId={i.product_id} />
                  </TD>
                </TR>
              );
            })}
            {!items.data?.length ? <TR><TD colSpan={6} className="text-center text-muted-foreground">{t('empty')}</TD></TR> : null}
          </TBody>
        </Table>
      </Card>
    </div>
  );
}
