import 'server-only';
import { randomUUID } from 'node:crypto';
import { createAdminClient } from '@/lib/supabase/admin';
import { ProviderError } from '@/lib/integrations/http';
import { loadProvider } from './delivery';

/**
 * "Expédier" for parcels created without automatic validation (Navex / ECOTRACK with
 * {"auto_validate": false}: they wait in "Prêt à expédier" so the owner can check them).
 * - by hand: selected orders (orders table, order page);
 * - automatically: every day at the provider's auto_ship_time (default 19:00 Algiers) for
 *   whatever was not shipped yet — {"auto_ship_time": "off"} disables it.
 * A shipped parcel is marked locally (provider_status = SHIPPED_MARK) until polling brings
 * the carrier's real status.
 */
export const SHIPPED_MARK = 'expedie_depuis_plateforme';
const WAITING = ['prete_a_expedier', 'prete_a_preparer'];
const ALGIERS_MS = 3600_000;

type Pending = { id: string; order_id: string; provider_id: string; tracking_number: string; provider_status: string | null; orders: { reference: number } | null };
export type ShipResult = { orderId: string; reference: number | null; ok: boolean; error?: string };

async function pendingParcels(filter: { orderIds?: string[]; providerId?: string }): Promise<Pending[]> {
  const db = createAdminClient();
  let q = db.from('delivery_shipments')
    .select('id, order_id, provider_id, tracking_number, provider_status, orders!inner(reference, delivery_status)')
    .eq('is_active', true).eq('status', 'submitted').not('tracking_number', 'is', null)
    .eq('orders.delivery_status', 'submitted')
    .limit(500);
  if (filter.orderIds) q = q.in('order_id', filter.orderIds);
  if (filter.providerId) q = q.eq('provider_id', filter.providerId);
  const { data, error } = await q;
  if (error) throw error;
  return ((data ?? []) as unknown as Pending[]).filter((s) => !s.provider_status || WAITING.includes(s.provider_status.toLowerCase()));
}

async function shipList(list: Pending[]): Promise<ShipResult[]> {
  const db = createAdminClient();
  const results: ShipResult[] = [];
  const byProvider = new Map<string, Pending[]>();
  for (const s of list) byProvider.set(s.provider_id, [...(byProvider.get(s.provider_id) ?? []), s]);
  for (const [providerId, items] of byProvider) {
    const { adapter, ctx } = await loadProvider(providerId);
    for (const s of items) {
      const reference = s.orders?.reference ?? null;
      if (!adapter.shipShipment) { results.push({ orderId: s.order_id, reference, ok: false, error: 'not_supported' }); continue; }
      try {
        await adapter.shipShipment(ctx, { trackingNumber: s.tracking_number });
        await db.from('delivery_shipments').update({ provider_status: SHIPPED_MARK }).eq('id', s.id);
        results.push({ orderId: s.order_id, reference, ok: true });
      } catch (e) {
        results.push({ orderId: s.order_id, reference, ok: false, error: e instanceof ProviderError ? e.message : (e as Error).message.slice(0, 200) });
      }
    }
  }
  return results;
}

/** Ships the selected orders' parcels that are still waiting in "Prêt à expédier". */
export async function shipParcels(orderIds: string[]) {
  const pending = await pendingParcels({ orderIds });
  const results = await shipList(pending);
  return { results, notWaiting: orderIds.length - pending.length };
}

/** The daily automatic "Expédier" (cron, every 5 minutes; once per provider and day after its time). */
export async function autoShipDaily(now = new Date()) {
  const db = createAdminClient();
  const local = new Date(now.getTime() + ALGIERS_MS);
  const day = local.toISOString().slice(0, 10);
  const minutes = local.getUTCHours() * 60 + local.getUTCMinutes();
  const { data: providers } = await db.from('delivery_providers').select('id, name, code, config').eq('is_active', true);
  const done: Record<string, unknown> = {};
  for (const p of providers ?? []) {
    const cfg = (p.config ?? {}) as { auto_validate?: boolean; auto_ship_time?: string };
    if (p.code !== 'ecotrack' || cfg.auto_validate !== false) continue; // only parcels left "Prêt à expédier"
    const time = cfg.auto_ship_time ?? '19:00';
    const m = /^(\d{1,2}):(\d{2})$/.exec(time);
    if (time === 'off' || !m) continue;
    const at = Number(m[1]) * 60 + Number(m[2]);
    if (minutes < at || minutes > at + 120) continue; // up to 2 h late if the scheduler missed the time
    const { data: mine } = await db.rpc('acquire_job_lease', { p_name: `auto_ship:${p.id}:${day}`, p_holder: randomUUID(), p_ttl_seconds: 6 * 3600 });
    if (!mine) continue;
    const results = await shipList(await pendingParcels({ providerId: p.id }));
    done[p.name] = { shipped: results.filter((r) => r.ok).length, failed: results.filter((r) => !r.ok).map((r) => `#${r.reference}: ${r.error}`) };
  }
  return done;
}
