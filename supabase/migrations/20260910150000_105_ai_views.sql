-- 105. Витрины ассистента: девятнадцать представлений в схеме ai.
--
-- Читать вместе со 104: там объяснено, почему WHERE внутри витрины — это сама
-- граница безопасности, а не удобство. Владелец представлений — postgres, у
-- него bypassrls, поэтому RLS нижних таблиц здесь НЕ работает.
--
-- Отсюда правило, обязательное для каждой витрины ниже и для любой будущей:
--   1) фильтр строго `organization_id = ai.require_org('<модуль>')` — ОДНИМ
--      вызовом, а не двумя. Раздельные «взять организацию» и «проверить право»
--      вычислялись с разными снимками настройки, и запрос с подменой
--      set_config внутри SELECT проходил проверку по своей организации, а
--      строки читал из чужой (находка проверяющего, воспроизведена);
--   2) require_org бросает исключение, а не возвращает пусто, чтобы «нет
--      доступа» не превратилось в «данных нет»;
--   3) ни одной запретной колонки: tax_id, social_security_number, iban,
--      health_insurance, children_count, PIN топливных карт.
--
-- Второе правило, менее очевидное: считает БАЗА, а не модель. Расход л/100 км,
-- остаток склада, дни отпуска, годовая сумма взносов посчитаны здесь. Модель
-- фильтрует и сортирует — арифметику ей не доверяем, там она ошибается.

begin;

-- Один и тот же фильтр во всех витринах; вынесен, чтобы его нельзя было
-- «забыть дописать» в новой.
create or replace function ai.org()
returns uuid
language sql
stable
as $$ select nullif(current_setting('kepwise.ai_org', true), '')::uuid $$;

grant execute on function ai.org() to ai_reader, authenticated;

-- ── Автопарк ───────────────────────────────────────────────────────────────

create or replace view ai.vehicles as
select
  v.id,
  v.fleet_number,
  v.plate_number,
  v.make,
  v.model,
  v.year,
  v.vehicle_class,
  v.fuel_type,
  v.status,
  v.current_odometer,
  v.tank_liters,
  v.avg_fuel_consumption,
  v.service_interval_km,
  v.last_service_odometer,
  -- Сколько километров осталось до планового обслуживания; отрицательное —
  -- просрочено. Считаем здесь, потому что модель на вычитании ошибается.
  case
    when v.service_interval_km is not null and v.last_service_odometer is not null
    then v.last_service_odometer + v.service_interval_km - v.current_odometer
  end as km_to_service,
  e.full_name as driver,
  v.is_archived
from public.vehicles v
left join public.employees e on e.id = v.assigned_employee_id
where v.organization_id = ai.require_org('fleet');

create or replace view ai.vehicle_documents as
select
  v.plate_number,
  d.doc_type,
  d.issued_on,
  d.expires_on,
  (d.expires_on - current_date) as days_left
from public.vehicle_documents d
join public.vehicles v on v.id = d.vehicle_id
where d.organization_id = ai.require_org('fleet');

create or replace view ai.handovers as
select
  v.plate_number,
  -- Направление, а не сырые поля: «выдана» и «возвращена» — то, как об этом
  -- говорят люди, и то, о чём спрашивают ассистента.
  case when h.to_employee_id is not null then 'issued' else 'returned' end as direction,
  ef.full_name as from_employee,
  et.full_name as to_employee,
  h.odometer_km,
  h.reason,
  h.fuel_percent,
  h.submitted_at::date as handed_on
from public.vehicle_handovers h
join public.vehicles v on v.id = h.vehicle_id
left join public.employees ef on ef.id = h.from_employee_id
left join public.employees et on et.id = h.to_employee_id
where h.organization_id = ai.require_org('fleet')
  and h.status = 'submitted';

create or replace view ai.odometer as
select
  v.plate_number,
  o.odometer,
  o.recorded_at::date as recorded_on,
  o.source
from public.vehicle_odometer_entries o
join public.vehicles v on v.id = o.vehicle_id
where o.organization_id = ai.require_org('fleet');

-- ── Топливо ────────────────────────────────────────────────────────────────

/*
 * Расход считается здесь: пробег между соседними записями машины и литры на
 * сотню. Без этого «самый экономичный Mercedes» превращается в арифметику в
 * уме модели, а там она врёт.
 *
 * Первая запись машины даёт km = null: сравнивать не с чем. Это честнее, чем
 * подставить ноль и получить бесконечный расход.
 */
create or replace view ai.fuel as
with base as (
  select
    f.vehicle_id,
    f.period_month,
    f.liters,
    f.odometer,
    lag(f.odometer) over (partition by f.vehicle_id order by f.period_month) as prev_odometer
  from public.fuel_entries f
  where f.organization_id = ai.require_org('fuel')
)
select
  v.plate_number,
  v.make,
  v.model,
  b.period_month as month,
  b.liters,
  b.odometer,
  case when b.odometer > b.prev_odometer then b.odometer - b.prev_odometer end as km,
  case
    when b.odometer > b.prev_odometer
    then round(b.liters * 100.0 / (b.odometer - b.prev_odometer), 1)
  end as l_per_100km,
  v.avg_fuel_consumption as norm_l_per_100km
from base b
join public.vehicles v on v.id = b.vehicle_id;

/*
 * Карты. PIN здесь нет и быть не может: он лежит в отдельной таблице без единой
 * политики RLS и читается только на сервере после проверки прав.
 */
create or replace view ai.fuel_cards as
select
  c.provider,
  c.card_number,
  c.status,
  c.valid_until,
  (c.valid_until - current_date) as days_left,
  c.monthly_limit_liters,
  c.consumption_norm as norm_l_per_100km,
  e.full_name as holder,
  v.plate_number as holder_vehicle
from public.fuel_cards c
left join public.employees e on e.id = c.current_holder_id
left join public.vehicles v on v.assigned_employee_id = c.current_holder_id and not v.is_archived
where c.organization_id = ai.require_org('fuel');

-- ── Осмотры и повреждения ──────────────────────────────────────────────────

create or replace view ai.inspections as
select
  v.plate_number,
  i.inspected_on,
  i.odometer,
  i.condition,
  p.full_name as inspected_by
from public.vehicle_inspections i
join public.vehicles v on v.id = i.vehicle_id
left join public.profiles p on p.id = i.inspected_by
where i.organization_id = ai.require_org('inspection');

create or replace view ai.damages as
select
  v.plate_number,
  m.view as side,
  m.label as element,
  m.damage_type,
  m.severity,
  m.comment,
  d.status,
  d.submitted_at::date as recorded_on,
  c.full_name as culprit,
  d.repair_cost_estimate
from public.vehicle_damage_marks m
join public.vehicle_damage_inspections d on d.id = m.inspection_id
join public.vehicles v on v.id = d.vehicle_id
left join public.employees c on c.id = d.culprit_employee_id
where m.organization_id = ai.require_org('inspection');

-- ── Мастерская ─────────────────────────────────────────────────────────────

create or replace view ai.repairs as
select
  v.plate_number,
  r.occurred_on,
  r.severity,
  r.description,
  r.is_external,
  r.is_service,
  r.service_name,
  r.under_warranty,
  r.status,
  r.odometer,
  coalesce(r.labor_cost, 0) as labor_cost,
  coalesce(p.parts_cost, 0) as parts_cost,
  -- Полная стоимость ремонта: работа плюс детали. Вопрос «во сколько обошлась
  -- машина за год» задают именно про эту сумму, а не про одну из половин.
  coalesce(r.labor_cost, 0) + coalesce(p.parts_cost, 0) as total_cost,
  r.work_warranty_until
from public.repairs r
join public.vehicles v on v.id = r.vehicle_id
left join lateral (
  select sum(rp.cost) as parts_cost
  from public.repair_parts rp
  where rp.repair_id = r.id
) p on true
where r.organization_id = ai.require_org('maintenance');

/*
 * Склад. Остаток не хранится, он считается из журнала движений — так же, как в
 * самом приложении. Дублировать формулу опасно, но выбора нет: витрина обязана
 * отдавать то же число, что человек видит на экране.
 */
create or replace view ai.stock as
select
  i.name,
  i.category,
  i.unit,
  i.part_number,
  i.min_quantity,
  coalesce(mv.stock, 0) as stock,
  coalesce(mv.stock, 0) < i.min_quantity as below_minimum,
  mv.last_price,
  round(coalesce(mv.stock, 0) * coalesce(mv.last_price, 0), 2) as stock_value
from public.workshop_items i
left join lateral (
  select
    sum(case when m.kind = 'in' then m.quantity else -m.quantity end) as stock,
    max(m.unit_price) filter (
      where m.kind = 'in' and m.occurred_on = (
        select max(m2.occurred_on) from public.workshop_movements m2
        where m2.item_id = i.id and m2.kind = 'in'
      )
    ) as last_price
  from public.workshop_movements m
  where m.item_id = i.id
) mv on true
where i.organization_id = ai.require_org('maintenance')
  and i.archived_at is null;

create or replace view ai.equipment as
select
  q.name,
  q.description,
  q.purchased_on,
  q.purchase_cost,
  q.supplier,
  q.serial_number,
  q.status,
  q.warranty_until,
  q.uvv_interval_months,
  ch.last_check,
  -- Срок следующей UVV: от последней проверки плюс интервал. Просрочку человек
  -- увидит по отрицательному days_to_uvv, а не по сравнению двух дат в уме.
  case
    when q.uvv_interval_months is not null and ch.last_check is not null
    then ch.last_check + (q.uvv_interval_months || ' months')::interval
  end::date as next_uvv,
  case
    when q.uvv_interval_months is not null and ch.last_check is not null
    then ((ch.last_check + (q.uvv_interval_months || ' months')::interval)::date - current_date)
  end as days_to_uvv
from public.workshop_equipment q
left join lateral (
  select max(c.checked_on) as last_check
  from public.workshop_equipment_checks c
  where c.equipment_id = q.id
) ch on true
where q.organization_id = ai.require_org('maintenance');

-- ── Рекламации ─────────────────────────────────────────────────────────────

create or replace view ai.complaints as
select
  c.parcel_number,
  e.full_name as driver,
  c.occurred_on,
  c.type,
  c.gls_status,
  c.internal_status,
  c.value,
  v.plate_number
from public.complaints c
left join public.employees e on e.id = c.driver_id
left join public.vehicles v on v.assigned_employee_id = c.driver_id and not v.is_archived
where c.organization_id = ai.require_org('claims');

-- ── Кадры ──────────────────────────────────────────────────────────────────

/*
 * Запретных колонок здесь нет и не появится: Steuer-ID, номер соцстрахования,
 * IBAN, больничная касса и число детей в витрину не входят. Их нельзя
 * «случайно показать» — их тут не существует.
 */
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
  v.plate_number as assigned_vehicle
from public.employees e
left join public.vehicles v on v.assigned_employee_id = e.id and not v.is_archived
where e.organization_id = ai.require_org('hr');

-- ── График и отпуска ───────────────────────────────────────────────────────

/*
 * Отпуска и больничные одной лентой — как в карточке сотрудника. Число дней
 * считает база: вопрос «кто не был в отпуске» решается сравнением сумм, а не
 * подсчётом интервалов в голове модели.
 *
 * ВАЖНО: сюда попадают ВСЕ сотрудники, включая тех, у кого отсутствий нет
 * вовсе (строка с kind = null). Без этого вопрос «кто НЕ был в отпуске»
 * принципиально неразрешим: человека, который не отдыхал, в списке отпусков
 * просто нет.
 */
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
  select 'vacation'::text as kind, l.starts_on, l.ends_on,
         (l.ends_on - l.starts_on + 1) as days, l.status::text,
         extract(year from l.starts_on)::int as year
  from public.leaves l
  where l.employee_id = e.id and l.leave_type = 'vacation'
  union all
  select 'unpaid'::text, l.starts_on, l.ends_on,
         (l.ends_on - l.starts_on + 1), l.status::text,
         extract(year from l.starts_on)::int
  from public.leaves l
  where l.employee_id = e.id and l.leave_type = 'unpaid'
  union all
  select 'other'::text, l.starts_on, l.ends_on,
         (l.ends_on - l.starts_on + 1), l.status::text,
         extract(year from l.starts_on)::int
  from public.leaves l
  where l.employee_id = e.id and l.leave_type not in ('vacation', 'unpaid')
  union all
  select 'sick'::text, s.starts_on, s.ends_on,
         (coalesce(s.ends_on, current_date) - s.starts_on + 1), 'approved'::text,
         extract(year from s.starts_on)::int
  from public.sick_leaves s
  where s.employee_id = e.id
) a on true
where e.organization_id = ai.require_org('scheduling')
  and e.archived_at is null;

/*
 * Остаток отпуска. Формула повторяет proratedEntitlement/remainingVacation из
 * src/lib/scheduling/vacation.ts — витрина ОБЯЗАНА отдавать то же число, что
 * человек видит в карточке, иначе ассистент и приложение начнут спорить.
 * Меняешь формулу там — меняй здесь.
 */
create or replace view ai.vacation_balance as
select
  e.full_name as employee,
  extract(year from current_date)::int as year,
  e.vacation_days_per_year as entitlement_full,
  case
    when e.vacation_days_per_year is null then null
    when e.employed_since is null then e.vacation_days_per_year
    when extract(year from e.employed_since) > extract(year from current_date) then 0
    when extract(year from e.employed_since) < extract(year from current_date) then e.vacation_days_per_year
    when not e.vacation_prorated then e.vacation_days_per_year
    else round(e.vacation_days_per_year * (13 - extract(month from e.employed_since)) / 12.0)
  end::int as entitlement,
  e.vacation_days_adjustment as adjustment,
  coalesce(used.days, 0) as used,
  (
    case
      when e.vacation_days_per_year is null then null
      when e.employed_since is null then e.vacation_days_per_year
      when extract(year from e.employed_since) > extract(year from current_date) then 0
      when extract(year from e.employed_since) < extract(year from current_date) then e.vacation_days_per_year
      when not e.vacation_prorated then e.vacation_days_per_year
      else round(e.vacation_days_per_year * (13 - extract(month from e.employed_since)) / 12.0)
    end::int
    + e.vacation_days_adjustment
    - coalesce(used.days, 0)
  ) as remaining
from public.employees e
left join lateral (
  select sum(l.ends_on - l.starts_on + 1)::int as days
  from public.leaves l
  where l.employee_id = e.id
    and l.leave_type = 'vacation'
    -- В leave_status всего два значения (planned, approved) — отбрасывать
    -- нечего, но условие оставлено явным: появится «отклонён» — увидим здесь.
    and l.status in ('planned', 'approved')
    and extract(year from l.starts_on) = extract(year from current_date)
) used on true
where e.organization_id = ai.require_org('scheduling')
  and e.archived_at is null;

create or replace view ai.tours as
select
  t.tour_number,
  t.zone,
  t.is_active,
  e.full_name as driver,
  v.plate_number as vehicle
from public.tours t
left join public.employees e on e.id = t.assigned_employee_id
left join public.vehicles v on v.assigned_employee_id = t.assigned_employee_id and not v.is_archived
where t.organization_id = ai.require_org('scheduling');

-- ── Страховки ──────────────────────────────────────────────────────────────

create or replace view ai.policies as
select
  p.scope,
  p.kind,
  p.insurer,
  p.policy_number,
  p.broker,
  v.plate_number,
  p.starts_on,
  p.expires_on,
  (p.expires_on - current_date) as days_left,
  p.main_due_on,
  p.notice_months,
  -- Дата, после которой договор молча продлевается на год. Считаем календарно,
  -- как в приложении: три месяца до 31 мая — это 28 февраля.
  case
    when p.main_due_on is not null and p.notice_months is not null
    then (p.main_due_on - (p.notice_months || ' months')::interval)::date
  end as notice_deadline,
  p.coverage_amount,
  p.required_coverage,
  p.deductible,
  p.status
from public.insurance_policies p
left join public.vehicles v on v.id = p.vehicle_id
where p.organization_id = ai.require_org('insurance');

create or replace view ai.premiums as
select
  p.policy_number,
  p.kind,
  p.insurer,
  pr.valid_from,
  pr.amount,
  pr.period,
  -- Годовая величина: без неё сравнить месячный взнос с квартальным нельзя.
  round(pr.amount * case pr.period
    when 'month' then 12 when 'quarter' then 4
    when 'half_year' then 2 else 1 end, 2) as amount_per_year
from public.insurance_premiums pr
join public.insurance_policies p on p.id = pr.policy_id
where pr.organization_id = ai.require_org('insurance');

-- ── Marktzugang ────────────────────────────────────────────────────────────

create or replace view ai.marktzugang as
select
  pr.bnetza_status,
  pr.bnetza_stammnummer,
  pr.bnetza_applied_on,
  pr.bnetza_registered_on,
  pr.bnetza_provisional_until,
  d.doc_type,
  d.label,
  d.issued_on,
  d.valid_until,
  (d.valid_until - current_date) as days_left
from public.ma_documents d
left join public.ma_company_profiles pr on pr.organization_id = d.organization_id
where d.organization_id = ai.require_org('compliance');

-- ── Права: читать витрины может только исполнитель ─────────────────────────
-- authenticated намеренно НЕ получает select: единственный путь к данным —
-- через ai.run_query, где стоят проверки запроса и лимиты.
grant select on all tables in schema ai to ai_reader;

commit;
