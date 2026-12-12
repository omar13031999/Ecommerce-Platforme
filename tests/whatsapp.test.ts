import { describe, expect, it } from 'vitest';
import { suggestedTemplate, whatsappNumber, whatsappTemplates } from '@/components/app/whatsapp-button';

const base = { name: 'Karim', reference: 10500, total: '3 500 DA', products: 'Montre ×1' };

describe('WhatsApp ready message', () => {
  it('picks the message that fits the order', () => {
    expect(suggestedTemplate({ ...base, confirmation: 'new' })).toBe('confirm');
    expect(suggestedTemplate({ ...base, confirmation: 'no_answer_2' })).toBe('noAnswer');
    expect(suggestedTemplate({ ...base, confirmation: 'unreachable' })).toBe('noAnswer');
    expect(suggestedTemplate({ ...base, confirmation: 'postponed' })).toBe('postponed');
    expect(suggestedTemplate({ ...base, confirmation: 'confirmed', delivery: 'not_submitted' })).toBe('confirmed');
    expect(suggestedTemplate({ ...base, confirmation: 'confirmed', delivery: 'in_transit' })).toBe('shipped');
  });
  it('confirmation message carries order, products, address and total', () => {
    const msg = whatsappTemplates({ ...base, address: 'Bab Ezzouar، الجزائر' }).find((m) => m.key === 'confirm')!.text;
    expect(msg).toContain('Karim');
    expect(msg).toContain('10500');
    expect(msg).toContain('Montre ×1');
    expect(msg).toContain('Bab Ezzouar');
    expect(msg).toContain('3 500 DA');
  });
  it('Algerian numbers', () => {
    expect(whatsappNumber('0555 12 34 56')).toBe('213555123456');
    expect(whatsappNumber('12')).toBeNull();
  });
});
