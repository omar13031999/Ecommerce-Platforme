import { describe, expect, it } from 'vitest';
import { CRM_SORTS, crmSortKey } from '@/lib/orders-query';

describe('CRM sort choice', () => {
  it('URL wins, then the remembered choice, then newest first', () => {
    expect(crmSortKey({ sort: 'confirmation_status', dir: 'asc' }, 'oldest')).toBe('status');
    expect(crmSortKey({}, 'status')).toBe('status');
    expect(crmSortKey({}, 'bogus')).toBe('newest');
    expect(crmSortKey({}, null)).toBe('newest');
    expect(crmSortKey({ sort: 'updated_at', dir: 'desc' })).toBe('updated');
  });
  it('status order follows the enum: new, no answer 1, 2, 3…', () => {
    expect(CRM_SORTS.status).toEqual({ sort: 'confirmation_status', dir: 'asc' });
  });
});
