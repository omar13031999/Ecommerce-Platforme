import { viewRule } from '@/lib/orders-query';

export type StatusCount = { status: string; delivery_status: string; n: number | string };

const TABS = ['process', 'confirmed', 'tracking', 'closed'] as const;

/** Sums the (status, delivery status) counts into the 4 CRM tabs, with the same rules as the lists (viewRule). */
export function tabCounts(rows: StatusCount[]): number[] {
  return TABS.map((v) => {
    const rule = viewRule(v);
    return rows.reduce((sum, r) => {
      if (rule.status && !rule.status.includes(r.status)) return sum;
      if (rule.delivery && !rule.delivery.includes(r.delivery_status)) return sum;
      if (rule.notDelivery && rule.notDelivery.includes(r.delivery_status)) return sum;
      return sum + Number(r.n);
    }, 0);
  });
}
