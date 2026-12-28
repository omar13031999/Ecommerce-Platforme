import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getStoreData } from '@/lib/store/catalog';
import { dzd, imgUrl } from '@/lib/store/shared';
import { OrderForm } from '../../_components/order-form';
import { Gallery } from '../../_components/gallery';
import { ProductCard } from '../../_components/product-card';
import { StorePixel } from '../../_components/pixel';

export const revalidate = 300;

async function find(slug: string) {
  const s = await getStoreData();
  return { s, p: s.enabled ? s.products.find((x) => x.slug === decodeURIComponent(slug)) : undefined };
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { p } = await find((await params).slug);
  if (!p) return {};
  return { title: p.name, description: p.hook ?? p.description ?? undefined, openGraph: { title: p.name, images: [imgUrl(p.images[0] ?? '', 800)] } };
}

export default async function ProductPage({ params }: { params: Promise<{ slug: string }> }) {
  const { s, p } = await find((await params).slug);
  if (!p) notFound();
  const save = p.compareAt ? p.compareAt - p.price : 0;
  const more = s.products.filter((x) => x.category === p.category && x.slug !== p.slug).slice(0, 4);
  const rates = s.rates[p.profile] ?? {};
  return (
    <div className="mx-auto max-w-[560px] px-3.5">
      <StorePixel ids={s.pixelIds} event={{ name: 'ViewContent', data: { content_ids: [p.slug], content_name: p.name, content_type: 'product', value: p.price, currency: 'DZD' } }} />
      <Link href="/store" className="mt-2.5 inline-block text-sm font-bold text-neutral-500">→ كل المنتجات</Link>
      <Gallery images={p.images} alt={p.name} />
      <div className="pb-1 pt-1.5">
        <h1 className="text-[21px] font-black leading-snug">{p.name}</h1>
        {p.hook ? <p className="mt-1 text-[14.5px] text-neutral-500">{p.hook}</p> : null}
        <div className="my-2.5 flex items-center gap-2.5">
          <span className="text-[26px] font-black text-[#0A5E4D]">{dzd(p.price)}</span>
          {save > 0 ? <><span className="text-[15px] text-neutral-400 line-through">{dzd(p.compareAt!)}</span><span className="rounded-lg bg-[#FFE7DD] px-2 py-0.5 text-xs font-extrabold text-[#C2410C]">وفّر {dzd(save)}</span></> : null}
        </div>
        {p.description && p.description !== p.hook ? <p className="text-[14.5px] text-neutral-500">{p.description}</p> : null}
      </div>
      <OrderForm
        product={{ slug: p.slug, name: p.name, price: p.price, offers: p.offers, sizes: p.sizes, sku: p.sku ?? p.slug, sheetName: p.sheetName }}
        rates={rates}
        prefix={s.orderPrefix}
        sheetBackupUrl={s.sheetBackupUrl}
      />
      {more.length ? (
        <section>
          <h3 className="mb-2.5 mt-5 text-base font-black">منتجات قد تعجبك</h3>
          <div className="grid grid-cols-2 gap-2.5">{more.map((x) => <ProductCard key={x.slug} p={x} />)}</div>
        </section>
      ) : null}
    </div>
  );
}
