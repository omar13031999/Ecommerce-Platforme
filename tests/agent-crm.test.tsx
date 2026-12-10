import { describe, expect, it, vi } from 'vitest';
import { renderToString } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import fr from '../messages/fr.json';
import ar from '../messages/ar.json';
import { crmChoices, crmStatusClass, successRate } from '@/app/(app)/orders/crm/crm-status';
import { CONFIRMATION_STATUSES } from '@/lib/domain/statuses';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: () => {}, push: () => {} }), usePathname: () => '/orders', useSearchParams: () => new URLSearchParams() }));
vi.mock('@/lib/actions/orders', () => ({ updateOrderCustomer: vi.fn(), updateOrderItems: vi.fn(), changeConfirmationStatus: vi.fn(), postponeOrder: vi.fn(), submitToDelivery: vi.fn(), recallFromCarrier: vi.fn(), resendToDelivery: vi.fn() }));

const row = {
  id: 'o1', reference: 10123, version: 3, customer_name: 'Karim', phone: '0555 12 34 56', phone2: null, address: '', wilaya_code: 16,
  commune: '', delivery_type: 'home' as const, delivery_fee: 500, discount: 0, total_amount: 4000, confirmation_status: 'no_answer_1' as const,
  delivery_status: 'not_submitted' as const, tracking_number: null, postponed_until: null, ordered_at: '2026-12-05T09:00:00Z',
  needs_review: false, possible_duplicate_of: null, customer_blocked: false, assigned_to: 'u1',
  order_items: [{ id: 'i1', product_id: 'p1', product_name: 'Tn Gold 41', quantity: 1, unit_price: 3500 }],
};

describe('confirmer CRM helpers', () => {
  it('agents get confirm, next no-answer and closing outcomes', () => {
    expect(crmChoices('no_answer_1', false, CONFIRMATION_STATUSES)).toEqual(['confirmed', 'no_answer_2', 'unreachable', 'duplicate', 'cancelled']);
    expect(crmChoices('confirmed', false, CONFIRMATION_STATUSES)).not.toContain('confirmed');
    expect(crmChoices('new', true, CONFIRMATION_STATUSES)).not.toContain('postponed');
  });
  it('one solid colour per outcome', () => {
    expect(crmStatusClass('confirmed')).toContain('bg-green-600');
    expect(crmStatusClass('no_answer_4')).toContain('bg-orange-500');
    expect(crmStatusClass('cancelled')).toContain('bg-red-600');
  });
  it('delivery success rate', () => {
    expect(successRate({ total: 4, delivered: 3, returned: 1 })).toBe(75);
    expect(successRate({ total: 2, delivered: 0, returned: 0 })).toBeNull();
    expect(successRate(undefined)).toBeNull();
  });
});

describe('AgentCrm', () => {
  async function render(locale: 'fr' | 'ar', assigned = 'u1') {
    const { AgentCrm } = await import('@/app/(app)/orders/crm/agent-crm');
    return renderToString(
      <NextIntlClientProvider locale={locale} messages={locale === 'fr' ? fr : ar} timeZone="Africa/Algiers">
        <AgentCrm rows={[{ ...row, assigned_to: assigned }]} catalog={[{ id: 'p1', name: 'Tn Gold 41', selling_price: 3500 }]}
          wilayas={[{ code: 16, name: 'Alger' }]} communes={[{ wilaya_code: 16, name: 'Bab Ezzouar', has_stop_desk: true }]}
          history={{ '555123456': { total: 3, delivered: 2, returned: 1 } }} currentUserId="u1" isManager={false} />
      </NextIntlClientProvider>,
    );
  }
  it('renders an editable line with call, history and status pill', async () => {
    const html = await render('fr');
    expect(html).toContain('10123');
    expect(html).toContain('tel:0555123456');
    expect(html).toContain('3 commandes');
    expect(html).toMatch(/67(<!-- -->)?%/);
    expect(html).toContain('Bab Ezzouar');
    expect(html).toContain('bg-orange-500');
    expect(html).toContain('sticky'); // phones: same one-line table, name column stays while swiping
    expect(html).not.toContain('Détails'); // no arrow: every field shows directly
    expect(html).toContain('border-warning'); // address / commune missing
  });
  it('shows a red duplicate badge linking the earlier order', async () => {
    const { AgentCrm } = await import('@/app/(app)/orders/crm/agent-crm');
    const html = renderToString(
      <NextIntlClientProvider locale="ar" messages={ar} timeZone="Africa/Algiers">
        <AgentCrm rows={[{ ...row, possible_duplicate_of: 'o0' }]} catalog={[]} wilayas={[]} communes={[]} history={{}}
          duplicates={{ o0: { id: 'o0', reference: 10100, confirmation_status: 'confirmed', ordered_at: '2026-12-04T09:00:00Z', visible: true } }}
          currentUserId="u1" isManager={false} />
      </NextIntlClientProvider>,
    );
    expect(html).toContain('مكررة');
    expect(html).toContain('10100');
    expect(html).toContain('href="/orders/o0"');
    expect(html).toContain('bg-red-600');
  });
  it('is read-only for an order assigned to someone else', async () => {
    const html = await render('ar', 'u2');
    expect(html).not.toContain('<input');
    expect(html).toContain('التحقق'); // Arabic column header
  });
  it('offers "send to delivery" only on a confirmed order, with a delivery company', async () => {
    const { AgentCrm } = await import('@/app/(app)/orders/crm/agent-crm');
    const html = (status: 'confirmed' | 'no_answer_1', carriers: { id: string; name: string }[]) => renderToString(
      <NextIntlClientProvider locale="ar" messages={ar} timeZone="Africa/Algiers">
        <AgentCrm rows={[{ ...row, confirmation_status: status }]} catalog={[]} wilayas={[]} communes={[]} history={{}}
          carriers={carriers} currentUserId="u1" isManager={false} />
      </NextIntlClientProvider>,
    );
    const yalidine = [{ id: 'c1', name: 'Yalidine' }];
    expect(html('confirmed', yalidine)).toContain('إرسال للتوصيل · Yalidine');
    expect(html('no_answer_1', yalidine)).not.toContain('إرسال للتوصيل');
    expect(html('confirmed', [])).not.toContain('إرسال للتوصيل'); // no delivery.manage permission
  });
  it('offers resend / recall on a parcel still at the carrier, not once it is picked up', async () => {
    const { AgentCrm } = await import('@/app/(app)/orders/crm/agent-crm');
    const html = (delivery: 'submitted' | 'in_transit' | 'not_submitted', carriers: { id: string; name: string }[]) => renderToString(
      <NextIntlClientProvider locale="ar" messages={ar} timeZone="Africa/Algiers">
        <AgentCrm rows={[{ ...row, confirmation_status: 'confirmed', delivery_status: delivery, delivery_provider_id: 'c1', tracking_number: 'ECU123' }]}
          catalog={[]} wilayas={[]} communes={[]} history={{}} carriers={carriers} currentUserId="u1" isManager={false} />
      </NextIntlClientProvider>,
    );
    const navex = [{ id: 'c1', name: 'Navex Eulma' }];
    expect(html('submitted', navex)).toContain(ar.orders.parcelActions);
    expect(html('in_transit', navex)).not.toContain(ar.orders.parcelActions); // already picked up
    expect(html('not_submitted', navex)).not.toContain(ar.orders.parcelActions);
    expect(html('submitted', [])).not.toContain(ar.orders.parcelActions); // no delivery.manage permission
  });
});
