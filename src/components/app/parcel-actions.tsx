'use client';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { Package, RotateCcw, Truck, Undo2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Select, Textarea } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { recallFromCarrier, resendToDelivery, shipAtCarrier } from '@/lib/actions/orders';
import { cn } from '@/lib/utils';

type Carrier = { id: string; name: string };

/**
 * A parcel already sent (not picked up yet): "Renvoyer" deletes it at the carrier and
 * sends the order again as a new parcel (same or another company); "Récupérer" deletes
 * it at the carrier and brings the order back to "Confirmée — à envoyer".
 */
export function ParcelActions({ orderId, reference, tracking, providerName, currentProviderId, carriers, isOwner, compact, className }: {
  orderId: string; reference: number; tracking: string | null; providerName: string | null; currentProviderId: string | null;
  /** Companies the user can send to; empty = no "Renvoyer" (recall only). */
  carriers: Carrier[]; isOwner: boolean; compact?: boolean; className?: string;
}) {
  const t = useTranslations();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const [target, setTarget] = useState(currentProviderId && carriers.some((c) => c.id === currentProviderId) ? currentProviderId : carriers[0]?.id ?? '');
  const [refusal, setRefusal] = useState<string | null>(null);
  const provider = providerName ?? '';

  function refusalText(error?: string, details?: string) {
    if (error === 'recall_not_allowed') return t('orders.recallNotAllowed');
    if (error === 'provider_cannot_cancel') return t('orders.recallManualOnly', { provider });
    if (error === 'provider_refused_cancel' || error === 'provider_error') return `${t('orders.recallRefused', { provider })}${details ? ` (${details})` : ''}`;
    return null;
  }

  async function recall(force: boolean) {
    setBusy(true);
    try {
      const r = await recallFromCarrier({ orderId, force, note: note || undefined });
      if (!r.ok) { toast.error(t('orders.recallFailed')); return; }
      const d = r.data!;
      if (d.ok) {
        toast.success(d.cancelledAtProvider ? t('orders.recalledAtProvider', { provider }) : t('orders.recalled'));
        setOpen(false);
        router.refresh();
        return;
      }
      setRefusal(refusalText(d.error, d.details) ?? t('orders.recallFailed'));
    } finally {
      setBusy(false);
    }
  }

  async function ship() {
    setBusy(true);
    try {
      const r = await shipAtCarrier({ orderIds: [orderId] });
      if (!r.ok) { toast.error(t('orders.shipFailed')); return; }
      const d = r.data!;
      if (d.ok) { toast.success(t('orders.shippedOne', { provider })); setOpen(false); router.refresh(); return; }
      setRefusal(d.failed[0]?.error ? `${t('orders.shipFailed')} (${d.failed[0].error})` : t('orders.shipNotWaiting'));
    } finally {
      setBusy(false);
    }
  }

  async function resend() {
    if (!target) return;
    setBusy(true);
    try {
      const r = await resendToDelivery({ orderIds: [orderId], providerId: target });
      if (!r.ok) { toast.error(t('orders.resendFailed')); return; }
      const res = r.data?.results[0];
      if (res?.ok) {
        toast.success(t('orders.resendDone', { reference, provider: carriers.find((c) => c.id === target)?.name ?? '', tracking: res.tracking ?? '' }));
        setOpen(false);
        router.refresh();
        return;
      }
      const refused = refusalText(res?.error, res?.details?.[0]);
      if (refused) { setRefusal(refused); return; }
      // Deleted at the carrier but the new submission failed: the order is back to "à envoyer".
      const code = res?.error ?? 'unknown';
      const fields = res?.details?.join(', ') ?? '';
      toast.error(`${res?.recalled ? `${t('orders.resendRecalledOnly')} ` : ''}${t.has(`errors.${code}`) ? t(`errors.${code}`, { fields, columns: fields }) : t('errors.unknown')}`, fields ? { description: fields } : undefined);
      setOpen(false);
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(v) => { setOpen(v); if (!v) setRefusal(null); }}>
      <DialogTrigger asChild>
        <Button size={compact ? 'icon' : 'sm'} variant="outline" className={cn(compact ? 'size-9 shrink-0' : 'h-9', className)}
          title={t('orders.parcelActions')} aria-label={t('orders.parcelActions')}>
          <Package />{compact ? null : t('orders.parcelActions')}
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader><DialogTitle>#{reference} · {t('orders.parcelActions')}</DialogTitle></DialogHeader>
        <p className="text-sm text-muted-foreground">{t('orders.parcelHelp', { provider, tracking: tracking ?? '—' })}</p>

        <div className="grid gap-1 rounded-md border p-3">
          <Button disabled={busy} className="bg-green-600 text-white hover:bg-green-700" onClick={() => void ship()}>
            <Truck />{t('orders.shipNowAt', { provider })}
          </Button>
          <p className="text-xs text-muted-foreground">{t('orders.shipHelp')}</p>
        </div>

        {carriers.length ? (
          <div className="grid gap-2 rounded-md border p-3">
            <Label>{t('orders.resendTo')}</Label>
            <Select value={target} onChange={(e) => setTarget(e.target.value)} aria-label={t('orders.resendTo')}>
              {carriers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </Select>
            <Button disabled={busy || !target} className="bg-blue-600 text-white hover:bg-blue-700"
              onClick={() => { if (confirm(t('orders.resendConfirm', { provider, tracking: tracking ?? '—' }))) void resend(); }}>
              <RotateCcw />{t('orders.resend')}
            </Button>
          </div>
        ) : null}

        <div className="grid gap-2 rounded-md border p-3">
          <div className="grid gap-1"><Label>{t('orders.recallReason')}</Label><Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} /></div>
          <Button variant="outline" className="border-destructive/50 text-destructive hover:bg-destructive/10" disabled={busy}
            onClick={() => { if (confirm(t('orders.recallDeleteConfirm', { provider, tracking: tracking ?? '—' }))) void recall(false); }}>
            <Undo2 />{t('orders.recallDelete', { provider })}
          </Button>
        </div>

        {refusal ? (
          <div className="grid gap-2 rounded-md border border-destructive/40 bg-destructive/5 p-2 text-sm">
            <p className="text-destructive">{refusal}</p>
            {isOwner
              ? <Button size="sm" variant="destructive" disabled={busy} onClick={() => { if (confirm(t('orders.recallForceConfirm', { provider }))) void recall(true); }}>{t('orders.recallForce')}</Button>
              : <p className="text-xs text-muted-foreground">{t('orders.recallAskOwner')}</p>}
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
