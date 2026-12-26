/* eslint-disable @next/next/no-img-element -- remote images go through the wsrv.nl resizer */
import Link from 'next/link';
import type { StoreProduct } from '@/lib/store/catalog';
import { dzd, imgUrl } from '@/lib/store/shared';

export function ProductCard({ p }: { p: StoreProduct }) {
  const off = p.compareAt ? Math.round((1 - p.price / p.compareAt) * 100) : 0;
  return (
    <Link href={`/store/p/${encodeURIComponent(p.slug)}`} className="flex flex-col overflow-hidden rounded-2xl border border-[#E5E1D8] bg-white">
      <div className="relative aspect-square bg-neutral-100">
        <img src={imgUrl(p.images[0] ?? '', 360)} alt={p.name} loading="lazy" decoding="async" className="h-full w-full object-cover" />
        {off > 0 ? <span className="absolute right-2 top-2 rounded-lg bg-[#FF6B3D] px-2 py-0.5 text-[11px] font-extrabold text-white">-{off}%</span> : null}
      </div>
      <div className="min-h-[38px] px-2.5 pt-2 text-[13.5px] font-bold leading-snug">{p.name}</div>
      <div className="flex flex-wrap items-baseline gap-1.5 px-2.5 pb-2.5 pt-1">
        <span className="text-[15px] font-black text-[#0A5E4D]">{dzd(p.price)}</span>
        {p.compareAt ? <span className="text-xs text-neutral-400 line-through">{dzd(p.compareAt)}</span> : null}
      </div>
      <span className="mx-2.5 mb-2.5 rounded-lg bg-[#0E7C66] py-1.5 text-center text-[13px] font-bold text-white">اطلب الآن</span>
    </Link>
  );
}
