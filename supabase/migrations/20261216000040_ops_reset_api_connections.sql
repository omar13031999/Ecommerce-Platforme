-- One-off operation (owner request 2026-12-16 11:39 Algiers): the API connection pool (PostgREST,
-- role authenticator) was stuck from ~10:35 UTC ("Timed out acquiring connection from connection
-- pool" on every page, every cron job failing): sessions left "idle in transaction (aborted)".
-- Same remedy as 2026-12-02 / 12-08 / 12-12: close the API connections once; PostgREST reopens
-- fresh ones. No data is touched.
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
