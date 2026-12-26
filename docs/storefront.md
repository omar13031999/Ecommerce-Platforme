# Storefront (المتجر) — public COD store inside the platform

> **بالعربية:** المتجر صار جزء من المنصة: `/store` للزبائن، و«المنتجات ← المتجر» للتسيير. السعر هو سعر البيع تاع المنتج
> في الكتالوج، والطلبية تدخل مباشرة للطلبيات (المصدر API) وتتوزع على المؤكدات كيما طلبيات الشيت. نسخة تتكتب في الشيت للتقارير،
> والاستيراد من الشيت يعرفها ويتخطاها (بلا تكرار)؛ إذا المنصة طاحت، سطر الشيت هو لي يدخل الطلبية.

## Where things are
| Item | Path |
| --- | --- |
| Public pages | `src/app/store` (`/store`, `/store/p/[slug]`) — Arabic, RTL, no session (middleware skips auth for `/store`, `/api/store`) |
| Order endpoint | `POST /api/store/order` → `store_place_order(jsonb)` (service role only) |
| Back office | `/products/store` (`products.manage`; store settings need `settings.manage`) |
| Data access | `src/lib/store/catalog.ts` — one cached read (`unstable_cache`, 5 min, tag `store`); back-office saves call `revalidateTag('store')` |
| Migration / tests | `20261226000048_storefront.sql`, `supabase/tests/97_storefront.sql`, `tests/store.test.ts` |

## Model
* `store_settings` (single row): enabled, name, **general pixel IDs** (every page reports to all of them), order prefix
  (`Omar…`), Google Sheet backup URL.
* `store_products`: one row per catalogue product shown in the store — slug, published, display name, category, hook,
  description, crossed-out price, images (URLs), sizes, offers `[{qty, price(total), old, title}]`, delivery profile,
  name written on the order line (`sheet_name`, keeps the landing-page naming), sort order.
  **The selling price is `products.selling_price`** — change it in *Produits* and the store follows (≤ 5 min cache).
* `store_delivery_rates (profile, wilaya, home_fee, stopdesk_fee)`: customer delivery prices; seeded `std` (Family One
  pages) and `hn` (Hanoutna: TN shoes, smart flush). `null` = not offered (stop desk button disabled).

## Order flow
1. The page posts `{external_id: Omar<9 digits>, slug, offer|qty, size, customer…, utm…}`.
2. `store_place_order` re-prices everything from the database (never trusts the browser), validates phone / wilaya /
   size, computes the delivery fee, inserts the order with `source = 'api'` and a **matched** product line
   (`product_id` set — no SKU guessing), so auto-assignment, duplicate detection and the blacklist run as usual.
   Retries with the same `external_id` return the same order (idempotent).
3. Abandoned forms (name + valid phone, page hidden) are sent with `abandoned: true` → order flagged *à vérifier*
   «طلبية متروكة», like the `متروك` rows of the sheet.
4. Every order (and abandoned form) is also written to the Google Sheet backup (`addOrderss`) for the sheet reports.
   The sheet import skips rows whose order id belongs to an order the store already recorded (`blankStoreRows`
   in `sheets-sync.ts`, any column mapping) — no duplicate. If the platform did not answer (network / 5xx twice),
   that sheet row is the order and the import creates it — nothing is lost.
5. Pixel events: PageView, ViewContent, InitiateCheckout (once), Purchase (eventID = order id, advanced matching).

## Going live (owner)
1. Merge the branch into the production branch (applies the migration at build).
2. *Produits → Boutique → Importer les produits des landing pages*: preview, then import (links existing products by
   unique SKU or exact name, creates the others; option to apply the landing-page prices).
3. Check prices, tick *Boutique ouverte*, save. Ads can then point to `https://<platform>/store/p/<slug>`.

Not done yet: Conversions API (server-side events), custom domain, image upload (images are URLs).
