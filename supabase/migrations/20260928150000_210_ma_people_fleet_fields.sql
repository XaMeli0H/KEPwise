-- supabase/migrations/20260928150000_210_ma_people_fleet_fields.sql
-- 210. Marktzugang v2, шаг 4 из 4: поля сотрудников, машин и площадок, которых
--      не хватает для Eigenerklärung PQ-KEP и сверок; сводки для Marktzugang.
--
-- Зачем (ТЗ v2 § 3.9; спек § 7 П10, П11, П14, Р12): Marktzugang не должен быть
-- «островом» — численность по категориям, кассы, парк ≤/>3,5 т берутся из
-- карточек сотрудников и машин, повторно их не вводят. Поля добавляются В
-- КАРТОЧКИ (сотрудник, машина, локация), а не в Marktzugang.
--
-- Решения:
--   * касса — код из справочника `health_insurers` (208) рядом с прежним
--     свободным текстом; источник правды — код. Разбор текста консервативный:
--     точное название или псевдоним, «AOK» без региона не угадываем. Не узнанное
--     остаётся текстом и попадает в «не хватает данных»;
--   * `private_insured` (PKV), `agency_name` (Leiharbeit — кто одолжил),
--     `weekly_hours`. Новых значений `employment_type` НЕТ: «kurzfristig» =
--     существующий `temporary` (vorübergehend), значения enum необратимы (П10);
--   * машина: `gross_weight_kg` (zGM) — класс ≤/>3,5 т считается по нему, иначе
--     по `vehicle_class` (N1/M1 ≤, N2/N3 >); `ownership`; `in_fleet_since` — у
--     существующих машин ПУСТО, не `created_at`: у импортированного парка это
--     день импорта, и парк за 2024–2025 вышел бы нулём (П11); `used_for_kep`;
--   * площадка (Betriebsstätte) = локация: `gemeinde` и адрес — у организации
--     (для справки Gemeindesteueramt от каждой общины, R-E12);
--   * сводки — функции с проверкой права `marktzugang` на КОМПАНИЮ, отдают
--     ЧИСЛА, не строки сотрудников (Р12): роль Marktzugang не видит карточки
--     людей, IBAN и Steuer-ID;
--   * «в сфере KEP» — по должности (решение владельца 28.09, В2): водитель,
--     бригадир, диспетчер, транспорт-менеджер, fleet-менеджер; склад — нет.

begin;
set local lock_timeout = '5s';

-- ── Сотрудник ────────────────────────────────────────────────────────────────

alter table public.employees
  add column health_insurer_code text references public.health_insurers (code) on update cascade,
  add column private_insured boolean not null default false,
  add column agency_name text not null default '',
  add column weekly_hours numeric(4, 1) check (weekly_hours between 0 and 80),
  -- Personengruppenschlüssel из Lohnabrechnung (DEÜV): по нему сверка справок
  -- касс считает людей — «за человека платятся взносы через кассу», а не по
  -- должности (решение владельца 29.09): 101 обычный, 102 Azubi — считать;
  -- 109 Minijob, 110 kurzfristig — Minijob-Zentrale; 000 — работодатель не
  -- заявляет (Gesellschafter-GF). Пусто — не указан, считаем по типу занятости.
  add column personengruppe text check (personengruppe ~ '^[0-9]{3}$');

-- Разборщик кассы `ma_match_insurer` — в 208, рядом со справочником.

-- Текст кассы поменялся, а код руками не трогали — код подбирается заново
-- (или обнуляется, если текст не узнан): код не отстаёт от текста молча.
create or replace function public.employees_fill_insurer_code()
returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  if tg_op = 'INSERT' then
    if new.health_insurer_code is null then
      new.health_insurer_code := public.ma_match_insurer(new.health_insurance);
    end if;
  elsif new.health_insurance is distinct from old.health_insurance
        and new.health_insurer_code is not distinct from old.health_insurer_code then
    new.health_insurer_code := public.ma_match_insurer(new.health_insurance);
  end if;
  return new;
end $$;
revoke all on function public.employees_fill_insurer_code() from public, anon, authenticated;
create trigger employees_fill_insurer_code before insert or update of health_insurance, health_insurer_code
  on public.employees for each row execute function public.employees_fill_insurer_code();

update public.employees
   set health_insurer_code = public.ma_match_insurer(health_insurance)
 where btrim(health_insurance) <> '' and health_insurer_code is null;

-- ── Машина ───────────────────────────────────────────────────────────────────

alter table public.vehicles
  add column gross_weight_kg int check (gross_weight_kg between 300 and 60000),
  add column ownership text check (ownership in ('own', 'leasing', 'rent')),
  add column in_fleet_since date,
  add column used_for_kep boolean not null default true;

-- ── Площадка (локация) ───────────────────────────────────────────────────────

alter table public.organizations
  add column gemeinde text not null default '',
  add column site_street text not null default '',
  add column site_postal_code text not null default '' check (site_postal_code ~ '^([0-9]{5})?$'),
  add column site_city text not null default '';

-- У organizations UPDATE выдан по колонкам (194): без гранта поля не сохранить.
grant update (gemeinde, site_street, site_postal_code, site_city) on public.organizations to authenticated;

-- ── Сводки для Marktzugang ───────────────────────────────────────────────────

-- Численность на дату: категория × KEP × касса. Кто без даты начала — не
-- входит (его показывает `ma_data_gaps`), а не «работает с 0000 года» (П11).
create or replace function public.ma_headcount(p_company uuid, p_on date)
returns table (category text, kep boolean, insurer_code text, private_insured boolean, personengruppe text, headcount int)
language sql stable security definer set search_path = public, pg_temp as $$
  select e.employment_type::text,
         e.job_role in ('driver', 'foreman', 'dispatcher', 'transport_manager', 'fleet_manager'),
         e.health_insurer_code,
         e.private_insured,
         e.personengruppe,
         count(*)::int
    from public.employees e
   -- Крон рассылки (этап 6) — под служебной ролью: иначе 0 строк и «сотрудников нет».
   where (p_company in (select public.ma_read_company_ids()) or auth.role() = 'service_role')
     and e.organization_id in (select public.company_org_ids(p_company))
     and e.employed_since is not null
     and e.employed_since <= p_on
     and coalesce(e.employed_until, (e.archived_at at time zone 'Europe/Berlin')::date, date '9999-12-31') >= p_on
   group by 1, 2, 3, 4, 5;
$$;

-- Парк на дату: класс по массе, иначе по классу ТС; без даты «в парке с»
-- машина входит только в сегодняшний срез.
-- Среднегодовая численность (Eigenerklärung PQ-KEP: «jahresdurchschnittlich
-- beschäftigte Personen», этап 5, спек § 12.6 п. 2): среднее из 12 срезов на
-- конец месяца. Для прошлых лет; текущий год — срез на сегодня (`ma_headcount`).
create or replace function public.ma_headcount_avg(p_company uuid, p_year int)
returns table (category text, kep boolean, personengruppe text, headcount numeric)
language sql stable security definer set search_path = public, pg_temp as $$
  with months as (
    select (make_date(p_year, m, 1) + interval '1 month' - interval '1 day')::date as d
      from generate_series(1, 12) as m
  )
  select e.employment_type::text,
         e.job_role in ('driver', 'foreman', 'dispatcher', 'transport_manager', 'fleet_manager'),
         e.personengruppe,
         -- Без округления: сумма колонки считается из точных долей (QA этапа 5).
         count(*)::numeric / 12
    from months mo
    join public.employees e
      on e.employed_since is not null
     and e.employed_since <= mo.d
     and coalesce(e.employed_until, (e.archived_at at time zone 'Europe/Berlin')::date, date '9999-12-31') >= mo.d
      where p_company in (select public.ma_read_company_ids())
     and e.organization_id in (select public.company_org_ids(p_company))
   group by 1, 2, 3;
$$;

create or replace function public.ma_fleet(p_company uuid, p_on date)
returns table (weight_class text, used_for_kep boolean, ownership text, vehicles int)
language sql stable security definer set search_path = public, pg_temp as $$
  select case
           when v.gross_weight_kg is not null then case when v.gross_weight_kg > 3500 then 'heavy' else 'light' end
           when v.vehicle_class in ('N2', 'N3') then 'heavy'
           when v.vehicle_class in ('N1', 'M1') then 'light'
           else 'unknown'
         end,
         v.used_for_kep,
         v.ownership,
         count(*)::int
    from public.vehicles v
   -- Крон рассылки (этап 6) — под служебной ролью: иначе 0 строк и «сотрудников нет».
   where (p_company in (select public.ma_read_company_ids()) or auth.role() = 'service_role')
     and v.organization_id in (select public.company_org_ids(p_company))
     and (v.in_fleet_since <= p_on or (v.in_fleet_since is null and p_on >= (now() at time zone 'Europe/Berlin')::date))
     and (v.archived_at is null or (v.archived_at at time zone 'Europe/Berlin')::date > p_on)
   group by 1, 2, 3;
$$;

-- «Для Marktzugang не хватает данных» (ТЗ § 3.9.6): серым, не красным.
create or replace function public.ma_data_gaps(p_company uuid)
returns table (gap text, n int)
language sql stable security definer set search_path = public, pg_temp as $$
  with emp as (
    select e.* from public.employees e
     -- Крон рассылки (этап 6) — под служебной ролью: иначе 0 строк и «сотрудников нет».
   where (p_company in (select public.ma_read_company_ids()) or auth.role() = 'service_role')
       and e.organization_id in (select public.company_org_ids(p_company))
       and e.archived_at is null
  ), veh as (
    select v.* from public.vehicles v
     -- Крон рассылки (этап 6) — под служебной ролью: иначе 0 строк и «сотрудников нет».
   where (p_company in (select public.ma_read_company_ids()) or auth.role() = 'service_role')
       and v.organization_id in (select public.company_org_ids(p_company))
       and not v.is_archived
  ), sites as (
    select o.* from public.organizations o
     -- Крон рассылки (этап 6) — под служебной ролью: иначе 0 строк и «сотрудников нет».
   where (p_company in (select public.ma_read_company_ids()) or auth.role() = 'service_role')
       and o.id in (select public.company_org_ids(p_company))
  )
  select 'employees_no_type', count(*)::int from emp where employment_type = 'unknown'
  union all
  -- Стажёр без договора (119: только internship_started_on) — не пробел: пустая
  -- дата начала у него норма, заполнить её — сделать его сотрудником по договору.
  select 'employees_no_start', count(*)::int from emp where employed_since is null and internship_started_on is null
  union all
  -- Те же, от кого трекер ждёт справку кассы — ровно правило `paysViaInsurer`
  -- (src/lib/marktzugang/facts.ts): PGR указан — решает он (000, 109, 110, 190
  -- не через кассу); без PGR — не Minijob, не kurzfristig, не Leiharbeit (справка
  -- агентства), не GF без кассы. Расхождение навсегда выключало сверки E2/E4/E9
  -- пробелом, который честно не закрыть (QA 29.09, J2).
  select 'employees_no_insurer', count(*)::int from emp
   where health_insurer_code is null and not private_insured
     and case when personengruppe is not null
              then personengruppe not in ('000', '109', '110', '190')
              else employment_type not in ('mini_job', 'temporary', 'borrowed', 'managing_director')
         end
  union all
  select 'vehicles_no_weight', count(*)::int from veh
   where gross_weight_kg is null and vehicle_class not in ('N1', 'N2', 'N3', 'M1')
  union all
  select 'vehicles_no_since', count(*)::int from veh where in_fleet_since is null
  union all
  select 'sites_no_gemeinde', count(*)::int from sites where btrim(gemeinde) = '';
$$;

revoke all on function public.ma_headcount(uuid, date) from public, anon;
revoke all on function public.ma_fleet(uuid, date) from public, anon;
revoke all on function public.ma_headcount_avg(uuid, int) from public, anon;
revoke all on function public.ma_data_gaps(uuid) from public, anon;
grant execute on function public.ma_headcount(uuid, date) to authenticated;
grant execute on function public.ma_fleet(uuid, date) to authenticated;
grant execute on function public.ma_headcount_avg(uuid, int) to authenticated;
grant execute on function public.ma_data_gaps(uuid) to authenticated;
grant execute on function public.ma_headcount(uuid, date) to service_role;
grant execute on function public.ma_fleet(uuid, date) to service_role;
grant execute on function public.ma_data_gaps(uuid) to service_role;

commit;

-- Проверка (после применения):
-- select
--   (select count(*) from information_schema.columns where table_schema = 'public' and
--     (table_name, column_name) in (('employees','health_insurer_code'),('employees','private_insured'),
--      ('employees','agency_name'),('employees','weekly_hours'),('vehicles','gross_weight_kg'),
--      ('vehicles','ownership'),('vehicles','in_fleet_since'),('vehicles','used_for_kep'),
--      ('organizations','gemeinde'),('organizations','site_city'))) as columns,
--   (select count(*) from pg_proc where proname in ('ma_headcount','ma_fleet','ma_data_gaps')) as functions,
--   (select count(*) from public.employees where health_insurer_code is not null) as insurers_parsed;
-- Ожидается: 10 | 3 | N.
