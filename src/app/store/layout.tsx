import type { Metadata } from 'next';
import Link from 'next/link';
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
    <div dir="rtl" lang="ar" className="min-h-screen bg-[#F6F4EF] text-[#16202A]">
      <header className="sticky top-0 z-20 bg-[#16202A] text-white">
        <div className="mx-auto flex h-[54px] max-w-[560px] items-center justify-between px-3.5">
          <Link href="/store" className="text-[19px] font-black tracking-wide">{s.name}</Link>
          <span className="rounded-full bg-white/10 px-2.5 py-1 text-xs">💵 الدفع عند الاستلام</span>
        </div>
      </header>
      <main className="mx-auto max-w-[560px] px-3.5">{children}</main>
      <footer className="px-3 pb-24 pt-5 text-center text-xs text-neutral-500">{s.name} · التوصيل لـ 58 ولاية · نتصلو بيك باش نأكدو الطلب</footer>
    </div>
  );
}
