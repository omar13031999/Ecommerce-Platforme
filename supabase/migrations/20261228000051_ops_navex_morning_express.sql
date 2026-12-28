-- One-off setting (owner request 2026-12-28 09:10, approved 09:14 Algiers): Algiers (16) orders
-- confirmed in the morning are sent to the carrier at 11:00 and validated at once (en traitement),
-- for same-day dispatch. Turned on for the main Navex account. Change the time with "express_time";
-- remove "express_wilayas" from the provider's JSON config to turn it off.
do $$
declare
  r record;
begin
  for r in update public.delivery_providers
              set config = coalesce(config, '{}'::jsonb) || '{"express_wilayas": [16], "express_time": "11:00"}'::jsonb, updated_at = now()
            where id::text like '9ceea569%' and code = 'ecotrack'
        returning name, config loop
    raise notice 'ops: % config is now %', r.name, r.config;
  end loop;
end $$;
