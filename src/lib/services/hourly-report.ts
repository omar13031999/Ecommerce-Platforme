import 'server-only';
import { randomUUID } from 'node:crypto';
import { createAdminClient } from '@/lib/supabase/admin';

/**
 * Hourly e-mail to the owner (request 2026-12-12): per confirmer, orders confirmed and status
 * changes today and in the last hour. Sent at 12:00, 13:00 … 19:00 and 19:30 (Algiers), by the
 * 5-minute cron. Needs RESEND_API_KEY (resend.com, free); recipient OWNER_EMAIL (or REPORT_EMAIL).
 */
const ALGIERS_MS = 60 * 60 * 1000; // UTC+1, no DST

/** The report slot "now" falls in, or null outside 12:00–19:59 (Algiers). Only the first 25 minutes of a slot count. */
export function reportSlot(now = new Date()): { slot: string; label: string } | null {
  const local = new Date(now.getTime() + ALGIERS_MS);
  const day = local.toISOString().slice(0, 10);
  const h = local.getUTCHours();
  const m = local.getUTCMinutes();
  if (h < 12 || h > 19) return null;
  if (m < 25) return { slot: `${day}T${String(h).padStart(2, '0')}:00`, label: `${h}:00` };
  if (h === 19 && m >= 30 && m < 55) return { slot: `${day}T19:30`, label: '19:30' };
  return null;
}

/** Start of the Algiers day, as a UTC instant. */
export function algiersDayStart(now = new Date()): Date {
  const local = new Date(now.getTime() + ALGIERS_MS);
  return new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate()) - ALGIERS_MS);
}

export type StatusEvent = { actor_id: string | null; new_value: string | null; created_at: string };
export type AgentLine = { id: string; name: string; confirmedToday: number; changesToday: number; confirmedHour: number; changesHour: number };

export function summarize(events: StatusEvent[], agents: { id: string; name: string }[], hourStart: Date): AgentLine[] {
  const lines = new Map(agents.map((a) => [a.id, { ...a, confirmedToday: 0, changesToday: 0, confirmedHour: 0, changesHour: 0 }]));
  for (const e of events) {
    const l = e.actor_id ? lines.get(e.actor_id) : undefined;
    if (!l) continue;
    const inHour = Date.parse(e.created_at) >= hourStart.getTime();
    l.changesToday++;
    if (inHour) l.changesHour++;
    if (e.new_value === 'confirmed') { l.confirmedToday++; if (inHour) l.confirmedHour++; }
  }
  return [...lines.values()].filter((l) => l.changesToday > 0).sort((a, b) => b.confirmedToday - a.confirmedToday || b.changesToday - a.changesToday);
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

export function reportHtml(label: string, day: string, lines: AgentLine[]): string {
  const td = 'padding:8px 10px;border-bottom:1px solid #e5e7eb;text-align:center';
  const th = `${td};background:#f3f4f6;font-weight:600`;
  const total = lines.reduce((t, l) => ({ c: t.c + l.confirmedToday, s: t.s + l.changesToday, ch: t.ch + l.confirmedHour, sh: t.sh + l.changesHour }), { c: 0, s: 0, ch: 0, sh: 0 });
  const rows = lines.map((l) => `<tr><td style="${td};text-align:right">${esc(l.name)}</td><td style="${td};font-weight:700;color:#15803d">${l.confirmedToday}</td><td style="${td}">${l.changesToday}</td><td style="${td}">${l.confirmedHour}</td><td style="${td}">${l.changesHour}</td></tr>`).join('');
  return `<div dir="rtl" style="font-family:Tahoma,Arial,sans-serif;font-size:14px;color:#111">
<h2 style="margin:0 0 4px;color:#1f8b62">تقرير المؤكدات — ${esc(label)}</h2>
<p style="margin:0 0 12px;color:#6b7280">${esc(day)} · من بداية اليوم، ومن الساعة الأخيرة</p>
${lines.length ? `<table style="border-collapse:collapse;min-width:420px">
<tr><th style="${th};text-align:right">المؤكدة</th><th style="${th}">مؤكدة اليوم</th><th style="${th}">تغييرات الحالة اليوم</th><th style="${th}">مؤكدة آخر ساعة</th><th style="${th}">تغييرات آخر ساعة</th></tr>
${rows}
<tr><td style="${th};text-align:right">المجموع</td><td style="${th};color:#15803d">${total.c}</td><td style="${th}">${total.s}</td><td style="${th}">${total.ch}</td><td style="${th}">${total.sh}</td></tr>
</table>` : '<p>لا يوجد أي تغيير حالة من المؤكدات اليوم حتى الآن.</p>'}
</div>`;
}

export async function sendHourlyReport(now = new Date()) {
  const slot = reportSlot(now);
  if (!slot) return { skipped: 'outside_hours' };
  const key = process.env.RESEND_API_KEY;
  const to = process.env.REPORT_EMAIL || process.env.OWNER_EMAIL;
  if (!key || !to) return { skipped: 'email_not_configured' };

  const db = createAdminClient();
  const name = `report:${slot.slot}`;
  const holder = randomUUID();
  const { data: mine } = await db.rpc('acquire_job_lease', { p_name: name, p_holder: holder, p_ttl_seconds: 7200 });
  if (!mine) return { skipped: 'already_sent', slot: slot.slot };

  try {
    const dayStart = algiersDayStart(now);
    const [{ data: agents }, { data: events, error }] = await Promise.all([
      db.from('profiles').select('id, full_name, email').eq('role', 'agent'),
      db.from('order_events').select('actor_id, new_value, created_at')
        .eq('event_type', 'status_change').gte('created_at', dayStart.toISOString())
        .is('metadata->>reason', null) // the confirmers' own changes, not automatic hand-overs
        .limit(10_000),
    ]);
    if (error) throw error;
    const lines = summarize((events ?? []) as StatusEvent[], (agents ?? []).map((a) => ({ id: a.id, name: a.full_name || a.email })), new Date(now.getTime() - 60 * 60 * 1000));
    const day = new Date(now.getTime() + ALGIERS_MS).toISOString().slice(0, 10);
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from: process.env.REPORT_FROM || 'Gestion Commandes <onboarding@resend.dev>',
        to: [to],
        subject: `تقرير المؤكدات ${slot.label} — ${lines.reduce((t, l) => t + l.confirmedToday, 0)} مؤكدة اليوم`,
        html: reportHtml(slot.label, day, lines),
      }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) throw new Error(`resend ${res.status}: ${(await res.text()).slice(0, 200)}`);
    return { sent: slot.slot, agents: lines.length };
  } catch (e) {
    await db.rpc('release_job_lease', { p_name: name, p_holder: holder }); // retry on the next run
    throw e;
  }
}
