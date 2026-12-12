import { describe, expect, it, vi } from 'vitest';
vi.mock('server-only', () => ({}));
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => ({}) }));
const { reportSlot, algiersDayStart, summarize, reportHtml } = await import('@/lib/services/hourly-report');

const at = (local: string) => new Date(Date.parse(`${local}Z`) - 3600_000); // Algiers local -> UTC instant

describe('hourly confirmer report', () => {
  it('slots: every hour 12:00–19:00 plus 19:30, nothing outside', () => {
    expect(reportSlot(at('2026-12-12T11:59:00'))).toBeNull();
    expect(reportSlot(at('2026-12-12T12:03:00'))?.slot).toBe('2026-12-12T12:00');
    expect(reportSlot(at('2026-12-12T15:20:00'))?.label).toBe('15:00');
    expect(reportSlot(at('2026-12-12T15:40:00'))).toBeNull();
    expect(reportSlot(at('2026-12-12T19:05:00'))?.label).toBe('19:00');
    expect(reportSlot(at('2026-12-12T19:32:00'))?.label).toBe('19:30');
    expect(reportSlot(at('2026-12-12T20:00:00'))).toBeNull();
  });
  it('day starts at midnight Algiers', () => {
    expect(algiersDayStart(at('2026-12-12T15:00:00')).toISOString()).toBe('2026-12-11T23:00:00.000Z');
  });
  it('counts confirmed and status changes per confirmer, today and last hour', () => {
    const hour = at('2026-12-12T14:00:00');
    const ev = (actor: string, v: string, local: string) => ({ actor_id: actor, new_value: v, created_at: at(local).toISOString() });
    const lines = summarize([
      ev('a', 'no_answer_1', '2026-12-12T10:00:00'), ev('a', 'confirmed', '2026-12-12T10:05:00'), ev('a', 'confirmed', '2026-12-12T14:10:00'),
      ev('b', 'no_answer_1', '2026-12-12T14:30:00'), ev('mgr', 'confirmed', '2026-12-12T14:30:00'),
    ], [{ id: 'a', name: 'Chahida' }, { id: 'b', name: 'Amina' }, { id: 'c', name: 'Idle' }], hour);
    expect(lines).toEqual([
      { id: 'a', name: 'Chahida', confirmedToday: 2, changesToday: 3, confirmedHour: 1, changesHour: 1 },
      { id: 'b', name: 'Amina', confirmedToday: 0, changesToday: 1, confirmedHour: 0, changesHour: 1 },
    ]);
    const html = reportHtml('15:00', '2026-12-12', lines);
    expect(html).toContain('Chahida');
    expect(html).toContain('15:00');
  });
});
