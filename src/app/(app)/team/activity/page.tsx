import Link from 'next/link';
import { getLocale, getTranslations } from 'next-intl/server';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { requirePage } from '@/lib/auth/session';
import { todayInAlgiers } from '@/lib/dates';
import { createClient } from '@/lib/supabase/server';
import { algiersTime, isMissingFeature, splitDuration, summarizePresence, type PresenceRow } from '@/lib/presence';
import { PageHeader } from '@/components/app/page-header';
import { Card, CardContent } from '@/components/ui/card';
import { Table, TBody, TD, TH, THead, TR } from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import { formatNumber, type AppLocale } from '@/lib/format';

type Perf = { agent_id: string; confirmed: number; status_changes: number };
const ISO = /^\d{4}-\d{2}-\d{2}$/;

function shift(day: string, days: number) {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export default async function TeamActivityPage({ searchParams }: { searchParams: Promise<{ day?: string }> }) {
  await requirePage('team.view');
  const t = await getTranslations();
  const locale = (await getLocale()) as AppLocale;
  const today = todayInAlgiers();
  const raw = (await searchParams).day;
  const day = raw && ISO.test(raw) && raw <= today ? raw : today;
  const supabase = await createClient();
  const [{ data: members }, presence, perf] = await Promise.all([
    supabase.from('profiles').select('id, full_name, email, role, is_active').order('role', { ascending: false }).order('full_name'),
    supabase.rpc('team_presence', { p_day: day }),
    supabase.rpc('agent_performance', { p_from: day, p_to: day }),
  ]);
  const notInstalled = isMissingFeature(presence.error);
  const summary = summarizePresence(((presence.data ?? []) as PresenceRow[]), day);
  const perfBy = Object.fromEntries(((perf.data ?? []) as Perf[]).map((p) => [p.agent_id, p]));
  const hm = (ms: number) => { const { h, m } = splitDuration(ms); return t('activity.hm', { h, m }); };
  const rows = (members ?? []).filter((m) => m.role === 'agent' || summary.has(m.id)).filter((m) => m.is_active || summary.has(m.id));

  return (
    <div className="grid gap-5">
      <PageHeader
        title={t('activity.title')}
        description={t('activity.subtitle')}
        actions={
          <form className="flex items-center gap-2" method="get">
            <Link aria-label={t('activity.prevDay')} href={`/team/activity?day=${shift(day, -1)}`} className="flex size-9 items-center justify-center rounded-lg border bg-card hover:bg-accent"><ChevronRight className="size-4 ltr:rotate-180" /></Link>
            <input type="date" name="day" defaultValue={day} max={today} className="h-9 rounded-lg border bg-card px-2 text-sm" aria-label={t('activity.day')} />
            <button type="submit" className="h-9 rounded-lg bg-primary px-3 text-sm font-medium text-primary-foreground">{t('activity.show')}</button>
            {day < today ? <Link aria-label={t('activity.nextDay')} href={`/team/activity?day=${shift(day, 1)}`} className="flex size-9 items-center justify-center rounded-lg border bg-card hover:bg-accent"><ChevronLeft className="size-4 ltr:rotate-180" /></Link> : null}
          </form>
        }
      />
      {notInstalled ? (
        <Card><CardContent className="py-6 text-sm text-muted-foreground">{t('activity.notActivated')}</CardContent></Card>
      ) : (
        <Card className="overflow-hidden">
            <Table className="min-w-[860px]">
              <THead><TR>
                <TH>{t('team.fullName')}</TH><TH>{t('activity.firstIn')}</TH><TH>{t('activity.lastOut')}</TH><TH>{t('activity.total')}</TH>
                <TH>{t('activity.sessions')}</TH><TH>{t('team.confirmed')}</TH><TH>{t('activity.changes')}</TH>
              </TR></THead>
              <TBody>
                {rows.map((m) => {
                  const s = summary.get(m.id);
                  const p = perfBy[m.id];
                  return (
                    <TR key={m.id}>
                      <TD>
                        <div className="flex items-center gap-2 font-medium">
                          {m.full_name || m.email}
                          {s?.online ? <Badge className="bg-green-50 text-green-700 ring-green-200">● {t('activity.online')}</Badge> : null}
                        </div>
                        <div className="text-xs text-muted-foreground">{t(`team.role_${m.role}`)}</div>
                      </TD>
                      <TD className="tabular" dir="ltr">{s?.first ? algiersTime(s.first) : '—'}</TD>
                      <TD className="tabular" dir="ltr">{s?.online ? t('activity.stillHere') : s?.last ? algiersTime(s.last) : '—'}</TD>
                      <TD className="tabular font-semibold">{s ? hm(s.totalMs) : t('activity.absent')}</TD>
                      <TD>
                        {s ? (
                          <div className="flex flex-wrap gap-1">
                            {s.sessions.map((x) => (
                              <span key={x.start} className="rounded-md bg-muted px-1.5 py-0.5 text-xs tabular" dir="ltr">{algiersTime(x.start)} → {algiersTime(x.end)}</span>
                            ))}
                          </div>
                        ) : '—'}
                      </TD>
                      <TD className="tabular">{p ? formatNumber(p.confirmed, locale) : '—'}</TD>
                      <TD className="tabular">{p ? formatNumber(p.status_changes, locale) : '—'}</TD>
                    </TR>
                  );
                })}
              </TBody>
            </Table>
        </Card>
      )}
      <p className="text-xs text-muted-foreground">{t('activity.howItWorks')}</p>
    </div>
  );
}
