import { describe, expect, it } from 'vitest';
import { needsUpsert } from '@/lib/integrations/google-sheets/skip-finished';
import { stockChanges } from '@/lib/services/stock-diff';

describe('sheet import skips finished orders', () => {
  it('sends new rows and orders the sheet may still update', () => {
    expect(needsUpsert(undefined)).toBe(true);
    expect(needsUpsert({ confirmation_status: 'new', delivery_status: 'not_submitted' })).toBe(true);
    expect(needsUpsert({ confirmation_status: 'no_answer_3', delivery_status: 'not_submitted' })).toBe(true);
    expect(needsUpsert({ confirmation_status: 'unreachable', delivery_status: 'not_submitted' })).toBe(true);
  });
  it('skips confirmed, cancelled or shipped orders', () => {
    expect(needsUpsert({ confirmation_status: 'confirmed', delivery_status: 'not_submitted' })).toBe(false);
    expect(needsUpsert({ confirmation_status: 'cancelled', delivery_status: 'not_submitted' })).toBe(false);
    expect(needsUpsert({ confirmation_status: 'new', delivery_status: 'submitted' })).toBe(false);
  });
});

describe('carrier stock mirror writes only changes', () => {
  const a = { product_id: 'a', physical: 5, reserved: 1, available: 4 };
  const b = { product_id: 'b', physical: 2, reserved: 0, available: 2 };
  it('writes nothing when nothing changed', () => {
    expect(stockChanges([a, b], [a, b])).toEqual({ changed: [], removed: [] });
  });
  it('writes changed and new rows, removes unlisted products', () => {
    const a2 = { ...a, available: 3 };
    const c = { product_id: 'c', physical: 1, reserved: 0, available: 1 };
    expect(stockChanges([a2, c], [a, b])).toEqual({ changed: [a2, c], removed: ['b'] });
  });
  it('compares numeric strings from the database as numbers', () => {
    expect(stockChanges([a], [{ product_id: 'a', physical: '5', reserved: '1', available: '4' } as never]).changed).toEqual([]);
  });
});
