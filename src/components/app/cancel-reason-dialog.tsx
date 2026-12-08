'use client';
import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Ban } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/input';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { cn } from '@/lib/utils';
import { CANCEL_REASON_PRESETS, isValidCancelReason } from '@/lib/domain/cancel-reason';

/** Asks why the customer cancelled; the order is cancelled only once a reason is written. */
export function CancelReasonDialog({ open, onOpenChange, onConfirm, busy, reference, initial = '' }: {
  open: boolean; onOpenChange: (open: boolean) => void; onConfirm: (reason: string) => void;
  busy?: boolean; reference?: number; initial?: string;
}) {
  const t = useTranslations('cancelReason');
  const [reason, setReason] = useState(initial);
  useEffect(() => { if (open) setReason(initial); }, [open, initial]);
  const ok = isValidCancelReason(reason);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-destructive"><Ban className="size-5" />{t('title')}{reference ? ` #${reference}` : ''}</DialogTitle>
          <DialogDescription>{t('hint')}</DialogDescription>
        </DialogHeader>
        <div className="flex flex-wrap gap-1.5">
          {CANCEL_REASON_PRESETS.map((k) => {
            const label = t(`preset_${k}`);
            return (
              <button key={k} type="button" onClick={() => setReason(label)}
                className={cn('rounded-full border px-3 py-1.5 text-xs', reason === label ? 'border-destructive bg-destructive text-white' : 'hover:bg-muted')}>
                {label}
              </button>
            );
          })}
        </div>
        <Textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={3} maxLength={1000} autoFocus
          placeholder={t('placeholder')} aria-label={t('title')} aria-invalid={!ok} />
        {!ok ? <p className="text-xs text-destructive">{t('required')}</p> : null}
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>{t('back')}</Button>
          <Button variant="destructive" disabled={!ok || busy} onClick={() => onConfirm(reason.trim())}><Ban />{t('confirm')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
