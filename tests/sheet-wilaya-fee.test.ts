import { describe, expect, it } from 'vitest';
import { resolveWilaya } from '@/lib/domain/wilayas';
import { aiRowToOrder, pickWilaya, type AiRow } from '@/lib/integrations/google-sheets/ai-order';

describe('wilaya from text', () => {
  it.each([
    ['16', 16], ['16 - Alger', 16], ['Alger', 16], ['الجزائر', 16], ['الجزائر - باب الزوار', 16],
    ['El Bayadh', 32], ['Saïda', 20], ['سعيدة', 20], ['Béjaïa', 6], ['bejaia', 6], ['Sidi Bel Abbès', 22],
    ['Sétif', 19], ['Relizane', 48], ['غليزان', 48], ['Ouargla', 30], ["M'Sila", 28], ['Msila', 28],
    ['Wilaya de Blida', 9], ['ولاية البليدة', 9], ['Ain Temouchent', 46], ['عين تموشنت', 46], ['Tizi Ouzou', 15],
  ])('%s -> %i', (text, code) => expect(resolveWilaya(text)).toBe(code));
  it('unknown or out of range -> null', () => {
    expect(resolveWilaya('Sidi Omar')).toBeNull();
    expect(resolveWilaya('99')).toBeNull();
    expect(resolveWilaya('')).toBeNull();
  });
});

const base: AiRow = {
  customer_name: 'Karim', phone: '0555123456', phone2: null, wilaya_code: null, commune: 'Bougtoub', address: null,
  delivery_type: 'home', products: [{ name: 'Compresseur 2 Cylindres', sku: null, quantity: 1, unit_price: 5900 }],
  total_amount: null, delivery_fee: null, notes: null, missing: [],
};

describe('sheet import: wilaya', () => {
  it("the row's own wilaya cell beats the AI's code", () => {
    expect(pickWilaya({ wilaya_code: 2 }, { Wilaya: 'El Bayadh' })).toBe(32);
    const o = aiRowToOrder({ ...base, wilaya_code: 17 }, 'x', 2, { Wilaya: 'El Bayadh', Commun: 'بوقطب' }, null);
    expect(o.wilaya).toBe('32');
  });
  it('falls back to the name the AI copied, then to its code', () => {
    expect(pickWilaya({ wilaya_code: 5, wilaya_name: 'Saïda' }, {})).toBe(20);
    expect(pickWilaya({ wilaya_code: 5, wilaya_name: null }, {})).toBe(5);
    expect(pickWilaya({ wilaya_code: null }, { 'State de livraison': 'home' })).toBeNull();
  });
  it('flags a commune that is another wilaya ("10" + Tindouf)', () => {
    const o = aiRowToOrder({ ...base, commune: 'Tindouf' }, 'x', 2, { Wilaya: '10' }, null);
    expect(o.wilaya).toBe('10');
    expect(o.needs_review).toBe(true);
    expect(o.review_reason).toContain('wilaya ≠ commune');
  });
});

describe('sheet import: delivery fee kept out of the product price', () => {
  it('price equal to the total (delivery included) -> delivery taken out', () => {
    const o = aiRowToOrder({ ...base, products: [{ name: 'Talkies', sku: null, quantity: 1, unit_price: 6250 }], total_amount: 6250, delivery_fee: 750 }, 'x', 2, { Wilaya: 'Sétif' }, null);
    expect(o.items[0]!.unit_price).toBe(5500);
    expect(o.delivery_fee).toBe(750);
  });
  it('quantity 4: unit price = (total - delivery) / 4', () => {
    const o = aiRowToOrder({ ...base, products: [{ name: 'Compresseur', sku: null, quantity: 4, unit_price: 6087.5 }], total_amount: 24350, delivery_fee: 750 }, 'x', 2, { Wilaya: 'El Bayadh' }, null);
    expect(o.items[0]!.unit_price).toBe(5900);
  });
  it('price and delivery swapped in the sheet (790 / 8600)', () => {
    const o = aiRowToOrder({ ...base, products: [{ name: 'Pedal', sku: null, quantity: 1, unit_price: 790 }], total_amount: 9390, delivery_fee: 8600 }, 'x', 2, { Wilaya: 'M\'Sila' }, null);
    expect(o.items[0]!.unit_price).toBe(8600);
    expect(o.delivery_fee).toBe(790);
  });
  it('a correct split is left alone', () => {
    const o = aiRowToOrder({ ...base, products: [{ name: 'Pedal', sku: null, quantity: 1, unit_price: 8600 }], total_amount: 9290, delivery_fee: 690 }, 'x', 2, { Wilaya: 'Oran' }, null);
    expect(o.items[0]!.unit_price).toBe(8600);
    expect(o.delivery_fee).toBe(690);
  });
  it('an impossible delivery fee is dropped and flagged', () => {
    const o = aiRowToOrder({ ...base, products: [{ name: 'Pedal', sku: null, quantity: 1, unit_price: 9230 }], total_amount: 9230, delivery_fee: 8600 }, 'x', 2, { Wilaya: 'Tizi Ouzou' }, null);
    expect(o.delivery_fee).toBeNull();
    expect(o.review_reason).toContain('prix de livraison');
  });
});
