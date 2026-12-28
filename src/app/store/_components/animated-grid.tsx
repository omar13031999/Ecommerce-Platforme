'use client';
import { useEffect, useRef } from 'react';
import type { ReactNode } from 'react';
import styles from '../storefront.module.css';

/** Animate each card once as it becomes visible; the catalogue stays visible without JS. */
export function AnimatedGrid({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const grid = ref.current;
    if (!grid || !('IntersectionObserver' in window) || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) {
          (entry.target as HTMLElement).dataset.enter = 'true';
          observer.unobserve(entry.target);
        }
      }
    }, { threshold: 0.14 });
    for (const card of Array.from(grid.children)) observer.observe(card);
    return () => observer.disconnect();
  }, []);
  return <div ref={ref} className={styles.grid}>{children}</div>;
}
