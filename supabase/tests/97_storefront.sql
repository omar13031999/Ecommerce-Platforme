\o /dev/null
\echo '--- storefront: orders priced server-side, idempotent, service role only, back-office RLS'
begin;
select tests.login(null);
create temp table ids as select tests.create_user('owner97@t', 'admin') as admin, tests.create_user('agent97@t', 'agent') as agent;
grant select on ids to authenticated, anon, service_role;
grant usage on schema tests to service_role; grant execute on all functions in schema tests to service_role;

insert into public.products (id, name, sku, selling_price) values
  ('00000000-0000-0000-0000-0000000000a1', 'Microscope', 'T97MIC', 4200),
  ('00000000-0000-0000-0000-0000000000a2', 'TN Pink', 'T97PINK', 5600),
  ('00000000-0000-0000-0000-0000000000a3', 'Belt', 'TTT', 1400);
insert into public.store_products (product_id, slug, published, offers, sizes, delivery_profile, sheet_name) values
  ('00000000-0000-0000-0000-0000000000a1', 't97-micro', true, '[{"qty":2,"price":7990,"old":8400,"title":"قطعتين"}]', '{}', 'std', 'ميكروسكوب علمي للأطفال'),
  ('00000000-0000-0000-0000-0000000000a2', 't97-pink', true, '[]', '{39,41,42}', 'hn', null),
  ('00000000-0000-0000-0000-0000000000a3', 't97-belt', true, '[{"qty":3,"price":2600,"title":"6 قطع"}]', '{}', 'std', null);

select tests.assert((select count(*) = 58 from public.store_delivery_rates where profile = 'std'), 'std rates seeded for 58 wilayas');
select tests.assert((select home_fee = 400 and stopdesk_fee = 250 from public.store_delivery_rates where profile = 'std' and wilaya_code = 16), 'std Alger rates');
select tests.assert((select home_fee = 200 from public.store_delivery_rates where profile = 'hn' and wilaya_code = 16), 'hn Alger rate');

-- Browsers (anon) and logged-in users cannot call the intake function.
set role anon;
do $$ begin
  perform public.store_place_order('{"external_id":"Omar0001","slug":"t97-micro","customer_name":"X","phone":"0661000000","wilaya":"16","commune":"A"}');
  raise exception 'anon could place an order';
exception when insufficient_privilege then null; end $$;
reset role;
select tests.login((select agent from ids)); set role authenticated;
do $$ begin
  perform public.store_place_order('{"external_id":"Omar0001","slug":"t97-micro","customer_name":"X","phone":"0661000000","wilaya":"16","commune":"A"}');
  raise exception 'authenticated could place an order';
exception when insufficient_privilege then null; end $$;
reset role; select tests.login(null);

set role service_role;
-- 2-piece offer, stop desk Alger: 7990 + 250, price taken from the offer (not from the request).
create temp table r1 as select public.store_place_order('{"external_id":"Omar0001","slug":"t97-micro","offer":1,"customer_name":"Test Client","phone":"+213 661 23 45 67","wilaya":"16","commune":"Bab Ezzouar","delivery_type":"stopdesk","utm_source":"fb","total":1}') as r;
select tests.assert((select (r ->> 'created')::boolean and (r ->> 'total')::numeric = 8240 from r1), 'offer order created with server-side total 8240');
select tests.assert((select o.source = 'api' and o.phone = '0661234567' and o.delivery_type = 'stopdesk' and o.delivery_fee = 250
                            and o.wilaya_code = 16 and o.utm_source = 'fb' and not o.needs_review
                       from public.orders o where o.external_id = 'Omar0001'), 'order fields');
select tests.assert((select i.product_id = '00000000-0000-0000-0000-0000000000a1' and i.quantity = 2 and i.unit_price = 3995
                            and i.product_name = 'ميكروسكوب علمي للأطفال' and i.match_status = 'matched'
                       from public.order_items i join public.orders o on o.id = i.order_id where o.external_id = 'Omar0001'), 'line linked to the product');
-- Retry with the same id returns the same order.
select tests.assert((public.store_place_order('{"external_id":"Omar0001","slug":"t97-micro","customer_name":"Test Client","phone":"0661234567","wilaya":"16","commune":"B"}') ->> 'created')::boolean = false, 'idempotent');
select tests.assert((select count(*) = 1 from public.orders where external_id = 'Omar0001'), 'one order only');

-- Offer whose total does not divide evenly: cents go to the discount, total stays exact.
select tests.assert((public.store_place_order('{"external_id":"Omar0002","slug":"t97-belt","offer":1,"customer_name":"Ali","phone":"0770000000","wilaya":"1","commune":"Adrar"}') ->> 'total')::numeric = 2600 + 1350, 'uneven offer total exact');

-- Sizes: required, must be one of the product sizes; hn profile.
do $$ begin
  perform public.store_place_order('{"external_id":"Omar0003","slug":"t97-pink","customer_name":"Ali","phone":"0770000000","wilaya":"16","commune":"A"}');
  raise exception 'size not required';
exception when invalid_parameter_value then null; end $$;
do $$ begin
  perform public.store_place_order('{"external_id":"Omar0003","slug":"t97-pink","size":"44","customer_name":"Ali","phone":"0770000000","wilaya":"16","commune":"A"}');
  raise exception 'unknown size accepted';
exception when invalid_parameter_value then null; end $$;
select tests.assert((public.store_place_order('{"external_id":"Omar0003","slug":"t97-pink","size":"41","qty":2,"customer_name":"Ali","phone":"0770000000","wilaya":"16","commune":"A"}') ->> 'total')::numeric = 5600 * 2 + 200, 'size order with hn fee');
select tests.assert((select i.variant = '41' and i.product_name = 'TN Pink - مقاس 41' from public.order_items i join public.orders o on o.id = i.order_id where o.external_id = 'Omar0003'), 'size kept on the line');

-- A store price overrides the catalogue price (catalogue untouched).
reset role;
update public.store_products set price = 5000 where slug = 't97-pink';
set role service_role;
select tests.assert((public.store_place_order('{"external_id":"Omar0007","slug":"t97-pink","size":"39","customer_name":"Ali","phone":"0770000002","wilaya":"16","commune":"A"}') ->> 'total')::numeric = 5000 + 200, 'store price used');
reset role;
select tests.assert((select selling_price = 5600 from public.products where sku = 'T97PINK'), 'catalogue price untouched');
set role service_role;

-- Invalid phone, unpublished product.
do $$ begin
  perform public.store_place_order('{"external_id":"Omar0004","slug":"t97-pink","size":"41","customer_name":"Ali","phone":"0212345678","wilaya":"16","commune":"A"}');
  raise exception 'bad phone accepted';
exception when invalid_parameter_value then null; end $$;
reset role;
update public.store_products set published = false where slug = 't97-belt';
set role service_role;
do $$ begin
  perform public.store_place_order('{"external_id":"Omar0005","slug":"t97-belt","customer_name":"Ali","phone":"0770000000","wilaya":"16","commune":"A"}');
  raise exception 'unpublished product sold';
exception when invalid_parameter_value then null; end $$;

-- Abandoned form: recorded for the confirmers, flagged for review, size/commune optional.
select public.store_place_order('{"external_id":"S00abc12","slug":"t97-pink","abandoned":true,"customer_name":"Karim","phone":"0550000000","wilaya":"31"}');
select tests.assert((select o.needs_review and o.review_reason like 'طلبية متروكة%' from public.orders o where o.external_id = 'S00abc12'), 'abandoned order flagged');
-- Wilaya without stop desk in the price list: order kept, flagged.
select public.store_place_order('{"external_id":"Omar0006","slug":"t97-micro","customer_name":"Ali","phone":"0770000001","wilaya":"18","commune":"Jijel","delivery_type":"stopdesk"}');
select tests.assert((select o.needs_review and o.delivery_fee = 0 from public.orders o where o.external_id = 'Omar0006'), 'missing fee flagged');
reset role;

-- Back office: agents read store products but cannot edit them or the settings; owner can.
select tests.login((select agent from ids)); set role authenticated;
select tests.assert((select count(*) = 3 from public.store_products), 'agent reads store products');
update public.store_products set compare_at_price = 1 where slug = 't97-pink';
update public.store_settings set enabled = true;
reset role; select tests.login(null);
select tests.assert((select compare_at_price is null from public.store_products where slug = 't97-pink'), 'agent cannot edit store product');
select tests.assert((select not enabled from public.store_settings), 'agent cannot edit store settings');
select tests.login((select admin from ids)); set role authenticated;
update public.store_settings set enabled = true, pixel_ids = '{370001996112682}';
update public.store_products set compare_at_price = 9700 where slug = 't97-pink';
reset role; select tests.login(null);
select tests.assert((select enabled from public.store_settings), 'owner edits settings');
select tests.assert((select compare_at_price = 9700 from public.store_products where slug = 't97-pink'), 'owner edits store product');
-- anon sees nothing
set role anon;
do $$ begin
  perform 1 from public.store_products;
  raise exception 'anon reads store products';
exception when insufficient_privilege then null; end $$;
reset role;
rollback;
\o
\echo ok
