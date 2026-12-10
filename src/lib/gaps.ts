/**
 * "Les failles" report (owner request 2026-12-10): where confirmation loses orders.
 *  1. sleeping orders: still open, nobody touched them for N hours;
 *  2. statuses where orders pile up;
 *  3. per confirmer: overall confirmation rate vs. rate on orders received by redistribution
 *     (who confirms what the others could not).
 * Pure functions over rows already loaded by the page (RLS: managers see everything).
 */
import type { ConfirmationStatus } from '@/lib/domain/statuses';

export const CLOSED_STATUSES: readonly ConfirmationStatus[] = ['confirmed', 'cancelled', 'duplicate'];

export type OpenOrder = {
  id: string; reference: number; customer_name: string; confirmation_status: ConfirmationStatus;
  assigned_to: string | null; updated_at: string; postponed_until: string | null; ordered_at: string;
};
export type PeriodOrder = { assigned_to: string | null; confirmation_status: ConfirmationStatus };
export type Transfer = { order_id: string; from_agent_id: string | null; to_agent_id: string | null };
export type TransferOutcome = { id: string; assigned_to: string | null; confirmation_status: ConfirmationStatus };

/** Last moment the order needed nobody: a postponed order sleeps only once its call-back time has passed. */
export function idleSince(o: OpenOrder): number {
  const touched = Date.parse(o.updated_at);
  if (o.confirmation_status === 'postponed' && o.postponed_until) return Math.max(touched, Date.parse(o.postponed_until));
  return touched;
}

export function sleepingOrders(open: OpenOrder[], hours: number, now = Date.now()) {
  const limit = now - hours * 3600_000;
  return open
    .filter((o) => !CLOSED_STATUSES.includes(o.confirmation_status) && idleSince(o) <= limit)
    .map((o) => ({ ...o, idleMs: now - idleSince(o) }))
    .sort((a, b) => b.idleMs - a.idleMs);
}

function median(xs: number[]) {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

/** Open orders per status: how many, how many sleeping, median idle time. Biggest piles first. */
export function stuckStatuses(open: OpenOrder[], hours: number, now = Date.now()) {
  const by = new Map<ConfirmationStatus, number[]>();
  for (const o of open) {
    if (CLOSED_STATUSES.includes(o.confirmation_status)) continue;
    const list = by.get(o.confirmation_status) ?? [];
    list.push(Math.max(0, now - idleSince(o)));
    by.set(o.confirmation_status, list);
  }
  return [...by.entries()]
    .map(([status, idle]) => ({ status, count: idle.length, sleeping: idle.filter((ms) => ms >= hours * 3600_000).length, medianIdleMs: median(idle) }))
    .sort((a, b) => b.count - a.count);
}

export type AgentGap = {
  agentId: string; total: number; confirmed: number; open: number; rate: number | null;
  received: number; receivedConfirmed: number; receivedRate: number | null; passedOn: number; sleeping: number;
};

/**
 * Per confirmer. `rate` = confirmed / decided (confirmed + cancelled + duplicate) on the period's orders
 * they hold; `receivedRate` = share of orders received by redistribution that they confirmed.
 */
export function agentGaps(period: PeriodOrder[], transfers: Transfer[], outcomes: TransferOutcome[], sleeping: { assigned_to: string | null }[]): AgentGap[] {
  const rows = new Map<string, AgentGap>();
  const get = (id: string) => {
    let r = rows.get(id);
    if (!r) rows.set(id, (r = { agentId: id, total: 0, confirmed: 0, open: 0, rate: null, received: 0, receivedConfirmed: 0, receivedRate: null, passedOn: 0, sleeping: 0 }));
    return r;
  };
  const decided = new Map<string, number>();
  for (const o of period) {
    if (!o.assigned_to) continue;
    const r = get(o.assigned_to);
    r.total++;
    if (o.confirmation_status === 'confirmed') r.confirmed++;
    if (CLOSED_STATUSES.includes(o.confirmation_status)) decided.set(o.assigned_to, (decided.get(o.assigned_to) ?? 0) + 1);
    else r.open++;
  }
  // Only the LAST transfer of an order counts for its receiver (it may have moved on since).
  const last = new Map<string, Transfer>();
  for (const tr of transfers) last.set(tr.order_id, tr);
  const outcome = new Map(outcomes.map((o) => [o.id, o]));
  for (const tr of transfers) if (tr.from_agent_id) get(tr.from_agent_id).passedOn++;
  for (const tr of last.values()) {
    if (!tr.to_agent_id) continue;
    const r = get(tr.to_agent_id);
    r.received++;
    const o = outcome.get(tr.order_id);
    if (o && o.assigned_to === tr.to_agent_id && o.confirmation_status === 'confirmed') r.receivedConfirmed++;
  }
  for (const s of sleeping) if (s.assigned_to) get(s.assigned_to).sleeping++;
  for (const r of rows.values()) {
    const d = decided.get(r.agentId) ?? 0;
    r.rate = d ? r.confirmed / d : null;
    r.receivedRate = r.received ? r.receivedConfirmed / r.received : null;
  }
  return [...rows.values()].sort((a, b) => (b.receivedRate ?? -1) - (a.receivedRate ?? -1) || (b.rate ?? -1) - (a.rate ?? -1));
}
