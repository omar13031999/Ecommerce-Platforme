/** Time-on-platform summaries (pure, testable). Days are Africa/Algiers days. */
import { rangeToInstants } from '@/lib/dates';

export const ONLINE_WINDOW_MS = 2 * 60_000;

export type PresenceRow = { user_id: string; started_at: string; last_seen_at: string };
export type PresenceSession = { start: string; end: string; ms: number };
export type PresenceSummary = {
  userId: string;
  sessions: PresenceSession[];
  first: string | null;
  last: string | null;
  totalMs: number;
  online: boolean;
};

/** Groups sessions by user, clipped to the local day `day` (YYYY-MM-DD). */
export function summarizePresence(rows: PresenceRow[], day: string, now = new Date()): Map<string, PresenceSummary> {
  const { start, end } = rangeToInstants({ from: day, to: day });
  const dayStart = Date.parse(start);
  const dayEnd = Date.parse(end);
  const out = new Map<string, PresenceSummary>();
  const sorted = [...rows].sort((a, b) => Date.parse(a.started_at) - Date.parse(b.started_at));
  for (const r of sorted) {
    const s = Math.max(Date.parse(r.started_at), dayStart);
    const seen = Date.parse(r.last_seen_at);
    const e = Math.min(seen, dayEnd);
    if (Number.isNaN(s) || Number.isNaN(e) || e < s) continue;
    let sum = out.get(r.user_id);
    if (!sum) {
      sum = { userId: r.user_id, sessions: [], first: null, last: null, totalMs: 0, online: false };
      out.set(r.user_id, sum);
    }
    const session = { start: new Date(s).toISOString(), end: new Date(e).toISOString(), ms: e - s };
    sum.sessions.push(session);
    sum.totalMs += session.ms;
    sum.first ??= session.start;
    if (!sum.last || session.end > sum.last) sum.last = session.end;
    if (now.getTime() - seen < ONLINE_WINDOW_MS && seen <= dayEnd) sum.online = true;
  }
  return out;
}

export function splitDuration(ms: number): { h: number; m: number } {
  const minutes = Math.max(0, Math.round(ms / 60_000));
  return { h: Math.floor(minutes / 60), m: minutes % 60 };
}

/** HH:mm in Algiers time. */
export function algiersTime(iso: string): string {
  return new Intl.DateTimeFormat('fr-FR', { timeZone: 'Africa/Algiers', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(iso));
}

/** True when the error means the presence feature is not installed in the database yet. */
export function isMissingFeature(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  return ['PGRST202', '42883', '42P01', 'PGRST205'].includes(error.code ?? '') || /could not find the function|does not exist/i.test(error.message ?? '');
}
