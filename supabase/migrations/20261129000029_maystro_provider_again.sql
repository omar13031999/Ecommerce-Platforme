-- Same conversion as 0025, for providers created or re-saved as "API REST configurable"
-- afterwards, also recognised by an Arabic name or a Maystro store_id in the config.
update public.delivery_providers
   set code = 'maystro',
       base_url = case when base_url ilike '%maystro%' then base_url else null end,
       polling_enabled = true
 where code = 'rest'
   and not (coalesce(config, '{}'::jsonb) ? 'create')
   and (name ilike '%maystro%' or name ~ '(مايسترو|ماسترو)' or base_url ilike '%maystro%' or coalesce(config, '{}'::jsonb) ? 'store_id');
