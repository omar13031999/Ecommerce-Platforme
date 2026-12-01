// LIVE checks against the owner's E-com Delivery account. Creates NOTHING: only reads, plus one
// creation refused on purpose by the server (invalid commune). Run with ECOM_KEY / ECOM_TOKEN set:
// ECOM_KEY=… ECOM_TOKEN=… NODE_USE_ENV_PROXY=1 npm run test:live -- tests/live/ecomdelivery.live.ts
import { expect, it } from 'vitest';
import { ecomDeliveryAdapter } from '@/lib/integrations/delivery/adapters/ecomdelivery';
import { normalizeProviderStatus, type ShipmentInput } from '@/lib/integrations/delivery/types';
import { httpJson } from '@/lib/integrations/http';

const ctx = { baseUrl: null, credentials: { api_key: process.env.ECOM_KEY ?? '', api_token: process.env.ECOM_TOKEN ?? '' }, config: {} };
const headers = { 'X-API-Key': ctx.credentials.api_key, 'X-API-Token': ctx.credentials.api_token };
const log = (...a: unknown[]) => console.log('[ecom]', ...a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))));

it.skipIf(!process.env.ECOM_KEY)('e-com delivery live (no parcel created)', async () => {
  await ecomDeliveryAdapter.testConnection!(ctx);

  const { data: list } = await httpJson<{ items: { tracking: string }[] }>({ url: 'https://ecom-dz.com/api_v2/colis', headers, query: { limit: 20 } });
  const ev = await ecomDeliveryAdapter.fetchTracking!(ctx, list.items.map((i) => i.tracking));
  const unmapped = [...new Set(ev.map((e) => e.providerStatus))].filter((s) => !ecomDeliveryAdapter.statusMap[normalizeProviderStatus(s)]);
  log('statuses', [...new Set(ev.map((e) => `${e.providerStatus} -> ${ecomDeliveryAdapter.statusMap[normalizeProviderStatus(e.providerStatus)]}`))], 'unmapped', unmapped);
  expect(ev.length).toBe(list.items.length);
  expect(unmapped).toEqual([]);
  expect(await ecomDeliveryAdapter.findShipmentByReference!(ctx, 'NO-SUCH-REF-123')).toBeNull();

  // Refused before anything is created: commune not in the wilaya (our check), and by the server itself.
  const input: ShipmentInput = {
    reference: 'LIVE-TEST', orderId: 'x', orderReference: 0, customerName: 'Test', firstName: 'Test', lastName: '',
    phone: '0555000000', wilayaCode: 16, wilayaName: 'Alger', commune: 'Commune Inexistante', address: 'x', deliveryType: 'home',
    products: [{ name: 'Test', quantity: 1, unitPrice: 1 }], productsLabel: 'Test', codAmount: 5000, deliveryFeeCharged: 0,
  };
  await expect(ecomDeliveryAdapter.createShipment!(ctx, input)).rejects.toMatchObject({ kind: 'validation' });
  const { status, data } = await httpJson<{ resultats: { ok: boolean; erreur: string }[] }>({
    url: 'https://ecom-dz.com/api_v2/colis', method: 'POST', headers,
    json: [{ nom_complet: 'Test', mobile_1: '0555000000', id_wilaya: 16, commune: 'zzz_invalide', article: 'Test', total: 5000 }],
  });
  log('server refusal', status, data.resultats[0]);
  expect(data.resultats[0]?.ok).toBe(false);

  // Spellings coming from our platform / Navex
  for (const [w, c] of [[16, 'Bab Ezzouar'], [16, 'Kouba'], [13, 'Hennaya'], [13, 'Beni Khellad'], [5, 'Oued Chaaba'], [16, 'Hydra']] as const) {
    const { data: communes } = await httpJson<{ commune: string }[]>({ url: 'https://ecom-dz.com/api_v2/communes', headers, query: { id_wilaya: w } });
    const { matchCommune } = await import('@/lib/integrations/delivery/adapters/maystro');
    log('commune', w, c, '->', matchCommune(communes.map((x, i) => ({ id: i, name: x.commune })), c)?.name ?? 'NOT FOUND');
  }
}, 120000);
