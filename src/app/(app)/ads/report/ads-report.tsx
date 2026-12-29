'use client';

import { useEffect, useMemo, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { ArrowDown, ArrowUp, Columns3, Download, GitCompare, Save, Search, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input, Select } from '@/components/ui/input';
import { Card, CardContent } from '@/components/ui/card';
import { Table, TBody, TD, TH, THead, TR } from '@/components/ui/table';
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { DateRangeFilter } from '@/components/app/date-range-filter';
import { derived, type Level, type Metrics, type ReportRow } from '@/lib/ad-report';
import { formatDZD, formatNumber, formatPercent, type AppLocale } from '@/lib/format';
import type { DateRange } from '@/lib/dates';

type Point = Metrics & ReturnType<typeof derived> & { day: string };
type Kind = 'money' | 'int' | 'num' | 'pct' | 'x';
type ColKey =
  | 'spend' | 'impressions' | 'reach' | 'cpm' | 'link_clicks' | 'ctr' | 'cpc' | 'meta_purchases' | 'meta_messages'
  | 'orders' | 'confirmed' | 'confirm_rate' | 'delivered' | 'returned' | 'in_transit' | 'delivery_rate'
  | 'cost_per_order' | 'cost_per_confirmed' | 'cost_per_delivered' | 'delivered_revenue' | 'profit_after_ads' | 'roas';

const COLS: { key: ColKey; kind: Kind; profit?: boolean; better?: 'up' | 'down' }[] = [
  { key: 'spend', kind: 'money' },
  { key: 'impressions', kind: 'int', better: 'up' },
  { key: 'reach', kind: 'int', better: 'up' },
  { key: 'cpm', kind: 'money', better: 'down' },
  { key: 'link_clicks', kind: 'int', better: 'up' },
  { key: 'ctr', kind: 'pct', better: 'up' },
  { key: 'cpc', kind: 'money', better: 'down' },
  { key: 'meta_purchases', kind: 'int', better: 'up' },
  { key: 'meta_messages', kind: 'int', better: 'up' },
  { key: 'orders', kind: 'num', better: 'up' },
  { key: 'confirmed', kind: 'num', better: 'up' },
  { key: 'confirm_rate', kind: 'pct', better: 'up' },
  { key: 'delivered', kind: 'num', better: 'up' },
  { key: 'returned', kind: 'num', better: 'down' },
  { key: 'in_transit', kind: 'num' },
  { key: 'delivery_rate', kind: 'pct', better: 'up' },
  { key: 'cost_per_order', kind: 'money', better: 'down' },
  { key: 'cost_per_confirmed', kind: 'money', better: 'down' },
  { key: 'cost_per_delivered', kind: 'money', better: 'down' },
  { key: 'delivered_revenue', kind: 'money', better: 'up' },
  { key: 'profit_after_ads', kind: 'money', profit: true, better: 'up' },
  { key: 'roas', kind: 'x', better: 'up' },
];
const DEFAULT_COLS: ColKey[] = ['spend', 'impressions', 'cpm', 'link_clicks', 'ctr', 'orders', 'confirmed', 'delivered', 'delivery_rate', 'cost_per_delivered', 'profit_after_ads'];
const CHART_METRICS: ColKey[] = ['spend', 'orders', 'confirmed', 'delivered', 'cost_per_order', 'cost_per_delivered', 'cpm', 'ctr', 'link_clicks', 'meta_purchases'];
const STORE_COLS = 'adsReport.columns';
const STORE_SAVED = 'adsReport.saved';

type Saved = { name: string; level: Level; cols: ColKey[]; metric: ColKey; query: string };
const read = <T,>(k: string, d: T): T => { try { const v = localStorage.getItem(k); return v ? (JSON.parse(v) as T) : d; } catch { return d; } };
const write = (k: string, v: unknown) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage unavailable */ } };

const value = (m: Metrics, k: ColKey): number | null => {
  const d = derived(m);
  return k in d ? (d as Record<string, number | null>)[k]! : (m as Record<string, number>)[k]!;
};

export function AdsReport(props: {
  range: DateRange; prev: { from: string; to: string }; account: string | null;
  accounts: { id: string; name: string }[]; lastSync: string | null; canProfit: boolean;
  levels: Record<Level, ReportRow[]>; unlinked: Metrics; total: Metrics; prevTotal: Metrics;
  series: Point[]; prevSeries: Point[];
}) {
  const t = useTranslations('adsReport');
  const locale = useLocale() as AppLocale;
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [level, setLevel] = useState<Level>('campaign');
  const [q, setQ] = useState('');
  const [cols, setCols] = useState<ColKey[]>(DEFAULT_COLS);
  const [metric, setMetric] = useState<ColKey>('spend');
  const [compare, setCompare] = useState(false);
  const [sort, setSort] = useState<{ k: ColKey | 'name'; dir: 1 | -1 }>({ k: 'spend', dir: -1 });
  const [saved, setSaved] = useState<Saved[]>([]);
  const [hover, setHover] = useState<number | null>(null);

  useEffect(() => { setCols(read(STORE_COLS, DEFAULT_COLS)); setSaved(read(STORE_SAVED, [])); }, []);
  const visible = COLS.filter((c) => cols.includes(c.key) && (props.canProfit || !c.profit));

  const fmt = (k: Kind, v: number | null) => {
    if (v === null || !Number.isFinite(v)) return '—';
    if (k === 'money') return formatDZD(v, locale);
    if (k === 'pct') return formatPercent(v, locale);
    if (k === 'x') return `${formatNumber(v, locale, 2)}×`;
    if (k === 'num') return formatNumber(v, locale, Number.isInteger(Math.round(v * 10) / 10) ? 0 : 1);
    return formatNumber(v, locale);
  };

  const rows = useMemo(() => {
    const s = q.trim().toLowerCase();
    const list = props.levels[level].filter((r) => !s || r.name.toLowerCase().includes(s) || (r.campaign ?? '').toLowerCase().includes(s) || r.key.includes(s));
    return [...list].sort((a, b) => {
      if (sort.k === 'name') return a.name.localeCompare(b.name) * sort.dir;
      return ((value(a, sort.k) ?? -Infinity) - (value(b, sort.k) ?? -Infinity)) * sort.dir;
    });
  }, [props.levels, level, q, sort]);

  function push(next: Record<string, string | null>) {
    const sp = new URLSearchParams(params.toString());
    for (const [k, v] of Object.entries(next)) { if (v === null) sp.delete(k); else sp.set(k, v); }
    router.push(`${pathname}?${sp.toString()}`);
  }
  function toggleCol(k: ColKey) {
    const next = cols.includes(k) ? cols.filter((c) => c !== k) : COLS.map((c) => c.key).filter((c) => c === k || cols.includes(c));
    setCols(next); write(STORE_COLS, next);
  }
  function saveReport() {
    const name = window.prompt(t('saveName'))?.trim();
    if (!name) return;
    const next = [...saved.filter((s) => s.name !== name), { name, level, cols, metric, query: params.toString() }];
    setSaved(next); write(STORE_SAVED, next);
  }
  function openReport(s: Saved) {
    setLevel(s.level); setCols(s.cols); setMetric(s.metric); write(STORE_COLS, s.cols);
    router.push(`${pathname}?${s.query}`);
  }
  function deleteReport(name: string) {
    const next = saved.filter((s) => s.name !== name); setSaved(next); write(STORE_SAVED, next);
  }
  function exportCsv() {
    const head = [t('col.name'), t('col.account'), ...(level !== 'campaign' ? [t('col.campaign')] : []), ...visible.map((c) => t(`col.${c.key}`))];
    const lines = rows.map((r) => [r.name, r.account, ...(level !== 'campaign' ? [r.campaign ?? ''] : []), ...visible.map((c) => {
      const v = value(r, c.key); return v === null ? '' : String(Math.round(v * 100) / 100);
    })]);
    const csv = [head, ...lines].map((l) => l.map((x) => `"${String(x).replace(/"/g, '""')}"`).join(',')).join('\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([`\ufeff${csv}`], { type: 'text/csv;charset=utf-8' }));
    a.download = `ads-report-${props.range.from}-${props.range.to}.csv`;
    a.click();
  }

  const kindOf = (k: ColKey) => COLS.find((c) => c.key === k)!.kind;
  const delta = (k: ColKey) => {
    const a = value(props.total, k); const b = value(props.prevTotal, k);
    if (a === null || b === null || b === 0) return null;
    return (a - b) / Math.abs(b);
  };
  const KPIS: ColKey[] = props.canProfit ? ['spend', 'orders', 'delivered', 'cost_per_delivered', 'profit_after_ads'] : ['spend', 'orders', 'delivered', 'cost_per_delivered', 'delivery_rate'];

  // Chart (SVG): the metric per day, and the previous period on the same day index when comparing.
  const W = 900, H = 220, P = 30;
  const ys = props.series.map((p) => value(p, metric) ?? 0);
  const ps = props.prevSeries.map((p) => value(p, metric) ?? 0);
  const max = Math.max(1, ...ys, ...(compare ? ps : []));
  const x = (i: number) => P + (props.series.length > 1 ? (i * (W - 2 * P)) / (props.series.length - 1) : (W - 2 * P) / 2);
  const y = (v: number) => H - P - (v / max) * (H - 2 * P);
  const path = (vals: number[]) => vals.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ');

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <Select aria-label={t('accounts')} className="w-52" value={props.account ?? ''} onChange={(e) => push({ account: e.target.value || null })}>
          <option value="">{t('allAccounts')}</option>
          {props.accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
        </Select>
        <DateRangeFilter range={props.range} />
        <Button size="sm" variant={compare ? 'default' : 'outline'} onClick={() => setCompare((c) => !c)}><GitCompare className="size-4" />{t('compare')}</Button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild><Button size="sm" variant="outline"><Columns3 className="size-4" />{t('columns')}</Button></DropdownMenuTrigger>
          <DropdownMenuContent className="max-h-96 overflow-y-auto">
            {COLS.filter((c) => props.canProfit || !c.profit).map((c) => (
              <DropdownMenuCheckboxItem key={c.key} checked={cols.includes(c.key)} onSelect={(e) => e.preventDefault()} onCheckedChange={() => toggleCol(c.key)}>{t(`col.${c.key}`)}</DropdownMenuCheckboxItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
        <DropdownMenu>
          <DropdownMenuTrigger asChild><Button size="sm" variant="outline"><Save className="size-4" />{t('saved')}</Button></DropdownMenuTrigger>
          <DropdownMenuContent>
            <DropdownMenuItem onSelect={saveReport}>{t('saveCurrent')}</DropdownMenuItem>
            {saved.length ? <DropdownMenuSeparator /> : null}
            {saved.length ? <DropdownMenuLabel>{t('savedList')}</DropdownMenuLabel> : null}
            {saved.map((s) => (
              <DropdownMenuItem key={s.name} onSelect={() => openReport(s)} className="justify-between gap-4">
                <span>{s.name}</span>
                <button type="button" aria-label={t('delete')} onClick={(e) => { e.stopPropagation(); deleteReport(s.name); }}><Trash2 className="size-3.5 text-muted-foreground" /></button>
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
        <Button size="sm" variant="outline" onClick={exportCsv}><Download className="size-4" />{t('export')}</Button>
        {props.lastSync ? <span className="text-xs text-muted-foreground">{t('lastSync', { at: props.lastSync })}</span> : null}
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        {KPIS.map((k) => {
          const d = compare ? delta(k) : null;
          const good = d === null ? null : (COLS.find((c) => c.key === k)!.better === 'down' ? d < 0 : d > 0);
          return (
            <Card key={k}><CardContent className="p-3">
              <div className="text-xs text-muted-foreground">{t(`col.${k}`)}</div>
              <div className="tabular text-lg font-semibold">{fmt(kindOf(k), value(props.total, k))}</div>
              {compare ? (
                <div className="text-xs text-muted-foreground">
                  {t('before')}: {fmt(kindOf(k), value(props.prevTotal, k))}
                  {d !== null ? <span className={good ? ' text-emerald-600' : ' text-destructive'}> {d > 0 ? '▲' : '▼'} {formatPercent(Math.abs(d), locale)}</span> : null}
                </div>
              ) : null}
            </CardContent></Card>
          );
        })}
      </div>

      <Card><CardContent className="grid gap-2 p-3">
        <div className="flex items-center gap-2">
          <Select aria-label={t('metric')} className="w-56" value={metric} onChange={(e) => setMetric(e.target.value as ColKey)}>
            {CHART_METRICS.map((k) => <option key={k} value={k}>{t(`col.${k}`)}</option>)}
          </Select>
          {compare ? <span className="text-xs text-muted-foreground">— {t('thisPeriod')} · - - {t('prevPeriod', { from: props.prev.from, to: props.prev.to })}</span> : null}
        </div>
        <div className="relative" dir="ltr">
          <svg viewBox={`0 0 ${W} ${H}`} className="h-56 w-full" onMouseLeave={() => setHover(null)}
            onMouseMove={(e) => {
              const r = (e.currentTarget as SVGSVGElement).getBoundingClientRect();
              const px = ((e.clientX - r.left) / r.width) * W;
              const i = Math.round(((px - P) / (W - 2 * P)) * (props.series.length - 1));
              setHover(Math.max(0, Math.min(props.series.length - 1, i)));
            }}>
            {[0, 0.5, 1].map((f) => <line key={f} x1={P} x2={W - P} y1={y(max * f)} y2={y(max * f)} className="stroke-border" strokeWidth={1} />)}
            {compare && ps.length ? <path d={path(ps.slice(0, ys.length))} fill="none" className="stroke-muted-foreground" strokeDasharray="5 4" strokeWidth={1.5} /> : null}
            <path d={path(ys)} fill="none" className="stroke-primary" strokeWidth={2.5} />
            {hover !== null ? <>
              <line x1={x(hover)} x2={x(hover)} y1={P / 2} y2={H - P} className="stroke-muted-foreground" strokeWidth={1} />
              <circle cx={x(hover)} cy={y(ys[hover] ?? 0)} r={4} className="fill-primary" />
            </> : null}
            {props.series.map((p, i) => (i % Math.ceil(props.series.length / 8) === 0 ? <text key={p.day} x={x(i)} y={H - 8} textAnchor="middle" className="fill-muted-foreground text-[10px]">{p.day.slice(8)}/{p.day.slice(5, 7)}</text> : null))}
          </svg>
          {hover !== null && props.series[hover] ? (
            <div className="pointer-events-none absolute top-1 rounded-md border bg-card px-2 py-1 text-xs shadow" style={{ left: `${(x(hover) / W) * 100}%`, transform: 'translateX(-50%)' }}>
              <div className="font-medium">{props.series[hover]!.day}</div>
              <div>{fmt(kindOf(metric), ys[hover] ?? null)}</div>
              {compare && ps[hover] !== undefined ? <div className="text-muted-foreground">{props.prevSeries[hover]?.day}: {fmt(kindOf(metric), ps[hover]!)}</div> : null}
            </div>
          ) : null}
        </div>
      </CardContent></Card>

      <Card><CardContent className="grid gap-3 p-3">
        <div className="flex flex-wrap items-center gap-2">
          {(['campaign', 'adset', 'ad'] as Level[]).map((l) => (
            <Button key={l} size="sm" variant={level === l ? 'default' : 'outline'} onClick={() => setLevel(l)}>{t(`level.${l}`)} ({props.levels[l].length})</Button>
          ))}
          <div className="relative ms-auto w-64">
            <Search className="pointer-events-none absolute start-2 top-2.5 size-4 text-muted-foreground" />
            <Input className="ps-8" placeholder={t('search')} value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
        </div>
        <div className="overflow-x-auto">
          <Table>
            <THead><TR>
              <TH className="cursor-pointer" onClick={() => setSort((s) => ({ k: 'name', dir: s.k === 'name' ? (s.dir === 1 ? -1 : 1) : 1 }))}>{t(`level.${level}`)}</TH>
              {visible.map((c) => (
                <TH key={c.key} className="cursor-pointer whitespace-nowrap" onClick={() => setSort((s) => ({ k: c.key, dir: s.k === c.key ? (s.dir === 1 ? -1 : 1) : -1 }))}>
                  {t(`col.${c.key}`)}{sort.k === c.key ? (sort.dir === -1 ? <ArrowDown className="ms-1 inline size-3" /> : <ArrowUp className="ms-1 inline size-3" />) : null}
                </TH>
              ))}
            </TR></THead>
            <TBody>
              <TR className="bg-muted/50 font-semibold">
                <TD>{t('total')}</TD>
                {visible.map((c) => <TD key={c.key} className="tabular">{fmt(c.kind, value(props.total, c.key))}</TD>)}
              </TR>
              {rows.map((r) => (
                <TR key={r.key}>
                  <TD className="max-w-[320px]">
                    <div className="truncate font-medium" title={r.name}>{r.name}</div>
                    <div className="truncate text-[11px] text-muted-foreground">{r.account}{r.campaign ? ` · ${r.campaign}` : ''}{r.linked_by === 'product' ? ` · ${t('linkedByProduct')}` : r.linked_by === 'none' && r.spend > 0 ? ` · ${t('notLinked')}` : ''}</div>
                  </TD>
                  {visible.map((c) => {
                    const v = value(r, c.key);
                    return <TD key={c.key} className={`tabular whitespace-nowrap${c.key === 'profit_after_ads' && v !== null ? (v < 0 ? ' text-destructive' : ' text-emerald-600') : ''}`}>{fmt(c.kind, v)}</TD>;
                  })}
                </TR>
              ))}
              {!rows.length ? <TR><TD colSpan={visible.length + 1} className="text-center text-muted-foreground">{t('empty')}</TD></TR> : null}
            </TBody>
          </Table>
        </div>
        {props.unlinked.orders > 0 ? (
          <p className="text-xs text-muted-foreground">{t('unlinked', { n: Math.round(props.unlinked.orders), delivered: Math.round(props.unlinked.delivered) })}</p>
        ) : null}
        <p className="text-xs text-muted-foreground">{t('howLinked')}</p>
      </CardContent></Card>
    </div>
  );
}
