/* eslint-disable @next/next/no-img-element -- thumbnail images use the store image resizer */
import { Phone, Truck } from 'lucide-react';
import Link from 'next/link';
import { getStoreData } from '@/lib/store/catalog';
import { STORE_CATEGORIES, imgUrl } from '@/lib/store/shared';
import { ProductCard } from './_components/product-card';
import { StorePixel } from './_components/pixel';
import { CategoryChips } from './_components/category-chips';
import { AnimatedGrid } from './_components/animated-grid';
import styles from './storefront.module.css';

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
  // Show actual catalogue products from different sections in the welcome visual.
  const featured = s.products.filter((product, i, all) => all.findIndex((p) => p.category === product.category) === i).slice(0, 3);
  return (
    <div className={styles.catalog}>
      <StorePixel ids={s.pixelIds} />
      <section className={styles.hero} aria-label="التسوّق معنا">
        <div className={styles.heroContent}>
          <h1 className={styles.heroTitle}>تسوّق لكل العائلة</h1>
          <p className={styles.heroDescription}>اكتشف منتجاتنا واختر ما يناسبك.</p>
          <div className={styles.benefits}>
          <div className={styles.benefit}>
            <span className={styles.benefitIcon}><Truck size={19} aria-hidden="true" /></span>
            <span>التوصيل لـ 58 ولاية</span>
          </div>
          <div className={styles.benefit}>
            <span className={styles.benefitIcon}><Phone size={18} aria-hidden="true" /></span>
            <span>تأكيد الطلب بالهاتف</span>
          </div>
          </div>
        </div>
        {featured.length ? <div className={styles.heroVisual} aria-label="منتجات من المتجر">
          {featured.map((p) => <Link key={p.slug} href={`/store/p/${encodeURIComponent(p.slug)}`} className={styles.heroProduct} aria-label={p.name}>
            <img src={imgUrl(p.images[0] ?? '', 360)} alt={p.name} width={180} height={180} decoding="async" />
          </Link>)}
        </div> : null}
      </section>
      <div className={styles.catalogBar}>
        <div>
          <h2 className={styles.sectionTitle}>{cat === 'all' ? 'جميع المنتجات' : cats.find(([k]) => k === cat)?.[1]}</h2>
          <p className={styles.count}>{list.length} منتج</p>
        </div>
        <CategoryChips cats={cats} active={cat} />
      </div>
      {list.length ? (
        <AnimatedGrid key={cat}>
          {list.map((p) => <ProductCard key={p.slug} p={p} />)}
        </AnimatedGrid>
      ) : (
        <p className={styles.empty}>لا توجد منتجات لعرضها حالياً.</p>
      )}
    </div>
  );
}
