import 'server-only';
import { randomUUID } from 'node:crypto';
import { createAdminClient } from '@/lib/supabase/admin';
import { dueSheetSources, syncSheetSource } from './sheets-sync';
import { autoSubmitConfirmed, pollProvider } from './delivery';
import { syncAdAccount } from './meta-sync';
import { sendHourlyReport } from './hourly-report';
import { autoShipDaily, morningExpress } from './parcel-ship';

type JobResult = { job: string; ok: boolean; skipped?: string; result?: unknown; error?: string };

/** Run `fn` only if no other instance holds the lease (overlapping cron calls). */
const RUN_BUDGET_MS = 250_000; // Vercel kills the function at 300 s
let runDeadline = 0;

/** Rejects when `ms` elapse; the job keeps no lease past its own TTL anyway. */
function timeLimit<T>(p: Promise<T>, ms: number, name: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`timeout after ${Math.round(ms / 1000)} s`)), ms);
    p.then((v) => { clearTimeout(t); resolve(v); }, (e) => { clearTimeout(t); reject(e); });
  }).catch((e) => { if (/^timeout after/.test((e as Error).message)) console.error(`[cron] job ${name} too slow: ${(e as Error).message}`); throw e; });
}

async function withLease(name: string, ttlSeconds: number, fn: () => Promise<unknown>, budgetMs = 60_000): Promise<JobResult> {
  const left = runDeadline - Date.now();
  if (left < 5_000) return { job: name, ok: true, skipped: 'no_time_left' };
  const db = createAdminClient();
  const holder = randomUUID();
  const { data: acquired, error: leaseErr } = await db.rpc('acquire_job_lease', { p_name: name, p_holder: holder, p_ttl_seconds: ttlSeconds });
  if (leaseErr) {
    console.error(`[cron] lease ${name} failed:`, leaseErr.message ?? leaseErr, leaseErr.code ?? '', leaseErr.details ?? '');
    return { job: name, ok: false, error: `lease: ${leaseErr.message ?? 'error'}` };
  }
  if (!acquired) return { job: name, ok: true, skipped: 'locked' };
  const started = Date.now();
  let timedOut = false;
  try {
    const result = await timeLimit(fn(), Math.min(budgetMs, left), name);
    const ms = Date.now() - started;
    if (ms > 20_000) console.warn(`[cron] job ${name} took ${Math.round(ms / 1000)} s`);
    return { job: name, ok: true, result };
  } catch (e) {
    timedOut = /^timeout after/.test((e as Error).message);
    console.error(`[job:${name}]`, e);
    return { job: name, ok: false, error: (e as Error).message };
  } finally {
    // A job that is still running in the background keeps its lease until the TTL: no overlap.
    if (!timedOut) await db.rpc('release_job_lease', { p_name: name, p_holder: holder });
  }
}

async function settled<T>(items: string[], fn: (id: string) => Promise<T>) {
  const out: Record<string, unknown> = {};
  for (const id of items) {
    try {
      out[id] = await fn(id);
    } catch (e) {
      out[id] = { error: (e as Error).message };
    }
  }
  return out;
}

/** Entry point for the scheduler (cron hits /api/cron every few minutes). */
export async function runScheduledJobs(only?: string[]): Promise<JobResult[]> {
  const db = createAdminClient();
  runDeadline = Date.now() + RUN_BUDGET_MS;
  const want = (j: string) => !only?.length || only.includes(j);
  const results: JobResult[] = [];

  if (want('assignment')) {
    results.push(await withLease('assignment', 120, async () => {
      const assigned = await db.rpc('assign_waiting_orders', { p_limit: 500 });
      const redistributed = await db.rpc('run_redistribution_sweep', { p_limit: 200 });
      // Time-based rotation (off unless enabled in Settings); absent before migration 0034.
      const idle = await db.rpc('rotate_idle_orders', { p_limit: 50 });
      return { assigned: assigned.data, redistributed: redistributed.data, idleRotated: idle.error ? `error: ${idle.error.message}` : idle.data };
    }));
  }
  if (want('postponed')) {
    results.push(await withLease('postponed', 120, async () => {
      const { data, error } = await db.rpc('notify_due_postponed', { p_limit: 200 });
      if (error) throw error;
      return { notified: data };
    }));
  }
  if (want('sheets')) {
    results.push(await withLease('sheets', 600, async () => settled(await dueSheetSources(), (id) => syncSheetSource(id, 'schedule')), 120_000));
  }
  if (want('delivery_poll')) {
    results.push(await withLease('delivery_poll', 900, async () => {
      const { data: providers } = await db.from('delivery_providers')
        .select('id, polling_interval_minutes, last_polled_at').eq('is_active', true).eq('polling_enabled', true);
      const due = (providers ?? []).filter((p) => !p.last_polled_at || Date.now() - Date.parse(p.last_polled_at) >= p.polling_interval_minutes * 60_000);
      return settled(due.map((p) => p.id as string), (id) => pollProvider(id, 'schedule'));
    }));
  }
  if (want('delivery_submit')) {
    results.push(await withLease('delivery_submit', 900, () => autoSubmitConfirmed()));
  }
  if (want('ecotrack_reference')) {
    results.push(await withLease('ecotrack_reference', 900, async () => {
      const { syncEcotrackReferences } = await import('./ecotrack-sync');
      return syncEcotrackReferences();
    }));
  }
  if (want('meta')) {
    results.push(await withLease('meta', 1800, async () => {
      const { data: accounts } = await db.from('ad_accounts').select('id, last_synced_at').eq('is_active', true);
      const due = (accounts ?? []).filter((a) => !a.last_synced_at || Date.now() - Date.parse(a.last_synced_at) >= 3 * 3600_000);
      return settled(due.map((a) => a.id as string), (id) => syncAdAccount(id, 'schedule'));
    }));
  }
  if (want('auto_ship')) {
    // Navex parcels left "Prêt à expédier": shipped automatically at 19:00 (per provider, once a day).
    try {
      const r = await timeLimit(autoShipDaily(), 60_000, 'auto_ship');
      if (Object.keys(r).length) console.log('[cron] auto_ship', JSON.stringify(r));
      results.push({ job: 'auto_ship', ok: true, result: r });
    } catch (e) {
      console.error('[cron] auto_ship failed:', (e as Error).message);
      results.push({ job: 'auto_ship', ok: false, error: (e as Error).message });
    }
  }
  if (want('express')) {
    // Morning express: Algiers orders confirmed before 11:00 created and validated at the carrier (same-day dispatch).
    try {
      const r = await timeLimit(morningExpress(), 120_000, 'express');
      if (Object.keys(r).length) console.log('[cron] express', JSON.stringify(r));
      results.push({ job: 'express', ok: true, result: r });
    } catch (e) {
      console.error('[cron] express failed:', (e as Error).message);
      results.push({ job: 'express', ok: false, error: (e as Error).message });
    }
  }
  if (want('hourly_report')) {
    // Owner e-mail at 12:00 … 19:00 and 19:30 (Algiers); a per-slot lease inside makes it once per slot.
    try {
      const r = await timeLimit(sendHourlyReport(), 30_000, 'hourly_report');
      results.push({ job: 'hourly_report', ok: true, result: r });
    } catch (e) {
      console.error('[cron] hourly_report failed:', (e as Error).message);
      results.push({ job: 'hourly_report', ok: false, error: (e as Error).message });
    }
  }
  if (want('recurring_expenses')) {
    results.push(await withLease('recurring_expenses', 300, async () => {
      const { data, error } = await db.rpc('generate_recurring_expenses', {});
      if (error) throw error;
      return { generated: data };
    }));
  }
  return results;
}
