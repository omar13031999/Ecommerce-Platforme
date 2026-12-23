\o /dev/null
\echo '--- expenses in USD (recurring copies the rate) and personal withdrawals never reduce the profit'
begin;
select tests.login(null);
create temp table ids as select tests.create_user('owner96@t', 'admin') as admin;
grant select on ids to authenticated;

-- The withdrawal category exists and is informational; it cannot be switched to "deduct".
select tests.assert((select profit_treatment = 'informational' from public.expense_categories where kind = 'withdrawal'), 'withdrawal category seeded as informational');
do $$ begin
  update public.expense_categories set profit_treatment = 'deduct' where kind = 'withdrawal';
  raise exception 'withdrawal accepted as deduct';
exception when check_violation then null; end $$;

-- USD amount and rate go together
do $$ begin
  insert into public.expenses (title, category_id, amount, amount_usd, expense_date)
    select 'X', id, 100, 1, current_date from public.expense_categories where name = 'Internet';
  raise exception 'USD amount accepted without a rate';
exception when check_violation then null; end $$;

-- Recurring USD expense: generated occurrences keep the USD amount and the rate
insert into public.recurring_expenses (title, category_id, amount, amount_usd, fx_rate, frequency, start_date, next_run_date)
  select 'Abonnement $', id, 437500, 1750, 250, 'monthly', current_date, current_date from public.expense_categories where name = 'Abonnements logiciels';
select tests.assert(public.generate_recurring_expenses(current_date) = 1, 'one monthly occurrence');
select tests.assert((select amount = 437500 and amount_usd = 1750 and fx_rate = 250 from public.expenses where title = 'Abonnement $'), 'occurrence keeps USD figures');

-- A withdrawal does not change the net profit; the overhead does
select tests.login((select admin from ids)); set role authenticated;
create temp table before_w as select (public.financial_summary(current_date, current_date) -> 'profit' ->> 'net_realized')::numeric as n;
reset role; select tests.login(null);
insert into public.expenses (title, category_id, amount, expense_date)
  select 'Retrait', id, 50000, current_date from public.expense_categories where kind = 'withdrawal';
select tests.login((select admin from ids)); set role authenticated;
select tests.assert((public.financial_summary(current_date, current_date) -> 'profit' ->> 'net_realized')::numeric = (select n from before_w), 'withdrawal leaves net profit unchanged');
select tests.assert((public.financial_summary(current_date, current_date) -> 'expenses' ->> 'informational')::numeric >= 50000, 'withdrawal recorded as informational');
reset role;
rollback;
\o
\echo ok
