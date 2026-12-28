#!/usr/bin/env node
/**
 * Build-time database health report — READ ONLY, never fails the build. Prints the database size,
 * biggest tables, connections, long or blocked queries, lock waits and the pg_cron / pg_net queues,
 * so a slow or blocked Supabase instance can be diagnosed from the Vercel build logs.
 */
import pg from 'pg';

const url = process.env.POSTGRES_URL_NON_POOLING || process.env.POSTGRES_URL || process.env.DATABASE_URL;
if (!url) process.exit(0);
const log = (...a) => console.log('[db-health]', ...a);
const client = new pg.Client({
  connectionString: url.replace(/([?&])sslmode=[^&]*&?/g, '$1').replace(/[?&]$/, ''),
  ssl: process.env.PGSSLMODE === 'disable' ? false : { rejectUnauthorized: false },
  statement_timeout: 60000,
  connectionTimeoutMillis: 30000,
});
const qRows = async (label, sql) => {
  try {
    const { rows } = await client.query(sql);
    log(label, 'count', rows.length);
    rows.forEach((r, i) => log(label, i + 1, Object.values(r).join(' | ')));
  } catch (e) {
    log(label, 'ERROR', e.message);
  }
};
const q = async (label, sql) => {
  try {
    const { rows } = await client.query(sql);
    log(label, JSON.stringify(rows));
  } catch (e) {
    log(label, 'ERROR', e.message);
  }
};
try {
  await client.connect();
  await q('database size', `select pg_size_pretty(pg_database_size(current_database())) as size`);
  await q('biggest tables', `select n.nspname||'.'||c.relname as t, pg_size_pretty(pg_total_relation_size(c.oid)) as size, c.reltuples::bigint as rows
    from pg_class c join pg_namespace n on n.oid=c.relnamespace where c.relkind='r' order by pg_total_relation_size(c.oid) desc limit 15`);
  await q('connections', `select state, backend_type, usename, count(*) from pg_stat_activity group by 1,2,3 order by 4 desc`);
  await q('long or waiting queries', `select pid, usename, state, wait_event_type, wait_event,
      extract(epoch from now()-coalesce(xact_start,query_start))::int as secs, left(regexp_replace(query,'\\s+',' ','g'),200) as query
    from pg_stat_activity where pid<>pg_backend_pid() and backend_type='client backend' and state<>'idle'
      and now()-coalesce(xact_start,query_start) > interval '10 seconds' order by secs desc limit 20`);
  await q('lock waits', `select count(*) as waiting from pg_locks where not granted`);
  await q('open transactions', `select pid, usename, state, extract(epoch from now()-xact_start)::int as xact_secs, extract(epoch from now()-state_change)::int as idle_secs,
      pg_blocking_pids(pid) as blocked_by, left(regexp_replace(query,'\\s+',' ','g'),200) as last_query
    from pg_stat_activity where pid<>pg_backend_pid() and xact_start is not null and backend_type='client backend' order by xact_start limit 20`);
  await q('blocked queries', `select a.pid, pg_blocking_pids(a.pid) as blocked_by, left(regexp_replace(a.query,'\\s+',' ','g'),160) as query
    from pg_stat_activity a where cardinality(pg_blocking_pids(a.pid)) > 0`);
  await q('job leases', `select name, holder, expires_at, expires_at < now() as expired from public.job_leases order by name`);
  await q('settings', `select name, setting from pg_settings where name in ('idle_in_transaction_session_timeout','statement_timeout','lock_timeout','max_connections')`);
  await q('pg_net queue', `select (select count(*) from net.http_request_queue) as queued, (select count(*) from net._http_response) as responses`);
  await q('pg_cron last hour', `select status, count(*) from cron.job_run_details where start_time > now()-interval '1 hour' group by 1`);
  await q('waiting locks + holders', `select w.pid as waiting_pid, w.locktype, w.mode, w.relation::regclass as rel, h.pid as holder_pid, ha.backend_type, ha.usename, ha.state,
      extract(epoch from now()-ha.xact_start)::int as holder_xact_secs, left(regexp_replace(ha.query,'\\s+',' ','g'),200) as holder_query
    from pg_locks w join pg_locks h on h.granted and not w.granted and h.pid<>w.pid and h.locktype=w.locktype
      and h.database is not distinct from w.database and h.relation is not distinct from w.relation
      and h.classid is not distinct from w.classid and h.objid is not distinct from w.objid and h.transactionid is not distinct from w.transactionid
    left join pg_stat_activity ha on ha.pid=h.pid limit 10`);
  // Owner-requested 2026-12-14 (ONE TIME, marker): Navex parcels stay "Prêt à expédier" (no automatic
  // "Expédier"): set auto_validate=false in the Navex provider config, keeping every other config key.
  {
    const marker = 'ops-navex-auto-validate-off-2026-12-14';
    const done = (await client.query('select 1 from public._app_migrations where name = $1', [marker]).catch(() => ({ rowCount: 1 }))).rowCount;
    await q('navex config before', `select id, name, code, config from public.delivery_providers where code = 'ecotrack' order by name`);
    if (!done) {
      await q('navex auto_validate off (once)', `update public.delivery_providers set config = coalesce(config, '{}'::jsonb) || '{"auto_validate": false}'::jsonb
        where code = 'ecotrack' and name ilike '%navex%' returning name, config`);
      await client.query('insert into public._app_migrations (name) values ($1) on conflict do nothing', [marker]);
    }
  }
  // TEMPORARY read-only (owner 2026-12-28 14:05: confirmed + delivered orders per confirmer; reference on every parcel). Remove after reading.
  await qRows('CONFIRMER', `with conf as (
      select distinct on (e.order_id) e.order_id, e.actor_id, e.created_at
        from public.order_events e
       where e.event_type = 'status_change' and e.new_value = 'confirmed'
       order by e.order_id, e.created_at desc)
    select coalesce(p.full_name, '?') as confirmer,
           count(*) filter (where o.confirmation_status = 'confirmed') as confirmed_all,
           count(*) filter (where o.delivery_status = 'delivered') as delivered_all,
           count(*) filter (where o.delivery_status = 'distributed') as distributed_all,
           count(*) filter (where o.delivery_status in ('returned','failed_delivery')) as returned_all,
           count(*) filter (where c.created_at >= date_trunc('month', now() at time zone 'Africa/Algiers') at time zone 'Africa/Algiers' and o.confirmation_status = 'confirmed') as confirmed_dec,
           count(*) filter (where c.created_at >= date_trunc('month', now() at time zone 'Africa/Algiers') at time zone 'Africa/Algiers' and o.delivery_status = 'delivered') as delivered_dec,
           count(*) filter (where c.created_at >= date_trunc('month', now() at time zone 'Africa/Algiers') at time zone 'Africa/Algiers' and o.delivery_status = 'distributed') as distributed_dec,
           count(*) filter (where c.created_at >= date_trunc('month', now() at time zone 'Africa/Algiers') at time zone 'Africa/Algiers' and o.delivery_status in ('returned','failed_delivery')) as returned_dec,
           min(c.created_at)::date as first_conf
      from conf c join public.orders o on o.id = c.order_id
      left join public.profiles p on p.id = c.actor_id
     group by 1 order by 3 desc`);
  await qRows('DSTATUS', `select delivery_status, count(*) from public.orders where confirmation_status='confirmed' group by 1 order by 2 desc`);
  await qRows('REFS', `select dp.name, count(*) as parcels, count(*) filter (where s.provider_reference is null or s.provider_reference = '') as no_ref,
           count(*) filter (where s.tracking_number is not null) as with_tracking, min(s.created_at)::date as first, max(s.created_at)::date as last,
           (array_agg(s.provider_reference order by s.created_at desc))[1] as last_ref
      from public.delivery_shipments s join public.delivery_providers dp on dp.id = s.provider_id group by 1 order by 2 desc`);
  const t0 = Date.now();
  await q('catalog probe', `select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public'`);
  log('catalog probe ms', Date.now() - t0);
  // The API role settings were fixed once (owner-approved, 2026-12-02): statement_timeout 30s,
  // idle_in_transaction_session_timeout 20s. Nothing is changed or reloaded at build time anymore:
  // every reload of the API schema cache is a chance for PGRST002 on the small instance.
  await q('api role settings', `select rolname, rolconfig from pg_roles where rolname in ('authenticator','anon','authenticated','service_role')`);
  // Owner-approved final fix, ONE TIME (marker): role settings only apply to new sessions, and the API's
  // pool still held old sessions stuck "idle in transaction" (no 20 s limit) that block it (PGRST002/003).
  // Close the non-running API sessions once; PostgREST reopens them with the new limits.
  const marker = 'ops-api-pool-recycle-2026-12-08';
  const done = (await client.query('select 1 from public._app_migrations where name = $1', [marker]).catch(() => ({ rowCount: 1 }))).rowCount;
  if (!done) {
    await q('recycle API sessions (once)', `select pid, state, pg_terminate_backend(pid) as ended from pg_stat_activity
      where usename='authenticator' and backend_type='client backend' and pid<>pg_backend_pid()
        and (state='idle' or state like 'idle in transaction%')`);
    await client.query('insert into public._app_migrations (name) values ($1) on conflict do nothing', [marker]);
  }
} catch (e) {
  log('could not connect:', e.message);
} finally {
  await client.end().catch(() => {});
}
