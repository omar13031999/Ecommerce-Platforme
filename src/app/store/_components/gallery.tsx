'use client';
/* eslint-disable @next/next/no-img-element -- remote images go through the wsrv.nl resizer */
import { useRef, useState } from 'react';
import { imgUrl } from '@/lib/store/shared';

export function Gallery({ images, alt }: { images: string[]; alt: string }) {
  const [i, setI] = useState(0);
  const ref = useRef<HTMLDivElement>(null);
  return (
    <>
      <div ref={ref} className="flex aspect-square snap-x snap-mandatory overflow-x-auto bg-white [scrollbar-width:none]"
        onScroll={() => { const el = ref.current; if (el) setI(Math.round(Math.abs(el.scrollLeft) / el.clientWidth)); }}>
        {images.map((u, k) => (
          <img key={u + k} src={imgUrl(u, 640)} alt={alt} loading={k ? 'lazy' : 'eager'} fetchPriority={k ? 'auto' : 'high'} decoding="async"
            onError={(e) => { const t = e.currentTarget; if (!t.dataset.fb) { t.dataset.fb = '1'; t.src = u; } }}
            className="h-full w-full flex-none snap-center bg-white object-contain" />
        ))}
      </div>
      {images.length > 1 ? (
        <div className="flex justify-center gap-1.5 py-2">
          {images.map((u, k) => <span key={u + k} className={`h-[7px] rounded-full ${k === i ? 'w-[18px] bg-[#0E7C66]' : 'w-[7px] bg-[#CFCBC2]'}`} />)}
        </div>
      ) : null}
    </>
  );
}
