-- Expenses in US dollars + personal withdrawals (2026-12-23).
--  1. An expense (or a recurring expense) can be entered in USD with the exchange rate actually paid:
--     amount (DZD) stays the single source of truth for every report and is computed as
--     amount_usd × fx_rate by the server action; the two USD columns keep the original figures.
--  2. New category kind 'withdrawal' (money the owner takes out of the business). It is a cash record
--     only: the check below forces it to 'informational', so it can never reduce the net profit.

alter table public.expenses
  add column if not exists amount_usd numeric(12, 2) check (amount_usd is null or amount_usd >= 0),
  add column if not exists fx_rate    numeric(10, 4) check (fx_rate is null or fx_rate > 0);
alter table public.expenses drop constraint if exists expenses_usd_pair_check;
alter table public.expenses add constraint expenses_usd_pair_check
  check ((amount_usd is null) = (fx_rate is null));

alter table public.recurring_expenses
  add column if not exists amount_usd numeric(12, 2) check (amount_usd is null or amount_usd >= 0),
  add column if not exists fx_rate    numeric(10, 4) check (fx_rate is null or fx_rate > 0);
alter table public.recurring_expenses drop constraint if exists recurring_expenses_usd_pair_check;
alter table public.recurring_expenses add constraint recurring_expenses_usd_pair_check
  check ((amount_usd is null) = (fx_rate is null));

alter table public.expense_categories drop constraint if exists expense_categories_kind_check;
alter table public.expense_categories add constraint expense_categories_kind_check check (kind in (
  'overhead', 'advertising', 'salary', 'confirmation', 'packaging', 'storage',
  'delivery', 'product_purchase', 'returns', 'software', 'other', 'withdrawal'));
alter table public.expense_categories drop constraint if exists expense_categories_withdrawal_informational;
alter table public.expense_categories add constraint expense_categories_withdrawal_informational
  check (kind <> 'withdrawal' or profit_treatment = 'informational');

insert into public.expense_categories (name, name_ar, kind, profit_treatment, sort_order)
select 'Retraits personnels', 'سحب شخصي', 'withdrawal', 'informational', 150
where not exists (select 1 from public.expense_categories where lower(name) = 'retraits personnels');

-- Recurring generation now also copies the USD amount and rate.
create or replace function public.generate_recurring_expenses(p_until date default current_date)
returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  r public.recurring_expenses;
  v_date date;
  v_count integer := 0;
  v_inserted integer;
begin
  for r in
    select * from public.recurring_expenses
    where is_active and next_run_date <= p_until
    for update skip locked
  loop
    v_date := r.next_run_date;
    while v_date <= p_until and (r.end_date is null or v_date <= r.end_date) loop
      insert into public.expenses (title, category_id, amount, amount_paid, expense_date, description, payment_method,
                                   payee, payment_status, recurring_id, period_key, employee_id, product_id, created_by,
                                   amount_usd, fx_rate)
      values (r.title, r.category_id, r.amount, case when r.default_status = 'paid' then r.amount else 0 end, v_date,
              r.description, r.payment_method, r.payee, r.default_status, r.id, to_char(v_date, 'YYYY-MM-DD'),
              r.employee_id, r.product_id, r.created_by, r.amount_usd, r.fx_rate)
      on conflict (recurring_id, period_key) where recurring_id is not null do nothing;
      get diagnostics v_inserted = row_count;
      v_count := v_count + v_inserted;
      v_date := public.next_recurrence(v_date, r.frequency, r.interval_days);
    end loop;
    update public.recurring_expenses
       set next_run_date = v_date,
           is_active = case when r.end_date is not null and v_date > r.end_date then false else is_active end
     where id = r.id;
  end loop;
  return v_count;
end
$$;
-- Same privileges as before (0010): not callable by signed-in users, only the service role.
revoke execute on function public.generate_recurring_expenses(date) from public, anon, authenticated;
