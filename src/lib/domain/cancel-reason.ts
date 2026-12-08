/** Cancelling an order needs a written reason (kept as the status change's note in the order history). */
export const CANCEL_REASON_MIN = 3;
export const CANCEL_REASON_PRESETS = ['changedMind', 'tooExpensive', 'didNotOrder', 'orderedElsewhere', 'deliveryFee', 'deliveryDelay', 'wrongProduct'] as const;

export function isValidCancelReason(reason: string | null | undefined): boolean {
  return (reason ?? '').trim().length >= CANCEL_REASON_MIN;
}

/** The reason of the latest cancellation in an order's history (newest events first or last: both work). */
export function lastCancelReason(events: { event_type: string; new_value: string | null; note: string | null; created_at: string }[]): string | null {
  const cancels = events.filter((e) => e.event_type === 'status_change' && e.new_value === 'cancelled' && e.note?.trim());
  if (!cancels.length) return null;
  cancels.sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
  return cancels[0]!.note!.trim();
}
