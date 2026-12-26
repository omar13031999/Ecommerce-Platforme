'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { DeliveryRates, StoreOffer } from '@/lib/store/catalog';
import { WILAYAS_AR, WILAYAS_FR, dzd, normalizePhone, orderSubtotal, validPhone } from '@/lib/store/shared';
import { identify, track } from './pixel';

type Props = {
  product: { slug: string; name: string; price: number; offers: StoreOffer[]; sizes: string[]; sku: string; sheetName: string };
  rates: DeliveryRates;
  prefix: string;
  sheetBackupUrl: string | null;
};
type Field = 'name' | 'phone' | 'wilaya' | 'commune' | 'size';

const BACKUP_URL = 'https://family-one-xi.vercel.app/api/order';
const input = 'w-full rounded-xl border-[1.5px] bg-[#FCFBF8] p-3 text-base outline-none focus:border-[#0E7C66]';

export function OrderForm({ product: P, rates, prefix, sheetBackupUrl }: Props) {
  const opts = useMemo(() => [{ qty: 1, price: P.price, title: 'قطعة واحدة', old: null as number | null | undefined }, ...P.offers], [P]);
  const hasOffers = opts.length > 1;
  const [offer, setOffer] = useState(0);
  const [qty, setQty] = useState(1);
  const [size, setSize] = useState<string | null>(P.sizes.length === 1 ? P.sizes[0] ?? null : null);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [wilaya, setWilaya] = useState(0);
  const [commune, setCommune] = useState('');
  const [dtype, setDtype] = useState<'home' | 'stopdesk'>('home');
  const [bad, setBad] = useState<Field[]>([]);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ phone: string } | null>(null);
  const [inView, setInView] = useState(true);
  const formRef = useRef<HTMLElement>(null);
  const state = useRef({ ic: false, done: false, abandoned: false, session: '' });
  const live = useRef({ name, phone, wilaya, commune, dtype, size, offer, qty });
  live.current = { name, phone, wilaya, commune, dtype, size, offer, qty };

  const r = wilaya ? rates[String(wilaya)] : undefined;
  const stopOff = !!wilaya && (r?.stop == null);
  useEffect(() => { if (stopOff && dtype === 'stopdesk') setDtype('home'); }, [stopOff, dtype]);
  const fee = wilaya ? (dtype === 'stopdesk' ? r?.stop : r?.home) ?? null : undefined;
  const sub = orderSubtotal(P.price, P.offers, offer, qty);
  const total = sub.amount + (typeof fee === 'number' ? fee : 0);

  const utm = () => {
    const q = new URLSearchParams(window.location.search);
    return { utm_source: q.get('utm_source'), utm_campaign: q.get('utm_campaign'), utm_content: q.get('utm_content') };
  };
  const ic = () => {
    if (state.current.ic) return;
    state.current.ic = true;
    track('InitiateCheckout', { content_ids: [P.slug], content_type: 'product', num_items: sub.units, value: total, currency: 'DZD' });
  };
  const clear = (f: Field) => setBad((b) => b.filter((x) => x !== f));

  function body(externalId: string, abandoned: boolean) {
    const v = live.current;
    return {
      external_id: externalId, slug: P.slug, offer: v.offer, qty: v.qty, size: v.size, customer_name: v.name.trim(),
      phone: normalizePhone(v.phone), wilaya: v.wilaya || null, commune: v.commune.trim() || null, delivery_type: v.dtype, abandoned, ...utm(),
    };
  }

  /**
   * Copy of the order in the Google Sheet (sheet reports). When the platform already recorded it, the sheet import
   * recognises the order id and skips the row (no duplicate); when the platform could not be reached, the row is
   * the order and the sheet import creates it.
   */
  function writeSheet(b: ReturnType<typeof body>, beacon: boolean, recorded: boolean) {
    if (!sheetBackupUrl) return;
    const s = orderSubtotal(P.price, P.offers, b.offer, b.qty);
    const f = b.wilaya ? (b.delivery_type === 'stopdesk' ? rates[String(b.wilaya)]?.stop : rates[String(b.wilaya)]?.home) ?? 0 : 0;
    const payload = JSON.stringify({
      action: 'addOrderss', orderId: b.external_id, name: b.customer_name, phone: b.phone,
      product: `${P.sheetName}${b.size ? ` - مقاس ${b.size}` : ''} x${s.units}`, qty: s.units, address: '',
      state: b.wilaya ? WILAYAS_FR[b.wilaya - 1] : '', commune: b.commune ?? '', total: s.amount + f, deleveryPrice: f,
      deliveryType: b.delivery_type === 'stopdesk' ? 'stopdesk' : 'home',
      note: [b.abandoned ? 'متروك ⚠️' : 'مكتمل ✅', recorded ? 'المتجر' : 'المتجر (احتياطي)', b.offer ? opts[b.offer]?.title ?? '' : ''].filter(Boolean).join(' · '),
      choix: b.size ?? '', sku: P.sku,
    });
    for (const u of [sheetBackupUrl, BACKUP_URL]) {
      if (beacon && navigator.sendBeacon) navigator.sendBeacon(u, new Blob([payload], { type: 'text/plain;charset=utf-8' }));
      else fetch(u, { method: 'POST', mode: 'no-cors', keepalive: true, headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: payload }).catch(() => {});
    }
  }

  useEffect(() => {
    state.current.session = prefix + String(Math.floor(Math.random() * 1e9)).padStart(9, '0'); // same id shape as orders: the sheet import recognises it
    const abandon = () => {
      const s = state.current;
      if (s.done || s.abandoned) return;
      const b = body(s.session, true);
      if (b.customer_name.length < 2 || !validPhone(b.phone)) return;
      s.abandoned = true;
      const blob = new Blob([JSON.stringify(b)], { type: 'text/plain;charset=utf-8' });
      const sent = Boolean(navigator.sendBeacon?.('/api/store/order', blob));
      writeSheet(b, true, sent);
    };
    const vis = () => { if (document.visibilityState === 'hidden') abandon(); };
    window.addEventListener('pagehide', abandon);
    document.addEventListener('visibilitychange', vis);
    const io = new IntersectionObserver(([e]) => setInView(Boolean(e?.isIntersecting)), { threshold: 0.1 });
    if (formRef.current) io.observe(formRef.current);
    return () => { window.removeEventListener('pagehide', abandon); document.removeEventListener('visibilitychange', vis); io.disconnect(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setErr('');
    const ph = normalizePhone(phone);
    const b: Field[] = [];
    if (P.sizes.length && !size) b.push('size');
    if (name.trim().length < 3) b.push('name');
    if (!validPhone(ph)) b.push('phone');
    if (!wilaya) b.push('wilaya');
    if (commune.trim().length < 2) b.push('commune');
    setBad(b);
    if (b.length) {
      setErr(b.length === 1 && b[0] === 'phone' ? 'رقم الهاتف لازم يبدأ بـ 05 أو 06 أو 07 وفيه 10 أرقام' : b.length === 1 && b[0] === 'size' ? 'اختر المقاس' : 'عمّر المعلومات المعلّمة بالأحمر');
      document.getElementById(`f-${b[0]}`)?.scrollIntoView({ block: 'center' });
      return;
    }
    setBusy(true);
    const orderId = prefix + Date.now().toString().slice(-9);
    const data = body(orderId, false);
    state.current.done = true;
    let ok = false;
    for (let attempt = 0; attempt < 2 && !ok; attempt++) {
      try {
        const res = await fetch('/api/store/order', { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(data), keepalive: true });
        if (res.ok) ok = true;
        else if (res.status === 400) {
          const j = await res.json().catch(() => ({}));
          state.current.done = false;
          setBusy(false);
          setErr(j.error === 'invalid_phone' ? 'رقم الهاتف غير صحيح' : 'تحقق من المعلومات وعاود');
          return;
        }
      } catch { /* network: retry once, then keep it in the sheet */ }
    }
    writeSheet(data, false, ok);
    const parts = name.trim().split(/\s+/);
    identify({ ph: `213${ph.slice(1)}`, fn: parts[0] ?? '', ln: parts.slice(1).join(' '), ct: commune.trim(), st: WILAYAS_AR[wilaya - 1] ?? '', country: 'dz', external_id: ph });
    track('Purchase', { content_ids: [P.slug], content_name: P.name, content_type: 'product', num_items: sub.units, value: total, currency: 'DZD' }, { eventID: orderId });
    setDone({ phone: ph });
    setBusy(false);
    formRef.current?.scrollIntoView({ behavior: 'smooth' });
  }

  const cls = (f: Field) => `${input} ${bad.includes(f) ? 'border-[#E0352B] bg-[#FFF3F2]' : 'border-[#E5E1D8]'}`;
  const label = 'mb-1 mt-2.5 block text-sm font-bold';

  return (
    <>
      <section ref={formRef} id="order" className="my-2.5 rounded-2xl border border-[#E5E1D8] bg-white p-3.5">
        {done ? (
          <div className="py-5 text-center">
            <div className="text-5xl">🎉</div>
            <h3 className="my-1.5 text-xl font-black">تم تسجيل طلبك!</h3>
            <p>راح نتصلو بيك على <b dir="ltr">{done.phone}</b> باش نأكدو.</p>
            <a href="/store" className="mt-3 inline-block text-sm font-bold text-neutral-500">→ شوف منتجات أخرى</a>
          </div>
        ) : (
          <form onSubmit={submit} noValidate>
            <h3 className="mb-2.5 text-base font-black">أكمل طلبك — الدفع عند الاستلام</h3>
            {hasOffers ? (
              <>
                <span className={label}>اختر العرض</span>
                <div className="grid gap-2">
                  {opts.map((o, i) => (
                    <button type="button" key={i} onClick={() => { setOffer(i); ic(); }}
                      className={`flex items-center justify-between rounded-xl border-2 px-3 py-2.5 font-bold ${i === offer ? 'border-[#0E7C66] bg-[#EAF7F3]' : 'border-[#E5E1D8]'}`}>
                      <span>{o.title}</span>
                      <span><span className="font-black text-[#0A5E4D]">{dzd(o.price)}</span> {o.old ? <small className="text-neutral-400 line-through">{dzd(o.old)}</small> : null}</span>
                    </button>
                  ))}
                </div>
              </>
            ) : (
              <>
                <span className={label}>الكمية</span>
                <div className="flex items-center gap-2.5">
                  <button type="button" className="h-10 w-10 rounded-xl border-[1.5px] border-[#E5E1D8] text-xl font-extrabold" onClick={() => { setQty((q) => Math.max(1, q - 1)); ic(); }}>−</button>
                  <span className="w-12 text-center text-lg font-extrabold">{qty}</span>
                  <button type="button" className="h-10 w-10 rounded-xl border-[1.5px] border-[#E5E1D8] text-xl font-extrabold" onClick={() => { setQty((q) => Math.min(10, q + 1)); ic(); }}>+</button>
                </div>
              </>
            )}
            {P.sizes.length ? (
              <>
                <span className={label}>المقاس</span>
                <div id="f-size" className="flex flex-wrap gap-2">
                  {P.sizes.map((s) => (
                    <button type="button" key={s} onClick={() => { setSize(s); clear('size'); ic(); }}
                      className={`min-w-[52px] rounded-xl border-2 py-2 font-extrabold ${s === size ? 'border-[#0E7C66] bg-[#0E7C66] text-white' : bad.includes('size') ? 'border-[#E0352B]' : 'border-[#E5E1D8]'}`}>{s}</button>
                  ))}
                </div>
              </>
            ) : null}
            <label className={label} htmlFor="f-name">الاسم الكامل</label>
            <input id="f-name" className={cls('name')} autoComplete="name" placeholder="الاسم واللقب" value={name} onFocus={ic} onChange={(e) => { setName(e.target.value); clear('name'); }} />
            <label className={label} htmlFor="f-phone">رقم الهاتف</label>
            <input id="f-phone" className={cls('phone')} type="tel" inputMode="tel" autoComplete="tel" placeholder="05 / 06 / 07 ..." value={phone} onFocus={ic} onChange={(e) => { setPhone(e.target.value); clear('phone'); }} />
            <label className={label} htmlFor="f-wilaya">الولاية</label>
            <select id="f-wilaya" className={cls('wilaya')} value={wilaya || ''} onFocus={ic} onChange={(e) => { setWilaya(Number(e.target.value) || 0); clear('wilaya'); }}>
              <option value="">اختر الولاية</option>
              {WILAYAS_AR.map((w, i) => <option key={w} value={i + 1}>{String(i + 1).padStart(2, '0')} - {w}</option>)}
            </select>
            <label className={label} htmlFor="f-commune">البلدية</label>
            <input id="f-commune" className={cls('commune')} placeholder="اسم البلدية" value={commune} onFocus={ic} onChange={(e) => { setCommune(e.target.value); clear('commune'); }} />
            <span className={label}>نوع التوصيل</span>
            <div className="grid grid-cols-2 gap-2">
              {(['home', 'stopdesk'] as const).map((d) => {
                const off = d === 'stopdesk' && stopOff;
                const f = !wilaya ? 'اختر الولاية' : d === 'home' ? (r?.home != null ? dzd(r.home) : 'يُحدد عند التأكيد') : r?.stop != null ? dzd(r.stop) : 'غير متوفر في ولايتك';
                return (
                  <button type="button" key={d} disabled={off} onClick={() => { setDtype(d); ic(); }}
                    className={`rounded-xl border-2 p-2 text-center text-sm font-bold ${dtype === d ? 'border-[#0E7C66] bg-[#EAF7F3]' : 'border-[#E5E1D8]'} ${off ? 'opacity-45' : ''}`}>
                    {d === 'home' ? '🏠 للدار' : '🏢 للمكتب'}<small className="block font-medium text-neutral-500">{f}</small>
                  </button>
                );
              })}
            </div>
            <div className="mt-3.5 border-t border-dashed border-[#E5E1D8] pt-2.5 text-[14.5px]">
              <div className="flex justify-between py-0.5"><span>{P.name} × {sub.units}{size ? ` (مقاس ${size})` : ''}</span><span>{dzd(sub.amount)}</span></div>
              <div className="flex justify-between py-0.5"><span>التوصيل</span><span>{fee === undefined ? 'اختر الولاية' : fee === null ? 'يُحدد عند التأكيد' : dzd(fee)}</span></div>
              <div className="flex justify-between py-0.5 text-[17px] font-black text-[#0A5E4D]"><span>المجموع</span><span>{dzd(total)}</span></div>
            </div>
            <button type="submit" disabled={busy} className="mt-3.5 w-full rounded-xl bg-[#FF6B3D] py-3.5 text-lg font-extrabold text-white shadow-[0_6px_18px_rgba(255,107,61,.35)] disabled:opacity-70">
              {busy ? '⏳ جاري التسجيل...' : '✅ تأكيد الطلب'}
            </button>
            {err ? <div className="mt-2.5 rounded-xl border border-[#F5C2BE] bg-[#FFF3F2] px-3 py-2 text-sm font-bold text-[#E0352B]">{err}</div> : null}
            <p className="mt-2 text-center text-xs text-neutral-500">نتصلو بيك باش نأكدو الطلب قبل الإرسال</p>
          </form>
        )}
      </section>
      {!inView && !done ? (
        <div className="fixed inset-x-0 bottom-0 z-30 border-t border-[#E5E1D8] bg-white px-3.5 pb-[calc(9px+env(safe-area-inset-bottom))] pt-2.5">
          <button type="button" onClick={() => formRef.current?.scrollIntoView({ behavior: 'smooth' })} className="w-full rounded-xl bg-[#FF6B3D] py-2.5 font-extrabold text-white">اطلب الآن — {dzd(opts[offer]?.price ?? P.price)}</button>
        </div>
      ) : null}
    </>
  );
}
