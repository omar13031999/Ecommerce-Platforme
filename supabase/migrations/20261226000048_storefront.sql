-- Storefront: the public cash-on-delivery store lives inside the platform.
--  * products / prices come from public.products (selling_price); store-only presentation in store_products;
--  * customer delivery fees per wilaya in store_delivery_rates (one "profile" per carrier/price list);
--  * orders are written straight into public.orders by store_place_order (source 'api'), executable by the
--    service role only (the public order endpoint), never by anon/authenticated.
-- Additive only: no existing table, function or behaviour changes.

create table public.store_settings (
  id               boolean primary key default true check (id),
  enabled          boolean not null default false,
  store_name       text not null default 'Family One' check (length(btrim(store_name)) between 1 and 80),
  pixel_ids        text[] not null default '{}' check (array_position(pixel_ids, null) is null),
  order_prefix     text not null default 'Omar' check (order_prefix ~ '^[A-Za-z]{1,10}$'),
  sheet_backup_url text check (sheet_backup_url is null or sheet_backup_url ~ '^https://script\.google\.com/'),
  updated_at       timestamptz not null default now(),
  updated_by       uuid references public.profiles (id) on delete set null
);
insert into public.store_settings default values on conflict do nothing;

create table public.store_delivery_rates (
  profile       text not null check (profile ~ '^[a-z0-9_]{1,20}$'),
  wilaya_code   smallint not null references public.wilayas (code),
  home_fee      numeric(12, 2) check (home_fee is null or home_fee >= 0),      -- null = home delivery not offered
  stopdesk_fee  numeric(12, 2) check (stopdesk_fee is null or stopdesk_fee >= 0), -- null = no stop desk
  primary key (profile, wilaya_code)
);

create table public.store_products (
  product_id        uuid primary key references public.products (id) on delete cascade,
  slug              text not null unique check (slug ~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$'),
  published         boolean not null default false,
  title             text check (title is null or length(btrim(title)) between 1 and 200),
  category          text not null default 'other' check (category ~ '^[a-z0-9_]{1,30}$'),
  hook              text check (hook is null or length(hook) <= 300),
  description       text check (description is null or length(description) <= 4000),
  compare_at_price  numeric(12, 2) check (compare_at_price is null or compare_at_price >= 0),
  images            text[] not null default '{}' check (array_position(images, null) is null and cardinality(images) <= 20),
  sizes             text[] not null default '{}' check (array_position(sizes, null) is null and cardinality(sizes) <= 30),
  -- [{"qty":2,"price":7990,"old":8400,"title":"قطعتين"}] — price is the total for qty units
  offers            jsonb not null default '[]' check (jsonb_typeof(offers) = 'array' and jsonb_array_length(offers) <= 6),
  delivery_profile  text not null default 'std' check (delivery_profile ~ '^[a-z0-9_]{1,20}$'),
  sheet_name        text check (sheet_name is null or length(sheet_name) <= 300), -- product name written on the order line
  sort_order        integer not null default 0,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);
create index store_products_published_idx on public.store_products (published, sort_order);

create trigger store_products_updated_at before update on public.store_products
  for each row execute function public.tg_set_updated_at();
create trigger store_settings_updated_at before update on public.store_settings
  for each row execute function public.tg_set_updated_at();

alter table public.store_settings enable row level security;
alter table public.store_delivery_rates enable row level security;
alter table public.store_products enable row level security;

-- Back-office only (the public store reads through the service role on the server).
create policy store_settings_select on public.store_settings for select to authenticated
  using (public.has_permission('products.manage') or public.has_permission('settings.manage'));
create policy store_settings_update on public.store_settings for update to authenticated
  using (public.has_permission('settings.manage')) with check (public.has_permission('settings.manage'));

create policy store_rates_select on public.store_delivery_rates for select to authenticated
  using (public.has_permission('products.manage'));
create policy store_rates_write on public.store_delivery_rates for all to authenticated
  using (public.has_permission('products.manage')) with check (public.has_permission('products.manage'));

create policy store_products_select on public.store_products for select to authenticated
  using (public.is_active_user());
create policy store_products_write on public.store_products for all to authenticated
  using (public.has_permission('products.manage')) with check (public.has_permission('products.manage'));

revoke all on public.store_settings, public.store_delivery_rates, public.store_products from anon;

-- ---------------------------------------------------------------------------------------------------------
-- Order intake. Prices and delivery fees are computed HERE from the catalogue — never trusted from the browser.
-- p: {external_id, slug, offer (0 = single unit), qty, size, customer_name, phone, wilaya (code), commune,
--     delivery_type ('home'|'stopdesk'), abandoned (bool), utm_source, utm_campaign, utm_content}
create or replace function public.store_place_order(p jsonb)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_ext      text := nullif(btrim(p ->> 'external_id'), '');
  v_slug     text := nullif(btrim(p ->> 'slug'), '');
  v_offer    integer := coalesce(nullif(p ->> 'offer', '')::integer, 0);
  v_qty      integer := coalesce(nullif(p ->> 'qty', '')::integer, 1);
  v_size     text := nullif(btrim(p ->> 'size'), '');
  v_name     text := left(btrim(coalesce(p ->> 'customer_name', '')), 120);
  v_phone    text := public.normalize_phone(p ->> 'phone');
  v_wilaya   smallint := nullif(p ->> 'wilaya', '')::smallint;
  v_commune  text := nullif(left(btrim(coalesce(p ->> 'commune', '')), 120), '');
  v_dtype    text := case when p ->> 'delivery_type' = 'stopdesk' then 'stopdesk' else 'home' end;
  v_abandon  boolean := coalesce((p ->> 'abandoned')::boolean, false);
  sp         public.store_products;
  pr         public.products;
  v_o        jsonb;
  v_lines    integer;
  v_price    numeric(12, 2);
  v_unit     numeric(12, 2);
  v_fee      numeric(12, 2);
  v_label    text;
  v_reasons  text[] := '{}';
  v_existing public.orders;
  o          public.orders;
begin
  if v_ext is null or v_ext !~ '^[A-Za-z0-9_-]{4,40}$' then
    raise exception 'missing_external_id' using errcode = '22023';
  end if;

  -- Idempotent: a retried request returns the order already recorded.
  select * into v_existing from public.orders
   where source = 'api' and source_id is null and external_id = v_ext;
  if found then
    return jsonb_build_object('order_id', v_existing.id, 'reference', v_existing.reference,
                              'total', v_existing.total_amount, 'created', false);
  end if;

  select * into sp from public.store_products where slug = v_slug and published;
  if not found then raise exception 'product_not_found' using errcode = '22023'; end if;
  select * into pr from public.products where id = sp.product_id and not is_archived;
  if not found then raise exception 'product_not_found' using errcode = '22023'; end if;

  if v_phone is null or v_phone !~ '^0[567][0-9]{8}$' then raise exception 'invalid_phone' using errcode = '22023'; end if;
  if length(v_name) < 2 then raise exception 'invalid_input' using errcode = '22023'; end if;
  if v_wilaya is null or not exists (select 1 from public.wilayas where code = v_wilaya) then
    if not v_abandon then raise exception 'invalid_input' using errcode = '22023'; end if;
    v_wilaya := null;
  end if;
  if not v_abandon and v_commune is null then raise exception 'invalid_input' using errcode = '22023'; end if;
  if cardinality(sp.sizes) > 0 then
    if v_size is not null and not (v_size = any (sp.sizes)) then raise exception 'invalid_input' using errcode = '22023'; end if;
    if v_size is null and not v_abandon then raise exception 'invalid_input' using errcode = '22023'; end if;
  else
    v_size := null;
  end if;

  -- Price: an offer (total for N units) or the catalogue unit price × quantity.
  if v_offer > 0 then
    v_o := sp.offers -> (v_offer - 1);
    if v_o is null then raise exception 'invalid_input' using errcode = '22023'; end if;
    v_lines := greatest(coalesce((v_o ->> 'qty')::integer, 1), 1);
    v_price := (v_o ->> 'price')::numeric;
    if v_price is null or v_price < 0 then raise exception 'invalid_price' using errcode = '22023'; end if;
  else
    if v_qty < 1 or v_qty > 10 then raise exception 'invalid_input' using errcode = '22023'; end if;
    v_lines := v_qty;
    v_price := pr.selling_price * v_qty;
  end if;
  v_unit := ceil(v_price / v_lines * 100) / 100; -- never below the offer; the cents go to the discount

  if v_wilaya is not null then
    select case when v_dtype = 'stopdesk' then r.stopdesk_fee else r.home_fee end into v_fee
      from public.store_delivery_rates r where r.profile = sp.delivery_profile and r.wilaya_code = v_wilaya;
  end if;
  if v_fee is null and v_wilaya is not null then v_reasons := v_reasons || 'سعر التوصيل غير محدد لهذه الولاية'::text; end if;
  if v_abandon then v_reasons := array_prepend('طلبية متروكة — الزبون ما كمّلش', v_reasons); end if;

  v_label := coalesce(nullif(btrim(sp.sheet_name), ''), sp.title, pr.name) || case when v_size is not null then ' - مقاس ' || v_size else '' end;

  perform set_config('app.actor_label', 'store', true);
  -- Auto-assignment, duplicate and blacklist checks run from the orders triggers, as for sheet imports.
  insert into public.orders (
    external_id, source, source_id, customer_name, phone, wilaya_code, wilaya_raw, commune, delivery_type,
    customer_notes, delivery_fee, discount, utm_source, utm_campaign, utm_content, needs_review, review_reason)
  values (
    v_ext, 'api', null, v_name, v_phone, v_wilaya,
    (select w.name_fr from public.wilayas w where w.code = v_wilaya), v_commune, v_dtype,
    concat_ws(' · ', 'المتجر', case when v_offer > 0 then v_o ->> 'title' end),
    coalesce(v_fee, 0), v_unit * v_lines - v_price,
    nullif(left(p ->> 'utm_source', 200), ''), nullif(left(p ->> 'utm_campaign', 200), ''), nullif(left(p ->> 'utm_content', 200), ''),
    cardinality(v_reasons) > 0, nullif(array_to_string(v_reasons, ' · '), ''))
  returning * into o;

  insert into public.order_items (order_id, product_id, product_name, sku, variant, quantity, unit_price, match_status)
  values (o.id, pr.id, v_label, pr.sku, v_size, v_lines, v_unit, 'matched');

  select * into o from public.orders where id = o.id;
  return jsonb_build_object('order_id', o.id, 'reference', o.reference, 'total', o.total_amount, 'created', true);
end
$$;

revoke execute on function public.store_place_order(jsonb) from public, anon, authenticated;
grant execute on function public.store_place_order(jsonb) to service_role;

-- Customer delivery price lists used by the landing pages (wilaya code → home / stop desk).
-- 'std' = Family One pages, 'hn' = Hanoutna (TN shoes, smart flush). Editable from the store page afterwards.
insert into public.store_delivery_rates (profile, wilaya_code, home_fee, stopdesk_fee)
select 'std', w.code, h.fee, s.fee
  from public.wilayas w
  left join (values (1,1350),(2,750),(3,750),(4,750),(5,750),(6,750),(7,750),(8,1300),(9,600),(10,750),(11,1400),(12,750),
    (13,750),(14,750),(15,700),(16,400),(17,750),(18,750),(19,750),(20,750),(21,750),(22,750),(23,750),(24,750),(25,750),
    (26,700),(27,750),(28,750),(29,750),(30,800),(31,750),(32,750),(33,1450),(34,750),(35,600),(36,750),(37,1400),(38,750),
    (39,750),(40,750),(41,750),(42,600),(43,750),(44,750),(45,1050),(46,750),(47,750),(48,750),(49,1000),(50,1100),(51,750),
    (52,750),(53,1200),(54,1200),(55,750),(56,1500),(57,1100),(58,900)) h(code, fee) on h.code = w.code
  left join (values (1,700),(2,550),(3,550),(4,550),(5,550),(6,550),(7,550),(8,700),(9,450),(10,550),(11,700),(12,550),
    (13,550),(14,550),(15,500),(16,250),(17,499),(19,500),(20,500),(21,500),(22,500),(23,500),(24,500),(25,500),(26,500),
    (27,500),(28,500),(29,500),(30,500),(31,550),(33,900),(34,550),(35,500),(37,900),(38,400),(39,600),(40,550),(41,550),
    (42,500),(43,550),(44,550),(45,700),(46,550),(47,600),(48,550),(52,400)) s(code, fee) on s.code = w.code
 where w.code between 1 and 58
on conflict do nothing;

insert into public.store_delivery_rates (profile, wilaya_code, home_fee, stopdesk_fee)
select 'hn', w.code, h.fee, s.fee
  from public.wilayas w
  left join (values (1,1150),(2,550),(3,550),(4,550),(5,550),(6,550),(7,550),(8,1100),(9,400),(10,550),(11,1200),(12,550),(13,550),(14,550),(15,500),(16,200),(17,550),(18,550),(19,550),(20,550),(21,550),(22,550),(23,550),(24,550),(25,550),(26,500),(27,550),(28,550),(29,550),(30,600),(31,550),(32,550),(33,1250),(34,550),(35,400),(36,550),(37,1200),(38,550),(39,550),(40,550),(41,550),(42,400),(43,550),(44,550),(45,850),(46,550),(47,550),(48,550),(49,800),(50,900),(51,550),(52,550),(53,1000),(54,1000),(55,550),(56,1300),(57,900),(58,700)) h(code, fee) on h.code = w.code
  left join (values (1,500),(2,350),(3,350),(4,350),(5,350),(6,350),(7,350),(8,500),(9,250),(10,350),(11,500),(12,350),(13,350),(14,350),(15,300),(16,200),(17,299),(19,300),(20,300),(21,300),(22,300),(23,300),(24,300),(25,300),(26,300),(27,300),(28,300),(29,300),(30,300),(31,350),(33,700),(34,350),(35,300),(37,700),(38,200),(39,400),(40,350),(41,350),(42,300),(43,350),(44,350),(45,500),(46,350),(47,400),(48,350),(52,200)) s(code, fee) on s.code = w.code
 where w.code between 1 and 58
on conflict do nothing;
