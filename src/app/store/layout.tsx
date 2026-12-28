/* eslint-disable @next/next/no-img-element -- small local brand logo */
import type { Metadata } from 'next';
import Link from 'next/link';
import { ShoppingBag, Wallet } from 'lucide-react';
import styles from './storefront.module.css';
import { getStoreData } from '@/lib/store/catalog';

export const revalidate = 300;

export async function generateMetadata(): Promise<Metadata> {
  const s = await getStoreData();
  return {
    title: { default: `${s.name} · الدفع عند الاستلام`, template: `%s · ${s.name}` },
    description: `${s.name} — الدفع عند الاستلام والتوصيل لـ 58 ولاية.`,
    robots: { index: true, follow: true },
  };
}

export default async function StoreLayout({ children }: { children: React.ReactNode }) {
  const s = await getStoreData();
  return (
    <div dir="rtl" lang="ar" className={styles.store}>
      <header className={styles.header}>
        <div className={styles.headerInner}>
          <Link href="/store" className={styles.brand}>
            {s.name.trim().toLowerCase() === 'family one' ? (
              <img src="/store-family-one-logo.webp" alt={s.name} width={112} height={62} className={styles.brandLogo} />
            ) : <>
              <span className={styles.brandMark}><ShoppingBag size={21} aria-hidden="true" /></span>
              <span dir="auto">{s.name}</span>
            </>}
          </Link>
          <span className={styles.payment}><Wallet size={15} aria-hidden="true" />الدفع عند الاستلام</span>
        </div>
      </header>
      <main>{children}</main>
      <footer className="px-3 pb-24 pt-5 text-center text-xs text-neutral-500">{s.name} · التوصيل لـ 58 ولاية · نتصلو بيك باش نأكدو الطلب</footer>
    </div>
  );
}
