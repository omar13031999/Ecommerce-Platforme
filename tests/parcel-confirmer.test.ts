import { describe, expect, it } from 'vitest';
import { parcelNote, providerReference, referenceCode, serviceClientLine } from '@/lib/integrations/delivery/types';

describe('confirmer on the parcel', () => {
  it('writes "Service client" and the confirmer phone first in the note', () => {
    expect(parcelNote(serviceClientLine('0555 12 34 56'), 'Appeler avant 17h')).toBe('Service client 0555 12 34 56 | Appeler avant 17h');
    expect(parcelNote(serviceClientLine('0661234567'), null)).toBe('Service client 0661234567');
  });
  it('takes the first two letters of the first name for the reference', () => {
    expect(referenceCode('Sara Benali')).toBe('SA');
    expect(referenceCode('amina.kaci')).toBe('AM');
    expect(referenceCode('Ébène')).toBe('EB');
    expect(referenceCode('سارة')).toBe('');
    expect(referenceCode(null)).toBe('');
  });
  it('prefixes the reference sent to the delivery company', () => {
    expect(providerReference('Sara Benali', 'ORD10662-1')).toBe('SA-ORD10662-1');
    expect(providerReference(null, 'ORD10662-1')).toBe('ORD10662-1');
    expect(providerReference('Sara', 'ORD10662-1').length).toBeLessThanOrEqual(20);
  });
});
