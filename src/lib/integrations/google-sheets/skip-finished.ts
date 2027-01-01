/**
 * Keeps the sheet import light on the database: an order already in the platform is only sent to
 * `upsert_external_order` while that function may still change it (still being called, not sent to a carrier —
 * same rule as the SQL function, migration 0018). Orders past that point would come back "unchanged" anyway,
 * after locking their row, so they are skipped here without touching the database.
 */
const EDITABLE_CONFIRMATION = new Set([
  'new', 'no_answer_1', 'no_answer_2', 'no_answer_3', 'no_answer_4', 'no_answer_5',
  'no_answer_6', 'no_answer_7', 'no_answer_8', 'no_answer_9', 'unreachable',
]);

export type ExistingOrderState = { confirmation_status: string; delivery_status: string };

export function needsUpsert(existing: ExistingOrderState | undefined): boolean {
  if (!existing) return true;
  return EDITABLE_CONFIRMATION.has(existing.confirmation_status) && existing.delivery_status === 'not_submitted';
}
