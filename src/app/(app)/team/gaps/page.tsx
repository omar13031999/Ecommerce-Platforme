import Link from 'next/link';
import { getLocale, getTranslations } from 'next-intl/server';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { agentGaps, CLOSED_STATUSES, sleepingOrders, stuckStatuses, type OpenOrder, type PeriodOrder, type Transfer, type TransferOutcome } from '@/lib/gaps';
import { PageHeader } from '@/components/app/page-header';
import { StatCard } from '@/components/app/stat-card';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TBody, TD, TH, THead, TR } from '@/components/ui/table';
import { formatNumber, formatPercent, type AppLocale } from '@/lib/format';
import { cn } from '@/lib/utils';

const HOURS = [1, 3, 6, 24] as const;
const DAYS = [7, 30] as const;
const PAGE = 1000;
const MAX_ROWS = 10_000;

type Sb = Awaited<ReturnType<typeof createClient>>;
/** PostgREST caps a response at 1000 rows: read page after page (bounded). */
async function all<T>(query: (from: number, to: number) => PromiseLike<{ data: unknown; error: unknown }>): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; from < MAX_ROWS; from += PAGE) {
    const { data, error } = await query(from, from + PAGE - 1);
    if (error) throw error;
    const rows = (data ?? []) as T[];
    out.push(...rows);
    if (rows.length < PAGE) break;
  }
  return out;
}

async function outcomesOf(supabase: Sb, ids: string[]): Promise<TransferOutcome[]> {
  const out: TransferOutcome[] = [];
  for (let i = 0; i < ids.length; i += 200) {
    const { data } = await supabase.from('orders').select('id, assigned_to, confirmation_status').in('id', ids.slice(i, i + 200));
    out.push(...((data ?? []) as TransferOutcome[]));
  }
  return out;
}

export default async function GapsPage({ searchParams }: { searchParams: Promise<{ hours?: string; days?: string }> }) {
  await requirePage('team.view');
  const t = await getTranslations();
  const locale = (await getLocale()) as AppLocale;
  const sp = await searchParams;
  const hours = HOURS.find((h) => String(h) === sp.hours) ?? 3;
  const days = DAYS.find((d) => String(d) === sp.days) ?? 7;
  const since = new Date(Date.now() - days * 86400_000).toISOString();
  const supabase = await createClient();

  const [open, period, transfers, { data: people }] = await Promise.all([
    all<OpenOrder>((a, b) => supabase.from('orders')
      .select('id, reference, customer_name, confirmation_status, assigned_to, updated_at, postponed_until, ordered_at')
      .not('confirmation_status', 'in', `(${CLOSED_STATUSES.join(',')})`)
      .in('delivery_status', ['not_submitted', 'submission_failed'])
      .order('updated_at').range(a, b)),
    all<PeriodOrder>((a, b) => supabase.from('orders').select('assigned_to, confirmation_status').gte('ordered_at', since).order('id').range(a, b)),
    all<Transfer & { created_at: string }>((a, b) => supabase.from('order_redistributions')
      .select('order_id, from_agent_id, to_agent_id, created_at').gte('created_at', since).order('created_at').range(a, b)),
    supabase.from('profiles').select('id, full_name, email'),
  ]);
  const outcomes = await outcomesOf(supabase, [...new Set(transfers.map((x) => x.order_id))]);

  const now = Date.now();
  const sleeping = sleepingOrders(open, hours, now);
  const piles = stuckStatuses(open, hours, now);
  const agents = agentGaps(period, transfers, outcomes, sleeping);
  const name = (id: string | null) => (id ? ((people ?? []).find((p) => p.id === id)?.full_name || (people ?? []).find((p) => p.id === id)?.email || '—') : t('orders.unassigned'));
  const dur = (ms: number) => {
    const h = Math.floor(ms / 3600_000);
    return h >= 24 ? t('gaps.daysHours', { d: Math.floor(h / 24), h: h % 24 }) : t('gaps.hoursMinutes', { h, m: Math.floor((ms % 3600_000) / 60_000) });
  };
  const status = (s: string) => t(`confirmation.${s}`);
  const link = (h: number, d: number) => `/team/gaps?hours=${h}&days=${d}`;
  const pill = (active: boolean) => cn('rounded-lg border px-3 py-1.5 text-sm', active ? 'border-transparent bg-brand text-white' : 'bg-card text-muted-foreground hover:bg-muted');
  const transferred = transfers.length;
  const rescued = agents.reduce((s, a) => s + a.receivedConfirmed, 0);

  return (
    <div className="grid gap-5">
      <PageHeader
        title={t('gaps.title')}
        description={t('gaps.subtitle')}
        actions={
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-1"><span className="text-xs text-muted-foreground">{t('gaps.idleFor')}</span>
              {HOURS.map((h) => <Link key={h} href={link(h, days)} className={pill(h === hours)}>{t('gaps.hoursShort', { h })}</Link>)}
            </div>
            <div className="flex items-center gap-1"><span className="text-xs text-muted-foreground">{t('gaps.period')}</span>
              {DAYS.map((d) => <Link key={d} href={link(hours, d)} className={pill(d === days)}>{t('gaps.daysShort', { d })}</Link>)}
            </div>
          </div>
        }
      />

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard label={t('gaps.sleeping', { h: hours })} value={formatNumber(sleeping.length, locale)} />
        <StatCard label={t('gaps.openOrders')} value={formatNumber(open.length, locale)} />
        <StatCard label={t('gaps.transfers', { d: days })} value={formatNumber(transferred, locale)} />
        <StatCard label={t('gaps.rescued')} value={formatNumber(rescued, locale)} />
      </div>

      {/* 1. Sleeping orders */}
      <Card className="overflow-hidden">
        <CardHeader><CardTitle>{t('gaps.sleepingTitle', { h: hours })}</CardTitle></CardHeader>
        {sleeping.length ? (
          <Table>
            <THead><TR><TH>#</TH><TH>{t('orders.customer')}</TH><TH>{t('common.status')}</TH><TH>{t('orders.assignedTo')}</TH><TH>{t('gaps.idle')}</TH></TR></THead>
            <TBody>
              {sleeping.slice(0, 100).map((o) => (
                <TR key={o.id}>
                  <TD><Link href={`/orders/${o.id}`} className="font-medium text-primary hover:underline">#{o.reference}</Link></TD>
                  <TD>{o.customer_name}</TD>
                  <TD>{status(o.confirmation_status)}</TD>
                  <TD className={cn(!o.assigned_to && 'text-warning')}>{name(o.assigned_to)}</TD>
                  <TD className={cn('tabular', o.idleMs >= 24 * 3600_000 && 'font-semibold text-destructive')}>{dur(o.idleMs)}</TD>
                </TR>
              ))}
            </TBody>
          </Table>
        ) : <CardContent className="text-sm text-muted-foreground">{t('gaps.noneSleeping')}</CardContent>}
        {sleeping.length > 100 ? <CardContent className="pt-0 text-xs text-muted-foreground">{t('gaps.more', { count: sleeping.length - 100 })}</CardContent> : null}
      </Card>

      {/* 2. Where orders pile up */}
      <Card className="overflow-hidden">
        <CardHeader><CardTitle>{t('gaps.pilesTitle')}</CardTitle></CardHeader>
        <Table>
          <THead><TR><TH>{t('common.status')}</TH><TH>{t('gaps.openCount')}</TH><TH>{t('gaps.sleepingCount', { h: hours })}</TH><TH>{t('gaps.medianIdle')}</TH></TR></THead>
          <TBody>
            {piles.map((p) => (
              <TR key={p.status}>
                <TD className="font-medium">{status(p.status)}</TD>
                <TD className="tabular">{formatNumber(p.count, locale)}</TD>
                <TD className={cn('tabular', p.sleeping > 0 && 'font-semibold text-destructive')}>{formatNumber(p.sleeping, locale)}</TD>
                <TD className="tabular">{dur(p.medianIdleMs)}</TD>
              </TR>
            ))}
          </TBody>
        </Table>
      </Card>

      {/* 3. Confirmers */}
      <Card className="overflow-hidden">
        <CardHeader><CardTitle>{t('gaps.agentsTitle', { d: days })}</CardTitle></CardHeader>
        <Table className="min-w-[760px]">
          <THead><TR>
            <TH>{t('team.fullName')}</TH><TH>{t('gaps.ordersHeld')}</TH><TH>{t('gaps.rate')}</TH>
            <TH>{t('gaps.received')}</TH><TH>{t('gaps.receivedRate')}</TH><TH>{t('gaps.passedOn')}</TH><TH>{t('gaps.sleepingShort')}</TH>
          </TR></THead>
          <TBody>
            {agents.map((a) => (
              <TR key={a.agentId}>
                <TD className="font-medium">{name(a.agentId)}</TD>
                <TD className="tabular">{formatNumber(a.total, locale)}</TD>
                <TD className="tabular">{a.rate === null ? '—' : formatPercent(a.rate, locale)}</TD>
                <TD className="tabular">{formatNumber(a.received, locale)}</TD>
                <TD className={cn('tabular', a.receivedRate !== null && a.receivedRate >= 0.3 && 'font-semibold text-green-700')}>
                  {a.receivedRate === null ? '—' : `${formatPercent(a.receivedRate, locale)} (${a.receivedConfirmed})`}
                </TD>
                <TD className="tabular">{formatNumber(a.passedOn, locale)}</TD>
                <TD className={cn('tabular', a.sleeping > 0 && 'font-semibold text-destructive')}>{formatNumber(a.sleeping, locale)}</TD>
              </TR>
            ))}
          </TBody>
        </Table>
      </Card>
      <p className="text-xs text-muted-foreground">{t('gaps.howItWorks')}</p>
    </div>
  );
}
