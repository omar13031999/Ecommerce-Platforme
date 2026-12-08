import { describe, expect, it, vi } from 'vitest';
import { renderToString } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import ar from '../messages/ar.json';
import fr from '../messages/fr.json';
import { CANCEL_REASON_PRESETS, isValidCancelReason, lastCancelReason } from '@/lib/domain/cancel-reason';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: () => {}, push: () => {} }), usePathname: () => '/orders', useSearchParams: () => new URLSearchParams() }));
vi.mock('@/lib/actions/orders', () => ({ updateOrderCustomer: vi.fn(), updateOrderItems: vi.fn(), changeConfirmationStatus: vi.fn(), postponeOrder: vi.fn(), submitToDelivery: vi.fn() }));

describe('cancellation reason', () => {
  it('is required: empty or too short is refused', () => {
    expect(isValidCancelReason(undefined)).toBe(false);
    expect(isValidCancelReason('   ')).toBe(false);
    expect(isValidCancelReason('ok')).toBe(false);
    expect(isValidCancelReason('غيّر رأيه')).toBe(true);
  });
  it('the latest cancellation note is the reason', () => {
    const ev = (new_value: string, note: string | null, created_at: string) => ({ event_type: 'status_change', new_value, note, created_at });
    expect(lastCancelReason([])).toBeNull();
    expect(lastCancelReason([ev('confirmed', 'x', '2026-12-01T10:00:00Z')])).toBeNull();
    expect(lastCancelReason([
      ev('cancelled', 'السعر مرتفع', '2026-12-01T10:00:00Z'),
      ev('new', null, '2026-12-02T10:00:00Z'),
      ev('cancelled', ' اشترى من مكان آخر ', '2026-12-03T10:00:00Z'),
    ])).toBe('اشترى من مكان آخر');
  });
  it('every preset reason and the error exist in both languages', () => {
    for (const m of [ar, fr] as unknown as { cancelReason: Record<string, string>; errors: Record<string, string> }[]) {
      for (const k of CANCEL_REASON_PRESETS) expect(m.cancelReason[`preset_${k}`]).toBeTruthy();
      expect(m.errors.cancel_reason_required).toBeTruthy();
    }
  });
  it('the CRM shows the reason under a cancelled order', async () => {
    const { AgentCrm } = await import('@/app/(app)/orders/crm/agent-crm');
    const row = {
      id: 'o1', reference: 10123, version: 3, customer_name: 'Karim', phone: '0555 12 34 56', phone2: null, address: 'x', wilaya_code: 16,
      commune: 'Alger', delivery_type: 'home' as const, delivery_fee: 0, discount: 0, total_amount: 4000, confirmation_status: 'cancelled' as const,
      delivery_status: 'not_submitted' as const, tracking_number: null, postponed_until: null, ordered_at: '2026-12-05T09:00:00Z',
      needs_review: false, possible_duplicate_of: null, customer_blocked: false, assigned_to: 'u1', cancel_reason: 'السعر مرتفع',
      order_items: [{ id: 'i1', product_id: 'p1', product_name: 'Tn Gold 41', quantity: 1, unit_price: 4000 }],
    };
    const html = renderToString(
      <NextIntlClientProvider locale="ar" messages={ar} timeZone="Africa/Algiers">
        <AgentCrm rows={[row]} catalog={[]} wilayas={[]} communes={[]} history={{}} currentUserId="u1" isManager={false} />
      </NextIntlClientProvider>,
    );
    expect(html).toContain('سبب الإلغاء');
    expect(html).toContain('السعر مرتفع');
  });
});
