import { describe, expect, it } from 'vitest';
import { agentGaps, sleepingOrders, stuckStatuses, type OpenOrder } from '@/lib/gaps';

const NOW = Date.parse('2026-12-10T12:00:00Z');
const ago = (h: number) => new Date(NOW - h * 3600_000).toISOString();
const order = (o: Partial<OpenOrder>): OpenOrder => ({
  id: Math.random().toString(36), reference: 1, customer_name: 'X', confirmation_status: 'new', assigned_to: 'a',
  updated_at: ago(0), postponed_until: null, ordered_at: ago(48), ...o,
});

describe('gaps report', () => {
  it('sleeping orders: idle for N hours, oldest first; postponed only after the call-back time', () => {
    const open = [
      order({ id: 'fresh', updated_at: ago(1) }),
      order({ id: 'old', updated_at: ago(30), confirmation_status: 'no_answer_2' }),
      order({ id: 'mid', updated_at: ago(5) }),
      order({ id: 'later', confirmation_status: 'postponed', updated_at: ago(20), postponed_until: ago(-2) }),
      order({ id: 'due', confirmation_status: 'postponed', updated_at: ago(20), postponed_until: ago(4) }),
      order({ id: 'done', confirmation_status: 'confirmed', updated_at: ago(50) }),
    ];
    expect(sleepingOrders(open, 3, NOW).map((o) => o.id)).toEqual(['old', 'mid', 'due']);
  });

  it('statuses where orders pile up, biggest pile first', () => {
    const open = [order({ confirmation_status: 'no_answer_3', updated_at: ago(10) }), order({ confirmation_status: 'no_answer_3', updated_at: ago(1) }), order({ updated_at: ago(2) })];
    const piles = stuckStatuses(open, 3, NOW);
    expect(piles[0]).toMatchObject({ status: 'no_answer_3', count: 2, sleeping: 1 });
    expect(piles[0]!.medianIdleMs).toBe(5.5 * 3600_000);
    expect(piles[1]).toMatchObject({ status: 'new', count: 1, sleeping: 0 });
  });

  it('per confirmer: overall rate vs orders rescued after a transfer', () => {
    const period = [
      { assigned_to: 'a', confirmation_status: 'confirmed' as const },
      { assigned_to: 'a', confirmation_status: 'cancelled' as const },
      { assigned_to: 'a', confirmation_status: 'new' as const },
      { assigned_to: 'b', confirmation_status: 'confirmed' as const },
    ];
    const transfers = [
      { order_id: 'o1', from_agent_id: 'a', to_agent_id: 'b' },
      { order_id: 'o2', from_agent_id: 'a', to_agent_id: 'b' },
      { order_id: 'o3', from_agent_id: 'b', to_agent_id: 'c' },
      { order_id: 'o3', from_agent_id: 'c', to_agent_id: 'a' }, // only the last transfer counts for the receiver
    ];
    const outcomes = [
      { id: 'o1', assigned_to: 'b', confirmation_status: 'confirmed' as const },
      { id: 'o2', assigned_to: 'b', confirmation_status: 'no_answer_1' as const },
      { id: 'o3', assigned_to: 'a', confirmation_status: 'confirmed' as const },
    ];
    const rows = Object.fromEntries(agentGaps(period, transfers, outcomes, [{ assigned_to: 'a' }]).map((r) => [r.agentId, r]));
    expect(rows.a).toMatchObject({ total: 3, confirmed: 1, open: 1, rate: 0.5, received: 1, receivedConfirmed: 1, passedOn: 2, sleeping: 1 });
    expect(rows.b).toMatchObject({ received: 2, receivedConfirmed: 1, receivedRate: 0.5, passedOn: 1, rate: 1 });
    expect(rows.c).toMatchObject({ received: 0, receivedRate: null, passedOn: 1 });
  });
});
