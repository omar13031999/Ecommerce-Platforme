import { afterEach, describe, expect, it, vi } from 'vitest';
import { ecomDeliveryAdapter, ecomStatusLabel } from '@/lib/integrations/delivery/adapters/ecomdelivery';
import type { AdapterContext, ShipmentInput } from '@/lib/integrations/delivery/types';
import { normalizeProviderStatus } from '@/lib/integrations/delivery/types';

afterEach(() => vi.unstubAllGlobals());
const ctx: AdapterContext = { baseUrl: null, credentials: { api_key: 'K', api_token: 'T' }, config: {} };
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { 'content-type': 'application/json' } });
const input: ShipmentInput = {
  reference: 'ORD10101-1', orderId: 'o', orderReference: 10101, customerName: 'Karim Benali', firstName: 'Karim', lastName: 'Benali',
  phone: '0555 12 34 56', phone2: null, wilayaCode: 16, wilayaName: 'Alger', commune: 'Bab Ezzouar', address: 'Cité 1',
  deliveryType: 'home', products: [{ name: 'Tn Gold 41', quantity: 2, unitPrice: 5000 }], productsLabel: 'Tn Gold 41 x2',
  codAmount: 10400, deliveryFeeCharged: 400, notes: 'Appeler avant',
};

describe('E-com Delivery adapter (API v2 documentation)', () => {
  it('creates a parcel with both API headers, official commune spelling, confirmed by default', async () => {
    const calls: { url: string; init?: RequestInit }[] = [];
    vi.stubGlobal('fetch', vi.fn(async (u: URL, init?: RequestInit) => {
      const url = String(u); calls.push({ url, init });
      if (url.includes('/communes')) return json([{ id: 1, id_wilaya: 16, commune: 'Bab Azzouar', livrable: true }, { id: 2, id_wilaya: 16, commune: 'Kouba', livrable: true }]);
      if (url.endsWith('/colis')) return json({ total: 1, crees: 1, echecs: 0, resultats: [{ index: 0, ok: true, tracking: 'ECBGB031', id_colis: 827841, erreur: null }] }, 201);
      return json({}, 404);
    }));
    const r = await ecomDeliveryAdapter.createShipment!(ctx, input);
    expect(r).toMatchObject({ trackingNumber: 'ECBGB031', providerShipmentId: '827841' });
    const post = calls.find((c) => c.url.endsWith('/colis'))!;
    expect(post.url).toBe('https://ecom-dz.com/api_v2/colis');
    const h = new Headers(post.init!.headers);
    expect([h.get('x-api-key'), h.get('x-api-token')]).toEqual(['K', 'T']);
    expect(JSON.parse(String(post.init!.body))).toEqual([{
      nom_complet: 'Karim Benali', mobile_1: '0555123456', id_wilaya: 16, article: 'Tn Gold 41 x2', quantite: 2, total: 10400,
      stopdesk: 0, id_externe: 'ORD10101-1', confirmee: 1, adresse: 'Cité 1', note_fournisseur: 'Appeler avant', commune: 'Bab Azzouar',
    }]);
  });

  it('stock account: sends the linked E-com article reference (ref_article)', async () => {
    let body: unknown;
    vi.stubGlobal('fetch', vi.fn(async (u: URL, init?: RequestInit) => {
      const url = String(u);
      if (url.includes('/communes')) return json([{ id: 1, id_wilaya: 16, commune: 'Bab Ezzouar', livrable: true }]);
      body = JSON.parse(String(init!.body));
      return json({ resultats: [{ index: 0, ok: true, tracking: 'ECPED1', id_colis: 1, erreur: null }] }, 201);
    }));
    await ecomDeliveryAdapter.createShipment!(ctx, { ...input, products: [{ name: 'Pedal D\'exercice', quantity: 1, unitPrice: 8600, externalId: 'Ped01' }] });
    expect((body as Record<string, unknown>[])[0]).toMatchObject({ ref_article: 'Ped01', quantite: 1 });
    // no link -> no ref_article; E-com's refusal says what to do
    vi.stubGlobal('fetch', vi.fn(async (u: URL) => (String(u).includes('/communes')
      ? json([{ id: 1, id_wilaya: 16, commune: 'Bab Ezzouar', livrable: true }])
      : json({ resultats: [{ index: 0, ok: false, tracking: null, code: 'validation', erreur: 'ref_article requis (fournisseur stock)' }] }, 201))));
    await expect(ecomDeliveryAdapter.createShipment!(ctx, input)).rejects.toMatchObject({ kind: 'validation', message: expect.stringContaining('Produits → Lier') });
  });

  it('reports a refused line (HTTP 201 with ok:false) as a validation error, nothing retried', async () => {
    vi.stubGlobal('fetch', vi.fn(async (u: URL) => (String(u).includes('/communes')
      ? json([{ id: 2, id_wilaya: 16, commune: 'Bab Ezzouar', livrable: true }])
      : json({ resultats: [{ index: 0, ok: false, tracking: null, code: 'total_insuffisant', details: { total_minimum: 400 }, erreur: 'total minimum 400 DA' }] }, 201))));
    await expect(ecomDeliveryAdapter.createShipment!(ctx, { ...input, codAmount: 0 })).rejects.toMatchObject({ kind: 'validation', message: expect.stringContaining('total_insuffisant') });
  });

  it('stop desk: picks the office of the commune, refuses clearly when ambiguous', async () => {
    const offices = [{ id: 1, id_wilaya: 16, nom_bureau: 'Alger - Draria', code_stopdesk: '16L', commune: 'Draria' }, { id: 2, id_wilaya: 16, nom_bureau: 'Alger - Hussein Dey', code_stopdesk: '16K', commune: 'Hussein Dey' }];
    const bodies: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (u: URL, init?: RequestInit) => {
      if (String(u).includes('/stopdesks')) return json(offices);
      bodies.push(String(init?.body));
      return json({ resultats: [{ ok: true, tracking: 'EC1', id_colis: 1, erreur: null }] }, 201);
    }));
    await ecomDeliveryAdapter.createShipment!(ctx, { ...input, deliveryType: 'stopdesk', commune: 'Hussein-Dey' });
    expect(JSON.parse(bodies[0]!)[0]).toMatchObject({ stopdesk: 1, code_stopdesk: '16K' });
    expect(JSON.parse(bodies[0]!)[0].commune).toBeUndefined();
    await expect(ecomDeliveryAdapter.createShipment!(ctx, { ...input, deliveryType: 'stopdesk', commune: 'Kouba' })).rejects.toMatchObject({ kind: 'validation', message: expect.stringContaining('16L') });
  });

  it('reads statuses in batches and maps situations / logistic states', async () => {
    const f = vi.fn(async (_u: URL, init?: RequestInit) => {
      const { trackings } = JSON.parse(String(init?.body));
      return json({ trackings: trackings.map((t: string) => ({ tracking: t, trouve: true, situation: 'Livrée', id_situation: 7, etat_logistique: 'Récupérer', id_etat_logistique: 8, date_action: '2026-06-10 16:45:00+01:00' })) });
    });
    vi.stubGlobal('fetch', f);
    const ev = await ecomDeliveryAdapter.fetchTracking!(ctx, Array.from({ length: 150 }, (_, i) => `EC${i}`));
    expect(f).toHaveBeenCalledTimes(2);
    expect(ev[0]).toMatchObject({ providerStatus: 'Livrée', occurredAt: '2026-06-10T16:45:00+01:00' });
    const map = (s: string) => ecomDeliveryAdapter.statusMap[normalizeProviderStatus(s)];
    expect(map(ecomStatusLabel({ situation: 'EnCours', id_situation: 1, etat_logistique: 'Sortir en livraison' }))).toBe('out_for_delivery');
    expect(map(ecomStatusLabel({ situation: 'EnCours', id_situation: 1, etat_logistique: 'En Traitement' }))).toBe('processing');
    expect(map(ecomStatusLabel({ situation: 'Ne Réponde pas #2', id_situation: 3, etat_logistique: 'En livraison' }))).toBe('failed_delivery');
    expect(map(ecomStatusLabel({ situation: 'Annuler', id_situation: 5, etat_logistique: 'Retour Fournisseur' }))).toBe('returned');
    expect(map(ecomStatusLabel({ situation: 'Encaisser', id_situation: 14, etat_logistique: 'Récupérer' }))).toBe('delivered');
  });

  it('recall = DELETE while in preparation; 409 becomes a clear refusal', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json({ tracking: 'EC1', ok: true })));
    await ecomDeliveryAdapter.cancelShipment!(ctx, { trackingNumber: 'EC1', providerShipmentId: null });
    vi.stubGlobal('fetch', vi.fn(async () => json({ error: { code: 'non_supprimable', message: 'non supprimable' } }, 409)));
    await expect(ecomDeliveryAdapter.cancelShipment!(ctx, { trackingNumber: 'EC1', providerShipmentId: null })).rejects.toMatchObject({ kind: 'validation' });
  });

  it('finds a parcel by our reference and treats webhooks as a trigger', async () => {
    vi.stubGlobal('fetch', vi.fn(async (_u: URL, init?: RequestInit) => {
      const b = JSON.parse(String(init?.body));
      return b.id_externes
        ? json({ trackings: [], id_externes: [{ id_externe: 'ORD1-1', trouve: true, colis: [{ tracking: 'EC9', id_externe: 'ORD1-1' }] }] })
        : json({ trackings: [{ tracking: 'EC9', trouve: true, situation: 'EnCours', id_situation: 1, etat_logistique: 'Au Bureau', id_etat_logistique: 3, date_action: null }] });
    }));
    expect((await ecomDeliveryAdapter.findShipmentByReference!(ctx, 'ORD1-1'))?.trackingNumber).toBe('EC9');
    const w = await ecomDeliveryAdapter.handleWebhook!(ctx, { method: 'POST', headers: {}, query: {}, rawBody: JSON.stringify({ tracking: 'EC9', situation: 'Livrée' }) });
    expect(w).toMatchObject({ kind: 'events', events: [{ trackingNumber: 'EC9', providerStatus: 'Au Bureau' }] });
  });
});
