import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { createAdminClient } from '@/lib/supabase/admin';
import { getStoreData } from '@/lib/store/catalog';

export const dynamic = 'force-dynamic';

const schema = z.object({
  external_id: z.string().regex(/^[A-Za-z0-9_-]{4,40}$/),
  slug: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/),
  offer: z.coerce.number().int().min(0).max(6).default(0),
  qty: z.coerce.number().int().min(1).max(10).default(1),
  size: z.string().trim().max(20).optional().nullable(),
  customer_name: z.string().trim().min(2).max(120),
  phone: z.string().trim().max(30),
  wilaya: z.coerce.number().int().min(1).max(58).optional().nullable(),
  commune: z.string().trim().max(120).optional().nullable(),
  delivery_type: z.enum(['home', 'stopdesk']).default('home'),
  abandoned: z.boolean().default(false),
  utm_source: z.string().max(200).optional().nullable(),
  utm_campaign: z.string().max(200).optional().nullable(),
  utm_content: z.string().max(200).optional().nullable(),
  website: z.string().max(0).optional(), // honeypot: real visitors never fill it
});

// Small per-instance flood guard (the database also refuses invalid orders and retries are idempotent).
const hits = new Map<string, { n: number; t: number }>();
function tooMany(ip: string) {
  const now = Date.now();
  const h = hits.get(ip);
  if (!h || now - h.t > 60_000) { hits.set(ip, { n: 1, t: now }); if (hits.size > 5000) hits.clear(); return false; }
  h.n += 1;
  return h.n > 20;
}

const BUSINESS = new Set(['invalid_phone', 'invalid_input', 'product_not_found', 'invalid_price', 'missing_external_id']);

export async function POST(request: NextRequest) {
  const ip = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown';
  if (tooMany(ip)) return NextResponse.json({ ok: false, error: 'rate_limited' }, { status: 429 });

  const raw = await request.text(); // sendBeacon posts text/plain
  if (raw.length > 4000) return NextResponse.json({ ok: false, error: 'invalid_input' }, { status: 413 });
  let body: unknown;
  try { body = JSON.parse(raw); } catch { return NextResponse.json({ ok: false, error: 'invalid_input' }, { status: 400 }); }
  const parsed = schema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ ok: false, error: 'invalid_input' }, { status: 400 });
  const { website: _honeypot, ...order } = parsed.data;
  void _honeypot;

  const store = await getStoreData().catch(() => null);
  if (store && !store.enabled) return NextResponse.json({ ok: false, error: 'store_closed' }, { status: 403 });

  const { data, error } = await createAdminClient().rpc('store_place_order', { p: order });
  if (error) {
    if (BUSINESS.has(error.message)) return NextResponse.json({ ok: false, error: error.message }, { status: 400 });
    console.error('[store] order intake failed', error.code, error.message);
    // 503 tells the page to keep the order in the Google Sheet backup instead.
    return NextResponse.json({ ok: false, error: 'unavailable' }, { status: 503 });
  }
  const r = data as { reference: number; total: number; created: boolean };
  return NextResponse.json({ ok: true, reference: r.reference, total: Number(r.total), created: r.created });
}
