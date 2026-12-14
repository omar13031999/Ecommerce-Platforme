import Link from 'next/link';
import { getLocale, getTranslations } from 'next-intl/server';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { PageHeader } from '@/components/app/page-header';
import { StatCard } from '@/components/app/stat-card';
import { ConfirmationBadge } from '@/components/app/status-badge';
import { Card, CardContent } from '@/components/ui/card';
import { Table, TBody, TD, TH, THead, TR } from '@/components/ui/table';
import { formatDateTime, formatNumber, type AppLocale } from '@/lib/format';
import type { ConfirmationStatus } from '@/lib/domain/statuses';
import { cn } from '@/lib/utils';

/**
 * Every hand-over of an order from one confirmer to another (owner request 2026-12-12):
 * read from the order history ("assignment" events whose previous holder is set).
 */
const PERIODS = { today: 0, yesterday: 1, week: 7 } as const;
type Period = keyof typeof PERIODS;
const ALGIERS_MS = 3600_000;

function range(p: Period, now = Date.now()) {
  const local = new Date(now + ALGIERS_MS);
  const midnight = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate()) - ALGIERS_MS;
  if (p === 'today') return { from: new Date(midnight), to: null };
  if (p === 'yesterday') return { from: new Date(midnight - 86400_000), to: new Date(midnight) };
  return { from: new Date(midnight - 6 * 86400_000), to: null };
}

type Ev = { id: string; order_id: string; actor_id: string | null; old_value: string | null; new_value: string | null; created_at: string; metadata: { reason?: string } | null };
type Ord = { id: string; reference: number; customer_name: string; confirmation_status: ConfirmationStatus; assigned_to: string | null };

export default async function ReassignmentsPage({ searchParams }: { searchParams: Promise<{ period?: string; agent?: string }> }) {
  await requirePage('team.view');
  const t = await getTranslations();
  const locale = (await getLocale()) as AppLocale;
  const sp = await searchParams;
  if (sp.agent && !/^[0-9a-f-]{36}$/i.test(sp.agent)) sp.agent = undefined;
  const period: Period = sp.period && sp.period in PERIODS ? (sp.period as Period) : 'today';
  const { from, to } = range(period);
  const supabase = await createClient();

  let q = supabase.from('order_events').select('id, order_id, actor_id, old_value, new_value, created_at, metadata')
    .eq('event_type', 'assignment').not('old_value', 'is', null).not('new_value', 'is', null)
    .gte('created_at', from.toISOString()).or('metadata->>reason.is.null,metadata->>reason.neq.shared_claim') // shared-pool claims are not hand-overs
    .order('created_at', { ascending: false }).limit(1000);
  if (to) q = q.lt('created_at', to.toISOString());
  if (sp.agent) q = q.or(`old_value.eq.${sp.agent},new_value.eq.${sp.agent}`);
  const [{ data: evData }, { data: people }] = await Promise.all([q, supabase.from('profiles').select('id, full_name, email, role')]);
  const events = (evData ?? []) as Ev[];

  const ids = [...new Set(events.map((e) => e.order_id))];
  const orders = new Map<string, Ord>();
  for (let i = 0; i < ids.length; i += 200) {
    const { data } = await supabase.from('orders').select('id, reference, customer_name, confirmation_status, assigned_to').in('id', ids.slice(i, i + 200));
    for (const o of (data ?? []) as Ord[]) orders.set(o.id, o);
  }

  const name = (id: string | null) => {
    const p = (people ?? []).find((x) => x.id === id);
    return p ? p.full_name || p.email : '—';
  };
  const how = (e: Ev) => {
    const r = e.metadata?.reason ?? '';
    const key = ['manual', 'redistribution', 'idle_timeout', 'auto', 'rebalance', 'agent_unavailable'].includes(r) ? r : 'other';
    return t(`reassign.how_${key}`);
  };
  const manual = events.filter((e) => e.metadata?.reason === 'manual').length;
  const agents = (people ?? []).filter((p) => p.role === 'agent');
  const link = (p: Period, agent?: string) => `/team/reassignments?period=${p}${agent ? `&agent=${agent}` : ''}`;
  const pill = (active: boolean) => cn('rounded-lg border px-3 py-1.5 text-sm', active ? 'border-transparent bg-brand text-white' : 'bg-card text-muted-foreground hover:bg-muted');

  return (
    <div className="grid gap-5">
      <PageHeader title={t('reassign.title')} description={t('reassign.subtitle')} />

      <div className="flex flex-wrap items-center gap-2">
        {(Object.keys(PERIODS) as Period[]).map((p) => <Link key={p} href={link(p, sp.agent)} className={pill(p === period)}>{t(`reassign.period_${p}`)}</Link>)}
        <span className="mx-2 h-5 w-px bg-border" />
        <Link href={link(period)} className={pill(!sp.agent)}>{t('reassign.allAgents')}</Link>
        {agents.map((a) => <Link key={a.id} href={link(period, a.id)} className={pill(sp.agent === a.id)}>{a.full_name || a.email}</Link>)}
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        <StatCard label={t('reassign.total')} value={formatNumber(events.length, locale)} />
        <StatCard label={t('reassign.manual')} value={formatNumber(manual, locale)} />
        <StatCard label={t('reassign.automatic')} value={formatNumber(events.length - manual, locale)} />
      </div>

      <Card className="overflow-hidden">
        {events.length ? (
          <Table className="min-w-[760px]">
            <THead><TR>
              <TH>{t('reassign.when')}</TH><TH>#</TH><TH>{t('orders.customer')}</TH><TH>{t('reassign.from')}</TH><TH>{t('reassign.to')}</TH>
              <TH>{t('reassign.how')}</TH><TH>{t('reassign.statusNow')}</TH><TH>{t('reassign.holderNow')}</TH>
            </TR></THead>
            <TBody>
              {events.map((e) => {
                const o = orders.get(e.order_id);
                return (
                  <TR key={e.id}>
                    <TD className="whitespace-nowrap text-xs text-muted-foreground">{formatDateTime(e.created_at, locale)}</TD>
                    <TD>{o ? <Link href={`/orders/${o.id}`} className="font-medium text-primary hover:underline">#{o.reference}</Link> : '—'}</TD>
                    <TD>{o?.customer_name ?? '—'}</TD>
                    <TD>{name(e.old_value)}</TD>
                    <TD className="font-medium">{name(e.new_value)}</TD>
                    <TD className="text-xs">{how(e)}{e.metadata?.reason === 'manual' && e.actor_id ? ` · ${name(e.actor_id)}` : ''}</TD>
                    <TD>{o ? <ConfirmationBadge status={o.confirmation_status} /> : '—'}</TD>
                    <TD className={cn('text-xs', o && o.assigned_to !== e.new_value && 'text-muted-foreground')}>{o ? name(o.assigned_to) : '—'}</TD>
                  </TR>
                );
              })}
            </TBody>
          </Table>
        ) : <CardContent className="p-6 text-sm text-muted-foreground">{t('reassign.none')}</CardContent>}
      </Card>
    </div>
  );
}
