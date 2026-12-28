import { Phone, Truck } from 'lucide-react';
import { getStoreData } from '@/lib/store/catalog';
import { STORE_CATEGORIES } from '@/lib/store/shared';
import { ProductCard } from './_components/product-card';
import { StorePixel } from './_components/pixel';
import { CategoryChips } from './_components/category-chips';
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
  return (
    <div className={styles.catalog}>
      <StorePixel ids={s.pixelIds} />
      <section className={styles.hero} aria-label="التسوّق معنا">
        <div>
          <h1 className={styles.heroTitle}>اكتشف منتجاتنا</h1>
          <p className={styles.heroDescription}>اختر ما يناسبك واطلبه بسهولة.</p>
        </div>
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
      </section>
      <div className={styles.catalogBar}>
        <div>
          <h2 className={styles.sectionTitle}>{cat === 'all' ? 'جميع المنتجات' : cats.find(([k]) => k === cat)?.[1]}</h2>
          <p className={styles.count}>{list.length} منتج</p>
        </div>
        <CategoryChips cats={cats} active={cat} />
      </div>
      {list.length ? (
        <div className={styles.grid}>
          {list.map((p) => <ProductCard key={p.slug} p={p} />)}
        </div>
      ) : (
        <p className={styles.empty}>لا توجد منتجات لعرضها حالياً.</p>
      )}
    </div>
  );
}
