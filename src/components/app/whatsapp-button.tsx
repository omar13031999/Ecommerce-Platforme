'use client';
import { useTranslations } from 'next-intl';
import { ChevronDown, MessageCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { cn } from '@/lib/utils';

/** Algerian number -> international digits for wa.me (0555… -> 213555…). Null when not a usable mobile/fixed number. */
export function whatsappNumber(phone: string): string | null {
  let d = (phone ?? '').replace(/\D/g, '');
  if (d.startsWith('00')) d = d.slice(2);
  if (d.startsWith('213')) d = d.slice(3);
  if (d.startsWith('0')) d = d.slice(1);
  return /^[5-7]\d{8}$|^[2-4]\d{7,8}$/.test(d) ? `213${d}` : null;
}

export type WhatsAppCtx = {
  name: string; reference: number; total: string; products: string; tracking?: string | null; when?: string | null;
  /** "Commune, Wilaya" (+ "bureau" for stop desk), shown in the confirmation message. */
  address?: string | null;
  confirmation?: string | null; delivery?: string | null;
};
export type WhatsAppTemplate = 'confirm' | 'noAnswer' | 'postponed' | 'confirmed' | 'shipped';

/** Ready-made customer messages (Arabic, the customers' usual language). */
export function whatsappTemplates(c: WhatsAppCtx): { key: WhatsAppTemplate; text: string }[] {
  const hello = c.name && c.name !== 'Client sans nom' ? `السلام عليكم ${c.name}،` : 'السلام عليكم،';
  const addr = c.address ? `\n📍 العنوان: ${c.address}` : '';
  return [
    { key: 'confirm', text: `${hello}\nشكراً على طلبكم 🌷\n🛍️ الطلبية رقم ${c.reference}: ${c.products}${addr}\n💰 المبلغ الإجمالي عند الاستلام: ${c.total}\nهل تؤكدون الطلبية والعنوان من فضلكم؟` },
    { key: 'noAnswer', text: `${hello}\nحاولنا الاتصال بكم لتأكيد طلبكم رقم ${c.reference} (${c.products}) ولم نتمكن من الوصول إليكم.\nيرجى الرد على هذه الرسالة بـ «نعم» لتأكيد الطلبية، أو أخبرونا بالوقت المناسب للاتصال. شكراً.` },
    { key: 'postponed', text: `${hello}\nكما اتفقنا، سنعاود الاتصال بكم${c.when ? ` يوم ${c.when}` : ''} بخصوص طلبكم رقم ${c.reference}. شكراً.` },
    { key: 'confirmed', text: `${hello}\nتم تأكيد طلبكم رقم ${c.reference} ✅ (${c.products}).\nسيتم إرساله قريباً مع شركة التوصيل، والدفع عند الاستلام: ${c.total}. شكراً لثقتكم.` },
    { key: 'shipped', text: `${hello}\nتم إرسال طلبكم رقم ${c.reference} مع شركة التوصيل 🚚${c.tracking ? `\nرقم التتبع: ${c.tracking}` : ''}\nالمبلغ عند الاستلام: ${c.total}. يرجى إبقاء الهاتف مفتوحاً لاتصال الموزّع. شكراً لثقتكم.` },
  ];
}

const NOT_SENT = ['not_submitted', 'submission_failed', 'pending_submission'];

/** The message that fits the order right now (one tap = WhatsApp opens with it). */
export function suggestedTemplate(c: WhatsAppCtx): WhatsAppTemplate {
  if (c.delivery && !NOT_SENT.includes(c.delivery)) return 'shipped';
  if (c.confirmation === 'confirmed') return 'confirmed';
  if (c.confirmation === 'postponed') return 'postponed';
  if (c.confirmation?.startsWith('no_answer') || c.confirmation === 'unreachable') return 'noAnswer';
  return 'confirm';
}

export function WhatsAppButton({ phone, ctx, iconOnly = false }: { phone: string; ctx: WhatsAppCtx; iconOnly?: boolean }) {
  const t = useTranslations('orders');
  const num = whatsappNumber(phone);
  if (!num) return null;
  const open = (text: string) => window.open(`https://wa.me/${num}${text ? `?text=${encodeURIComponent(text)}` : ''}`, '_blank', 'noopener,noreferrer');
  const templates = whatsappTemplates(ctx);
  const main = templates.find((m) => m.key === suggestedTemplate(ctx))!;
  const size = iconOnly ? 'size-8' : 'size-9';
  return (
    <div className="flex shrink-0">
      <Button type="button" size="icon" variant="outline" className={cn(size, 'rounded-e-none text-[#1fa855]')}
        title={`WhatsApp · ${t(`wa_${main.key}`)}`} aria-label={`WhatsApp · ${t(`wa_${main.key}`)}`} onClick={() => open(main.text)}>
        <MessageCircle />
      </Button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button type="button" size="icon" variant="outline" className={cn(iconOnly ? 'h-8' : 'h-9', 'w-5 rounded-s-none border-s-0 text-muted-foreground')} aria-label={t('waOther')}>
            <ChevronDown className="size-3" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-64">
          <DropdownMenuLabel>WhatsApp</DropdownMenuLabel>
          {templates.map((m) => (
            <DropdownMenuItem key={m.key} onSelect={() => open(m.text)} className={m.key === main.key ? 'font-semibold' : undefined}>
              {t(`wa_${m.key}`)}{m.key === main.key ? ' ✓' : ''}
            </DropdownMenuItem>
          ))}
          <DropdownMenuItem onSelect={() => open('')}>{t('waEmpty')}</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
