import { describe, expect, it } from 'vitest';
import { tabCounts } from '@/lib/tab-counts';
import { viewRule } from '@/lib/orders-query';

describe('tabCounts', () => {
  it('sums each (status, delivery) group into the tabs with the list rules', () => {
    const process = viewRule('process');
    const tracking = viewRule('tracking');
    const rows = [
      { status: process.status?.[0] ?? 'new', delivery_status: process.delivery?.[0] ?? 'not_submitted', n: '3' },
      { status: 'confirmed', delivery_status: tracking.notDelivery ? 'delivered' : 'not_submitted', n: 2 },
    ];
    const c = tabCounts(rows);
    expect(c).toHaveLength(4);
    expect(c[0]).toBe(3);
    expect(c[2]).toBe(tracking.notDelivery?.includes('delivered') ? 0 : 2);
  });
  it('is zero with no rows', () => expect(tabCounts([])).toEqual([0, 0, 0, 0]));
});
