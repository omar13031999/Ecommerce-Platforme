-- Owner request 2026-12-15 13:41: switch the shared pool mode on (saving it from Settings failed).
-- Prints the assignment settings before the change, to find why the Settings form refused to save.
do $$
declare
  v jsonb;
begin
  select value into v from public.app_settings where key = 'assignment';
  raise notice 'assignment settings before: %', v;
  update public.app_settings
     set value = coalesce(value, '{}'::jsonb) || '{"shared_pool_enabled": true}'::jsonb, updated_at = now()
   where key = 'assignment';
  raise notice 'shared_pool_enabled is now: %', (select value -> 'shared_pool_enabled' from public.app_settings where key = 'assignment');
end $$;
