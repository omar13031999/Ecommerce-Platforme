-- One-off setting (owner request 2026-12-27 13:43 Algiers): Kit d'urgence orders must go to the
-- Navex Eulma account. That ECOTRACK account has no stock module ("Module de stockage désactivé"),
-- but products with an ECOTRACK reference were sent as stock orders (stock=1). Navex Eulma now
-- always sends ordinary parcels (use_stock = false). Other providers unchanged.
do $$
declare
  r record;
begin
  for r in update public.delivery_providers
              set config = coalesce(config, '{}'::jsonb) || '{"use_stock": false}'::jsonb, updated_at = now()
            where id::text like '19eb8868%' and code = 'ecotrack'
        returning name, config loop
    raise notice 'ops: % config is now %', r.name, r.config;
  end loop;
end $$;
