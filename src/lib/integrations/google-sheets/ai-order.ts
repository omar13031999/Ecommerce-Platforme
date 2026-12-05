import { reviewReason, type ExternalOrder } from './mapping';
import { resolveWilaya, placeKey, WILAYAS } from '@/lib/domain/wilayas';

/** Shape returned by the AI extractor (kept here, free of server-only imports, so it can be unit-tested). */
export type AiRow = {
  customer_name: string | null; phone: string | null; phone2: string | null; wilaya_code: number | null; wilaya_name?: string | null;
  commune: string | null; address: string | null; delivery_type: 'home' | 'stopdesk';
  products: { name: string; sku: string | null; quantity: number; unit_price: number | null }[];
  total_amount: number | null; delivery_fee: number | null; notes: string | null;
  missing: string[];
};

const digits = (s: string | null) => (s ?? '').replace(/\D/g, '').replace(/^(00213|213)(?=\d{9}$)/, '0');
const validPhone = (p: string) => /^0[5-7]\d{8}$|^0[2-4]\d{7,8}$/.test(p);
/** Above this a "delivery fee" is really a product price (home delivery tops out around 2 000 DA). */
export const MAX_DELIVERY_FEE = 3000;
const round2 = (n: number) => Math.round(n * 100) / 100;

/** Header of the sheet's own wilaya column ("Wilaya", "الولاية", "State"), not "State de livraison". */
const isWilayaHeader = (h: string) => /^\s*(wilaya|ولاية|الولاية|state|province|région|region)\s*$/i.test(h);

/**
 * Wilaya, most reliable source first: the row's own wilaya cell read by name or number,
 * then the wilaya name the AI copied from the row, then the AI's code (often wrong for names).
 */
export function pickWilaya(ai: Pick<AiRow, 'wilaya_code' | 'wilaya_name'>, cells: Record<string, string>): number | null {
  for (const [h, v] of Object.entries(cells)) {
    if (!isWilayaHeader(h)) continue;
    const w = resolveWilaya(v);
    if (w) return w;
  }
  const byName = resolveWilaya(ai.wilaya_name);
  if (byName) return byName;
  return ai.wilaya_code && ai.wilaya_code >= 1 && ai.wilaya_code <= 58 ? ai.wilaya_code : null;
}

/** A commune spelled exactly like another wilaya ("10" + "Tindouf") means the wilaya is probably wrong. */
function communeNamesOtherWilaya(commune: string | null, wilaya: number): boolean {
  const k = placeKey(commune ?? '');
  if (!k) return false;
  const w = WILAYAS.find(([, ...names]) => names.some((n) => placeKey(n) === k));
  return Boolean(w && w[0] !== wilaya);
}

/** Raw row as "header: value | …" so confirmers always see what the sheet said. */
export function rawRowText(cells: Record<string, string>): string {
  return Object.entries(cells).filter(([, v]) => String(v ?? '').trim()).map(([k, v]) => `${k}: ${String(v).trim()}`).join(' | ');
}

/** Turns one AI-extracted row into an order for upsert_external_order, flagging anything uncertain. */
export function aiRowToOrder(ai: AiRow, externalId: string, rowNumber: number, cells: Record<string, string>, orderedAt: string | null): ExternalOrder {
  const missing = new Set<string>();
  const phone = digits(ai.phone);
  const phone2 = digits(ai.phone2);
  if (!ai.customer_name?.trim()) missing.add('customer_name');
  if (!validPhone(phone)) missing.add('phone');
  const wilaya = pickWilaya(ai, cells);
  if (!wilaya) missing.add('wilaya');
  if (!ai.commune?.trim()) missing.add('commune');
  else if (wilaya && communeNamesOtherWilaya(ai.commune, wilaya)) missing.add('wilaya_commune');
  const items = ai.products
    .filter((p) => p.name?.trim() || p.sku?.trim())
    .map((p) => ({
      product_name: (p.name || p.sku || '').trim(), sku: p.sku?.trim() || null,
      quantity: Math.max(1, Math.round(p.quantity || 1)), unit_price: Math.max(0, Math.round((p.unit_price ?? 0) * 100) / 100),
    }));
  if (!items.length) missing.add('product_name');
  let fee = ai.delivery_fee != null && ai.delivery_fee >= 0 ? ai.delivery_fee : null;
  const total = ai.total_amount && ai.total_amount > 0 ? ai.total_amount : null;
  const only = items.length === 1 ? items[0]! : null;
  if (fee != null && fee > MAX_DELIVERY_FEE) {
    if (only && only.quantity === 1 && only.unit_price > 0 && only.unit_price <= MAX_DELIVERY_FEE) {
      // Product price and delivery fee swapped in the sheet ("790" price, "8600" delivery).
      [only.unit_price, fee] = [fee, only.unit_price];
    } else {
      fee = null;
      missing.add('delivery_fee');
    }
  }
  const lines = () => items.reduce((s, i) => s + i.quantity * i.unit_price, 0);
  if (only && total && only.unit_price === 0) {
    // No unit price but a known total: derive it from the total.
    only.unit_price = Math.max(0, round2((total - (fee ?? 0)) / only.quantity));
  } else if (total && fee && total > fee && Math.abs(lines() - total) < 1) {
    // The product prices add up to the total to collect, delivery included: take the delivery back out.
    const k = (total - fee) / total;
    for (const i of items) i.unit_price = round2(i.unit_price * k);
  }
  if (items.some((i) => i.unit_price === 0)) missing.add('product_price');
  for (const m of ai.missing) if (m === 'address' && ai.delivery_type === 'home') missing.add('address');

  const needsReview = missing.size > 0;
  return {
    external_id: externalId,
    customer_name: ai.customer_name?.trim() ?? '',
    phone: validPhone(phone) ? phone : (ai.phone ?? '').trim(),
    phone2: phone2 && phone2 !== phone ? phone2 : null,
    wilaya: wilaya ? String(wilaya) : null,
    commune: ai.commune?.trim() || null,
    address: ai.address?.trim() || null,
    customer_notes: ai.notes?.trim() || null,
    delivery_fee: fee,
    total_amount: ai.total_amount,
    ordered_at: orderedAt,
    delivery_type: ai.delivery_type,
    items,
    row_numbers: [rowNumber],
    needs_review: needsReview,
    review_reason: needsReview ? `Extraction IA — ${reviewReason(missing)} — ligne d'origine : ${rawRowText(cells)}`.slice(0, 1000) : null,
  };
}
