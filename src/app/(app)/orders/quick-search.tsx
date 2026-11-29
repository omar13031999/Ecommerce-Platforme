'use client';
import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useLocale, useTranslations } from 'next-intl';
import { Loader2, Search, X } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { ConfirmationBadge, DeliveryBadge } from '@/components/app/status-badge';
import { quickSearchOrders, type QuickSearchHit } from '@/lib/actions/orders';
import { formatDateTime, formatDZD, type AppLocale } from '@/lib/format';
import type { ConfirmationStatus, DeliveryStatus } from '@/lib/domain/statuses';

/** Search every order (all tabs) by phone, name, order number or tracking, with its current status. */
export function QuickSearch() {
  const t = useTranslations('orders');
  const locale = useLocale() as AppLocale;
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<QuickSearchHit[] | null>(null);
  const [busy, setBusy] = useState(false);
  const seq = useRef(0);

  useEffect(() => {
    const text = q.trim();
    if (text.length < 3) { setHits(null); return; }
    const n = ++seq.current;
    const timer = setTimeout(async () => {
      setBusy(true);
      const r = await quickSearchOrders(text);
      if (n !== seq.current) return;
      setBusy(false);
      setHits(r.ok ? r.data ?? [] : []);
    }, 350);
    return () => clearTimeout(timer);
  }, [q]);

  return (
    <div className="relative mb-4">
      <div className="relative">
        <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input value={q} onChange={(e) => setQ(e.target.value)} inputMode="search" placeholder={t('quickSearchPlaceholder')}
          className="h-11 rounded-xl ps-9 pe-9 text-base shadow-sm" aria-label={t('quickSearchPlaceholder')} />
        {busy ? <Loader2 className="absolute end-3 top-1/2 size-4 -translate-y-1/2 animate-spin text-muted-foreground" />
          : q ? <button type="button" className="absolute end-3 top-1/2 -translate-y-1/2 text-muted-foreground" onClick={() => setQ('')} aria-label="x"><X className="size-4" /></button> : null}
      </div>
      {hits ? (
        <div className="absolute inset-x-0 top-full z-30 mt-1 max-h-[70vh] overflow-auto rounded-xl border bg-card p-1 shadow-lg">
          {hits.length === 0 ? <p className="p-3 text-sm text-muted-foreground">{t('quickSearchNone')}</p> : (
            <>
              <p className="px-3 py-1.5 text-xs text-muted-foreground">{t('quickSearchCount', { count: hits.length })}</p>
              {hits.map((h) => (
                <Link key={h.id} href={`/orders/${h.id}`} className="grid gap-1 rounded-lg px-3 py-2 hover:bg-muted" onClick={() => setHits(null)}>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-primary">#{h.reference}</span>
                    <span className="font-medium">{h.customer_name}</span>
                    <span dir="ltr" className="tabular text-sm text-muted-foreground">{h.phone}</span>
                    <span className="ms-auto text-xs text-muted-foreground">{formatDateTime(h.ordered_at, locale)}</span>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 text-xs">
                    <ConfirmationBadge status={h.confirmation_status as ConfirmationStatus} />
                    {h.delivery_status !== 'not_submitted' ? <DeliveryBadge status={h.delivery_status as DeliveryStatus} /> : null}
                    {h.provider ? <span className="text-muted-foreground">{h.provider}{h.tracking_number ? ` · ${h.tracking_number}` : ''}</span> : null}
                    {h.postponed_until ? <span className="text-muted-foreground">📅 {formatDateTime(h.postponed_until, locale)}</span> : null}
                    <span className="ms-auto tabular font-medium">{formatDZD(h.total_amount, locale)}</span>
                  </div>
                </Link>
              ))}
            </>
          )}
        </div>
      ) : null}
    </div>
  );
}
