import { getStoreData } from '@/lib/store/catalog';
import { STORE_CATEGORIES } from '@/lib/store/shared';
import { ProductCard } from './_components/product-card';
import { StorePixel } from './_components/pixel';
import { CategoryChips } from './_components/category-chips';

export const revalidate = 300;

export default async function StoreHome({ searchParams }: { searchParams: Promise<{ c?: string }> }) {
  const s = await getStoreData();
  if (!s.enabled) {
    return <div className="py-20 text-center"><h1 className="text-xl font-black">المتجر يفتح قريباً</h1></div>;
  }
  const { c } = await searchParams;
  const used = new Set(s.products.map((p) => p.category));
  const cats = STORE_CATEGORIES.filter(([k]) => k === 'all' || used.has(k));
  const cat = cats.some(([k]) => k === c) ? c! : 'all';
  const list = s.products.filter((p) => cat === 'all' || p.category === cat);
  return (
    <>
      <StorePixel ids={s.pixelIds} />
      <div className="flex flex-wrap justify-center gap-1.5 py-2.5 text-xs text-neutral-500">
        {['🚚 58 ولاية', '💵 الدفع عند الاستلام', '📞 تأكيد بالهاتف'].map((x) => <span key={x} className="rounded-full border border-[#E5E1D8] bg-white px-2.5 py-0.5">{x}</span>)}
      </div>
      <CategoryChips cats={cats} active={cat} />
      <div className="grid grid-cols-2 gap-2.5 pb-8">
        {list.map((p) => <ProductCard key={p.slug} p={p} />)}
      </div>
    </>
  );
}
