import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { renderToString } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import ar from '../messages/ar.json';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: () => {}, push: () => {} }), usePathname: () => '/team', useSearchParams: () => new URLSearchParams() }));
vi.mock('@/lib/actions/team', () => ({ createStaffMember: vi.fn(), resetStaffPassword: vi.fn(), updateStaffMember: vi.fn(), setAgentProducts: vi.fn() }));

const products = [{ id: 'p1', name: 'Tn Gold 41' }, { id: 'p2', name: 'Montre X' }];

async function render(value: string[]) {
  const { ProductPicker } = await import('@/app/(app)/team/team-client');
  return renderToString(
    <NextIntlClientProvider locale="ar" messages={ar}>
      <ProductPicker products={products} value={value} onChange={() => {}} />
    </NextIntlClientProvider>,
  );
}

describe('confirmer products', () => {
  it('defaults to all products (no list shown)', async () => {
    const html = await render([]);
    expect(html).toContain('كل المنتجات');
    expect(html).not.toContain('Tn Gold 41');
  });

  it('shows the product list with the chosen ones ticked', async () => {
    const html = await render(['p2']);
    expect(html).toContain('Tn Gold 41');
    expect(html).toContain('Montre X');
    expect(html).toMatch(/checked=""[^>]*>[^<]*<!-- -->Montre X|checked[^>]*\/?>Montre X/);
  });

  it('assignment keeps product orders for the dedicated confirmers, with a fallback', () => {
    const sql = readFileSync('supabase/migrations/20261209000031_agent_products.sql', 'utf8');
    expect(sql).toMatch(/assigned_product_ids && coalesce\(items\.ids/);
    expect(sql).toMatch(/c\.eligible or not exists \(select 1 from candidates e where e\.eligible\)/);
    expect(sql).toMatch(/deferrable initially deferred/);
    expect(sql).toMatch(/has_permission\('team\.manage'\)/);
  });
});
