import type { AdapterContext, CreateShipmentResult, DeliveryAdapter, ShipmentInput, TrackingEvent } from '../types';
import { baseValidation } from '../types';
import { httpJson, ProviderError } from '@/lib/integrations/http';
import type { DeliveryStatus } from '@/lib/domain/statuses';
import { matchCommune } from './maystro';

/**
 * E-com Delivery (ecom-dz.com) — implemented from the official "E-com Delivery API v2"
 * documentation (account page → API), verified live (read-only) on the owner's account.
 *  - Auth: headers X-API-Key (KEY) + X-API-Token (Token). 50 req/min, 2 000/h.
 *  - GET  /test                      account flags { stock, colis_0da }
 *  - GET  /communes?id_wilaya=       official commune spelling (+ livrable)
 *  - GET  /stopdesks?id_wilaya=      offices (code_stopdesk, commune)
 *  - POST /colis  [ {…} ]            batch create, per-line { ok, tracking, erreur } (HTTP 201 even on a failed line)
 *  - POST /colis/statuts             statuses by trackings / id_externes (≤ 100)
 *  - DELETE /colis/{tracking}        only while "En Préparation" (409 otherwise)
 *  - Webhook: POST with { tracking, situation, … } — used only as a trigger, the status is re-read.
 * Config (optional): { "confirmee": true } — parcels are created already confirmed ("En Traitement",
 * like the panel's "Prêt à expédier"); false keeps them "En Préparation" (editable/deletable).
 */

const DEFAULT_BASE = 'https://ecom-dz.com/api_v2';
type EcomConfig = { confirmee?: boolean };
type Commune = { id: number; id_wilaya: number; commune: string; livrable?: boolean };
type Stopdesk = { id: number; id_wilaya: number; nom_bureau: string; code_stopdesk: string; commune: string | null };
type Statut = {
  tracking: string; id_externe: string | null; trouve: boolean; situation: string | null; id_situation: number | null;
  etat_logistique: string | null; id_etat_logistique: number | null; date_action: string | null;
};

const cfg = (ctx: AdapterContext) => (ctx.config ?? {}) as EcomConfig;
const base = (ctx: AdapterContext) => (ctx.baseUrl?.trim() || DEFAULT_BASE).replace(/\/+$/, '');
const cut = (s: string | null | undefined, n: number) => (s ?? '').trim().slice(0, n);
const digits = (s: string) => {
  const d = s.replace(/\D/g, '').replace(/^(00213|213)(?=\d{9}$)/, '0');
  return /^\d{9}$/.test(d) ? `0${d}` : d;
};
const key = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9ء-ي]/g, '');

function auth(ctx: AdapterContext) {
  const k = ctx.credentials.api_key?.trim();
  const t = ctx.credentials.api_token?.trim();
  if (!k || !t) throw new ProviderError('auth', 'missing_api_key_or_token');
  return { 'X-API-Key': k, 'X-API-Token': t };
}

function errorMessage(body: unknown, fallback: string): string {
  const e = (body as { error?: { code?: string; message?: string; details?: unknown } } | null)?.error;
  if (!e) return fallback;
  const details = Array.isArray(e.details)
    ? (e.details as { champ?: string; raison?: string }[]).map((d) => `${d.champ}: ${d.raison}`).join(' | ')
    : e.details ? JSON.stringify(e.details) : '';
  return `${e.code ?? ''} ${e.message ?? ''} ${details}`.trim().slice(0, 500) || fallback;
}

async function call<T>(ctx: AdapterContext, method: 'GET' | 'POST' | 'DELETE', path: string, opts: { query?: Record<string, string | number>; json?: unknown } = {}): Promise<T> {
  try {
    return (await httpJson<T>({ url: `${base(ctx)}${path}`, method, headers: auth(ctx), query: opts.query, json: opts.json, timeoutMs: 30000 })).data;
  } catch (e) {
    if (e instanceof ProviderError && e.kind !== 'ambiguous') throw new ProviderError(e.kind, errorMessage(e.body, e.message), e.status, e.body);
    throw e;
  }
}

/** Order status shown by E-com: the "situation", or the logistic state while the situation is generic. */
const SPECIFIC_SITUATIONS = new Set([2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 14, 15, 23, 24]);
export function ecomStatusLabel(s: Pick<Statut, 'situation' | 'id_situation' | 'etat_logistique'>): string {
  // A cancelled parcel back at the sender is a return, not a pending failure.
  if ((s.id_situation === 5 || s.id_situation === 6) && /retour fournisseur|retour stock/i.test(s.etat_logistique ?? '')) return s.etat_logistique!;
  if (s.id_situation && SPECIFIC_SITUATIONS.has(s.id_situation) && s.situation) return s.situation;
  return s.etat_logistique || s.situation || 'unknown';
}

const STATUS_MAP: Record<string, DeliveryStatus> = {
  // logistic states
  'en preparation': 'submitted',
  'en traitement': 'processing',
  'au bureau': 'in_transit',
  dispatcher: 'in_transit',
  'sortir en livraison': 'out_for_delivery',
  'en livraison': 'out_for_delivery',
  recuperer: 'delivered',
  'retour fournisseur': 'returned',
  'retour stock': 'returned',
  supprimee: 'cancelled',
  // situations
  livree: 'delivered',
  encaisser: 'delivered',
  recouvert: 'delivered',
  'ne reponde pas #1': 'failed_delivery',
  'ne reponde pas #2': 'failed_delivery',
  'ne reponde pas #3': 'failed_delivery',
  annuler: 'failed_delivery',
  'annuler x3': 'failed_delivery',
  'en attente du client': 'failed_delivery',
  reporte: 'failed_delivery',
  'reporte commune erronee': 'failed_delivery',
  'reporte wilaya erronee': 'failed_delivery',
  'retour de dispatche': 'failed_delivery',
  'retour navette': 'failed_delivery',
};

async function statuts(ctx: AdapterContext, body: { trackings?: string[]; id_externes?: string[] }) {
  return call<{ trackings?: Statut[]; id_externes?: { id_externe: string; trouve: boolean; colis?: (Statut & { total?: number })[] }[] }>(ctx, 'POST', '/colis/statuts', { json: body });
}

function toEvent(s: Statut): TrackingEvent {
  const label = ecomStatusLabel(s);
  return {
    trackingNumber: s.tracking,
    providerStatus: label,
    occurredAt: s.date_action ? s.date_action.replace(' ', 'T') : null,
    eventId: `${s.tracking}:${s.id_situation ?? ''}:${s.id_etat_logistique ?? ''}:${s.date_action ?? ''}`,
    reason: s.situation && s.situation !== label ? s.situation : null,
    raw: s,
  };
}

/** Stop desk office for the order's commune; the only office of the wilaya; else a clear refusal. */
async function pickStopdesk(ctx: AdapterContext, wilaya: number, commune: string): Promise<Stopdesk> {
  const list = await call<Stopdesk[]>(ctx, 'GET', '/stopdesks', { query: { id_wilaya: wilaya } });
  const k = key(commune);
  const hit = list.find((s) => key(s.commune ?? '') === k) ?? list.find((s) => key(s.nom_bureau).includes(k) && k.length >= 4);
  if (hit) return hit;
  if (list.length === 1) return list[0]!;
  if (!list.length) throw new ProviderError('validation', `stopdesk non desservi dans la wilaya ${wilaya}`);
  throw new ProviderError('validation', `stopdesk_ambigu: aucun bureau E-com pour la commune « ${commune} ». Mettez la commune du bureau voulu : ${list.map((s) => `${s.commune ?? s.nom_bureau} (${s.code_stopdesk})`).join(', ')}`.slice(0, 500));
}

export const ecomDeliveryAdapter: DeliveryAdapter = {
  code: 'ecomdelivery',
  name: 'E-com Delivery',
  docsUrl: 'https://ecom-dz.com',
  integrationLevel: 'documented',
  defaultBaseUrl: DEFAULT_BASE,
  credentialFields: [
    { key: 'api_key', labelKey: 'api_key', secret: true, required: true },
    { key: 'api_token', labelKey: 'api_token', secret: true, required: true },
  ],
  configFields: [],
  capabilities: { createShipment: true, findByReference: true, tracking: true, webhooks: true, fees: false },
  statusMap: STATUS_MAP,
  validate(input) {
    const errors = baseValidation(input);
    if (input.wilayaCode && (input.wilayaCode < 1 || input.wilayaCode > 58)) errors.push('wilaya');
    return errors;
  },

  async testConnection(ctx) {
    await call(ctx, 'GET', '/test');
  },

  async createShipment(ctx, input: ShipmentInput): Promise<CreateShipmentResult> {
    if (!input.wilayaCode || !input.commune) throw new ProviderError('validation', 'wilaya_commune_required');
    const stopdesk = input.deliveryType === 'stopdesk';
    const colis: Record<string, unknown> = {
      nom_complet: cut(input.customerName, 60),
      mobile_1: digits(input.phone),
      id_wilaya: input.wilayaCode,
      article: cut(input.productsLabel || input.products.map((p) => p.name).join(', '), 255),
      quantite: input.products.length === 1 ? Math.max(1, input.products[0]!.quantity) : 1,
      total: Math.round(input.codAmount),
      stopdesk: stopdesk ? 1 : 0,
      id_externe: cut(input.reference, 20),
      confirmee: cfg(ctx).confirmee === false ? 0 : 1,
    };
    // Stock accounts ("fournisseur stock") need the article reference of the E-com warehouse: the product
    // link chosen in the platform (Produits → Lier, e.g. Pedal → "Ped01"). One reference per parcel.
    const refs = [...new Set(input.products.map((p) => p.externalId?.trim()).filter(Boolean))] as string[];
    if (refs.length === 1 && input.products.every((p) => p.externalId?.trim())) colis.ref_article = cut(refs[0], 50);
    if (input.phone2 && digits(input.phone2)) colis.mobile_2 = cut(digits(input.phone2), 25);
    if (input.address?.trim()) colis.adresse = cut(input.address, 100);
    if (input.notes?.trim()) colis.note_fournisseur = cut(input.notes, 255);
    if (stopdesk) {
      colis.code_stopdesk = (await pickStopdesk(ctx, input.wilayaCode, input.commune)).code_stopdesk;
    } else {
      const communes = await call<Commune[]>(ctx, 'GET', '/communes', { query: { id_wilaya: input.wilayaCode } });
      const m = matchCommune(communes.map((c) => ({ id: c.id, name: c.commune })), input.commune);
      if (!m) throw new ProviderError('validation', `commune_unknown: « ${input.commune} » n'est pas une commune E-com de la wilaya ${input.wilayaCode}. Choisissez la commune dans la liste (Modifier).`);
      if (communes.find((c) => c.id === m.id)?.livrable === false) throw new ProviderError('validation', `commune non livrable: ${m.name}`);
      colis.commune = m.name;
    }

    const res = await call<{ resultats?: { ok: boolean; tracking: string | null; id_colis: number | null; code?: string; erreur: string | null; details?: unknown }[] }>(ctx, 'POST', '/colis', { json: [colis] });
    const line = res?.resultats?.[0];
    if (!line) throw new ProviderError('ambiguous', 'no_result_line', 201, res);
    if (!line.ok) {
      const extra = line.code === 'total_insuffisant' && line.details ? ` ${JSON.stringify(line.details)}` : '';
      const hint = /ref_article/i.test(`${line.code ?? ''} ${line.erreur ?? ''}`) ? ' — lier le produit à sa référence E-com (Produits → Lier)' : '';
      throw new ProviderError('validation', `${line.code ? `${line.code}: ` : ''}${line.erreur ?? 'refused'}${extra}${hint}`.slice(0, 500), 201, res);
    }
    if (!line.tracking) throw new ProviderError('ambiguous', 'tracking_not_found_in_response', 201, res);
    return { trackingNumber: line.tracking, providerShipmentId: line.id_colis != null ? String(line.id_colis) : null, providerReference: input.reference, labelUrl: null, raw: res };
  },

  async cancelShipment(ctx, shipment) {
    try {
      await call(ctx, 'DELETE', `/colis/${encodeURIComponent(shipment.trackingNumber)}`);
    } catch (e) {
      if (e instanceof ProviderError && e.status === 409) throw new ProviderError('validation', 'colis non supprimable (déjà sorti de préparation)', 409, e.body);
      throw e;
    }
  },

  async findShipmentByReference(ctx, reference) {
    const r = await statuts(ctx, { id_externes: [cut(reference, 20)] });
    const hit = r?.id_externes?.[0]?.colis?.[0];
    return hit?.tracking ? { trackingNumber: hit.tracking, providerReference: reference, raw: hit } : null;
  },

  async fetchTracking(ctx, trackingNumbers) {
    const out: TrackingEvent[] = [];
    for (let i = 0; i < trackingNumbers.length; i += 100) {
      const r = await statuts(ctx, { trackings: trackingNumbers.slice(i, i + 100) });
      for (const s of r?.trackings ?? []) if (s.trouve) out.push(toEvent(s));
    }
    return out;
  },

  async handleWebhook(ctx, req) {
    let body: { tracking?: string } | null = null;
    try {
      body = req.rawBody ? JSON.parse(req.rawBody) : null;
    } catch {
      body = null;
    }
    const tracking = body?.tracking;
    if (!tracking) return { kind: 'events', valid: true, events: [] };
    // The body is only a trigger: the status is re-read from the API with the account keys.
    const r = await statuts(ctx, { trackings: [tracking] });
    return { kind: 'events', valid: true, events: (r?.trackings ?? []).filter((s) => s.trouve).map(toEvent) };
  },
};
