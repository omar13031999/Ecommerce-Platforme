'use client';
import { useEffect, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Search, X } from 'lucide-react';
import { Input, Select } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import { CRM_SORT_COOKIE, CRM_SORTS, type CrmSortKey } from '@/lib/orders-query';

/** Date presets of the confirmers' CRM (Today / Yesterday / Week / Month). */
export const CRM_RANGES = ['today', 'yesterday', 'last7', 'this_month'] as const;

/** Search + quick date chips + status filter; everything lives in the URL. */
export function CrmToolbar({ statuses, sortKey = 'newest' }: { statuses: { value: string; label: string }[]; sortKey?: CrmSortKey }) {
  const t = useTranslations();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [q, setQ] = useState(params.get('q') ?? '');
  useEffect(() => setQ(params.get('q') ?? ''), [params]);

  function go(patch: Record<string, string | null>) {
    const sp = new URLSearchParams(params.toString());
    for (const [k, v] of Object.entries(patch)) {
      if (v) sp.set(k, v);
      else sp.delete(k);
    }
    sp.delete('page');
    const s = sp.toString();
    router.push(s ? `${pathname}?${s}` : pathname);
  }
  const range = params.get('range');
  const status = params.get('status') ?? '';

  return (
    <div className="mb-3 grid gap-2 md:flex md:flex-wrap md:items-center">
      <form className="relative md:w-72" onSubmit={(e) => { e.preventDefault(); go({ q: q.trim() || null }); }}>
        <Search className="pointer-events-none absolute start-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input type="search" inputMode="search" className="h-10 ps-8 pe-8" value={q} placeholder={t('crm.searchPlaceholder')} onChange={(e) => setQ(e.target.value)} />
        {params.get('q') ? (
          <button type="button" className="absolute end-2 top-1/2 -translate-y-1/2 text-muted-foreground" aria-label={t('common.clear')} onClick={() => { setQ(''); go({ q: null }); }}><X className="size-4" /></button>
        ) : null}
      </form>
      <div className="flex gap-1.5 overflow-x-auto pb-0.5">
        {CRM_RANGES.map((r) => (
          <button key={r} type="button" onClick={() => go({ range: range === r ? null : r })}
            className={cn('h-10 shrink-0 rounded-lg border px-3 text-sm font-medium transition-colors',
              range === r ? 'border-transparent bg-brand text-white shadow' : 'border-primary/40 bg-card text-foreground hover:bg-muted')}>
            {r === 'last7' ? t('crm.week') : r === 'this_month' ? t('crm.month') : t(`range.${r}`)}
          </button>
        ))}
      </div>
      <Select className="h-10 md:w-48" value={status} aria-label={t('common.status')} onChange={(e) => go({ status: e.target.value || null })}>
        <option value="">{t('crm.allStatuses')}</option>
        {statuses.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
      </Select>
      <Select className="h-10 md:w-60" value={sortKey} aria-label={t('crm.sortBy')}
        onChange={(e) => {
          const k = e.target.value as CrmSortKey;
          document.cookie = `${CRM_SORT_COOKIE}=${k}; path=/; max-age=31536000; samesite=lax`; // remembered on this device
          go({ sort: CRM_SORTS[k].sort, dir: CRM_SORTS[k].dir });
        }}>
        {(Object.keys(CRM_SORTS) as CrmSortKey[]).map((k) => <option key={k} value={k}>{t(`crm.sort_${k}`)}</option>)}
      </Select>
    </div>
  );
}
