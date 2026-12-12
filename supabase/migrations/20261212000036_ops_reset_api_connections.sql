-- One-off operation (owner-approved 2026-12-12 14:58): the API connection pool (PostgREST,
-- role authenticator) was stuck from ~13:47 UTC (PGRST003 "Timed out acquiring connection from
-- connection pool" on every page). Same remedy as 2026-12-02 / 12-08: close the API connections
-- once; PostgREST reopens fresh ones. No data is touched.
do $$
declare
  v_n integer;
begin
  select count(*) into v_n
    from (select pg_terminate_backend(pid)
            from pg_stat_activity
           where usename = 'authenticator' and pid <> pg_backend_pid()) t;
  raise notice 'ops: closed % API connection(s)', v_n;
end $$;
