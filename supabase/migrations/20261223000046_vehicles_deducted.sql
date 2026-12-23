-- Owner's decision (2026-12-23): vehicle costs (motorbike and car) are business costs,
-- deducted from the net profit. One-time switch; the owner can change it back on the Expenses page.
update public.expense_categories set profit_treatment = 'deduct'
 where lower(name) = 'véhicules' and profit_treatment = 'informational';
