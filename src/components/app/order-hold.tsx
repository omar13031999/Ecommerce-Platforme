'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { holdOrder } from '@/lib/actions/orders';

/**
 * Shared pool: a confirmer who opens an order holds it (10 minutes, renewed every 4 while the page
 * stays open) so the other confirmers stop seeing it. If someone else is already on it, she is told
 * who and sent back to her list.
 */
export function OrderHold({ orderId }: { orderId: string }) {
  const t = useTranslations();
  const router = useRouter();
  useEffect(() => {
    let stop = false;
    const take = async () => {
      const r = await holdOrder({ orderId });
      if (stop || !r.ok || !r.data || r.data.ok) return;
      stop = true;
      toast.error(r.data.heldBy ? t('crm.heldBy', { name: r.data.heldBy }) : t('errors.held_by_other'));
      router.replace('/orders');
    };
    void take();
    const timer = setInterval(() => void take(), 4 * 60_000);
    return () => { stop = true; clearInterval(timer); };
  }, [orderId, router, t]);
  return null;
}
