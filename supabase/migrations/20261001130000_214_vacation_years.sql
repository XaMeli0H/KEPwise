-- 214. Отпуск по годам: перенос остатка (Resturlaub) — своя таблица на год.
--
-- Зачем: поправка остатка жила одной колонкой на сотруднике (088 + год из 129:
-- vacation_days_adjustment + vacation_adjustment_year). Одна колонка не держит
-- ни переноса из прошлого года, ни ручного переноса, ни «остатка на дату»
-- (якоря) — а расчёт переноса по § 7 BUrlG требует знать каждый год отдельно.
-- Решение: таблица `employee_vacation_years`, строка на (сотрудник, год):
--   entitlement_days    — снимок права года (null — текущее право с карточки);
--   adjustment          — legacy-поправка, только перенос из 129, новых не пишем;
--   balance_days/as_of  — якорь «осталось на дату», оба или ни одного;
--   carryover_override  — ручной перенос в этот год; null = расчёт, НЕ ноль.
-- Строки только чтение-запись карточки (не история): аудит правок — событиями
-- в audit_log из server action. Колонки на employees НЕ удаляем: откат кода
-- покажет поправки на дату выпуска; удаление — отдельной миграцией после выпуска.
-- Перевод сотрудника в другое депо (move_employee_to_location) переобъявляется
-- в 215 вместе с таблицей здоровья — там же переносятся строки этой таблицы.
-- Модули доступа: копия политик employees из 116 (чтение — кто видит карточку,
-- запись — edit fleet/hr).

begin;
-- Как в 215: если таблицу employees держит долгий запрос, ждём 5 с и падаем,
-- а не выстраиваем за собой очередь из всех запросов к employees на проде.
set local lock_timeout = '5s';

create table public.employee_vacation_years (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  employee_id uuid not null references public.employees (id) on delete cascade,
  year integer not null,
  entitlement_days numeric(6,2),
  adjustment numeric(6,2) not null default 0,
  balance_days numeric(6,2),
  balance_as_of date,
  carryover_override numeric(6,2) check (carryover_override >= 0),
  updated_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (employee_id, year),
  constraint employee_vacation_years_anchor_pair
    check ((balance_days is null) = (balance_as_of is null)),
  constraint employee_vacation_years_anchor_in_year
    check (balance_as_of is null or extract(year from balance_as_of) = year)
);

comment on table public.employee_vacation_years is
  'Отпуск сотрудника по годам (214): снимок права, legacy-поправка, якорь остатка на дату, ручной перенос.';
comment on column public.employee_vacation_years.entitlement_days is
  'Снимок права года; null — берётся текущее право с карточки.';
comment on column public.employee_vacation_years.adjustment is
  'Legacy-поправка из employees.vacation_days_adjustment (129); новые не пишутся.';
comment on column public.employee_vacation_years.balance_days is
  'Якорь: остаток на balance_as_of, введённый вручную. Задан вместе с balance_as_of или не задан вовсе.';
comment on column public.employee_vacation_years.carryover_override is
  'Ручной перенос из прошлого года в этот; null — расчёт, а не ноль.';

create index employee_vacation_years_org_employee_idx
  on public.employee_vacation_years (organization_id, employee_id);

create trigger employee_vacation_years_set_updated_at
before update on public.employee_vacation_years
for each row execute function public.set_updated_at();

-- Сотрудник строки — из той же организации (образец 164/185). FK проверяется
-- без RLS: член фирмы A с правом записи, зная UUID сотрудника фирмы B, завёл бы
-- строку (A, сотрудник B, год) — заняв слот unique(employee_id, year) у B, который
-- B не видит и не удалит. Security definer сверяет организации, не раздавая прав.
-- Переезд в 215 двигает строки ПОСЛЕ смены employees.organization_id — проходит.
create or replace function public.employee_vacation_years_same_org()
returns trigger language plpgsql security definer set search_path = public
as $$
declare
  v_employee_org uuid;
begin
  select organization_id into v_employee_org from public.employees where id = new.employee_id;
  if v_employee_org is null or v_employee_org <> new.organization_id then
    raise exception 'employee_cross_org' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke all on function public.employee_vacation_years_same_org() from public, anon, authenticated;

create trigger employee_vacation_years_same_org
  before insert or update of employee_id, organization_id on public.employee_vacation_years
  for each row execute function public.employee_vacation_years_same_org();

-- Страж смены организации (194): член двух фирм прямым UPDATE не унесёт строку.
create trigger zzz_org_change_guard before update on public.employee_vacation_years
  for each row when (old.organization_id is distinct from new.organization_id)
  execute function public.guard_org_change();

alter table public.employee_vacation_years enable row level security;

-- Копия «employees select» / «employees select for compliance» / «employees write» (116).
create policy "employee vacation years select" on public.employee_vacation_years
  for select to authenticated
  using ((organization_id in (select public.member_org_ids()) AND (organization_id in (select public.module_org_ids('fleet')) OR organization_id in (select public.module_org_ids('hr')) OR organization_id in (select public.module_org_ids('scheduling')) OR organization_id in (select public.module_org_ids('fuel')) OR organization_id in (select public.module_org_ids('maintenance')))));

create policy "employee vacation years select for compliance" on public.employee_vacation_years
  for select to authenticated
  using ((organization_id in (select public.member_org_ids()) AND organization_id in (select public.module_org_ids('compliance'))));

create policy "employee vacation years write" on public.employee_vacation_years
  for all to authenticated
  using ((organization_id in (select public.member_org_ids()) AND (organization_id in (select public.edit_org_ids('fleet')) OR organization_id in (select public.edit_org_ids('hr')))))
  with check ((organization_id in (select public.member_org_ids()) AND (organization_id in (select public.edit_org_ids('fleet')) OR organization_id in (select public.edit_org_ids('hr')))));

grant select, insert, update, delete on public.employee_vacation_years to authenticated;

-- ═══ Перенос поправок из 129 ═══════════════════════════════════════════════
-- Только ненулевые поправки с годом; колонки на employees остаются до выпуска.
insert into public.employee_vacation_years (organization_id, employee_id, year, adjustment)
select organization_id, id, vacation_adjustment_year, vacation_days_adjustment
  from public.employees
 where vacation_days_adjustment <> 0
   and vacation_adjustment_year is not null
on conflict do nothing;

-- ═══ Витрина ассистента ════════════════════════════════════════════════════
-- adjustment — из строки текущего года новой таблицы; carryover_override —
-- новая колонка (null = расчёт, не ноль); год — по часовому поясу
-- организации, не current_date (ночью по Берлину UTC — ещё вчера, а 31.12 —
-- прошлый год). «Положено» и «остаток» по-прежнему не считаются (решение 149).
-- Права витрины не меняются: create or replace сохраняет grant из 105.
-- adjustment приводится к integer: create or replace не меняет тип колонки, а
-- legacy-поправки пришли из целочисленной колонки 029 — дробных там нет.
create or replace view ai.vacation_balance as
 select e.full_name as employee,
    cy.year,
    e.vacation_days_per_year as entitlement_full,
    null::integer as entitlement,
    coalesce(vy.adjustment, 0)::integer as adjustment,
    coalesce(used.days, 0) as used,
    null::integer as remaining,
    vy.carryover_override
   from public.employees e
     join public.organizations o on o.id = e.organization_id
     cross join lateral ( select extract(year from (now() at time zone o.timezone))::integer as year) cy
     left join public.employee_vacation_years vy on vy.employee_id = e.id and vy.organization_id = e.organization_id and vy.year = cy.year
     left join lateral ( select sum(public.workdays_between(greatest(l.starts_on, make_date(cy.year, 1, 1)), least(l.ends_on, make_date(cy.year, 12, 31))))::integer as days
           from public.leaves l
          where l.employee_id = e.id and l.leave_type = 'vacation'::public.leave_type and (l.status = any (array['planned'::public.leave_status, 'approved'::public.leave_status])) and l.ends_on >= make_date(cy.year, 1, 1) and l.starts_on <= make_date(cy.year, 12, 31)) used on true
  where e.organization_id = ai.require_org('scheduling'::text) and e.archived_at is null;

comment on column ai.vacation_balance.adjustment is
  'Legacy-поправка из строки текущего года (214), 0 — строки нет. Приведена к integer: legacy-значения целые (колонка 029).';
comment on column ai.vacation_balance.carryover_override is
  'Ручной перенос из прошлого года; null — расчёт в приложении, а не ноль.';

commit;
