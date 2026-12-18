-- One-off operation (owner request 2026-12-18): Pedal orders go to E-com Delivery, whose stock account
-- needs the warehouse article reference. Link the Pedal product to E-com reference "Ped01"
-- ("Pedal Exercise" in the E-com stock list) and turn the E-com provider back on.
do $$
declare
  v_provider uuid;
  r record;
begin
  select id into v_provider from public.delivery_providers where code = 'ecomdelivery' order by created_at limit 1;
  if v_provider is null then
    raise notice 'ops: no E-com provider, nothing done';
    return;
  end if;
  for r in select id, name from public.products where name ilike '%pedal%' or name ilike '%بيدال%' loop
    insert into public.product_provider_links (product_id, provider_id, external_id, external_name)
    values (r.id, v_provider, 'Ped01', 'Pedal Exercise')
    on conflict (product_id, provider_id) do update set external_id = excluded.external_id, external_name = excluded.external_name, updated_at = now();
    raise notice 'ops: product % linked to E-com Ped01', r.name;
  end loop;
  update public.delivery_providers set is_active = true, updated_at = now() where id = v_provider;
  raise notice 'ops: E-com provider active';
end $$;
