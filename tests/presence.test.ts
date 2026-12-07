import { describe, expect, it } from 'vitest';
import { NAV } from '@/components/app/nav';
import { algiersTime, isMissingFeature, splitDuration, summarizePresence } from '@/lib/presence';

describe('summarizePresence', () => {
  const now = new Date('2026-12-08T15:00:00Z'); // 16:00 Algiers
  const rows = [
    { user_id: 'a', started_at: '2026-12-08T08:12:00Z', last_seen_at: '2026-12-08T10:40:00Z' },
    { user_id: 'a', started_at: '2026-12-08T13:00:00Z', last_seen_at: '2026-12-08T14:59:30Z' },
    { user_id: 'b', started_at: '2026-12-07T22:30:00Z', last_seen_at: '2026-12-07T23:30:00Z' },
  ];

  it('totals sessions per confirmer with first entry and last exit', () => {
    const a = summarizePresence(rows, '2026-12-08', now).get('a')!;
    expect(a.sessions).toHaveLength(2);
    expect(splitDuration(a.totalMs)).toEqual({ h: 4, m: 28 });
    expect(algiersTime(a.first!)).toBe('09:12');
    expect(algiersTime(a.last!)).toBe('15:59');
    expect(a.online).toBe(true);
  });

  it('clips a session that crosses midnight (Algiers) to the chosen day', () => {
    const b = summarizePresence(rows, '2026-12-08', now).get('b')!;
    expect(algiersTime(b.first!)).toBe('00:00');
    expect(splitDuration(b.totalMs)).toEqual({ h: 0, m: 30 });
    expect(b.online).toBe(false);
    const before = summarizePresence(rows, '2026-12-07', now).get('b')!;
    expect(splitDuration(before.totalMs)).toEqual({ h: 0, m: 30 });
  });

  it('is not online when the last ping is older than 2 minutes', () => {
    const later = new Date('2026-12-08T15:05:00Z');
    expect(summarizePresence(rows, '2026-12-08', later).get('a')!.online).toBe(false);
  });
});

describe('presence feature gates', () => {
  it('detects a database without the feature', () => {
    expect(isMissingFeature({ code: 'PGRST202', message: 'Could not find the function public.team_presence' })).toBe(true);
    expect(isMissingFeature({ code: '42501', message: 'forbidden' })).toBe(false);
    expect(isMissingFeature(null)).toBe(false);
  });

  it('shows the activity page only to members who can view the team', () => {
    const item = NAV.flatMap((s) => s.items).find((i) => i.href === '/team/activity');
    expect(item?.any).toEqual(['team.view']);
  });
});
