-- 119. Стажировка — две даты вместо периодов; отпуск по будням; онбординг в две колонки.
--
-- Решение пользователя 12.09.2026: «убираем всё, что намудрили со стажировкой».
-- Периоды занятости (107/113) и концепт журнала событий заменяются двумя датами
-- в карточке: `internship_started_on` (начало практики) и `employed_since`,
-- который теперь строго значит «начало рабочего контракта». Стаж и отпуск
-- считаются только от контракта; стажировка не идёт никуда. Таблица
-- `employment_periods` остаётся как история (HGB), код её больше не читает.
--
-- Перенос: практика — первый период `internship`; контракт — первый период
-- `contract`, если он есть. `employed_since` НЕ обнуляем: с 11.09 галочка
-- «начать со стажировки» стояла по умолчанию, и период практики есть у всех,
-- кого завели формой, — обнуление сделало бы стажёрами не тех и списало бы им
-- отпуск. Реальных стажёров владелец поправит в карточке (очистить контракт).
--
-- Отпуск — по будням (пн–пт): суббота и воскресенье и так выходные. Чтобы
-- вписанный кадровиком остаток «на сегодня» не изменился от смены арифметики,
-- поправка `vacation_days_adjustment` у строк с ненулевой поправкой увеличивается
-- на разницу «календарные − будни» по отпускам текущего года.
--
-- Витрины ассистента `ai.employees`, `ai.absences`, `ai.vacation_balance` (105)
-- ОБЯЗАНЫ отдавать то же, что карточка (урок 11.09 «два ответа на одном
-- экране»), поэтому переписаны здесь же: будни, правило стажёра, новая колонка.
--
-- Онбординг: у пункта появляется группа `field` (оперативная: одежда, сканер,
-- машина, карта, тур) / `office` (операционная: договор, удостоверение,
-- обучение) — чек-лист рисует две колонки. Пункты компании по умолчанию `field`.

begin;

-- Повторное применение (SQL Editor дважды, «не прошло» с первого раза) не
-- должно второй раз сдвигать поправку остатка: помним, была ли колонка ДО нас.
create temp table m119 on commit drop as
  select not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'employees'
      and column_name = 'internship_started_on'
  ) as fresh;

-- ── Сотрудник: две даты ─────────────────────────────────────────────────────

alter table public.employees add column if not exists internship_started_on date;
comment on column public.employees.internship_started_on is
  'Начало практики (стажировки). В стаж и отпуск не идёт — они считаются от employed_since.';
comment on column public.employees.employed_since is
  'Начало рабочего контракта. Пусто — контракта ещё нет (стажёр) или дата неизвестна (импорт).';

update public.employees e
set internship_started_on = p.first_internship
from (
  select employee_id, min(starts_on) as first_internship
  from public.employment_periods where kind = 'internship' group by employee_id
) p
where p.employee_id = e.id and e.internship_started_on is null;

update public.employees e
set employed_since = p.first_contract
from (
  select employee_id, min(starts_on) as first_contract
  from public.employment_periods where kind = 'contract' group by employee_id
) p
where p.employee_id = e.id;

-- ── Будни ───────────────────────────────────────────────────────────────────

-- Та же формула, что workdaysInclusive в src/lib/scheduling/vacation.ts.
-- Ряд целых, а не generate_series по timestamptz: тот зависит от TimeZone и
-- честно не immutable.
create or replace function public.workdays_between(p_from date, p_to date)
returns integer
language sql
immutable
as $$
  select case when p_from is null or p_to is null or p_to < p_from then 0
    else (select count(*)::int from generate_series(0, p_to - p_from) i
          where extract(isodow from p_from + i) < 6)
  end;
$$;
-- Данных не читает, но без логина крутить миллионы строк через rpc незачем.
revoke all on function public.workdays_between(date, date) from public, anon;
grant execute on function public.workdays_between(date, date) to authenticated, ai_reader;

-- Поправка остатка: вписанный остаток «на сегодня» сохраняется при смене
-- арифметики. adj = B − (ent − used); чтобы B не изменился при used_cal → used_wd:
-- adj' = adj − (used_cal − used_wd). Вычитаем, не прибавляем.
update public.employees e
set vacation_days_adjustment = e.vacation_days_adjustment - d.delta
from (
  select l.employee_id,
         sum((least(l.ends_on, make_date(extract(year from current_date)::int, 12, 31))
              - greatest(l.starts_on, make_date(extract(year from current_date)::int, 1, 1)) + 1)
             - public.workdays_between(
                 greatest(l.starts_on, make_date(extract(year from current_date)::int, 1, 1)),
                 least(l.ends_on, make_date(extract(year from current_date)::int, 12, 31))))::int as delta
  from public.leaves l
  where l.leave_type = 'vacation'
    and l.ends_on >= make_date(extract(year from current_date)::int, 1, 1)
    and l.starts_on <= make_date(extract(year from current_date)::int, 12, 31)
  group by l.employee_id
) d
where d.employee_id = e.id
  and (select fresh from m119)
  and coalesce(e.vacation_days_adjustment, 0) <> 0
  and d.delta <> 0;

-- ── Онбординг: группа пункта ────────────────────────────────────────────────

alter table public.onboarding_items
  add column if not exists item_group text not null default 'field'
  check (item_group in ('field', 'office'));
comment on column public.onboarding_items.item_group is
  'field — оперативная колонка чек-листа (одежда, сканер, машина, карта, тур); office — операционная (договор, удостоверение, обучение).';

update public.onboarding_items set item_group = 'office'
where is_default and key in ('contract', 'id', 'training');

create or replace function public.seed_default_onboarding_items(p_org uuid)
returns void
language sql
security definer
set search_path to 'public'
as $$
  insert into public.onboarding_items (organization_id, key, sort_order, is_default, item_group)
  select p_org, k.key, k.ord, true, k.grp
  from (values
    ('contract', 1, 'office'), ('id', 2, 'office'), ('clothing', 3, 'field'), ('scanner', 4, 'field'),
    ('training', 5, 'office'), ('vehicle', 6, 'field'), ('card', 7, 'field'), ('tour', 8, 'field')
  ) as k(key, ord, grp)
  on conflict (organization_id, key) do nothing;
$$;

-- ── Витрины ассистента ──────────────────────────────────────────────────────

create or replace view ai.employees as
select
  e.id,
  e.employee_code,
  e.full_name,
  e.job_role,
  e.is_driver,
  e.is_flex,
  e.employment_type,
  e.employed_since,
  e.employed_until,
  e.birth_date,
  e.licence_categories,
  e.licence_country,
  e.phone,
  e.is_active,
  (e.archived_at is not null) as is_archived,
  v.plate_number as assigned_vehicle,
  -- Новые колонки только в конце: create or replace view не переставляет колонки.
  e.internship_started_on,
  -- Стажёр: практика началась, контракт ещё не начался (та же формула, что isIntern).
  (e.internship_started_on is not null
   and e.internship_started_on <= current_date
   and e.archived_at is null
   and (e.employed_until is null or e.employed_until >= current_date)
   and (e.employed_since is null or e.employed_since > current_date)) as is_intern
from public.employees e
left join public.vehicles v on v.assigned_employee_id = e.id and not v.is_archived
where e.organization_id = ai.require_org('hr');

create or replace view ai.absences as
select
  e.full_name as employee,
  e.job_role,
  a.kind,
  a.starts_on,
  a.ends_on,
  a.days,
  a.status,
  a.year
from public.employees e
left join lateral (
  -- Отпуск и отсутствия — будни (12.09); больничный — календарные дни.
  select 'vacation'::text as kind, l.starts_on, l.ends_on,
         public.workdays_between(l.starts_on, l.ends_on) as days, l.status::text,
         extract(year from l.starts_on)::int as year
  from public.leaves l
  where l.employee_id = e.id and l.leave_type = 'vacation'
  union all
  select 'unpaid'::text, l.starts_on, l.ends_on,
         public.workdays_between(l.starts_on, l.ends_on), l.status::text,
         extract(year from l.starts_on)::int
  from public.leaves l
  where l.employee_id = e.id and l.leave_type = 'unpaid'
  union all
  select 'other'::text, l.starts_on, l.ends_on,
         public.workdays_between(l.starts_on, l.ends_on), l.status::text,
         extract(year from l.starts_on)::int
  from public.leaves l
  where l.employee_id = e.id and l.leave_type not in ('vacation', 'unpaid')
  union all
  select 'sick'::text, s.starts_on, s.ends_on,
         (coalesce(s.ends_on, current_date) - s.starts_on + 1), 'approved'::text,
         extract(year from s.starts_on)::int
  from public.sick_leaves s
  where s.employee_id = e.id
    -- Ст. 9 DSGVO (111): больничные закрыты от платформенного админа и здесь —
    -- витрины принадлежат postgres, RLS таблицы их не защищает.
    and not public.is_platform_admin()
) a on true
where e.organization_id = ai.require_org('scheduling')
  and e.archived_at is null;

/*
 * Остаток отпуска. Формула повторяет proratedEntitlement/remainingVacation из
 * src/lib/scheduling/vacation.ts — витрина ОБЯЗАНА отдавать то же число, что
 * человек видит в карточке. Меняешь формулу там — меняй здесь.
 * Стажёр без контракта (practice есть, employed_since пусто) — начислено 0.
 */
create or replace view ai.vacation_balance as
select
  e.full_name as employee,
  extract(year from current_date)::int as year,
  e.vacation_days_per_year as entitlement_full,
  ent.value as entitlement,
  e.vacation_days_adjustment as adjustment,
  coalesce(used.days, 0) as used,
  (ent.value + e.vacation_days_adjustment - coalesce(used.days, 0)) as remaining
from public.employees e
cross join lateral (
  select case
    when e.vacation_days_per_year is null then null
    when e.employed_since is null and e.internship_started_on is not null then 0
    when e.employed_since is null then e.vacation_days_per_year
    when extract(year from e.employed_since) > extract(year from current_date) then 0
    when extract(year from e.employed_since) < extract(year from current_date) then e.vacation_days_per_year
    when not e.vacation_prorated then e.vacation_days_per_year
    else round(e.vacation_days_per_year * (13 - extract(month from e.employed_since)) / 12.0)
  end::int as value
) ent
left join lateral (
  select sum(public.workdays_between(
           greatest(l.starts_on, make_date(extract(year from current_date)::int, 1, 1)),
           least(l.ends_on, make_date(extract(year from current_date)::int, 12, 31))))::int as days
  from public.leaves l
  where l.employee_id = e.id
    and l.leave_type = 'vacation'
    and l.status in ('planned', 'approved')
    and l.ends_on >= make_date(extract(year from current_date)::int, 1, 1)
    and l.starts_on <= make_date(extract(year from current_date)::int, 12, 31)
) used on true
where e.organization_id = ai.require_org('scheduling')
  and e.archived_at is null;

commit;
