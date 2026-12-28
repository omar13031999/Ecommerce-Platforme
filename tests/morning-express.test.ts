import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

const state = {
  providers: [] as { id: string; name: string; code: string; config: Record<string, unknown> }[],
  orders: [] as { id: string; reference: number }[],
  filters: [] as [string, ...unknown[]][],
  leases: new Set<string>(),
};

function builder(table: string) {
  const q: Record<string, unknown> = {};
  const chain = (name: string) => (...args: unknown[]) => { if (table === 'orders') state.filters.push([name, ...args]); return q; };
  for (const m of ['select', 'eq', 'in', 'gte', 'lt', 'or', 'limit', 'not', 'update']) q[m] = chain(m);
  q.then = (resolve: (v: unknown) => void) => resolve(
    table === 'delivery_providers' ? { data: state.providers, error: null }
      : table === 'orders' ? { data: state.orders, error: null }
        : { data: [], error: null });
  return q;
}

vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({
    from: (t: string) => builder(t),
    rpc: async (_n: string, a: { p_name: string }) => {
      if (state.leases.has(a.p_name)) return { data: false };
      state.leases.add(a.p_name);
      return { data: true };
    },
  }),
}));

const submitOrders = vi.fn(async (ids: string[]) => ids.map((orderId) => ({ orderId, ok: true })));
vi.mock('@/lib/services/delivery', () => ({ submitOrders, loadProvider: vi.fn() }));

const { morningExpress } = await import('@/lib/services/parcel-ship');

// 2026-12-28 at hh:mm Algiers (UTC+1)
const at = (hh: number, mm: number) => new Date(Date.UTC(2026, 11, 28, hh - 1, mm));

describe('morningExpress', () => {
  beforeEach(() => {
    state.providers = [
      { id: 'p1', name: 'Navex', code: 'ecotrack', config: { express_wilayas: [16], auto_validate: true } },
      { id: 'p2', name: 'Other', code: 'ecotrack', config: {} },
    ];
    state.orders = [{ id: 'o1', reference: 101 }, { id: 'o2', reference: 102 }];
    state.filters = [];
    state.leases.clear();
    submitOrders.mockClear();
  });

  it('does nothing before 11:00', async () => {
    expect(await morningExpress(at(10, 59))).toEqual({});
    expect(submitOrders).not.toHaveBeenCalled();
  });

  it('at 11:00 sends today\'s confirmed Algiers orders to the express provider, once a day', async () => {
    const r = await morningExpress(at(11, 3));
    expect(submitOrders).toHaveBeenCalledWith(['o1', 'o2'], 'p1', null, 'schedule');
    expect(r).toEqual({ Navex: { express: 2, created: 2, validated: 2, failed: [] } });
    expect(state.filters).toContainEqual(['in', 'wilaya_code', [16]]);
    expect(state.filters).toContainEqual(['gte', 'confirmed_at', '2026-12-27T23:00:00.000Z']);
    expect(state.filters).toContainEqual(['lt', 'confirmed_at', '2026-12-28T10:00:00.000Z']);
    expect(await morningExpress(at(11, 8))).toEqual({});
    expect(submitOrders).toHaveBeenCalledTimes(1);
  });

  it('respects a custom time and stops 2 h after it', async () => {
    state.providers[0]!.config.express_time = '10:30';
    expect(await morningExpress(at(12, 31))).toEqual({});
    await morningExpress(at(10, 30));
    expect(submitOrders).toHaveBeenCalledTimes(1);
  });
});
