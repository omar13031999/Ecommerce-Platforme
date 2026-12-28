/* eslint-disable @next/next/no-img-element -- remote images go through the wsrv.nl resizer */
import Link from 'next/link';
import { ArrowLeft, Eye } from 'lucide-react';
import type { StoreProduct } from '@/lib/store/catalog';
import { dzd, imgUrl } from '@/lib/store/shared';
import styles from '../storefront.module.css';

export function ProductCard({ p }: { p: StoreProduct }) {
  const off = p.compareAt ? Math.round((1 - p.price / p.compareAt) * 100) : 0;
  const image = p.images[0] ?? '';
  return (
    <Link href={`/store/p/${encodeURIComponent(p.slug)}`} className={styles.card}>
      <div className={styles.imageFrame}>
        <img src={imgUrl(image, 360)} srcSet={`${imgUrl(image, 360)} 360w, ${imgUrl(image, 720)} 720w`}
          sizes="(max-width: 639px) 50vw, (max-width: 1023px) 33vw, 300px"
          alt={p.name} loading="lazy" decoding="async" className={styles.image} />
        <span className={styles.quickView} aria-hidden="true"><Eye size={17} /> عرض المنتج</span>
        {off > 0 ? <span dir="ltr" className={styles.discount}>-{off}%</span> : null}
      </div>
      <div className={styles.cardBody}>
        <div className={styles.name}><span className={styles.nameText}>{p.name}</span></div>
        <div className={styles.priceRow}>
          <span className={styles.price}>{dzd(p.price)}</span>
          {p.compareAt ? <span className={styles.oldPrice}>{dzd(p.compareAt)}</span> : null}
        </div>
        <span className={styles.cta}>اطلب الآن <ArrowLeft size={16} aria-hidden="true" className={styles.ctaArrow} /></span>
      </div>
    </Link>
  );
}
