-- One-time import of the owner's expense list for the last six months (2026-12-23).
-- No dates were given: every line is dated 2026-12-23 and flagged in its description,
-- to be corrected from the Expenses page. Imported once (reference 'import-6mois-2026-12').
-- Vehicle costs go to a new "Véhicules" category, informational until the owner decides.

insert into public.expense_categories (name, name_ar, kind, profit_treatment, sort_order)
select 'Véhicules', 'المركبات (موطو وسيارة)', 'overhead', 'informational', 140
where not exists (select 1 from public.expense_categories where lower(name) = 'véhicules');
insert into public.expense_categories (name, name_ar, kind, profit_treatment, sort_order)
select 'Créatives publicitaires', 'تصاميم إعلانية', 'advertising', 'deduct', 25
where not exists (select 1 from public.expense_categories where lower(name) = 'créatives publicitaires');

do $$
declare n integer;
begin
  -- Only on the live database (it has orders), never on a fresh/test one; and only once.
  if not exists (select 1 from public.orders) or exists (select 1 from public.expenses where reference = 'import-6mois-2026-12') then
    return;
  end if;
  insert into public.expenses (title, category_id, amount, amount_paid, expense_date, payment_status, reference, description, created_by)
  select v.title, c.id, v.amount, v.amount, date '2026-12-23', 'paid', 'import-6mois-2026-12',
         'من قائمة مصاريف آخر 6 أشهر — التاريخ والمبلغ تقريبيان، للمراجعة', null
  from (values
    ('2million روبة تع لمقيولت', 20000, 'Retraits personnels'),
    ('30000 revision moto', 30000, 'Véhicules'),
    ('8000Da العلمة تافرصادبت الفاليزة', 8000, 'Autres'),
    ('فاليزاا تع ستمياتالاف', 6000, 'Autres'),
    ('ميتين الف كوشة', 2000, 'Retraits personnels'),
    ('تريكوات ربعمياتالف', 4000, 'Retraits personnels'),
    ('لي بوكسور ميتين الف', 2000, 'Retraits personnels'),
    ('350الف تع بيسي', 3500, 'Retraits personnels'),
    ('متين وخمسين الف تع تحفيفة', 2500, 'Retraits personnels'),
    ('350الف خطاب الضمان', 3500, 'Retraits personnels'),
    ('مية الف شارجور', 1000, 'Retraits personnels'),
    ('ميتين الجمعة تيبازة', 2000, 'Retraits personnels'),
    ('بروسي 250الف', 2500, 'Véhicules'),
    ('لاسيرونص موتو 500الف', 5000, 'Véhicules'),
    ('زوج ونص كازنوص', 25000, 'Retraits personnels'),
    ('مليون وميتين لبسة', 12000, 'Retraits personnels'),
    ('مليون وربعميا باطري', 14000, 'Véhicules'),
    ('ستمية وخمسين زيت تع طوموبيل', 6500, 'Véhicules'),
    ('مية الف تع زيت moto', 1000, 'Véhicules'),
    ('الاون نالمولود مروة 6000دج', 6000, 'Retraits personnels'),
    ('شارجور ايفون 5500دج', 5500, 'Retraits personnels'),
    ('لاروب امي 18000دج', 18000, 'Retraits personnels'),
    ('موطو 7500دج جوان كارتار', 7500, 'Véhicules'),
    ('5500دج مديتها لخديجة', 5500, 'Retraits personnels'),
    ('مليون ليزامبو', 10000, 'Retraits personnels'),
    ('بنو موطو 7500دج', 7500, 'Véhicules'),
    ('مصاريف اخرى مليون', 10000, 'Retraits personnels'),
    ('بروسي سبعميا تالف', 7000, 'Véhicules'),
    ('لاصيرونص توموبيل ستمية وخمسين', 6500, 'Véhicules'),
    ('مية الف تع كارلاج وتيمشمت', 1000, 'Retraits personnels'),
    ('ميتين وسبعين تع سبيغة فينيل', 2700, 'Retraits personnels'),
    ('مية الف قصيان', 1000, 'Retraits personnels'),
    ('مية الف خالتي نصيرة', 1000, 'Retraits personnels'),
    ('مصاريف اخرى 1400+1400', 2800, 'Retraits personnels'),
    ('مصاريف اخرى 550', 550, 'Retraits personnels'),
    ('مصاريف اخرى 7800', 7800, 'Retraits personnels'),
    ('مصاريف اخرى 650', 650, 'Retraits personnels'),
    ('زوج ملاين ونص تع تافراشيت', 25000, 'Retraits personnels'),
    ('مليون يماموك', 10000, 'Retraits personnels'),
    ('مية تالف ماكلة تع طريق', 1000, 'Retraits personnels'),
    ('ثمانين الف بوشون تع القرعة تع جيدوز', 800, 'Retraits personnels'),
    ('دونتيست ثلثمياتالاف', 3000, 'Retraits personnels'),
    ('دونتيست ستمياتالاف العام لي فات', 8500, 'Retraits personnels'),
    ('تيشبرت ميتين وخمسين الف', 2500, 'Retraits personnels'),
    ('32800da sesponsion golf 4', 32800, 'Véhicules'),
    ('مية وخمسين باور بانك', 1500, 'Autres'),
    ('ميتين وخمسين الف موطو', 2500, 'Véhicules'),
    ('صلاثميتالف الدورة تع المقبلين على الزواج', 3000, 'Retraits personnels'),
    ('لاصال ميتين الف', 2000, 'Retraits personnels'),
    ('طوندوز 3600', 3600, 'Retraits personnels'),
    ('يماا 1500 تع ميكسور', 1500, 'Retraits personnels'),
    ('مروة لاكرام 3800', 3800, 'Retraits personnels'),
    ('مروة الشفاه ستين الف', 600, 'Retraits personnels'),
    ('مروة فيتامين سي ثمانين الف', 800, 'Retraits personnels'),
    ('مروة الساعة ميتين وعشرين', 2200, 'Retraits personnels'),
    ('مروة الدورة الشهرية ميتين وعشرين الف', 2200, 'Retraits personnels'),
    ('مروة المكسرات ستين الف + سبعين الف', 1300, 'Retraits personnels'),
    ('3500 creative pedal', 3500, 'Créatives publicitaires'),
    ('1400 superate casa chofan roz', 1400, 'Retraits personnels'),
    ('2000 choufan mom', 2000, 'Retraits personnels'),
    ('1500 casa shofan', 1500, 'Retraits personnels'),
    ('2000 islem kounafa', 2000, 'Retraits personnels'),
    ('7200Da creative', 7200, 'Créatives publicitaires'),
    ('Pneu tomobil 20500da', 20500, 'Véhicules'),
    ('Labsa bbz 8000Da', 8000, 'Retraits personnels'),
    ('Claude 10000Da', 10000, 'Abonnements logiciels'),
    ('Foorweb 2000Da', 2000, 'Abonnements logiciels'),
    ('Airpods 5000Da *2', 10000, 'Retraits personnels'),
    ('Frais supplémentaires 15000Da', 15000, 'Retraits personnels'),
    ('Bligha hamid 1000Da', 1000, 'Retraits personnels'),
    ('Flixy 1500Da djezzy', 1500, 'Retraits personnels'),
    ('خالي محمد 1500دج شومبوا بوماد', 1500, 'Retraits personnels'),
    ('فيستا 4600', 4600, 'Retraits personnels'),
    ('جي دوز بلوس 1000', 1000, 'Retraits personnels'),
    ('زيت 7200', 7200, 'Véhicules'),
    ('Filtre 800', 800, 'Véhicules'),
    ('سولي ميتين وخمسين الف', 2500, 'Retraits personnels')
  ) as v(title, amount, cat)
  join public.expense_categories c on c.name = v.cat;
  get diagnostics n = row_count;
  if n <> 77 then raise exception 'expense import: % rows instead of 77', n; end if;
end
$$;
