import { NextResponse } from 'next/server';
import { serverEnv } from '@/lib/env';
import { safeEqual } from '@/lib/crypto';
import { runScheduledJobs } from '@/lib/services/jobs';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

/**
 * Scheduler entry point, called every 10 minutes (pg_cron, see scripts/migrate.mjs) with
 *   Authorization: Bearer <CRON_SECRET>
 * Optional ?jobs=assignment,sheets,delivery_poll,delivery_submit,meta,recurring_expenses
 * Each job is protected by a DB lease, so overlapping calls are harmless.
 */
async function handle(req: Request) {
  const auth = req.headers.get('authorization') ?? '';
  let expected: string;
  try {
    expected = `Bearer ${serverEnv().CRON_SECRET}`;
  } catch (e) {
    console.error('[cron] server environment incomplete:', (e as Error).message);
    return NextResponse.json({ error: 'not_configured' }, { status: 503 });
  }
  if (!safeEqual(auth, expected)) {
    console.warn('[cron] rejected call without valid secret');
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  }
  const jobs = new URL(req.url).searchParams.get('jobs')?.split(',').filter(Boolean);
  const started = Date.now();
  const results = await runScheduledJobs(jobs);
  console.log(`[cron] ${results.map((r) => `${r.job}:${r.ok ? (r.skipped ?? 'ok') : 'FAILED'}`).join(' ')} (${Date.now() - started}ms)`);
  // Per-item outcome of the import/sync jobs (failures are otherwise hidden behind "ok").
  for (const r of results) {
    if (!r.ok && r.error) console.error(`[cron] ${r.job} failed: ${r.error}`);
    if (!['sheets', 'delivery_poll', 'ecotrack_reference'].includes(r.job) || !r.result || typeof r.result !== 'object') continue;
    for (const [id, out] of Object.entries(r.result as Record<string, unknown>)) {
      const line = `[cron] ${r.job} ${id.slice(0, 8)}: ${JSON.stringify(out).slice(0, 400)}`;
      if (out && typeof out === 'object' && 'error' in out) console.error(line);
      else console.log(line);
    }
  }
  await logAiSelfTest();
  return NextResponse.json({ ok: results.every((r) => r.ok), results });
}

let aiChecked = false;
/** Once per server instance: tells in the logs whether AI extraction works here, and why not. */
async function logAiSelfTest() {
  if (aiChecked) return;
  aiChecked = true;
  try {
    const { createAdminClient } = await import('@/lib/supabase/admin');
    const { data } = await createAdminClient().from('sheet_sources').select('id').eq('options->>ai_extract', 'true').limit(1);
    if (!data?.length) return;
    const { aiSelfTest } = await import('@/lib/integrations/google-sheets/ai-extract');
    console.log(`[ai] self-test: ${await aiSelfTest()}`);
  } catch (e) {
    console.error('[ai] self-test crashed:', (e as Error).message);
  }
}

export const GET = handle;
export const POST = handle;
