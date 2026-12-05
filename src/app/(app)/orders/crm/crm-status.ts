import { nextNoAnswer, type ConfirmationStatus } from '@/lib/domain/statuses';

/**
 * Solid status pills of the confirmers' CRM (one strong colour per outcome):
 * new = teal, no answer = orange, confirmed = green, cancelled = red,
 * postponed = purple, duplicate = black, unreachable = navy.
 */
export function crmStatusClass(s: ConfirmationStatus): string {
  if (s === 'new') return 'bg-teal-600 text-white focus:bg-teal-700';
  if (s === 'confirmed') return 'bg-green-600 text-white focus:bg-green-700';
  if (s === 'cancelled') return 'bg-red-600 text-white focus:bg-red-700';
  if (s === 'postponed') return 'bg-purple-600 text-white focus:bg-purple-700';
  if (s === 'duplicate') return 'bg-zinc-900 text-white focus:bg-zinc-800 dark:bg-zinc-700';
  if (s === 'unreachable') return 'bg-slate-800 text-white focus:bg-slate-700 dark:bg-slate-600';
  return 'bg-orange-500 text-white focus:bg-orange-600'; // no_answer_1..9
}

/** Statuses a confirmer can pick from the pill (transitions are still enforced in SQL). */
export function crmChoices(current: ConfirmationStatus, isManager: boolean, all: readonly ConfirmationStatus[]): ConfirmationStatus[] {
  if (isManager) return all.filter((s) => s !== 'postponed' && s !== current);
  const next = nextNoAnswer(current);
  const list: ConfirmationStatus[] = ['confirmed', ...(next ? [next] : []), 'unreachable', 'duplicate', 'cancelled'];
  return list.filter((s) => s !== current);
}

/** Customer history shown in the "Check" column. */
export type PhoneHistory = { total: number; delivered: number; returned: number };

/** delivered / (delivered + returned) in %, or null when nothing was finished yet. */
export function successRate(h: PhoneHistory | undefined): number | null {
  if (!h) return null;
  const done = h.delivered + h.returned;
  return done ? Math.round((h.delivered / done) * 100) : null;
}

/**
 * Phone key for the "Check" history: national digits without the leading 0 / 213.
 * (Server and client code — keep this file free of 'use client'.)
 */
export function normalizePhone(p: string | null | undefined): string {
  let d = (p ?? '').replace(/\D/g, '');
  if (d.startsWith('00')) d = d.slice(2);
  if (d.startsWith('213')) d = d.slice(3);
  if (d.startsWith('0')) d = d.slice(1);
  return d;
}
