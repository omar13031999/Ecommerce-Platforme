/** "$1,750.00 × 250" — the original USD figures of an expense entered in dollars. */
export function formatUSD(amountUsd: number, fxRate: number | null) {
  const usd = `$${amountUsd.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  return fxRate != null ? `${usd} × ${Number(fxRate).toLocaleString('en-US', { maximumFractionDigits: 4 })}` : usd;
}
