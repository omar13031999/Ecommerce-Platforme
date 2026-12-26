'use client';
import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Download, Pencil, Plus, Trash2, Truck } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Checkbox, Input, Select, Textarea } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { useAction } from '@/components/app/use-action';
import { applyLegacyImport, previewLegacyImport, removeStoreProduct, saveDeliveryRates, saveStoreProduct, saveStoreSettings, type LegacyPlan } from '@/lib/actions/store';
import { STORE_CATEGORIES } from '@/lib/store/shared';

type Settings = { enabled: boolean; store_name: string; pixel_ids: string; order_prefix: string; sheet_backup_url: string };

export function StoreSettingsForm({ initial, canEdit }: { initial: Settings; canEdit: boolean }) {
  const t = useTranslations();
  const { run, pending } = useAction();
  const [f, setF] = useState(initial);
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <label className="flex items-center gap-2 sm:col-span-2"><Checkbox disabled={!canEdit} checked={f.enabled} onChange={(e) => setF({ ...f, enabled: e.target.checked })} />{t('store.enabled')}</label>
      <div className="grid gap-1.5"><Label>{t('store.name')}</Label><Input disabled={!canEdit} value={f.store_name} onChange={(e) => setF({ ...f, store_name: e.target.value })} /></div>
      <div className="grid gap-1.5"><Label>{t('store.orderPrefix')}</Label><Input disabled={!canEdit} dir="ltr" value={f.order_prefix} onChange={(e) => setF({ ...f, order_prefix: e.target.value })} /></div>
      <div className="grid gap-1.5"><Label>{t('store.pixels')}</Label><Textarea disabled={!canEdit} dir="ltr" rows={5} value={f.pixel_ids} onChange={(e) => setF({ ...f, pixel_ids: e.target.value })} /><span className="text-xs text-muted-foreground">{t('store.pixelsHint')}</span></div>
      <div className="grid gap-1.5"><Label>{t('store.sheetBackup')}</Label><Textarea disabled={!canEdit} dir="ltr" rows={3} value={f.sheet_backup_url} onChange={(e) => setF({ ...f, sheet_backup_url: e.target.value })} /><span className="text-xs text-muted-foreground">{t('store.sheetBackupHint')}</span></div>
      {canEdit ? <div className="sm:col-span-2"><Button disabled={pending} onClick={() => run(() => saveStoreSettings(f), { success: t('common.saved') })}>{t('common.save')}</Button></div> : null}
    </div>
  );
}

type Item = {
  product_id: string; productName: string; slug: string; price: number | null; published: boolean; title: string; category: string; hook: string; description: string;
  compare_at_price: number | null; images: string; sizes: string; offers: string; delivery_profile: string; sheet_name: string; sort_order: number;
};
const slugify = (s: string) => s.normalize('NFKD').replace(/[^\w\s-]/g, '').trim().replace(/\s+/g, '-').toLowerCase().slice(0, 60);

export function StoreProductDialog({ item, products, profiles }: { item?: Item; products?: { id: string; name: string; sku: string | null; price: number }[]; profiles: string[] }) {
  const t = useTranslations();
  const { run, pending } = useAction();
  const [open, setOpen] = useState(false);
  const empty: Item = { product_id: '', productName: '', slug: '', price: null, published: true, title: '', category: 'other', hook: '', description: '', compare_at_price: null, images: '', sizes: '', offers: '', delivery_profile: 'std', sheet_name: '', sort_order: 0 };
  const [f, setF] = useState<Item>(item ?? empty);
  const set = (p: Partial<Item>) => setF({ ...f, ...p });
  return (
    <Dialog open={open} onOpenChange={(o) => { setOpen(o); if (o) setF(item ?? empty); }}>
      <DialogTrigger asChild>{item ? <Button size="icon" variant="ghost" aria-label={t('common.edit')}><Pencil /></Button> : <Button><Plus />{t('store.add')}</Button>}</DialogTrigger>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogHeader><DialogTitle>{item ? item.title || item.productName : t('store.add')}</DialogTitle><DialogDescription>{t('store.priceFromCatalogue')}</DialogDescription></DialogHeader>
        <div className="grid gap-3">
          {!item ? (
            <div className="grid gap-1.5"><Label>{t('store.product')}</Label>
              <Select value={f.product_id} onChange={(e) => { const p = products?.find((x) => x.id === e.target.value); set({ product_id: e.target.value, title: p?.name ?? '', slug: f.slug || slugify(p?.sku || p?.name || '') }); }}>
                <option value="">—</option>
                {(products ?? []).map((p) => <option key={p.id} value={p.id}>{p.name}{p.sku ? ` (${p.sku})` : ''} — {p.price}</option>)}
              </Select>
            </div>
          ) : null}
          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-1.5"><Label>{t('store.slug')}</Label><Input dir="ltr" value={f.slug} onChange={(e) => set({ slug: e.target.value })} /></div>
            <div className="grid gap-1.5"><Label>{t('store.category')}</Label><Select value={f.category} onChange={(e) => set({ category: e.target.value })}>{STORE_CATEGORIES.filter(([k]) => k !== 'all').map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></div>
          </div>
          <div className="grid gap-1.5"><Label>{t('store.titleField')}</Label><Input value={f.title} onChange={(e) => set({ title: e.target.value })} /></div>
          <div className="grid gap-1.5"><Label>{t('store.hook')}</Label><Input value={f.hook} onChange={(e) => set({ hook: e.target.value })} /></div>
          <div className="grid gap-1.5"><Label>{t('common.description')}</Label><Textarea rows={2} value={f.description} onChange={(e) => set({ description: e.target.value })} /></div>
          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-1.5 col-span-2"><Label>{t('store.storePrice')}</Label><Input type="number" min={0} placeholder={t('store.storePriceHint')} value={f.price ?? ''} onChange={(e) => set({ price: e.target.value === '' ? null : Number(e.target.value) })} /></div>
            <div className="grid gap-1.5"><Label>{t('store.compareAt')}</Label><Input type="number" min={0} value={f.compare_at_price ?? ''} onChange={(e) => set({ compare_at_price: e.target.value === '' ? null : Number(e.target.value) })} /></div>
            <div className="grid gap-1.5"><Label>{t('store.sizes')}</Label><Input dir="ltr" placeholder="39, 40, 41" value={f.sizes} onChange={(e) => set({ sizes: e.target.value })} /></div>
          </div>
          <div className="grid gap-1.5"><Label>{t('store.offers')}</Label><Textarea dir="ltr" rows={2} placeholder="2 | 7990 | 8400 | قطعتين" value={f.offers} onChange={(e) => set({ offers: e.target.value })} /><span className="text-xs text-muted-foreground">{t('store.offersHint')}</span></div>
          <div className="grid gap-1.5"><Label>{t('store.images')}</Label><Textarea dir="ltr" rows={4} value={f.images} onChange={(e) => set({ images: e.target.value })} /><span className="text-xs text-muted-foreground">{t('store.imagesHint')}</span></div>
          <div className="grid grid-cols-3 gap-3">
            <div className="grid gap-1.5"><Label>{t('store.deliveryProfile')}</Label><Select value={f.delivery_profile} onChange={(e) => set({ delivery_profile: e.target.value })}>{profiles.map((p) => <option key={p} value={p}>{p}</option>)}</Select></div>
            <div className="grid gap-1.5"><Label>{t('store.sort')}</Label><Input type="number" value={f.sort_order} onChange={(e) => set({ sort_order: Number(e.target.value) })} /></div>
            <label className="flex items-end gap-2 pb-2"><Checkbox checked={f.published} onChange={(e) => set({ published: e.target.checked })} />{t('store.published')}</label>
          </div>
          <div className="grid gap-1.5"><Label>{t('store.sheetName')}</Label><Input value={f.sheet_name} onChange={(e) => set({ sheet_name: e.target.value })} /></div>
        </div>
        <DialogFooter>
          <Button disabled={pending || !f.product_id || !f.slug} onClick={() => run(() => saveStoreProduct({ ...f, compare_at_price: f.compare_at_price ?? null, price: f.price ?? null }), { success: t('common.saved'), onSuccess: () => setOpen(false) })}>{t('common.save')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function RemoveStoreProduct({ productId }: { productId: string }) {
  const t = useTranslations();
  const { run, pending } = useAction();
  return <Button size="icon" variant="ghost" disabled={pending} aria-label={t('store.remove')} title={t('store.remove')}
    onClick={() => { if (confirm(t('store.removeConfirm'))) run(() => removeStoreProduct(productId)); }}><Trash2 /></Button>;
}

export function RatesDialog({ profile, text }: { profile: string; text: string }) {
  const t = useTranslations();
  const { run, pending } = useAction();
  const [open, setOpen] = useState(false);
  const [v, setV] = useState(text);
  return (
    <Dialog open={open} onOpenChange={(o) => { setOpen(o); if (o) setV(text); }}>
      <DialogTrigger asChild><Button variant="outline"><Truck />{t('store.ratesOf', { profile })}</Button></DialogTrigger>
      <DialogContent>
        <DialogHeader><DialogTitle>{t('store.ratesOf', { profile })}</DialogTitle><DialogDescription>{t('store.ratesHint')}</DialogDescription></DialogHeader>
        <Textarea dir="ltr" rows={16} className="font-mono text-xs" value={v} onChange={(e) => setV(e.target.value)} />
        <DialogFooter><Button disabled={pending} onClick={() => run(() => saveDeliveryRates({ profile, text: v }), { success: t('common.saved'), onSuccess: () => setOpen(false) })}>{t('common.save')}</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function LegacyImport() {
  const t = useTranslations();
  const { run, pending } = useAction();
  const [open, setOpen] = useState(false);
  const [plan, setPlan] = useState<LegacyPlan[] | null>(null);
  const [usePagePrices, setUse] = useState(false);
  const todo = (plan ?? []).filter((p) => p.action !== 'skip');
  return (
    <Dialog open={open} onOpenChange={(o) => { setOpen(o); if (o) { setPlan(null); run(() => previewLegacyImport(), { refresh: false, onSuccess: (d) => setPlan(d ?? []) }); } }}>
      <DialogTrigger asChild><Button variant="outline"><Download />{t('store.importLegacy')}</Button></DialogTrigger>
      <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
        <DialogHeader><DialogTitle>{t('store.importLegacy')}</DialogTitle><DialogDescription>{t('store.importHint')}</DialogDescription></DialogHeader>
        {!plan ? <p className="text-sm text-muted-foreground">…</p> : (
          <div className="grid gap-1 text-sm">
            {plan.map((p) => (
              <div key={p.slug} className="flex justify-between gap-2 border-b py-1">
                <span>{p.name} <span className="text-xs text-muted-foreground" dir="ltr">/{p.slug}</span></span>
                <span className="text-xs">
                  {p.action === 'skip' ? t('store.planSkip') : p.action === 'create' ? t('store.planCreate', { price: p.storePrice })
                    : t('store.planLink', { name: p.productName ?? '', price: p.platformPrice ?? 0, page: p.storePrice })}
                </span>
              </div>
            ))}
            <label className="mt-2 flex items-center gap-2"><Checkbox checked={usePagePrices} onChange={(e) => setUse(e.target.checked)} />{t('store.usePagePrices')}</label>
          </div>
        )}
        <DialogFooter>
          <Button disabled={pending || !todo.length} onClick={() => run(() => applyLegacyImport({ usePagePrices }), {
            success: (d) => t('store.importDone', { created: d?.created ?? 0, linked: d?.linked ?? 0 }), onSuccess: () => setOpen(false),
          })}>{t('store.importApply', { n: todo.length })}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
