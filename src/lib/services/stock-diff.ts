export type StockRow = { product_id: string; physical: number; reserved: number; available: number };

/**
 * Only the stock rows that changed are written (with a fresh synced_at); products the carrier no longer lists are
 * removed. Writing every row every sync made ~100 row updates each time for nothing.
 */
export function stockChanges(current: StockRow[], existing: StockRow[]) {
  const before = new Map(existing.map((r) => [r.product_id, r]));
  const changed = current.filter((r) => {
    const b = before.get(r.product_id);
    return !b || Number(b.physical) !== r.physical || Number(b.reserved) !== r.reserved || Number(b.available) !== r.available;
  });
  const keep = new Set(current.map((r) => r.product_id));
  const removed = existing.filter((r) => !keep.has(r.product_id)).map((r) => r.product_id);
  return { changed, removed };
}
