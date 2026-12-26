'use client';
import Script from 'next/script';
import { useEffect } from 'react';

type Fbq = ((...args: unknown[]) => void) & { callMethod?: unknown; queue?: unknown[] };
declare global {
  interface Window { fbq?: Fbq; _fbq?: Fbq; __storePx?: string[] }
}

/** Every store page reports to all the store pixels (general pixels, set in the back office). */
export function track(event: string, data: Record<string, unknown> = {}, opt: Record<string, unknown> = {}) {
  const ids = typeof window !== 'undefined' ? window.__storePx ?? [] : [];
  ids.forEach((id) => window.fbq?.('trackSingle', id, event, data, opt));
}

/** Re-init with hashed-by-Meta customer data (advanced matching) before Purchase. */
export function identify(user: Record<string, string>) {
  (window.__storePx ?? []).forEach((id) => window.fbq?.('init', id, user));
}

function ensureFbq() {
  if (window.fbq) return;
  const n: Fbq = function (...args: unknown[]) {
    if (n.callMethod) (n.callMethod as (...a: unknown[]) => void).apply(n, args); else n.queue!.push(args);
  } as Fbq;
  Object.assign(n, { push: n, loaded: true, version: '2.0', queue: [] });
  window.fbq = n;
  window._fbq = n;
}

export function StorePixel({ ids, event }: { ids: string[]; event?: { name: string; data: Record<string, unknown> } }) {
  useEffect(() => {
    if (!ids.length) return;
    ensureFbq();
    if (!window.__storePx) {
      window.__storePx = ids;
      ids.forEach((id) => window.fbq!('init', id));
    }
    track('PageView');
    if (event) track(event.name, event.data);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  if (!ids.length) return null;
  return <Script id="fb-pixel" src="https://connect.facebook.net/en_US/fbevents.js" strategy="afterInteractive" />;
}
