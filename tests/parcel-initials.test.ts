import { describe, expect, it } from 'vitest';
import { nameInitials, parcelNote } from '@/lib/integrations/delivery/types';

describe('confirmer initials on the parcel', () => {
  it('takes the first letters of the confirmer name', () => {
    expect(nameInitials('Sara Benali')).toBe('SB');
    expect(nameInitials('sadjobenmerzouga')).toBe('SA');
    expect(nameInitials('amina.kaci')).toBe('AK');
    expect(nameInitials('سارة بن علي')).toBe('سبع');
    expect(nameInitials('')).toBe('');
    expect(nameInitials(null)).toBe('');
  });
  it('puts the initials before the customer note', () => {
    expect(parcelNote('SB', 'Appeler avant 17h')).toBe('SB | Appeler avant 17h');
    expect(parcelNote('SB', null)).toBe('SB');
    expect(parcelNote('', '  ')).toBeNull();
    expect(parcelNote('', 'fragile')).toBe('fragile');
  });
});
