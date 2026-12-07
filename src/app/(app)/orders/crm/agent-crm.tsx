'use client';
import Link from 'next/link';
import { useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { AlertTriangle, ChevronDown, Copy, ExternalLink, Home, Phone, PhoneMissed, Save, Send, Store } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input, Select } from '@/components/ui/input';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { CommuneSelect, type CommuneOption } from '@/components/app/commune-select';
import { PostponeDialog } from '@/components/app/postpone-dialog';
import { WhatsAppButton } from '@/components/app/whatsapp-button';
import { DeliveryBadge } from '@/components/app/status-badge';
import { cn } from '@/lib/utils';
import { formatDZD, formatDateTime, type AppLocale } from '@/lib/format';
import { CONFIRMATION_STATUSES, nextNoAnswer, type ConfirmationStatus, type DeliveryStatus } from '@/lib/domain/statuses';
import { changeConfirmationStatus, submitToDelivery, updateOrderCustomer, updateOrderItems } from '@/lib/actions/orders';
import { crmChoices, crmStatusClass, normalizePhone, successRate, type PhoneHistory } from './crm-status';

export type CrmItem = { id: string; product_id: string | null; product_name: string; quantity: number; unit_price: number };
export type CrmRow = {
  id: string; reference: number; version: number; customer_name: string; phone: string; phone2: string | null;
  address: string | null; wilaya_code: number | null; commune: string | null; delivery_type: 'home' | 'stopdesk';
  delivery_fee: number; discount: number; total_amount: number; confirmation_status: ConfirmationStatus;
  delivery_status: DeliveryStatus; tracking_number: string | null; postponed_until: string | null; ordered_at: string;
  needs_review: boolean; possible_duplicate_of: string | null; customer_blocked: boolean; assigned_to: string | null;
  order_items: CrmItem[];
};
export type CrmCatalogItem = { id: string; name: string; selling_price: number };
/** The earlier order a line probably duplicates (same phone, last 7 days). `visible`: this user can open it. */
export type CrmDuplicate = { id: string; reference: number; confirmation_status: ConfirmationStatus; ordered_at: string; visible: boolean };
/** Delivery companies this user may send parcels to (empty without the delivery.manage permission). Default first. */
export type CrmCarrier = { id: string; name: string };

const PLACEHOLDER_NAME = 'Client sans nom';
const EDITABLE_DELIVERY: DeliveryStatus[] = ['not_submitted', 'submission_failed'];

type Draft = {
  customer_name: string; phone: string; address: string; wilaya_code: number | null; commune: string;
  delivery_type: 'home' | 'stopdesk'; product_id: string | null; product_name: string; quantity: number; unit_price: number;
};

function draftOf(r: CrmRow): Draft {
  const it = r.order_items[0];
  return {
    customer_name: r.customer_name === PLACEHOLDER_NAME ? '' : r.customer_name,
    phone: r.phone ?? '', address: r.address ?? '', wilaya_code: r.wilaya_code, commune: r.commune ?? '', delivery_type: r.delivery_type,
    product_id: it?.product_id ?? null, product_name: it?.product_name ?? '', quantity: it?.quantity ?? 1, unit_price: Number(it?.unit_price ?? 0),
  };
}

/**
 * Confirmers' CRM: one editable line per order (name, phone, check, status, address, delivery type,
 * wilaya, commune, product, price, total, actions). On a phone every order is one short row
 * (status dot, name, #ref, phone, wilaya, total, status, call, send) that opens to edit the fields.
 */
export function AgentCrm({ rows, catalog, wilayas, communes, history, duplicates = {}, carriers = [], currentUserId, isManager }: {
  rows: CrmRow[]; catalog: CrmCatalogItem[]; wilayas: { code: number; name: string }[]; communes: CommuneOption[];
  history: Record<string, PhoneHistory>; duplicates?: Record<string, CrmDuplicate>; carriers?: CrmCarrier[]; currentUserId: string; isManager: boolean;
}) {
  const t = useTranslations();
  if (!rows.length) return <p className="p-8 text-center text-sm text-muted-foreground">{t('crm.empty')}</p>;
  const heads = ['customerName', 'phone', 'check', 'status', 'address', 'deliveryType', 'wilaya', 'commune', 'product', 'unitPrice', 'totalAmount', 'actions'] as const;
  return (
    <div className="md:overflow-x-auto">
      <table className="w-full text-sm max-md:block">
        <thead className="max-md:hidden">
          <tr className="bg-sidebar text-white">
            {heads.map((h) => (
              <th key={h} className="whitespace-nowrap px-2 py-2.5 text-center text-xs font-semibold first:rounded-ss-lg last:rounded-se-lg">
                {h === 'check' ? t('crm.check') : h === 'status' ? t('common.status') : h === 'actions' ? t('common.actions') : t(`orders.${h}`)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="max-md:block max-md:divide-y max-md:overflow-hidden max-md:rounded-xl max-md:border max-md:bg-card max-md:shadow-sm">
          {rows.map((r) => (
            <CrmLine key={`${r.id}:${r.version}`} row={r} catalog={catalog} wilayas={wilayas} communes={communes} carriers={carriers}
              history={history[normalizePhone(r.phone)]} duplicate={r.possible_duplicate_of ? duplicates[r.possible_duplicate_of] ?? null : null} canWork={(isManager || r.assigned_to === currentUserId) && EDITABLE_DELIVERY.includes(r.delivery_status)}
              isManager={isManager} />
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Cell({ label, className, hidden, children }: { label: string; className?: string; hidden?: boolean; children: React.ReactNode }) {
  return (
    <td className={cn('px-1.5 py-2 align-middle md:border-b', 'max-md:grid max-md:gap-1 max-md:p-0', hidden && 'max-md:hidden', className)}>
      <span className="text-[11px] font-medium text-muted-foreground md:hidden">{label}</span>
      {children}
    </td>
  );
}

function CrmLine({ row, catalog, wilayas, communes, carriers = [], history, duplicate = null, canWork, isManager }: {
  row: CrmRow; catalog: CrmCatalogItem[]; wilayas: { code: number; name: string }[]; communes: CommuneOption[]; carriers?: CrmCarrier[];
  history: PhoneHistory | undefined; duplicate?: CrmDuplicate | null; canWork: boolean; isManager: boolean;
}) {
  const t = useTranslations();
  const locale = useLocale() as AppLocale;
  const router = useRouter();
  const initial = useRef(draftOf(row)).current;
  const [d, setD] = useState<Draft>(initial);
  const [version, setVersion] = useState(row.version);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false); // phones: the short row opens to edit
  const single = row.order_items.length <= 1;
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setD((p) => ({ ...p, [k]: v }));

  const customerDirty = (['customer_name', 'phone', 'address', 'wilaya_code', 'commune', 'delivery_type'] as const).some((k) => d[k] !== initial[k]);
  const itemDirty = single && (d.product_id !== initial.product_id || d.product_name !== initial.product_name || d.quantity !== initial.quantity || d.unit_price !== initial.unit_price);
  const dirty = customerDirty || itemDirty;
  const otherLines = row.order_items.slice(1).reduce((s, i) => s + i.quantity * Number(i.unit_price), 0);
  const total = single
    ? d.quantity * d.unit_price + otherLines + Number(row.delivery_fee) - Number(row.discount)
    : Number(row.total_amount);
  const missing = [
    !d.customer_name.trim() && t('orders.customerName'),
    d.phone.replace(/\D/g, '').length < 9 && t('orders.phone'),
    !d.wilaya_code && t('orders.wilaya'),
    !d.commune.trim() && t('orders.commune'),
    d.delivery_type === 'home' && !d.address.trim() && t('orders.address'),
  ].filter(Boolean) as string[];
  const warn = (bad: boolean) => (bad && canWork ? 'border-warning ring-1 ring-warning/40' : '');
  const err = (code: string) => toast.error(t.has(`errors.${code}`) ? t(`errors.${code}`) : t('errors.unknown'));

  /** Saves the line; returns the new version or null. One save at a time. */
  const inFlight = useRef<Promise<number | null> | null>(null);
  function save(): Promise<number | null> {
    if (!inFlight.current) inFlight.current = doSave().finally(() => { inFlight.current = null; });
    return inFlight.current;
  }
  async function doSave(): Promise<number | null> {
    if (!dirty) return version;
    setBusy(true);
    try {
      let v = version;
      if (customerDirty) {
        const r = await updateOrderCustomer({
          orderId: row.id, version: v,
          patch: {
            customer_name: d.customer_name, phone: d.phone, phone2: row.phone2 ?? '', wilaya_code: d.wilaya_code ?? null, commune: d.commune,
            address: d.address, delivery_type: d.delivery_type, delivery_fee: Number(row.delivery_fee), discount: Number(row.discount),
          },
        });
        if (!r.ok) { err(r.error); return null; }
        v = r.data ?? v;
      }
      if (itemDirty) {
        if (!d.product_id && !d.product_name.trim()) { err('invalid_items'); return null; }
        const first = row.order_items[0];
        const r = await updateOrderItems({
          orderId: row.id, version: v,
          items: [{ id: first?.id, product_id: d.product_id, product_name: d.product_name, quantity: d.quantity, unit_price: d.unit_price }],
        });
        if (!r.ok) { err(r.error); return null; }
        v = r.data ?? v;
      }
      setVersion(v);
      return v;
    } finally {
      setBusy(false);
    }
  }

  async function onSave() {
    const v = await save();
    if (v !== null) { toast.success(t('common.saved')); router.refresh(); }
  }

  async function setStatus(s: ConfirmationStatus) {
    if (busy) return;
    if (s === 'confirmed' && missing.length) { toast.error(t('orders.completeBeforeConfirm', { fields: missing.join(', ') })); return; }
    const v = await save();
    if (v === null) return;
    setBusy(true);
    try {
      const r = await changeConfirmationStatus({ orderId: row.id, status: s, version: v });
      if (!r.ok) { err(r.error); return; }
      const carrier = carriers[0];
      // Just confirmed: offer the send right away (the line may leave the "to process" tab).
      toast.success(`#${row.reference} → ${t(`confirmation.${s}`)}`, s === 'confirmed' && carrier
        ? { duration: 10000, action: { label: `${t('orders.submitDelivery')} · ${carrier.name}`, onClick: () => void sendToCarrier(carrier.id, true) } }
        : undefined);
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  /** Sends the (confirmed) order to a delivery company. `afterConfirm`: called from the toast, the line is already saved. */
  async function sendToCarrier(providerId: string, afterConfirm = false) {
    if (!afterConfirm) {
      if (busy) return;
      if (missing.length) { toast.error(t('orders.completeBeforeConfirm', { fields: missing.join(', ') })); return; }
      if ((await save()) === null) return;
    }
    setBusy(true);
    try {
      const r = await submitToDelivery({ orderIds: [row.id], providerId });
      if (!r.ok) { err(r.error); return; }
      const res = r.data?.results[0];
      if (res?.ok) toast.success(`#${row.reference} → ${t('delivery.submitted')}`);
      else {
        const code = res?.error ?? 'unknown';
        const fields = res?.details?.map((f) => (t.has(`fields.${f}`) ? t(`fields.${f}`) : f)).join(', ') ?? '';
        toast.error(t.has(`errors.${code}`) ? t(`errors.${code}`, { fields, columns: fields }) : t('errors.unknown'), fields ? { description: fields } : undefined);
      }
      router.refresh();
    } finally {
      setBusy(false);
    }
  }
  const canSend = canWork && carriers.length > 0 && row.confirmation_status === 'confirmed';

  const pickProduct = (id: string) => {
    const p = catalog.find((x) => x.id === id);
    setD((x) => (p ? { ...x, product_id: p.id, product_name: p.name, unit_price: x.product_id && x.unit_price > 0 ? x.unit_price : Number(p.selling_price) || x.unit_price } : { ...x, product_id: null }));
  };
  const productsLabel = row.order_items.map((i) => `${i.product_name} ×${i.quantity}`).join('، ');
  const next = nextNoAnswer(row.confirmation_status);
  const rate = successRate(history);
  const wilayaName = wilayas.find((w) => w.code === d.wilaya_code)?.name;

  return (
    <tr className={cn('align-middle md:hover:bg-muted/40',
      'max-md:grid max-md:grid-cols-2 max-md:gap-x-3 max-md:gap-y-2.5 max-md:px-2.5 max-md:py-2',
      open && 'max-md:bg-muted/30 max-md:pb-3', dirty && 'bg-warning/5',
      row.possible_duplicate_of && 'max-md:border-s-4 max-md:border-s-red-500 md:bg-red-50/60 dark:md:bg-red-950/30')}>
      {/* Phones: the short row (tap to open) */}
      <td className="col-span-2 md:hidden">
        <div className="flex items-center gap-1.5">
          <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open}
            className="flex min-w-0 flex-1 items-center gap-2 py-0.5 text-start">
            <span className={cn('size-2.5 shrink-0 rounded-full', crmStatusClass(row.confirmation_status))} />
            <span className="grid min-w-0 flex-1">
              <span className="flex min-w-0 items-center gap-1">
                <span className="truncate text-sm font-medium">{d.customer_name || PLACEHOLDER_NAME}</span>
                {row.possible_duplicate_of ? <span className="shrink-0 rounded bg-red-600 px-1 text-[10px] font-semibold text-white">{t('crm.duplicate')}</span> : null}
                {row.needs_review ? <AlertTriangle className="size-3.5 shrink-0 text-warning" aria-label={t('orders.needsReview')} /> : null}
                {row.customer_blocked ? <span className="shrink-0" title={t('orders.blockedCustomer')}>⛔</span> : null}
              </span>
              <span className="flex min-w-0 items-center gap-1.5 text-[11px] text-muted-foreground">
                <span className="shrink-0 font-semibold text-primary">#{row.reference}</span>
                <span dir="ltr" className="tabular shrink-0">{d.phone}</span>
                <span className="truncate">{d.wilaya_code ? `${String(d.wilaya_code).padStart(2, '0')} ${wilayaName ?? ''}` : ''}</span>
              </span>
            </span>
            <span className="grid shrink-0 justify-items-end gap-0.5">
              <span className="tabular text-xs font-semibold">{formatDZD(total, locale)}</span>
              <span className={cn('rounded px-1.5 py-px text-[10px] font-semibold leading-4', crmStatusClass(row.confirmation_status))}>{t(`confirmation.${row.confirmation_status}`)}</span>
            </span>
          </button>
          {canSend ? <SendButton carriers={carriers} busy={busy} onSend={(id) => void sendToCarrier(id)} iconOnly /> : null}
          {d.phone ? (
            <Button asChild size="icon" variant="success" className="size-8 shrink-0">
              <a href={`tel:${d.phone.replace(/\s/g, '')}`} aria-label={t('orders.call')}><Phone /></a>
            </Button>
          ) : null}
          <button type="button" onClick={() => setOpen((o) => !o)} aria-label={t('crm.details')} className="grid size-7 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-muted">
            <ChevronDown className={cn('size-4 transition-transform', open && 'rotate-180')} />
          </button>
        </div>
      </td>

      {/* Name (+ reference & flags) */}
      <Cell hidden={!open} label={t('orders.customerName')} className="max-md:col-span-2 md:min-w-36">
        <div className="mb-1 flex items-center gap-1.5 text-[11px] text-muted-foreground">
          <Link href={`/orders/${row.id}`} className="font-semibold text-primary hover:underline">#{row.reference}</Link>
          <span>{formatDateTime(row.ordered_at, locale)}</span>
          {row.needs_review ? <AlertTriangle className="size-3.5 text-warning" aria-label={t('orders.needsReview')} /> : null}
          {row.customer_blocked ? <span title={t('orders.blockedCustomer')}>⛔</span> : null}
        </div>
        {row.possible_duplicate_of ? <DuplicateBadge duplicate={duplicate} /> : null}
        {canWork
          ? <Input className={cn('h-9', warn(!d.customer_name.trim()))} value={d.customer_name} placeholder={PLACEHOLDER_NAME} onChange={(e) => set('customer_name', e.target.value)} />
          : <span className="font-medium">{row.customer_name}</span>}
      </Cell>

      {/* Phone + call / WhatsApp */}
      <Cell hidden={!open} label={t('orders.phone')} className="max-md:col-span-2 md:min-w-44">
        <div className="flex items-center gap-1">
          {canWork
            ? <Input dir="ltr" inputMode="tel" className={cn('tabular h-9', warn(d.phone.replace(/\D/g, '').length < 9))} value={d.phone} onChange={(e) => set('phone', e.target.value)} />
            : <span dir="ltr" className="tabular">{row.phone}</span>}
          {d.phone ? (
            <Button asChild size="icon" variant="success" className="size-9 shrink-0">
              <a href={`tel:${d.phone.replace(/\s/g, '')}`} aria-label={t('orders.call')}><Phone /></a>
            </Button>
          ) : null}
          <WhatsAppButton phone={d.phone} ctx={{ name: d.customer_name, reference: row.reference, total: formatDZD(total, locale), products: productsLabel, tracking: row.tracking_number }} />
        </div>
        {row.phone2 ? <a dir="ltr" href={`tel:${row.phone2.replace(/\s/g, '')}`} className="tabular text-xs text-primary hover:underline">{row.phone2}</a> : null}
      </Cell>

      {/* Check: customer history */}
      <Cell hidden={!open} label={t('crm.check')} className="md:text-center">
        {history && history.total > 1 ? (
          <div className="grid gap-0.5 text-xs">
            <span className="font-medium">{t('crm.ordersCount', { n: history.total })}</span>
            <span><span className="text-green-600">✓ {history.delivered}</span> · <span className="text-red-600">↩ {history.returned}</span>{rate !== null ? <span className={cn('ms-1 font-semibold', rate >= 70 ? 'text-green-600' : rate >= 40 ? 'text-orange-500' : 'text-red-600')}>{rate}%</span> : null}</span>
          </div>
        ) : <span className="rounded bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground">{t('crm.newCustomer')}</span>}
      </Cell>

      {/* Status pill */}
      <Cell hidden={!open} label={t('common.status')} className="md:text-center">
        <div className="flex items-center gap-1 md:justify-center">
          {canWork ? (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button type="button" disabled={busy} className={cn('inline-flex h-9 min-w-28 items-center justify-between gap-1 rounded-md px-2.5 text-xs font-semibold shadow-sm disabled:opacity-60', crmStatusClass(row.confirmation_status))}>
                  {t(`confirmation.${row.confirmation_status}`)}<ChevronDown className="size-3.5" />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="center" className="grid w-48 gap-1 p-1.5">
                {crmChoices(row.confirmation_status, isManager, CONFIRMATION_STATUSES).map((s) => (
                  <DropdownMenuItem key={s} onSelect={() => void setStatus(s)} className={cn('justify-center rounded-md py-2 text-xs font-semibold focus:text-white focus:opacity-85', crmStatusClass(s))}>
                    {t(`confirmation.${s}`)}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          ) : (
            <span className={cn('inline-flex h-7 items-center rounded-md px-2.5 text-xs font-semibold', crmStatusClass(row.confirmation_status))}>{t(`confirmation.${row.confirmation_status}`)}</span>
          )}
          {canWork && next ? (
            <Button size="icon" variant="warning" className="size-9 shrink-0" disabled={busy} title={`${t('orders.noAnswerNext')} (${next.slice(-1)})`} aria-label={t('orders.noAnswerNext')} onClick={() => void setStatus(next)}>
              <PhoneMissed />
            </Button>
          ) : null}
        </div>
        {row.confirmation_status === 'postponed' && row.postponed_until ? (
          <span className={cn('text-[11px]', Date.parse(row.postponed_until) <= Date.now() ? 'font-medium text-destructive' : 'text-muted-foreground')}>
            {t('orders.callBackAt', { date: formatDateTime(row.postponed_until, locale) })}
          </span>
        ) : null}
        {!EDITABLE_DELIVERY.includes(row.delivery_status) ? (
          <div className="flex flex-wrap items-center gap-1"><DeliveryBadge status={row.delivery_status} />{row.tracking_number ? <span dir="ltr" className="font-mono text-[11px]">{row.tracking_number}</span> : null}</div>
        ) : null}
      </Cell>

      {/* Address */}
      <Cell hidden={!open} label={t('orders.address')} className="max-md:col-span-2 md:min-w-40">
        {canWork
          ? <Input className={cn('h-9', warn(d.delivery_type === 'home' && !d.address.trim()))} value={d.address} placeholder={t('orders.address')} onChange={(e) => set('address', e.target.value)} />
          : <span className="text-xs">{row.address ?? '—'}</span>}
      </Cell>

      {/* Delivery type */}
      <Cell hidden={!open} label={t('orders.deliveryType')} className="max-md:col-span-2">
        {canWork ? (
          <div className="grid grid-cols-2 gap-1 rounded-md border p-0.5 md:min-w-40">
            {(['home', 'stopdesk'] as const).map((k) => (
              <button key={k} type="button" onClick={() => set('delivery_type', k)}
                className={cn('flex h-8 items-center justify-center gap-1 rounded px-2 text-xs font-medium', d.delivery_type === k ? 'bg-brand text-white shadow' : 'text-muted-foreground hover:bg-muted')}>
                {k === 'home' ? <Home className="size-3.5" /> : <Store className="size-3.5" />}{t(`orders.${k}`)}
              </button>
            ))}
          </div>
        ) : <span className="text-xs">{t(`orders.${row.delivery_type}`)}</span>}
      </Cell>

      {/* Wilaya */}
      <Cell hidden={!open} label={t('orders.wilaya')} className="md:min-w-36">
        {canWork ? (
          <Select className={cn('h-9 text-xs', warn(!d.wilaya_code))} value={d.wilaya_code ?? ''} onChange={(e) => setD((p) => ({ ...p, wilaya_code: e.target.value ? Number(e.target.value) : null, commune: '' }))}>
            <option value="">—</option>
            {wilayas.map((w) => <option key={w.code} value={w.code}>{String(w.code).padStart(2, '0')} — {w.name}</option>)}
          </Select>
        ) : <span className="text-xs">{d.wilaya_code ? `${String(d.wilaya_code).padStart(2, '0')} ${wilayaName ?? ''}` : '—'}</span>}
      </Cell>

      {/* Commune */}
      <Cell hidden={!open} label={t('orders.commune')} className="md:min-w-36">
        {canWork
          ? <CommuneSelect className={cn('h-9 text-xs', warn(!d.commune.trim()))} communes={communes} wilayaCode={d.wilaya_code} value={d.commune} stopDeskOnly={d.delivery_type === 'stopdesk'} onChange={(v) => set('commune', v)} />
          : <span className="text-xs">{row.commune ?? '—'}</span>}
      </Cell>

      {/* Product */}
      <Cell hidden={!open} label={t('orders.product')} className="max-md:col-span-2 md:min-w-44">
        {canWork && single ? (
          <div className="flex items-center gap-1">
            <Select className="h-9 min-w-0 flex-1 text-xs" value={d.product_id ?? ''} onChange={(e) => pickProduct(e.target.value)} aria-label={t('orders.product')}>
              <option value="">{d.product_id ? '—' : `✎ ${d.product_name || t('orders.chooseProduct')}`}</option>
              {catalog.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </Select>
            <Input type="number" min={1} inputMode="numeric" aria-label={t('orders.quantity')} className="tabular h-9 w-14 px-1.5 text-center text-xs" value={d.quantity}
              onChange={(e) => set('quantity', Math.max(1, Number(e.target.value) || 1))} />
          </div>
        ) : (
          <Link href={`/orders/${row.id}`} className="line-clamp-2 text-xs hover:underline">{productsLabel || '—'}</Link>
        )}
      </Cell>

      {/* Unit price */}
      <Cell hidden={!open} label={t('orders.unitPrice')}>
        {canWork && single
          ? <Input type="number" min={0} step={50} inputMode="numeric" className={cn('tabular h-9 w-full text-xs md:w-24', warn(d.unit_price === 0))} value={d.unit_price} onChange={(e) => set('unit_price', Math.max(0, Number(e.target.value) || 0))} />
          : <span className="tabular text-xs">{single && row.order_items[0] ? formatDZD(row.order_items[0].unit_price, locale) : '—'}</span>}
      </Cell>

      {/* Total */}
      <Cell hidden={!open} label={t('orders.totalAmount')} className="md:text-center">
        <span className="tabular whitespace-nowrap font-semibold">{formatDZD(total, locale)}</span>
        {Number(row.delivery_fee) > 0 ? <span className="text-[10px] text-muted-foreground">{t('crm.withDelivery', { fee: formatDZD(row.delivery_fee, locale) })}</span> : null}
      </Cell>

      {/* Actions */}
      <Cell hidden={!open} label={t('common.actions')} className="max-md:col-span-2">
        <div className="flex items-center gap-1 max-md:grid max-md:grid-cols-[1fr_auto_auto]">
          {canWork ? (
            <Button size="sm" className="h-9" disabled={!dirty || busy} onClick={() => void onSave()}><Save />{t('common.save')}</Button>
          ) : null}
          {canWork ? <PostponeDialog orderId={row.id} version={version} beforeChange={save} iconOnly /> : null}
          <Button asChild size="icon" variant="outline" className="size-9 shrink-0">
            <Link href={`/orders/${row.id}`} aria-label={t('crm.openOrder')} title={t('crm.openOrder')}><ExternalLink /></Link>
          </Button>
          {canSend ? <SendButton carriers={carriers} busy={busy} onSend={(id) => void sendToCarrier(id)} className="max-md:col-span-3" /> : null}
        </div>
      </Cell>
    </tr>
  );
}

/** "Send to delivery" for a confirmed order: one click with one company, a short menu with several. */
function SendButton({ carriers, busy, onSend, iconOnly, className }: {
  carriers: CrmCarrier[]; busy: boolean; onSend: (providerId: string) => void; iconOnly?: boolean; className?: string;
}) {
  const t = useTranslations();
  const label = t('orders.submitDelivery');
  const cls = cn(iconOnly ? 'size-8 shrink-0' : 'h-9', 'bg-blue-600 text-white hover:bg-blue-700', className);
  const body = iconOnly ? <Send /> : <><Send />{label}</>;
  if (carriers.length === 1) {
    const c = carriers[0]!;
    return (
      <Button size={iconOnly ? 'icon' : 'sm'} className={cls} disabled={busy} title={`${label} · ${c.name}`} aria-label={`${label} · ${c.name}`} onClick={() => onSend(c.id)}>
        {body}
      </Button>
    );
  }
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button size={iconOnly ? 'icon' : 'sm'} className={cls} disabled={busy} title={label} aria-label={label}>{body}{iconOnly ? null : <ChevronDown />}</Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-52">
        {carriers.map((c) => <DropdownMenuItem key={c.id} onSelect={() => onSend(c.id)}><Send className="size-3.5" />{c.name}</DropdownMenuItem>)}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Red "duplicate" badge: same phone ordered in the last 7 days; opens the earlier order when allowed. */
function DuplicateBadge({ duplicate }: { duplicate: CrmDuplicate | null }) {
  const t = useTranslations();
  const locale = useLocale() as AppLocale;
  const body = (
    <>
      <Copy className="size-3.5 shrink-0" />
      <span className="font-semibold">{t('crm.duplicate')}</span>
      {duplicate ? (
        <span className="truncate font-normal">
          {t('crm.duplicateOf', { ref: duplicate.reference })} · {t(`confirmation.${duplicate.confirmation_status}`)} · {formatDateTime(duplicate.ordered_at, locale)}
        </span>
      ) : null}
      {duplicate?.visible ? <ExternalLink className="ms-auto size-3.5 shrink-0" /> : null}
    </>
  );
  const cls = 'mb-1.5 flex w-full min-w-0 items-center gap-1.5 rounded-md bg-red-600 px-2 py-1 text-[11px] text-white shadow-sm';
  return duplicate?.visible
    ? <Link href={`/orders/${duplicate.id}`} className={cn(cls, 'hover:bg-red-700')} title={t('crm.duplicateHint')}>{body}</Link>
    : <div className={cls} title={t('crm.duplicateHint')}>{body}</div>;
}
