-- One-off operation (owner request 2026-12-26 19:06 Algiers, "قم انت بهذا"): the API connection pool
-- (PostgREST, role authenticator) is saturated since ~18:57 Algiers ("Timed out acquiring connection
-- from connection pool" on /orders, /dashboard and every cron job). Same remedy as 12-12 / 12-16:
-- print what is running (for the diagnosis), then close the API connections once; PostgREST reopens
-- fresh ones. No data is touched.
do $$
declare
  r record;
  v_n integer;
begin
  for r in select usename, application_name, state, wait_event_type, wait_event,
                  round(extract(epoch from now() - coalesce(query_start, backend_start))) as secs,
                  left(regexp_replace(query, '\s+', ' ', 'g'), 160) as q
             from pg_stat_activity
            where datname = current_database() and pid <> pg_backend_pid()
            order by secs desc nulls last limit 30 loop
    raise notice 'ops: % | % | % | %/% | %s | %', r.usename, r.application_name, r.state, r.wait_event_type, r.wait_event, r.secs, r.q;
  end loop;
  select count(*) into v_n
    from (select pg_terminate_backend(pid)
            from pg_stat_activity
           where usename = 'authenticator' and pid <> pg_backend_pid()) t;
  raise notice 'ops: closed % API connection(s)', v_n;
end $$;
